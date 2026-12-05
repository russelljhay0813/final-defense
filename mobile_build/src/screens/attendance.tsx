import { useEffect, useMemo, useState } from "react";
import { Alert, FlatList, Pressable, StyleSheet, View } from "react-native";
import { Button, Card, Icon, Text, TextInput } from "react-native-paper";
import {
  getAttendanceRecord,
  getOfferingById,
  getOfferingRoster,
  restoreAttendanceRecord,
  saveAttendanceRecord,
  type AttendanceRecord,
  type OfferingRecord,
  type RosterStudent,
} from "../lib/db";
import { useSyncStore } from "../lib/sync-store";
import { useToastStore } from "../lib/toast-store";
import { generateId } from "../lib/utils";
import { colors, ConnectionPill } from "../components/MobileShell";

const statuses = [
  { value: "present", label: "Present", icon: "check-circle-outline", color: colors.green },
  { value: "late", label: "Late", icon: "clock-outline", color: colors.amber },
  { value: "absent", label: "Absent", icon: "close-circle-outline", color: colors.red },
  { value: "excused", label: "Excused", icon: "information-outline", color: colors.teal },
];

type Student = RosterStudent;

function localDateString(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function isValidDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

type UndoState = {
  studentId: string;
  studentName: string;
  date: string;
  previousRecord: AttendanceRecord | null;
};

export default function SubjectAttendanceScreen({ offeringId }: { offeringId: string }) {
  const [students, setStudents] = useState<Student[]>([]);
  const [search, setSearch] = useState("");
  const [selectedStatus, setSelectedStatus] = useState<Record<string, string>>({});
  const [offering, setOffering] = useState<OfferingRecord | null>(null);
  const [loading, setLoading] = useState(true);
  const [dateInput, setDateInput] = useState(() => localDateString(new Date()));
  const [loadingError, setLoadingError] = useState<string | null>(null);
  const [lastUndo, setLastUndo] = useState<UndoState | null>(null);
  const sync = useSyncStore();
  const toast = useToastStore((state) => state.showToast);
  const validDate = isValidDate(dateInput);

  useEffect(() => {
    if (!lastUndo) return;
    const timeout = setTimeout(() => setLastUndo(null), 5000);
    return () => clearTimeout(timeout);
  }, [lastUndo]);

  useEffect(() => {
    if (!offeringId || !validDate) return;
    setLoading(true);
    setLoadingError(null);
    Promise.all([getOfferingById(offeringId), getOfferingRoster(offeringId, dateInput)])
      .then(([offeringData, roster]) => {
        setOffering(offeringData);
        setStudents(roster);
        const initial: Record<string, string> = {};
        roster.forEach((row: Student) => {
          if (row.attendanceStatus) initial[row.studentId] = row.attendanceStatus;
        });
        setSelectedStatus(initial);
      })
      .catch((error: unknown) => {
        const message = error instanceof Error ? error.message : String(error);
        setLoadingError(`Unable to load the cached class roster: ${message}`);
      })
      .finally(() => setLoading(false));
  }, [offeringId, dateInput, validDate]);

  const filteredStudents = useMemo(() => {
    const needle = search.toLowerCase();
    return students.filter(
      (student) =>
        !needle ||
        `${student.firstName} ${student.lastName} ${student.studentId}`
          .toLowerCase()
          .includes(needle),
    );
  }, [search, students]);

  const summary = useMemo(
    () =>
      students.reduce(
        (result, student) => {
          const status = selectedStatus[student.studentId] ?? student.attendanceStatus;
          if (status) result[status] = (result[status] ?? 0) + 1;
          return result;
        },
        { present: 0, late: 0, absent: 0, excused: 0 } as Record<string, number>,
      ),
    [selectedStatus, students],
  );

  const saveStatus = async (
    student: Student,
    status: string,
    notify = true,
    autoSync = true,
  ): Promise<boolean> => {
    if (!offering || !validDate) return false;
    try {
      const previousRecord = await getAttendanceRecord(student.studentId, offeringId, dateInput);
      const currentStatus = selectedStatus[student.studentId] ?? student.attendanceStatus;
      if (currentStatus === status && (!previousRecord || previousRecord.syncStatus === "synced")) {
        return true;
      }
      const saved = await saveAttendanceRecord({
        id: generateId(),
        studentId: student.studentId,
        studentName: `${student.lastName}, ${student.firstName}`,
        offeringId,
        subjectCode: offering.subjectCode ?? "",
        subjectName: offering.subjectTitle ?? "",
        facultyId: offering.facultyId ?? "",
        date: dateInput,
        time: new Date().toISOString(),
        academicYear: offering.academicYearCode ?? "",
        semester: offering.semesterName ?? "",
        status,
        syncStatus: "pending",
        serverUpdatedAt: student.serverUpdatedAt ?? null,
        updatedAt: Date.now(),
      });
      setLastUndo({
        studentId: student.studentId,
        studentName: `${student.lastName}, ${student.firstName}`,
        date: dateInput,
        previousRecord,
      });
      setSelectedStatus((previous) => ({ ...previous, [student.studentId]: status }));
      if (notify) toast("Attendance saved on this device.", "success");
      if (notify || autoSync) {
        try {
          await sync.refreshPendingCount();
        } catch (error) {
          const detail = error instanceof Error ? error.message : String(error);
          toast(`Attendance was saved locally, but its sync status could not refresh: ${detail}`, "error");
        }
      }
      if (autoSync && sync.isConnected && saved.syncStatus !== "synced") {
        void sync.syncPendingAttendance().catch((error: unknown) => {
          const message = error instanceof Error ? error.message : String(error);
          toast(`Attendance remains saved locally; sync failed: ${message}`, "error");
        });
      }
      return true;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (notify) toast(`Attendance was not saved: ${message}`, "error");
      return false;
    }
  };

  const saveBulkStatuses = async (targetStudents: Student[], message: string) => {
    const saved: boolean[] = [];
    for (const student of targetStudents) {
      saved.push(await saveStatus(student, "present", false, false));
    }
    try {
      await sync.refreshPendingCount();
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      toast(`Attendance was saved locally, but its sync status could not refresh: ${detail}`, "error");
    }
    const failed = saved.filter((result) => !result).length;
    if (failed) {
      toast(`${failed} attendance record${failed === 1 ? "" : "s"} could not be saved.`, "error");
    } else {
      toast(message, "success");
    }
    if (sync.isConnected) void sync.syncPendingAttendance();
  };

  const markAllPresent = async () => {
    await saveBulkStatuses(
      students,
      `${students.length} ${students.length === 1 ? "student" : "students"} marked present and saved locally.`,
    );
  };

  const markRemainingPresent = () => {
    const remaining = students.filter(
      (student) => !(selectedStatus[student.studentId] ?? student.attendanceStatus),
    );
    if (!remaining.length) {
      toast("Every student already has an attendance status.", "info");
      return;
    }
    Alert.alert(
      "Mark remaining present?",
      `This will mark ${remaining.length} ${remaining.length === 1 ? "student" : "students"} without a status as present. Existing statuses will not change.`,
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Mark present",
          onPress: () =>
            void saveBulkStatuses(
              remaining,
              `${remaining.length} remaining ${remaining.length === 1 ? "student" : "students"} marked present and saved locally.`,
            ),
        },
      ],
    );
  };

  const undoLastSelection = async () => {
    if (!lastUndo) return;
    try {
      await restoreAttendanceRecord(
        lastUndo.studentId,
        offeringId,
        lastUndo.date,
        lastUndo.previousRecord,
      );
      setSelectedStatus((previous) => {
        const next = { ...previous };
        if (lastUndo.previousRecord) {
          next[lastUndo.studentId] = lastUndo.previousRecord.status;
        } else {
          delete next[lastUndo.studentId];
        }
        return next;
      });
      setLastUndo(null);
      await sync.refreshPendingCount();
      toast(`Undid attendance change for ${lastUndo.studentName}.`, "success");
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      toast(`Unable to undo this attendance change: ${message}`, "error");
    }
  };

  const handleSave = async () => {
    try {
      const outcome = await sync.syncPendingAttendance();
      if (outcome === "synced") toast("Attendance was confirmed by the backend.", "success");
      else if (outcome === "offline") {
        toast("Attendance is saved locally and will sync when online.", "success");
      } else if (outcome === "failed") {
        toast("Attendance remains saved locally; synchronization needs attention.", "error");
      } else if (outcome === "already-syncing") {
        toast("Attendance synchronization is already in progress.", "info");
      } else {
        toast("There are no unsynchronized attendance records.", "info");
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      toast(`Sync failed. Local records were retained: ${message}`, "error");
    }
  };

  const renderStudent = ({ item }: { item: Student }) => {
    const current = selectedStatus[item.studentId] ?? item.attendanceStatus;
    const currentOption = statuses.find((status) => status.value === current);
    return (
      <Card style={styles.student}>
        <Card.Content>
          <View style={styles.studentHead}>
            <View style={styles.flex}>
              <Text style={styles.studentName}>
                {item.lastName}, {item.firstName}
              </Text>
              <Text style={styles.caption}>
                {item.studentId} · {offering?.sectionName ?? "Section"}
              </Text>
            </View>
            <View style={styles.currentStatus}>
              {currentOption ? (
                <Icon source={currentOption.icon} size={15} color={currentOption.color} />
              ) : null}
              <Text style={[styles.current, { color: currentOption?.color ?? colors.muted }]}>
                {current ? current.toUpperCase() : "NOT MARKED"}
              </Text>
            </View>
          </View>
          <View style={styles.statuses}>
            {statuses.map((status) => (
              <Pressable
                key={status.value}
                onPress={() => void saveStatus(item, status.value)}
                accessibilityRole="button"
                accessibilityLabel={`Mark ${item.firstName} ${item.lastName} ${status.label.toLowerCase()}`}
                accessibilityState={{ selected: current === status.value }}
                style={[
                  styles.statusButton,
                  {
                    backgroundColor: current === status.value ? status.color : colors.white,
                    borderColor: current === status.value ? status.color : colors.line,
                  },
                ]}
              >
                <Icon
                  source={status.icon}
                  size={16}
                  color={current === status.value ? colors.white : status.color}
                />
                <Text
                  style={[
                    styles.statusText,
                    { color: current === status.value ? colors.white : colors.ink },
                  ]}
                >
                  {status.label}
                </Text>
              </Pressable>
            ))}
          </View>
        </Card.Content>
      </Card>
    );
  };

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <View style={styles.flex}>
          <Text style={styles.eyebrow}>TAKE ATTENDANCE</Text>
          <Text style={styles.title}>{offering?.subjectCode ?? "Attendance"}</Text>
          <Text style={styles.subtitle}>
            {offering?.subjectTitle ?? "Loading class details"}
          </Text>
          <Text style={styles.meta}>
            {[
              offering?.sectionName,
              offering?.schedule,
              offering?.room,
            ]
              .filter((value) => value && !/^(tba|to be announced|n\/a)$/i.test(value.trim()))
              .join(" · ")}
          </Text>
        </View>
        <ConnectionPill />
      </View>
      <TextInput
        mode="outlined"
        dense
        label="Attendance date (YYYY-MM-DD)"
        value={dateInput}
        onChangeText={(value) => {
          setDateInput(value);
          setLastUndo(null);
        }}
        left={<TextInput.Icon icon="calendar" color={colors.muted} />}
        keyboardType="numbers-and-punctuation"
        style={styles.search}
        outlineColor={colors.line}
        activeOutlineColor={colors.teal}
        error={!validDate}
      />
      {!validDate ? (
        <Text style={styles.error}>Enter a valid date in YYYY-MM-DD format.</Text>
      ) : null}
      <Card style={styles.summary}>
        <Card.Content>
          <View style={styles.summaryTop}>
            <View>
              <Text style={styles.summaryTitle}>{dateInput}</Text>
              <Text style={styles.caption}>
                {students.length} {students.length === 1 ? "student" : "students"} enrolled
              </Text>
            </View>
            <View style={styles.bulkActions}>
              <Button
                mode="contained"
                compact
                buttonColor={colors.teal}
                onPress={markAllPresent}
                disabled={!students.length || !validDate || loading || sync.isSyncing}
              >
                Mark all present
              </Button>
              <Button
                mode="outlined"
                compact
                textColor={colors.teal}
                onPress={markRemainingPresent}
                disabled={!students.length || !validDate || loading || sync.isSyncing}
              >
                Mark remaining ({students.filter((student) => !(selectedStatus[student.studentId] ?? student.attendanceStatus)).length})
              </Button>
            </View>
          </View>
          <View style={styles.counts}>
            {statuses.map((status) => (
              <View key={status.value} style={styles.count}>
                <Text style={[styles.countNumber, { color: status.color }]}>
                  {summary[status.value] ?? 0}
                </Text>
                <Text style={styles.caption}>{status.label}</Text>
              </View>
            ))}
          </View>
        </Card.Content>
      </Card>
      {lastUndo ? (
        <View style={styles.undoRow}>
          <Text style={styles.undoText}>Attendance updated for {lastUndo.studentName}.</Text>
          <Button
            mode="text"
            compact
            textColor={colors.teal}
            accessibilityLabel={`Undo attendance update for ${lastUndo.studentName}`}
            onPress={() => void undoLastSelection()}
          >
            Undo
          </Button>
        </View>
      ) : null}
      <TextInput
        mode="outlined"
        dense
        placeholder="Search by student name or ID"
        value={search}
        onChangeText={setSearch}
        left={<TextInput.Icon icon="magnify" color={colors.muted} />}
        style={styles.search}
        outlineColor={colors.line}
        activeOutlineColor={colors.teal}
      />
      {loading ? (
        <Text style={styles.loading}>Loading cached roster...</Text>
      ) : loadingError ? (
        <Text style={styles.error}>{loadingError}</Text>
      ) : (
        <FlatList
          data={filteredStudents}
          keyExtractor={(item) => item.studentId}
          renderItem={renderStudent}
          contentContainerStyle={styles.list}
          ListEmptyComponent={
            <Text style={styles.empty}>No enrolled students found in the cached roster.</Text>
          }
        />
      )}
      {sync.progress ? (
        <Text style={styles.caption}>
          Syncing {sync.progress.completed} of {sync.progress.total} records...
        </Text>
      ) : null}
      {sync.isSyncing ? (
        <Text style={styles.caption}>Synchronizing attendance with the server...</Text>
      ) : sync.pendingCount > 0 ? (
        <Text style={styles.localNotice}>
          {sync.isConnected
            ? "Attendance is saved on this device and awaiting server confirmation."
            : "Attendance is saved on this device and will sync when online."}
        </Text>
      ) : null}
      <Button
        mode="contained"
        buttonColor={colors.teal}
        onPress={handleSave}
        loading={sync.isSyncing}
        disabled={sync.isSyncing || !validDate || (sync.pendingCount === 0 && sync.retryableFailedCount === 0)}
        style={styles.save}
      >
        {sync.isSyncing ? "Syncing attendance..." : "Sync saved attendance"}
      </Button>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.canvas, padding: 16 },
  header: { flexDirection: "row", gap: 12, alignItems: "flex-start", marginBottom: 14 },
  flex: { flex: 1 },
  eyebrow: { color: colors.teal, fontWeight: "800", fontSize: 10, letterSpacing: 1 },
  title: { color: colors.ink, fontWeight: "900", fontSize: 23, marginTop: 3 },
  subtitle: { color: colors.ink, fontWeight: "600", marginTop: 3 },
  meta: { color: colors.muted, fontSize: 12, marginTop: 5 },
  summary: { backgroundColor: colors.white, borderRadius: 14, marginBottom: 12 },
  summaryTop: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 8 },
  bulkActions: { flex: 1, flexDirection: "row", flexWrap: "wrap", justifyContent: "flex-end", gap: 4 },
  summaryTitle: { color: colors.ink, fontWeight: "800" },
  caption: { color: colors.muted, fontSize: 12 },
  undoRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", backgroundColor: colors.tealSoft, borderRadius: 10, paddingLeft: 12, marginBottom: 10 },
  undoText: { color: colors.ink, fontSize: 12, flex: 1 },
  localNotice: { color: colors.ink, fontSize: 12, marginTop: 6 },
  counts: { flexDirection: "row", justifyContent: "space-between", marginTop: 18 },
  count: { alignItems: "center" },
  countNumber: { fontSize: 22, fontWeight: "900" },
  search: { backgroundColor: colors.white, marginBottom: 12 },
  list: { gap: 10, paddingBottom: 88 },
  student: { backgroundColor: colors.white, borderRadius: 14 },
  studentHead: { flexDirection: "row", gap: 8, alignItems: "flex-start" },
  studentName: { color: colors.ink, fontSize: 15, fontWeight: "800" },
  current: { fontSize: 10, fontWeight: "800" },
  currentStatus: { flexDirection: "row", alignItems: "center", gap: 4 },
  statuses: { flexDirection: "row", gap: 5, marginTop: 12 },
  statusButton: { flex: 1, minHeight: 48, borderRadius: 9, paddingHorizontal: 2, alignItems: "center", justifyContent: "center", gap: 2, borderWidth: 1 },
  statusText: { fontSize: 10, fontWeight: "700" },
  loading: { color: colors.muted, textAlign: "center", marginTop: 30 },
  error: { color: colors.red, fontSize: 12, marginBottom: 8 },
  empty: { color: colors.muted, textAlign: "center", marginTop: 30 },
  save: { marginTop: 8 },
});
