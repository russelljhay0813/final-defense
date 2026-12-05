import { useCallback, useEffect, useState } from "react";
import { RefreshControl, ScrollView, StyleSheet, View } from "react-native";
import { ActivityIndicator, Button, Card, Icon, Text } from "react-native-paper";
import { useRouter } from "expo-router";
import { getAuthData } from "../src/lib/storage";
import {
  getFacultyOfferings,
  getOfferingRosterCacheInfo,
  type OfferingRecord,
} from "../src/lib/db";
import {
  refreshFacultyCache,
  refreshOfferingRoster,
} from "../src/lib/refresh-faculty-cache";
import { colors, MobileShell, SectionLabel } from "../src/components/MobileShell";

function studentLabel(count: number): string {
  return `${count} ${count === 1 ? "student" : "students"}`;
}

function visibleDetail(value?: string | null): boolean {
  return Boolean(value?.trim() && !/^(tba|to be announced|n\/a)$/i.test(value.trim()));
}

export default function SubjectsScreen() {
  const router = useRouter();
  const [offerings, setOfferings] = useState<OfferingRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshingRosterId, setRefreshingRosterId] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [rosterRefreshedAt, setRosterRefreshedAt] = useState<Record<string, number | null>>({});
  const [rosterErrors, setRosterErrors] = useState<Record<string, string>>({});

  const loadRosterRefreshTimes = useCallback(async (items: OfferingRecord[]) => {
    const entries = await Promise.all(
      items.map(async (item) => {
        const info = await getOfferingRosterCacheInfo(item.id);
        return [item.id, info?.refreshedAt ?? null] as const;
      }),
    );
    setRosterRefreshedAt(Object.fromEntries(entries));
  }, []);

  const loadCachedOfferings = useCallback(async () => {
    try {
      const auth = await getAuthData();
      if (!auth?.user?.id) {
        setLoadError("Sign in again to view assigned subjects.");
        return;
      }
      const cached = await getFacultyOfferings(auth.user.id);
      setOfferings(cached);
      await loadRosterRefreshTimes(cached);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      setLoadError(`Unable to load saved subjects: ${message}`);
    } finally {
      setLoading(false);
    }
  }, [loadRosterRefreshTimes]);

  useEffect(() => {
    void loadCachedOfferings();
  }, [loadCachedOfferings]);

  const refreshSubjects = useCallback(async () => {
    setRefreshing(true);
    setLoadError(null);
    try {
      const auth = await getAuthData();
      if (!auth?.user?.id) {
        throw new Error("Sign in again to refresh assigned subjects.");
      }
      await refreshFacultyCache(auth.user.id);
      const updated = await getFacultyOfferings(auth.user.id);
      setOfferings(updated);
      await loadRosterRefreshTimes(updated);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      setLoadError(`Refresh did not complete. Saved subjects were kept. ${message}`);
    } finally {
      setRefreshing(false);
    }
  }, [loadRosterRefreshTimes]);

  const refreshRoster = async (offeringId: string) => {
    setRefreshingRosterId(offeringId);
    setRosterErrors((previous) => ({ ...previous, [offeringId]: "" }));
    try {
      const studentCount = await refreshOfferingRoster(offeringId);
      setOfferings((previous) =>
        previous.map((item) =>
          item.id === offeringId ? { ...item, enrolledStudentCount: studentCount } : item,
        ),
      );
      const info = await getOfferingRosterCacheInfo(offeringId);
      setRosterRefreshedAt((previous) => ({
        ...previous,
        [offeringId]: info?.refreshedAt ?? null,
      }));
    } catch {
      setRosterErrors((previous) => ({
        ...previous,
        [offeringId]: "Roster refresh failed. The saved roster was kept.",
      }));
    } finally {
      setRefreshingRosterId(null);
    }
  };

  return (
    <MobileShell title="Assigned subjects" subtitle="Your faculty teaching load">
      <ScrollView
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => void refreshSubjects()}
            tintColor={colors.teal}
            colors={[colors.teal]}
          />
        }
        contentContainerStyle={styles.content}
      >
        <View style={styles.header}>
          <SectionLabel>
            {offerings.length} assigned {offerings.length === 1 ? "subject" : "subjects"}
          </SectionLabel>
          <Text style={styles.caption}>Open a subject to view or refresh its saved roster.</Text>
          <Button
            mode="outlined"
            icon="refresh"
            textColor={colors.teal}
            onPress={() => void refreshSubjects()}
            loading={refreshing}
            disabled={refreshing}
            accessibilityLabel="Refresh assigned subjects and rosters"
            style={styles.refreshButton}
          >
            Refresh subjects
          </Button>
        </View>
        {loading ? (
          <ActivityIndicator color={colors.teal} />
        ) : loadError ? (
          <Card style={styles.notice}>
            <Card.Content>
              <Text style={styles.error}>{loadError}</Text>
              <Button
                mode="text"
                textColor={colors.teal}
                onPress={() => void (offerings.length ? refreshSubjects() : loadCachedOfferings())}
                loading={refreshing}
              >
                Retry
              </Button>
            </Card.Content>
          </Card>
        ) : null}
        {!loading && offerings.length === 0 && !loadError ? (
          <Card style={styles.empty}>
            <Card.Content>
              <Text style={styles.emptyTitle}>No assigned subjects found.</Text>
              <Text style={styles.caption}>Your current teaching assignments will appear here.</Text>
              <Button
                mode="outlined"
                icon="refresh"
                textColor={colors.teal}
                onPress={() => void refreshSubjects()}
                loading={refreshing}
                style={styles.emptyRefresh}
              >
                Refresh subjects
              </Button>
            </Card.Content>
          </Card>
        ) : null}
        <View style={styles.list}>
          {offerings.map((item) => {
            const details = [item.schedule, item.room].filter(visibleDetail);
            const refreshedAt = rosterRefreshedAt[item.id];
            return (
              <Card key={item.id} style={styles.card}>
                <Card.Content>
                  <View style={styles.row}>
                    <View style={styles.code}>
                      <Text style={styles.codeText}>{item.subjectCode}</Text>
                    </View>
                    <View style={styles.flex}>
                      <Text style={styles.subject}>{item.subjectTitle}</Text>
                      <Text style={styles.meta}>
                        {item.programName ?? "Program"} · Year {item.yearLevel ?? "-"}
                      </Text>
                    </View>
                  </View>
                  <Text style={styles.detail}>
                    {item.sectionName ?? "Section"}
                    {details.length ? ` · ${details.join(" · ")}` : ""}
                  </Text>
                  <Text style={styles.detail}>
                    {studentLabel(item.enrolledStudentCount ?? 0)}
                  </Text>
                  <Text style={styles.rosterStatus}>
                    {rosterErrors[item.id] ||
                      (refreshedAt != null
                        ? item.enrolledStudentCount === 0
                          ? `Roster checked ${new Date(refreshedAt).toLocaleString()}. No students currently enrolled.`
                          : `Roster checked ${new Date(refreshedAt).toLocaleString()}`
                        : "Roster not yet refreshed on this device.")}
                  </Text>
                  <Button
                    mode="text"
                    icon="refresh"
                    textColor={colors.teal}
                    onPress={() => void refreshRoster(item.id)}
                    loading={refreshingRosterId === item.id}
                    disabled={refreshingRosterId !== null}
                    accessibilityLabel={`Refresh roster for ${item.subjectCode}`}
                    style={styles.rosterRefresh}
                  >
                    Refresh Roster
                  </Button>
                  <Button
                    mode="outlined"
                    textColor={colors.teal}
                    icon={({ size, color }) => (
                      <Icon source="chevron-right" size={size} color={color} />
                    )}
                    contentStyle={styles.openButtonContent}
                    onPress={() => router.push(`/attendance/${item.id}`)}
                    accessibilityLabel={`Open roster for ${item.subjectCode}, ${item.subjectTitle}`}
                    style={styles.openButton}
                  >
                    Open roster
                  </Button>
                </Card.Content>
              </Card>
            );
          })}
        </View>
      </ScrollView>
    </MobileShell>
  );
}

const styles = StyleSheet.create({
  content: { paddingBottom: 20 },
  header: { marginBottom: 12 },
  caption: { color: colors.muted, fontSize: 13 },
  refreshButton: { alignSelf: "flex-start", marginTop: 4 },
  list: { gap: 12 },
  card: { borderRadius: 14, backgroundColor: colors.white },
  empty: { borderRadius: 14, backgroundColor: colors.white },
  notice: { borderRadius: 14, backgroundColor: colors.white, marginBottom: 12 },
  emptyTitle: { color: colors.ink, fontWeight: "700", marginBottom: 5 },
  error: { color: colors.red, fontSize: 13 },
  emptyRefresh: { alignSelf: "flex-start", marginTop: 8 },
  row: { flexDirection: "row", alignItems: "center", gap: 12, marginBottom: 8 },
  code: { backgroundColor: colors.tealSoft, borderRadius: 10, padding: 9 },
  codeText: { color: colors.teal, fontWeight: "800", fontSize: 12 },
  flex: { flex: 1 },
  subject: { color: colors.ink, fontWeight: "800", fontSize: 16 },
  meta: { color: colors.muted, marginTop: 3, fontSize: 12 },
  detail: { color: colors.muted, marginTop: 5, fontSize: 13 },
  rosterStatus: { color: colors.muted, fontSize: 11, marginTop: 7 },
  rosterRefresh: { alignSelf: "flex-start", minHeight: 44, marginLeft: -8 },
  openButton: {
    borderColor: colors.teal,
    borderRadius: 9,
    minHeight: 48,
    marginTop: 14,
  },
  openButtonContent: { minHeight: 46, flexDirection: "row-reverse" },
});
