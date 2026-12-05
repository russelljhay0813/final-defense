// _layout.tsx – Root layout for Expo Router (mobile app)
import { useEffect } from "react";
import { Slot } from "expo-router";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { ActivityIndicator, Provider as PaperProvider, Snackbar } from "react-native-paper";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MaterialCommunityIcons } from "@expo/vector-icons";
import { useFonts } from "expo-font";
import * as SplashScreen from "expo-splash-screen";
import { StyleSheet, Text, View } from "react-native";
import { initDb } from "../src/lib/db";
import { useSyncStore } from "../src/lib/sync-store";
import { useToastStore } from "../src/lib/toast-store";
import { getAuthData, isJwtExpired, deleteAuthData } from "../src/lib/storage";

const queryClient = new QueryClient();
void SplashScreen.preventAutoHideAsync().catch((error: unknown) => {
  console.warn("Unable to keep the launch screen visible while icons load.", error);
});

export default function Layout() {
  const [fontsLoaded, fontError] = useFonts(MaterialCommunityIcons.font);
  const sync = useSyncStore();
  const { visible, message, hideToast } = useToastStore();

  useEffect(() => {
    if (fontsLoaded || fontError) {
      void SplashScreen.hideAsync().catch((error: unknown) => {
        console.warn("Unable to hide the launch screen.", error);
      });
    }
  }, [fontError, fontsLoaded]);

  useEffect(() => {
    let active = true;
    let stopSync: (() => void) | undefined;
    initDb()
      .then(() => {
        const cleanup = sync.init();
        if (active) stopSync = cleanup;
        else cleanup();
        void getAuthData()
          .then(async (auth) => {
            if (!auth?.token || auth.user.role !== "faculty" || isJwtExpired(auth.token)) {
              if (auth) await deleteAuthData();
            }
          })
          .catch((error: unknown) => {
            const message = error instanceof Error ? error.message : String(error);
            useToastStore
              .getState()
              .showToast(`Unable to restore the saved faculty session: ${message}`, "error");
          });
      })
      .catch((error: unknown) => {
        const message = error instanceof Error ? error.message : String(error);
        useToastStore.getState().showToast(`Unable to initialize local attendance storage: ${message}`, "error");
      });
    return () => {
      active = false;
      stopSync?.();
    };
  }, [sync.init]);

  return (
    <SafeAreaProvider>
      {fontsLoaded ? (
        <PaperProvider>
          <QueryClientProvider client={queryClient}>
            <Slot />
            <Snackbar
              visible={visible}
              onDismiss={hideToast}
              duration={3000}
              action={{
                label: "Dismiss",
                onPress: hideToast,
              }}
            >
              {message}
            </Snackbar>
          </QueryClientProvider>
        </PaperProvider>
      ) : fontError ? (
        <View style={styles.fontError}>
          <Text style={styles.fontErrorTitle}>Icons could not be loaded.</Text>
          <Text style={styles.fontErrorMessage}>
            Restart the app to retry loading its interface resources.
          </Text>
        </View>
      ) : (
        <View style={styles.fontLoading}>
          <ActivityIndicator color="#087E8B" />
          <Text style={styles.fontLoadingText}>Loading PIAT Attendance...</Text>
        </View>
      )}
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  fontLoading: { flex: 1, alignItems: "center", justifyContent: "center", gap: 12, backgroundColor: "#F5F8FA" },
  fontLoadingText: { color: "#18324B", fontSize: 14 },
  fontError: { flex: 1, alignItems: "center", justifyContent: "center", padding: 28, backgroundColor: "#F5F8FA" },
  fontErrorTitle: { color: "#18324B", fontSize: 17, fontWeight: "700", textAlign: "center" },
  fontErrorMessage: { color: "#526477", fontSize: 14, marginTop: 8, textAlign: "center" },
});