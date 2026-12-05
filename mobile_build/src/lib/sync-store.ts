import { AppState } from "react-native";
import NetInfo, { NetInfoState } from "@react-native-community/netinfo";
import { create } from "zustand";
import {
  getAttendanceSyncSummary,
  getNextAttendanceRetryAt,
  getPendingAttendance,
  markAttendanceFailed,
  markAttendanceSynced,
  markAttendanceSyncing,
  retryFailedAttendance as requeueFailedAttendance,
} from "./db";
import { ApiError, saveAttendanceBulk } from "./api";
import {
  canRetryAttendanceRequest as canRetryRequest,
  isPermanentAttendanceSyncError as isPermanentRecordError,
} from "./attendance-sync-policy";
import { useToastStore } from "./toast-store";
import { deleteAuthData, getAuthData, isJwtExpired } from "./storage";
import { refreshFacultyCache } from "./refresh-faculty-cache";

type SyncOutcome = "synced" | "offline" | "failed" | "nothing-to-sync" | "already-syncing";

interface SyncState {
  isConnected: boolean;
  pendingCount: number;
  syncingCount: number;
  syncedCount: number;
  failedCount: number;
  retryableFailedCount: number;
  lastSyncAt: number | null;
  isSyncing: boolean;
  isRetrying: boolean;
  progress: { completed: number; total: number } | null;
  error: string | null;
  init: () => () => void;
  refreshPendingCount: () => Promise<void>;
  syncPendingAttendance: () => Promise<SyncOutcome>;
  retryFailedAttendance: () => Promise<SyncOutcome>;
}

function isConnectedToInternet(state: NetInfoState): boolean {
  return state.isConnected === true && state.isInternetReachable !== false;
}

function userFacingSyncError(status: number | undefined, message?: string): string {
  if (status === 401) return "Authentication expired. Sign in again to synchronize saved attendance.";
  if (status === 403 || /forbidden|not authorized/i.test(message ?? "")) {
    return "You are not authorized to synchronize this attendance. Contact an administrator.";
  }
  if (/not enrolled/i.test(message ?? "")) {
    return "This student no longer has an active enrollment in this offering. Review the roster.";
  }
  if (status === 409 || /conflict/i.test(message ?? "")) {
    return "Attendance changed elsewhere. Review the saved status before trying again.";
  }
  if (status !== undefined && status >= 400 && status < 500) {
    return "Some attendance records were not accepted. Review the student roster and attendance details.";
  }
  return "The attendance service is temporarily unavailable. Saved records will remain on this device and can be retried.";
}

let retryTimeout: ReturnType<typeof setTimeout> | null = null;
let retryInFlight: Promise<SyncOutcome> | null = null;

function clearRetryTimeout() {
  if (retryTimeout) clearTimeout(retryTimeout);
  retryTimeout = null;
}

async function scheduleEligibleRetry(get: () => SyncState): Promise<void> {
  clearRetryTimeout();
  const retryAt = await getNextAttendanceRetryAt();
  if (retryAt == null) return;
  retryTimeout = setTimeout(() => {
    retryTimeout = null;
    if (get().isConnected) void get().syncPendingAttendance();
  }, Math.max(0, retryAt - Date.now()));
}

export const useSyncStore = create<SyncState>((set, get) => ({
  isConnected: false,
  pendingCount: 0,
  syncingCount: 0,
  syncedCount: 0,
  failedCount: 0,
  retryableFailedCount: 0,
  lastSyncAt: null,
  isSyncing: false,
  isRetrying: false,
  progress: null,
  error: null,

  init: () => {
    let active = true;
    const handleNetworkState = async (state: NetInfoState, forceRosterRefresh = false) => {
      const connected = isConnectedToInternet(state);
      const wasConnected = get().isConnected;
      set({ isConnected: connected });
      await get().refreshPendingCount();
      if (connected && active) {
        await get().syncPendingAttendance();
        if (!forceRosterRefresh && wasConnected) return;
        try {
          const auth = await getAuthData();
          if (!auth || auth.user.role !== "faculty" || isJwtExpired(auth.token)) return;
          await refreshFacultyCache(auth.user.id);
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          const refreshError = `Unable to refresh assigned subjects: ${message}`;
          set({ error: refreshError });
          useToastStore.getState().showToast(refreshError, "error");
        }
      }
    };

    void NetInfo.fetch()
      .then(handleNetworkState)
      .catch((error: unknown) => {
        const message = error instanceof Error ? error.message : String(error);
        set({ error: `Unable to check network connectivity: ${message}` });
      });

    const unsubscribeNetInfo = NetInfo.addEventListener((state) => {
      void handleNetworkState(state).catch((error: unknown) => {
        const message = error instanceof Error ? error.message : String(error);
        set({ error: `Unable to process network change: ${message}` });
      });
    });

    const appStateSubscription = AppState.addEventListener("change", (state) => {
      if (state !== "active") return;
      void NetInfo.fetch()
        .then((networkState) => handleNetworkState(networkState, true))
        .catch((error: unknown) => {
          const message = error instanceof Error ? error.message : String(error);
          set({ error: `Unable to refresh connectivity: ${message}` });
        });
    });

    void get()
      .refreshPendingCount()
      .catch((error: unknown) => {
        const message = error instanceof Error ? error.message : String(error);
        set({ error: `Unable to read local attendance status: ${message}` });
      });
    return () => {
      active = false;
      clearRetryTimeout();
      unsubscribeNetInfo();
      appStateSubscription.remove();
    };
  },

  refreshPendingCount: async () => {
    const summary = await getAttendanceSyncSummary();
    set({
      pendingCount: summary.pendingCount + summary.syncingCount,
      syncingCount: summary.syncingCount,
      syncedCount: summary.syncedCount,
      failedCount: summary.failedCount,
      retryableFailedCount: summary.retryableFailedCount,
      lastSyncAt: summary.lastSyncAt,
    });
  },

  syncPendingAttendance: async () => {
    if (get().isSyncing) {
      return "already-syncing";
    }
    if (!get().isConnected) return "offline";

    clearRetryTimeout();
    set({ isSyncing: true, error: null });
    let records: Awaited<ReturnType<typeof getPendingAttendance>> = [];
    try {
      records = await getPendingAttendance();
      if (!records.length) return "nothing-to-sync";

      const claimedIds = new Set(
        await markAttendanceSyncing(
          records.map((record) => ({ id: String(record.id), updatedAt: record.updatedAt })),
        ),
      );
      records = records.filter((record) => claimedIds.has(String(record.id)));
      if (!records.length) return "nothing-to-sync";
      set({ progress: { completed: 0, total: records.length } });

      const results = await saveAttendanceBulk(
        records.map((record) => ({
          localId: String(record.id),
          studentId: record.studentId,
          subjectOfferingId: record.offeringId,
          date: record.date,
          status: record.status as "present" | "absent" | "late" | "excused",
          time: record.time,
          baseUpdatedAt: record.serverUpdatedAt ?? null,
        })),
      );
      const resultsById = new Map(
        results
          .filter((result) => result.localId)
          .map((result) => [String(result.localId), result]),
      );
      let failed = 0;

      for (const [index, record] of records.entries()) {
        const localId = String(record.id);
        const result = resultsById.get(localId);
        if (
          result &&
          (result.status === "created" || result.status === "updated") &&
          result.id &&
          typeof result.serverUpdatedAt === "number" &&
          Number.isFinite(result.serverUpdatedAt)
        ) {
          await markAttendanceSynced(
            localId,
            result.id,
            record.updatedAt,
            result.serverUpdatedAt,
          );
        } else {
          failed += 1;
          const message =
            result?.error ??
            "The server did not confirm this attendance record with a synchronization version.";
          await markAttendanceFailed(
            localId,
            userFacingSyncError(result?.code === "ATTENDANCE_CONFLICT" ? 409 : undefined, message),
            result ? !isPermanentRecordError(message) : true,
            record.updatedAt,
          );
        }
        set({ progress: { completed: index + 1, total: records.length } });
      }

      await get().refreshPendingCount();
      if (failed) {
        const message = `${failed} attendance record${failed === 1 ? "" : "s"} could not be synchronized.`;
        set({ error: message });
        useToastStore.getState().showToast(message, "error");
        return "failed";
      }
      return "synced";
    } catch (error) {
      const status = error instanceof ApiError ? error.status : undefined;
      if (status === 401) {
        void deleteAuthData();
      }
      const message = userFacingSyncError(
        status,
        error instanceof Error ? error.message : String(error),
      );
      const retryable = canRetryRequest(status);
      for (const record of records) {
        await markAttendanceFailed(
          String(record.id),
          message,
          retryable,
          record.updatedAt,
        );
      }
      set({ error: message });
      useToastStore.getState().showToast(`Sync failed: ${message}`, "error");
      return "failed";
    } finally {
      set({ isSyncing: false, progress: null });
      try {
        await get().refreshPendingCount();
        await scheduleEligibleRetry(get);
        const remaining = await getPendingAttendance();
        if (remaining.length > 0 && get().isConnected) {
          void get().syncPendingAttendance();
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        set({ error: `Unable to refresh local attendance status: ${message}` });
      }
    }
  },

  retryFailedAttendance: async () => {
    if (get().isSyncing) return "already-syncing";
    if (retryInFlight) return retryInFlight;
    set({ isRetrying: true });
    const retryPromise = (async () => {
      await requeueFailedAttendance();
      await get().refreshPendingCount();
      return get().syncPendingAttendance();
    })();
    retryInFlight = retryPromise;
    try {
      return await retryPromise;
    } finally {
      set({ isRetrying: false });
      if (retryInFlight === retryPromise) retryInFlight = null;
    }
  },
}));
