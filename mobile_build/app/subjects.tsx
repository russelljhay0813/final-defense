import { useEffect, useState } from "react";
import { FlatList, Pressable, StyleSheet, View } from "react-native";
import { ActivityIndicator, Card, Icon, Text } from "react-native-paper";
import { useRouter } from "expo-router";
import { getAuthData } from "../src/lib/storage";
import { getFacultyOfferings, type OfferingRecord } from "../src/lib/db";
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
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    getAuthData()
      .then(async (auth) => {
        if (!auth?.user?.id) return;
        const cachedOfferings = await getFacultyOfferings(auth.user.id);
        if (active) setOfferings(cachedOfferings);
      })
      .catch((error: unknown) => {
        const message = error instanceof Error ? error.message : String(error);
        if (active) setLoadError(`Unable to load saved subjects: ${message}`);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  return (
    <MobileShell title="Assigned subjects" subtitle="Your faculty teaching load">
      <View style={styles.header}>
        <SectionLabel>
          {offerings.length} assigned {offerings.length === 1 ? "subject" : "subjects"}
        </SectionLabel>
        <Text style={styles.caption}>Select a class to open its student roster.</Text>
      </View>
      {loading ? (
        <ActivityIndicator color={colors.teal} />
      ) : loadError ? (
        <Text style={styles.error}>{loadError}</Text>
      ) : offerings.length === 0 ? (
        <Card style={styles.empty}>
          <Card.Content>
            <Text style={styles.emptyTitle}>No assigned subjects found.</Text>
            <Text style={styles.caption}>Your current teaching assignments will appear here.</Text>
          </Card.Content>
        </Card>
      ) : (
        <FlatList
          data={offerings}
          keyExtractor={(item) => item.id}
          contentContainerStyle={styles.list}
          renderItem={({ item }) => {
            const details = [item.schedule, item.room].filter(visibleDetail);
            return (
              <Card style={styles.card}>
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
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Open roster for ${item.subjectCode}, ${item.subjectTitle}`}
                    onPress={() => router.push(`/attendance/${item.id}`)}
                    style={styles.openButton}
                  >
                    <Text style={styles.openButtonText}>Open roster</Text>
                    <Icon source="chevron-right" size={22} color={colors.teal} />
                  </Pressable>
                </Card.Content>
              </Card>
            );
          }}
        />
      )}
    </MobileShell>
  );
}

const styles = StyleSheet.create({
  header: { marginBottom: 8 },
  caption: { color: colors.muted, fontSize: 13 },
  list: { paddingBottom: 20, gap: 12 },
  card: { borderRadius: 14, backgroundColor: colors.white },
  empty: { borderRadius: 14, backgroundColor: colors.white },
  emptyTitle: { color: colors.ink, fontWeight: "700", marginBottom: 5 },
  error: { color: colors.red, fontSize: 13 },
  row: { flexDirection: "row", alignItems: "center", gap: 12, marginBottom: 8 },
  code: { backgroundColor: colors.tealSoft, borderRadius: 10, padding: 9 },
  codeText: { color: colors.teal, fontWeight: "800", fontSize: 12 },
  flex: { flex: 1 },
  subject: { color: colors.ink, fontWeight: "800", fontSize: 16 },
  meta: { color: colors.muted, marginTop: 3, fontSize: 12 },
  detail: { color: colors.muted, marginTop: 5, fontSize: 13 },
  openButton: {
    borderWidth: 1,
    borderColor: colors.teal,
    borderRadius: 9,
    minHeight: 48,
    paddingHorizontal: 14,
    marginTop: 14,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  openButtonText: { color: colors.teal, fontWeight: "700", fontSize: 14 },
});
