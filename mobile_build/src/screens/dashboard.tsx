import { useCallback, useEffect, useState } from "react";
import { RefreshControl, ScrollView, StyleSheet, View } from "react-native";
import { ActivityIndicator, Button, Card, Icon, Text } from "react-native-paper";
import { useRouter } from "expo-router";
import { getAuthData, type AuthData } from "../lib/storage";
import {
  getTodayOfferings,
  getCachedOfferingRosterStudentCount,
  getOfferingRosterCacheInfo,
  getTotalStudentsForFaculty,
  type OfferingRecord,
} from "../lib/db";
import { refreshFacultyCache } from "../lib/refresh-faculty-cache";
import { colors, MobileShell, SectionLabel } from "../components/MobileShell";
import { useSyncStore } from "../lib/sync-store";
import { useToastStore } from "../lib/toast-store";

function studentLabel(count: number): string {
  return `${count} ${count === 1 ? "student" : "students"}`;
}

function visibleDetail(value?: string | null): boolean {
  return Boolean(value?.trim() && !/^(tba|to be announced|n\/a)$/i.test(value.trim()));
}

type DashboardOffering = OfferingRecord & { rosterLoaded: boolean };

export default function DashboardScreen() {
  const router = useRouter();
  const [profile, setProfile] = useState<AuthData["user"] | null>(null);
  const [offerings, setOfferings] = useState<DashboardOffering[]>([]);
  const [studentCount, setStudentCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const sync = useSyncStore();
  const showToast = useToastStore((state) => state.showToast);

  const loadCachedDashboard = useCallback(async () => {
    const auth = await getAuthData();
    setProfile(auth?.user ?? null);
    if (!auth?.user?.id) return;
    const [cachedOfferings, cachedStudentCount] = await Promise.all([
      getTodayOfferings(auth.user.id),
      getTotalStudentsForFaculty(auth.user.id),
    ]);
    const offeringsWithVerifiedRosterCounts = await Promise.all(
      cachedOfferings.map(async (offering) => {
        const [cacheInfo, cachedCount] = await Promise.all([
          getOfferingRosterCacheInfo(offering.id),
          getCachedOfferingRosterStudentCount(offering.id),
        ]);
        return {
          ...offering,
          enrolledStudentCount:
            cacheInfo?.studentCount ??
            (cachedCount > 0 ? cachedCount : offering.enrolledStudentCount ?? 0),
          rosterLoaded: cacheInfo !== null,
        };
      }),
    );
    setOfferings(offeringsWithVerifiedRosterCounts);
    setStudentCount(cachedStudentCount);
  }, []);

  useEffect(() => {
    void loadCachedDashboard()
      .catch((error: unknown) => {
        const message = error instanceof Error ? error.message : String(error);
        useSyncStore.setState({ error: `Unable to load saved faculty data: ${message}` });
      })
      .finally(() => setLoading(false));
  }, [loadCachedDashboard]);

  const refreshDashboard = useCallback(async () => {
    setRefreshing(true);
    try {
      const auth = await getAuthData();
      const facultyId = auth?.user?.id;
      if (!facultyId) return;
      if (sync.isConnected) {
        await refreshFacultyCache(facultyId);
      } else {
        showToast("Offline: showing saved subjects and attendance. Nothing was removed.", "info");
      }
      await loadCachedDashboard();
      await sync.refreshPendingCount();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      showToast(`Dashboard refresh did not complete: ${message}`, "error");
    } finally {
      setRefreshing(false);
    }
  }, [loadCachedDashboard, showToast, sync]);

  const pendingOnly = Math.max(sync.pendingCount - sync.syncingCount, 0);

  const retrySync = async () => {
    try {
      const outcome = await sync.retryFailedAttendance();
      if (outcome === "synced") {
        showToast("Retryable attendance records synchronized successfully.", "success");
      } else if (outcome === "offline") {
        showToast("Reconnect to the internet before retrying attendance sync.", "info");
      } else if (outcome === "nothing-to-sync") {
        showToast("There are no retryable attendance records.", "info");
      } else if (outcome === "already-syncing") {
        showToast("Attendance synchronization is already in progress.", "info");
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      showToast(`Unable to retry attendance synchronization: ${message}`, "error");
    }
  };

  return (
    <MobileShell
      title="Dashboard"
      subtitle={`Good morning, ${profile?.firstName ?? "Faculty"}`}
    >
      <ScrollView
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => void refreshDashboard()}
            tintColor={colors.teal}
            colors={[colors.teal]}
          />
        }
        contentContainerStyle={styles.content}
      >
        <View style={styles.welcome}>
          <Text style={styles.welcomeTitle}>Student Attendance</Text>
          <Text style={styles.caption}>
            Keep attendance accurate, even when you are offline.
          </Text>
        </View>
        <View style={styles.stats}>
          <Stat label="Assigned subjects" value={offerings.length} />
          <Stat label="Students" value={studentCount} />
        </View>
        <Card style={styles.syncCard}>
          <Card.Content>
            <View style={styles.syncRow}>
              <View style={styles.flex}>
                <Text style={styles.cardTitle}>
                  {sync.isConnected ? "Internet available" : "Offline mode active"}
                </Text>
                <Text style={styles.caption}>
                  {sync.isConnected
                    ? "Attendance syncs after the backend confirms storage."
                    : "Attendance stays saved locally until internet returns."}
                </Text>
              </View>
              <Text
                style={[
                  styles.syncStatus,
                  { color: sync.isConnected ? colors.green : colors.amber },
                ]}
              >
                {sync.isConnected ? "ONLINE" : "OFFLINE"}
              </Text>
            </View>
            <View style={styles.syncCounts}>
              <SyncCount label="Pending" value={pendingOnly} />
              <SyncCount label="Syncing" value={sync.syncingCount} />
              <PressableCount
                label="Failed"
                value={sync.failedCount}
                onPress={() =>
                  router.push({ pathname: "/history", params: { status: "failed" } })
                }
              />
              <SyncCount label="Synced" value={sync.syncedCount} />
            </View>
            {sync.lastSyncAt ? (
              <Text style={styles.caption}>
                Last successful sync: {new Date(sync.lastSyncAt).toLocaleString()}
              </Text>
            ) : (
              <Text style={styles.caption}>No successful sync recorded yet.</Text>
            )}
            {sync.progress ? (
              <Text style={styles.progress}>
                Synchronizing {sync.progress.completed} of {sync.progress.total} records...
              </Text>
            ) : null}
            {sync.error ? <Text style={styles.error}>{sync.error}</Text> : null}
            {sync.pendingCount > 0 || sync.retryableFailedCount > 0 ? (
              <Button
                mode="contained"
                compact
                buttonColor={colors.teal}
                onPress={() => void retrySync()}
                loading={sync.isSyncing || sync.isRetrying}
                disabled={sync.isSyncing || sync.isRetrying || !sync.isConnected}
                style={styles.retry}
              >
                Retry Sync
              </Button>
            ) : null}
          </Card.Content>
        </Card>
        <SectionLabel>Today’s classes</SectionLabel>
        {loading ? (
          <ActivityIndicator color={colors.teal} />
        ) : offerings.length === 0 ? (
          <Card style={styles.empty}>
            <Card.Content>
              <Text style={styles.cardTitle}>No classes scheduled today.</Text>
              <Text style={styles.caption}>
                Your assigned subjects are still available from Subjects.
              </Text>
            </Card.Content>
          </Card>
        ) : (
          <View style={styles.list}>
            {offerings.map((item) => {
              const details = [item.sectionName, item.schedule, item.room].filter(visibleDetail);
              const enrolledCount = item.enrolledStudentCount ?? 0;
              const hasStudents = enrolledCount > 0;
              const hasVerifiedEmptyRoster = item.rosterLoaded && !hasStudents;
              return (
                <Card key={item.id} style={styles.classCard}>
                  <Card.Content>
                    <View style={styles.row}>
                      <View style={styles.code}>
                        <Text style={styles.codeText}>{item.subjectCode}</Text>
                      </View>
                      <View style={styles.flex}>
                        <Text style={styles.subject}>{item.subjectTitle}</Text>
                        {details.length ? (
                          <Text style={styles.caption}>{details.join(" · ")}</Text>
                        ) : null}
                      </View>
                    </View>
                    {hasVerifiedEmptyRoster ? (
                      <Text style={styles.emptyRoster}>
                        No students enrolled in this section yet.
                      </Text>
                    ) : (
                      <View style={styles.details}>
                        <Text style={styles.caption}>
                          {hasStudents ? studentLabel(enrolledCount) : "Roster not loaded on this device."}
                        </Text>
                      </View>
                    )}
                    {hasStudents ? (
                      <Button
                        mode="contained"
                        buttonColor={colors.teal}
                        onPress={() => router.push(`/attendance/${item.id}`)}
                        accessibilityLabel={`Take attendance for ${item.subjectCode}`}
                      >
                        Take attendance
                      </Button>
                    ) : !item.rosterLoaded ? (
                      <Button
                        mode="outlined"
                        textColor={colors.teal}
                        onPress={() => router.push(`/attendance/${item.id}`)}
                        accessibilityLabel={`Open roster for ${item.subjectCode}`}
                      >
                        Open roster
                      </Button>
                    ) : null}
                  </Card.Content>
                </Card>
              );
            })}
          </View>
        )}
      </ScrollView>
    </MobileShell>
  );
}

function SyncCount({
  label,
  value,
}: {
  label: string;
  value: number;
}) {
  return (
    <View style={styles.syncCount}>
      <Text style={styles.syncNumber}>{value}</Text>
      <Text style={styles.caption}>{label}</Text>
    </View>
  );
}

function PressableCount({
  label,
  value,
  onPress,
}: {
  label: string;
  value: number;
  onPress: () => void;
}) {
  return (
    <Button
      mode="text"
      compact
      textColor={colors.red}
      icon={({ size, color }) => <Icon source="alert-circle-outline" size={size} color={color} />}
      onPress={onPress}
      accessibilityLabel={`${value} failed attendance records. View failed records.`}
      style={styles.failedCount}
    >
      {label} {value}
    </Button>
  );
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <Card style={styles.stat}>
      <Card.Content>
        <Text style={styles.statValue}>{value}</Text>
        <Text style={styles.statLabel}>{label}</Text>
      </Card.Content>
    </Card>
  );
}

const styles = StyleSheet.create({
  content: { paddingBottom: 18 },
  welcome: { marginBottom: 16 },
  welcomeTitle: { color: colors.ink, fontWeight: "800", fontSize: 20, marginBottom: 4 },
  caption: { color: colors.muted, fontSize: 13 },
  stats: { flexDirection: "row", gap: 8, marginBottom: 14 },
  stat: { flex: 1, borderRadius: 13, backgroundColor: colors.white },
  statValue: { color: colors.teal, fontSize: 22, fontWeight: "800" },
  statLabel: { color: colors.muted, fontSize: 12, marginTop: 4 },
  syncCard: { borderRadius: 14, backgroundColor: colors.white, marginBottom: 20 },
  syncRow: { flexDirection: "row", alignItems: "center" },
  syncCounts: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginVertical: 8 },
  syncCount: { minWidth: 52, alignItems: "center" },
  syncNumber: { color: colors.ink, fontWeight: "800", fontSize: 15 },
  failedCount: { marginHorizontal: 0 },
  flex: { flex: 1 },
  cardTitle: { color: colors.ink, fontWeight: "800", fontSize: 15 },
  syncStatus: { fontSize: 10, fontWeight: "800" },
  progress: { color: colors.teal, fontSize: 12, marginTop: 6 },
  error: { color: colors.red, fontSize: 12, marginTop: 6 },
  retry: { marginTop: 8, alignSelf: "flex-start" },
  row: { flexDirection: "row", alignItems: "center", gap: 12 },
  code: { backgroundColor: colors.tealSoft, borderRadius: 10, padding: 9 },
  codeText: { color: colors.teal, fontWeight: "800", fontSize: 12 },
  subject: { color: colors.ink, fontWeight: "800", fontSize: 15 },
  details: { flexDirection: "row", justifyContent: "space-between", marginVertical: 14 },
  list: { gap: 12, paddingBottom: 20 },
  classCard: { borderRadius: 14, backgroundColor: colors.white },
  empty: { borderRadius: 14, backgroundColor: colors.white },
  emptyRoster: {
    color: colors.ink,
    fontSize: 14,
    fontWeight: "600",
    textAlign: "center",
    paddingVertical: 16,
  },
});
