import { useCallback, useEffect, useMemo, useState } from "react";
import {
  FlatList,
  Modal,
  Pressable,
  StyleSheet,
  View,
} from "react-native";
import {
  ActivityIndicator,
  Button,
  Card,
  Chip,
  Icon,
  IconButton,
  Text,
  TextInput,
} from "react-native-paper";
import { useFocusEffect, useLocalSearchParams } from "expo-router";
import { SafeAreaView } from "react-native-safe-area-context";
import { getAuthData } from "../src/lib/storage";
import { getAttendanceHistory, type AttendanceRecord } from "../src/lib/db";
import { colors, MobileShell } from "../src/components/MobileShell";

type AttendanceGroup = {
  offeringId: string;
  date: string;
  subjectCode: string;
  subjectName: string;
  sectionName?: string;
  present: number;
  late: number;
  absent: number;
  excused: number;
  syncStates: Set<string>;
  lastError?: string | null;
};

type StatusFilter = "all" | "failed" | "synced";

const statusFilters: Array<{ label: string; value: StatusFilter }> = [
  { label: "All", value: "all" },
  { label: "Failed", value: "failed" },
  { label: "Synced", value: "synced" },
];
const weekdays = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const monthNames = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

function toIsoDate(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function parseIsoDate(value: string | null): Date | null {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(`${value}T00:00:00`);
  return Number.isNaN(date.getTime()) || toIsoDate(date) !== value ? null : date;
}

export default function HistoryScreen() {
  const params = useLocalSearchParams<{ status?: string }>();
  const [records, setRecords] = useState<AttendanceRecord[]>([]);
  const [query, setQuery] = useState("");
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const [filter, setFilter] = useState<StatusFilter>(
    params.status === "failed" ? "failed" : "all",
  );
  const [calendarVisible, setCalendarVisible] = useState(false);
  const [calendarMonth, setCalendarMonth] = useState(() => new Date());
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (params.status === "failed") setFilter("failed");
  }, [params.status]);

  const loadHistory = useCallback(async (isCurrent: () => boolean = () => true) => {
    setLoading(true);
    setError(null);
    try {
      const auth = await getAuthData();
      if (!isCurrent()) return;
      if (!auth?.user?.id) {
        setError("Sign in again to view attendance history.");
        return;
      }
      const history = await getAttendanceHistory(auth.user.id);
      if (isCurrent()) setRecords(history);
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : String(cause);
      if (isCurrent()) setError(`Unable to load attendance history: ${message}`);
    } finally {
      if (isCurrent()) setLoading(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      let active = true;
      void loadHistory(() => active);
      return () => {
        active = false;
      };
    }, [loadHistory]),
  );

  const grouped = useMemo(() => {
    const map = new Map<string, AttendanceGroup>();
    records.forEach((record) => {
      const key = `${record.offeringId}:${record.date}`;
      const item = map.get(key) ?? {
        ...record,
        present: 0,
        late: 0,
        absent: 0,
        excused: 0,
        syncStates: new Set<string>(),
      };
      item[record.status as "present" | "late" | "absent" | "excused"] += 1;
      item.syncStates.add(record.syncStatus);
      item.lastError = record.lastError ?? item.lastError;
      map.set(key, item);
    });
    const text = query.trim().toLowerCase();
    return [...map.values()].filter((item) => {
      const matchesSearch =
        !text ||
        `${item.subjectCode} ${item.subjectName} ${item.sectionName ?? ""} ${item.date}`
          .toLowerCase()
          .includes(text);
      const matchesStatus =
        filter === "all" ||
        (filter === "failed" && item.syncStates.has("failed")) ||
        (filter === "synced" &&
          item.syncStates.size > 0 &&
          [...item.syncStates].every((status) => status === "synced"));
      return matchesSearch && matchesStatus && (!selectedDate || item.date === selectedDate);
    });
  }, [records, query, filter, selectedDate]);

  const openCalendar = () => {
    const current = parseIsoDate(selectedDate) ?? new Date();
    setCalendarMonth(new Date(current.getFullYear(), current.getMonth(), 1));
    setCalendarVisible(true);
  };

  const calendarDays = useMemo(() => {
    const firstWeekday = new Date(
      calendarMonth.getFullYear(),
      calendarMonth.getMonth(),
      1,
    ).getDay();
    const monthLength = new Date(
      calendarMonth.getFullYear(),
      calendarMonth.getMonth() + 1,
      0,
    ).getDate();
    return Array.from({ length: 42 }, (_, index) => {
      const day = index - firstWeekday + 1;
      return day > 0 && day <= monthLength ? day : null;
    });
  }, [calendarMonth]);

  return (
    <MobileShell title="Attendance history" subtitle="Review your recorded classes">
      <View style={styles.screen}>
        <TextInput
          mode="outlined"
          dense
          value={query}
          onChangeText={setQuery}
          placeholder="Search subject, class, or date"
          left={<TextInput.Icon icon="magnify" color={colors.muted} />}
          style={styles.search}
          outlineColor={colors.line}
          activeOutlineColor={colors.teal}
          accessibilityLabel="Search attendance history"
        />
        <View style={styles.filters}>
          {statusFilters.map((item) => (
            <Chip
              key={item.value}
              selected={filter === item.value}
              onPress={() => setFilter(item.value)}
              showSelectedCheck={false}
              accessibilityLabel={`Filter attendance by ${item.label.toLowerCase()}`}
              style={[styles.filterChip, filter === item.value && styles.filterChipSelected]}
              textStyle={filter === item.value ? styles.filterTextSelected : styles.filterText}
            >
              {item.label}
            </Chip>
          ))}
          <Button
            mode={selectedDate ? "contained-tonal" : "outlined"}
            icon="calendar"
            textColor={colors.teal}
            onPress={openCalendar}
            accessibilityLabel={
              selectedDate ? `Filter date, selected ${selectedDate}` : "Filter by date"
            }
            style={styles.dateButton}
          >
            {selectedDate ? `Date: ${selectedDate}` : "Date"}
          </Button>
        </View>
        {selectedDate ? (
          <Button
            mode="text"
            icon="close"
            textColor={colors.muted}
            onPress={() => setSelectedDate(null)}
            style={styles.clearDate}
          >
            Clear date filter
          </Button>
        ) : null}
        {loading ? (
          <ActivityIndicator color={colors.teal} style={styles.loading} />
        ) : error ? (
          <Card style={styles.empty}>
            <Card.Content>
              <Text style={styles.error}>{error}</Text>
              <Button mode="text" textColor={colors.teal} onPress={() => void loadHistory()}>
                Retry
              </Button>
            </Card.Content>
          </Card>
        ) : grouped.length === 0 ? (
          <Card style={styles.empty}>
            <Card.Content>
              <Text style={styles.emptyTitle}>No attendance records found.</Text>
              <Text style={styles.caption}>
                {selectedDate
                  ? `No records match ${selectedDate} and the selected filters.`
                  : "Try another search or filter. Saved attendance appears here."}
              </Text>
            </Card.Content>
          </Card>
        ) : (
          <FlatList
            style={styles.listView}
            data={grouped}
            keyExtractor={(item) => `${item.offeringId}:${item.date}`}
            contentContainerStyle={styles.list}
            renderItem={({ item }) => {
              const hasFailed = item.syncStates.has("failed");
              const isSyncing = item.syncStates.has("syncing");
              const studentCount = item.present + item.late + item.absent + item.excused;
              const allSynced =
                item.syncStates.size > 0 &&
                [...item.syncStates].every((status) => status === "synced");
              const syncLabel = hasFailed
                ? "Failed"
                : isSyncing
                  ? "Syncing"
                  : allSynced
                    ? "Synced"
                    : "Pending";
              return (
                <Card style={styles.card}>
                  <Card.Content>
                    <View style={styles.row}>
                      <View style={styles.flex}>
                        <Text style={styles.subject}>
                          {item.subjectCode} · {item.subjectName}
                        </Text>
                        <Text style={styles.caption}>
                          {item.date} · {item.sectionName ?? "Section"}
                        </Text>
                      </View>
                      <Text
                        style={[
                          styles.sync,
                          { color: hasFailed ? colors.red : colors.teal },
                        ]}
                      >
                        {syncLabel}
                      </Text>
                    </View>
                    {hasFailed && item.lastError ? (
                      <Text style={styles.error}>{item.lastError}</Text>
                    ) : null}
                    <Text style={styles.total}>
                      {studentCount} {studentCount === 1 ? "student" : "students"}
                    </Text>
                    <View style={styles.counts}>
                      <StatusCount
                        icon="check-circle-outline"
                        label="Present"
                        count={item.present}
                        color={colors.green}
                      />
                      <StatusCount
                        icon="clock-outline"
                        label="Late"
                        count={item.late}
                        color={colors.amber}
                      />
                      <StatusCount
                        icon="close-circle-outline"
                        label="Absent"
                        count={item.absent}
                        color={colors.red}
                      />
                      <StatusCount
                        icon="information-outline"
                        label="Excused"
                        count={item.excused}
                        color={colors.teal}
                      />
                    </View>
                  </Card.Content>
                </Card>
              );
            }}
          />
        )}
      </View>
      <Modal
        visible={calendarVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setCalendarVisible(false)}
      >
        <SafeAreaView style={styles.modalBackdrop} edges={["top", "bottom"]}>
          <View style={styles.calendarCard} accessibilityViewIsModal>
            <View style={styles.calendarHeader}>
              <IconButton
                icon="chevron-left"
                accessibilityLabel="Previous month"
                onPress={() =>
                  setCalendarMonth(
                    new Date(calendarMonth.getFullYear(), calendarMonth.getMonth() - 1, 1),
                  )
                }
              />
              <Text style={styles.calendarTitle}>
                {monthNames[calendarMonth.getMonth()]} {calendarMonth.getFullYear()}
              </Text>
              <IconButton
                icon="chevron-right"
                accessibilityLabel="Next month"
                onPress={() =>
                  setCalendarMonth(
                    new Date(calendarMonth.getFullYear(), calendarMonth.getMonth() + 1, 1),
                  )
                }
              />
            </View>
            <View style={styles.calendarGrid}>
              {weekdays.map((day) => (
                <Text key={day} style={styles.weekday}>
                  {day}
                </Text>
              ))}
              {calendarDays.map((day, index) => {
                if (!day) return <View key={`blank-${index}`} style={styles.calendarCell} />;
                const date = toIsoDate(
                  new Date(calendarMonth.getFullYear(), calendarMonth.getMonth(), day),
                );
                const selected = date === selectedDate;
                return (
                  <Pressable
                    key={date}
                    onPress={() => {
                      setSelectedDate(date);
                      setCalendarVisible(false);
                    }}
                    accessibilityRole="button"
                    accessibilityLabel={`Select ${date}`}
                    accessibilityState={{ selected }}
                    style={[styles.calendarCell, selected && styles.calendarCellSelected]}
                  >
                    <Text
                      style={[
                        styles.calendarDay,
                        selected && styles.calendarDaySelected,
                      ]}
                    >
                      {day}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
            <View style={styles.calendarActions}>
              <Button
                mode="text"
                textColor={colors.muted}
                onPress={() => {
                  setSelectedDate(null);
                  setCalendarVisible(false);
                }}
              >
                Clear date
              </Button>
              <Button
                mode="text"
                textColor={colors.teal}
                onPress={() => setCalendarVisible(false)}
              >
                Cancel
              </Button>
            </View>
          </View>
        </SafeAreaView>
      </Modal>
    </MobileShell>
  );
}

function StatusCount({
  icon,
  label,
  count,
  color,
}: {
  icon: string;
  label: string;
  count: number;
  color: string;
}) {
  return (
    <View style={styles.statusCount}>
      <Icon source={icon} size={16} color={color} />
      <Text style={[styles.statusText, { color }]}>
        {label} {count}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  search: { backgroundColor: colors.white, marginBottom: 8 },
  filters: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 7, marginBottom: 4 },
  filterChip: { backgroundColor: colors.white, borderColor: colors.line },
  filterChipSelected: { backgroundColor: colors.tealSoft, borderColor: colors.teal },
  filterText: { color: colors.muted, fontWeight: "600" },
  filterTextSelected: { color: colors.teal, fontWeight: "800" },
  dateButton: { minHeight: 40 },
  clearDate: { alignSelf: "flex-start", marginVertical: 0 },
  loading: { marginTop: 28 },
  listView: { flex: 1 },
  list: { gap: 12, paddingBottom: 20 },
  card: { borderRadius: 14, backgroundColor: colors.white },
  empty: { borderRadius: 14, backgroundColor: colors.white },
  emptyTitle: { color: colors.ink, fontWeight: "700", marginBottom: 5 },
  caption: { color: colors.muted, fontSize: 12 },
  row: { flexDirection: "row", alignItems: "flex-start", gap: 8 },
  flex: { flex: 1 },
  subject: { color: colors.ink, fontWeight: "800", fontSize: 14, marginBottom: 4 },
  sync: { fontSize: 12, fontWeight: "800" },
  error: { color: colors.red, fontSize: 12, marginVertical: 6 },
  total: { color: colors.ink, fontWeight: "700", fontSize: 13, marginVertical: 10 },
  counts: { flexDirection: "row", flexWrap: "wrap", gap: 12 },
  statusCount: { flexDirection: "row", alignItems: "center", gap: 4 },
  statusText: { fontWeight: "700", fontSize: 12 },
  modalBackdrop: { flex: 1, backgroundColor: "#00000066", justifyContent: "center", padding: 18 },
  calendarCard: { backgroundColor: colors.white, borderRadius: 18, padding: 16, alignSelf: "center", width: "100%", maxWidth: 380 },
  calendarHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  calendarTitle: { color: colors.ink, fontWeight: "800", fontSize: 17 },
  calendarGrid: { flexDirection: "row", flexWrap: "wrap" },
  weekday: { width: "14.2857%", textAlign: "center", color: colors.muted, fontSize: 12, fontWeight: "700", paddingVertical: 8 },
  calendarCell: { width: "14.2857%", minHeight: 44, alignItems: "center", justifyContent: "center", borderRadius: 22 },
  calendarCellSelected: { backgroundColor: colors.teal },
  calendarDay: { color: colors.ink, fontSize: 14 },
  calendarDaySelected: { color: colors.white, fontWeight: "800" },
  calendarActions: { flexDirection: "row", justifyContent: "space-between", marginTop: 8 },
});
