export const GET_PENDING_ATTENDANCE_SQL = `SELECT * FROM attendance
  WHERE syncStatus = 'pending'
     OR (syncStatus = 'failed' AND retryable = 1 AND (nextRetryAt IS NULL OR nextRetryAt <= ?))
  ORDER BY updatedAt ASC`;

export const CLAIM_ATTENDANCE_SQL = `UPDATE attendance
  SET syncStatus = 'syncing', lastAttemptAt = ?
  WHERE id = ? AND updatedAt = ? AND syncStatus IN ('pending', 'failed')`;

export const MARK_ATTENDANCE_SYNCED_SQL = `UPDATE attendance
  SET serverId = ?, serverUpdatedAt = ?, syncStatus = 'synced', lastSyncAt = ?,
      lastError = NULL, retryCount = 0, nextRetryAt = NULL, retryable = 1
  WHERE id = ? AND updatedAt = ? AND syncStatus = 'syncing'`;

export const MARK_EDITED_ATTENDANCE_SERVER_VERSION_SQL = `UPDATE attendance
  SET serverId = ?, serverUpdatedAt = ?
  WHERE id = ? AND updatedAt != ? AND syncStatus = 'pending'`;

export const GET_SYNCING_ATTENDANCE_RETRY_COUNT_SQL = `SELECT retryCount FROM attendance
  WHERE id = ? AND updatedAt = ? AND syncStatus = 'syncing'`;

export const MARK_ATTENDANCE_FAILED_SQL = `UPDATE attendance
  SET syncStatus = 'failed', retryCount = ?, nextRetryAt = ?, lastError = ?, retryable = ?
  WHERE id = ? AND updatedAt = ? AND syncStatus = 'syncing'`;

export function canClaimAttendanceSync(
  status: string,
  currentUpdatedAt: number,
  expectedUpdatedAt: number,
): boolean {
  return (
    currentUpdatedAt === expectedUpdatedAt &&
    (status === "pending" || status === "failed")
  );
}

export function canRetryAttendanceSync(
  status: string,
  retryable: boolean | number,
  nextRetryAt: number | null | undefined,
  now: number,
): boolean {
  return (
    status === "pending" ||
    (status === "failed" &&
      retryable !== false &&
      retryable !== 0 &&
      (nextRetryAt == null || nextRetryAt <= now))
  );
}

export function canAcknowledgeAttendanceSync(
  status: string,
  currentUpdatedAt: number,
  expectedUpdatedAt: number,
): boolean {
  return status === "syncing" && currentUpdatedAt === expectedUpdatedAt;
}

export function isPermanentAttendanceSyncError(message: string): boolean {
  return /conflict|invalid|missing|required|forbidden|not authorized|not enrolled|not found|unauthorized/i.test(
    message,
  );
}

export function canRetryAttendanceRequest(status: number | undefined): boolean {
  return (
    status === undefined ||
    status === 408 ||
    status === 425 ||
    status === 429 ||
    status >= 500
  );
}
