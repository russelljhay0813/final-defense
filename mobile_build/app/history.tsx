import { useCallback, useEffect, useMemo, useState } from "react";
import { FlatList, StyleSheet, View } from "react-native";
import { ActivityIndicator, Card, Chip, Icon, Text, TextInput } from "react-native-paper";
import { useFocusEffect, useLocalSearchParams } from "expo-router";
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

type HistoryFilter = "all" | "failed" | "synced" | "date";

const filters: Array<{ label: string; value: HistoryFilter }> = [
  { label: "All", value: "all" },
  { label: "Failed", value: "failed" },
  { label: "Synced", value: "synced" },
  { label: "Date", value: "date" },
];

export default function HistoryScreen() {
  const params = useLocalSearchParams<{ status?: string }>();
  const [records, setRecords] = useState<AttendanceRecord[]>([]);
  const [query, setQuery] = useState("");
  const [dateQuery, setDateQuery] = useState("");
  const [filter, setFilter] = useState<HistoryFilter>(
    params.status === "failed" ? "failed" : "all",
  );
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (params.status === "failed") setFilter("failed");
  }, [params.status]);

  useFocusEffect(
    useCallback(() => {
      let active = true;
      setLoading(true);
      setError(null);
      getAuthData()
        .then(async (auth) => {
          if (!auth?.user?.id) return;
          const history = await getAttendanceHistory(auth.user.id);
          if (active) setRecords(history);
        })
        .catch((cause: unknown) => {
          const message = cause instanceof Error ? cause.message : String(cause);
          if (active) setError(`Unable to load attendance history: ${message}`);
        })
        .finally(() => {
          if (active) setLoading(false);
        });
      return () => {
        active = false;
      };
    }, []),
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
    const dateText = dateQuery.trim();
    return [...map.values()].filter((item) => {
      const matchesSearch =
        !text ||
        `${item.subjectCode} ${item.subjectName} ${item.date}`
          .toLowerCase()
          .includes(text);
      const matchesFilter =
        filter === "all" ||
        (filter === "failed" && item.syncStates.has("failed")) ||
        (filter === "synced" &&
          item.syncStates.size > 0 &&
          [...item.syncStates].every((status) => status === "synced")) ||
        (filter === "date" && Boolean(dateText) && item.date.includes(dateText));
      return matchesSearch && matchesFilter;
    });
  }, [records, query, dateQuery, filter]);

  return (
    <MobileShell title="Attendance history" subtitle="Review your recorded classes">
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
        {filters.map((item) => (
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
      </View>
      {filter === "date" ? (
        <TextInput
          mode="outlined"
          dense
          value={dateQuery}
          onChangeText={setDateQuery}
          placeholder="Filter by date (YYYY-MM-DD)"
          left={<TextInput.Icon icon="calendar-search" color={colors.muted} />}
          style={styles.dateInput}
          outlineColor={colors.line}
          activeOutlineColor={colors.teal}
          accessibilityLabel="Filter by attendance date"
        />
      ) : null}
      {loading ? (
        <ActivityIndicator color={colors.teal} />
      ) : error ? (
        <Text style={styles.error}>{error}</Text>
      ) : grouped.length === 0 ? (
        <Card style={styles.empty}>
          <Card.Content>
            <Text style={styles.emptyTitle}>No attendance records found.</Text>
            <Text style={styles.caption}>
              {filter === "date" && !dateQuery.trim()
                ? "Enter a date to filter your saved attendance."
                : "Try another search or filter. Saved attendance appears here."}
            </Text>
          </Card.Content>
        </Card>
      ) : (
        <FlatList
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
                    <StatusCount icon="check-circle-outline" label="Present" count={item.present} color={colors.green} />
                    <StatusCount icon="clock-outline" label="Late" count={item.late} color={colors.amber} />
                    <StatusCount icon="close-circle-outline" label="Absent" count={item.absent} color={colors.red} />
                    <StatusCount icon="information-outline" label="Excused" count={item.excused} color={colors.teal} />
                  </View>
                </Card.Content>
              </Card>
            );
          }}
        />
      )}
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
      <Text style={[styles.statusText, { color }]}>{label} {count}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  search: { backgroundColor: colors.white, marginBottom: 8 },
  filters: { flexDirection: "row", flexWrap: "wrap", gap: 7, marginBottom: 8 },
  filterChip: { backgroundColor: colors.white, borderColor: colors.line },
  filterChipSelected: { backgroundColor: colors.tealSoft, borderColor: colors.teal },
  filterText: { color: colors.muted, fontWeight: "600" },
  filterTextSelected: { color: colors.teal, fontWeight: "800" },
  dateInput: { backgroundColor: colors.white, marginBottom: 12 },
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
});
