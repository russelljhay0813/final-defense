import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import {
  canAcknowledgeAttendanceSync,
  CLAIM_ATTENDANCE_SQL,
  canRetryAttendanceRequest,
  canRetryAttendanceSync,
  GET_PENDING_ATTENDANCE_SQL,
  GET_SYNCING_ATTENDANCE_RETRY_COUNT_SQL,
  isPermanentAttendanceSyncError,
  MARK_ATTENDANCE_FAILED_SQL,
  MARK_ATTENDANCE_SYNCED_SQL,
  MARK_EDITED_ATTENDANCE_SERVER_VERSION_SQL,
} from "./attendance-sync-policy.ts";

function createQueueFixture() {
  const db = new DatabaseSync(":memory:");
  db.exec(`CREATE TABLE attendance (
    id TEXT PRIMARY KEY,
    syncStatus TEXT NOT NULL,
    retryable INTEGER NOT NULL DEFAULT 1,
    nextRetryAt INTEGER,
    updatedAt INTEGER NOT NULL,
    lastAttemptAt INTEGER,
    lastSyncAt INTEGER,
    lastError TEXT,
    retryCount INTEGER NOT NULL DEFAULT 0,
    serverId TEXT,
    serverUpdatedAt INTEGER
  )`);
  return db;
}

function insertRecord(db, id, syncStatus, retryable, nextRetryAt, updatedAt) {
  db.prepare(
    `INSERT INTO attendance (id, syncStatus, retryable, nextRetryAt, updatedAt)
     VALUES (?, ?, ?, ?, ?)`,
  ).run(id, syncStatus, retryable, nextRetryAt, updatedAt);
}

function pendingIds(db, now) {
  return db.prepare(GET_PENDING_ATTENDANCE_SQL).all(now).map((record) => record.id);
}

test("pending selection retries eligible failures and excludes permanent, delayed, and synced rows", () => {
  const db = createQueueFixture();
  insertRecord(db, "pending", "pending", 1, null, 1);
  insertRecord(db, "retryable", "failed", 1, 50, 2);
  insertRecord(db, "delayed", "failed", 1, 150, 3);
  insertRecord(db, "permanent", "failed", 0, null, 4);
  insertRecord(db, "synced", "synced", 1, null, 5);

  assert.deepEqual(pendingIds(db, 100), ["pending", "retryable"]);
  assert.equal(canRetryAttendanceSync("failed", 1, 50, 100), true);
  assert.equal(canRetryAttendanceSync("failed", 1, 150, 100), false);
  assert.equal(canRetryAttendanceSync("failed", 0, null, 100), false);
  assert.equal(canRetryAttendanceSync("synced", 1, null, 100), false);

  const claim = db.prepare(CLAIM_ATTENDANCE_SQL);
  assert.equal(claim.run(101, "pending", 1).changes, 1);
  assert.equal(claim.run(102, "pending", 1).changes, 0);

  const acknowledge = db.prepare(MARK_ATTENDANCE_SYNCED_SQL);
  assert.equal(
    acknowledge.run("server-id", 110, 110, "pending", 1).changes,
    1,
  );
  assert.deepEqual(pendingIds(db, 100), ["retryable"]);
  assert.equal(
    db.prepare("SELECT syncStatus FROM attendance WHERE id = 'pending'").get().syncStatus,
    "synced",
  );
  db.close();
});

test("a stale sync response updates the server version but keeps a newer local edit retryable", () => {
  const db = createQueueFixture();
  insertRecord(db, "edited", "syncing", 1, null, 10);
  db.prepare(
    "UPDATE attendance SET syncStatus = 'pending', updatedAt = 11 WHERE id = 'edited'",
  ).run();

  const staleAcknowledgement = db.prepare(MARK_ATTENDANCE_SYNCED_SQL).run(
    "server-id",
    12,
    12,
    "edited",
    10,
  );
  assert.equal(staleAcknowledgement.changes, 0);
  db.prepare(MARK_EDITED_ATTENDANCE_SERVER_VERSION_SQL).run("server-id", 12, "edited", 10);

  const current = db.prepare("SELECT * FROM attendance WHERE id = 'edited'").get();
  assert.equal(current.syncStatus, "pending");
  assert.equal(current.updatedAt, 11);
  assert.equal(current.serverUpdatedAt, 12);
  assert.deepEqual(pendingIds(db, 20), ["edited"]);
  assert.equal(canAcknowledgeAttendanceSync("syncing", 10, 10), true);
  assert.equal(canAcknowledgeAttendanceSync("pending", 11, 10), false);
  db.close();
});

test("failed requests remain retryable and authorization/enrollment failures stay permanent", () => {
  const db = createQueueFixture();
  insertRecord(db, "network", "syncing", 1, null, 20);
  const retryCount = db
    .prepare(GET_SYNCING_ATTENDANCE_RETRY_COUNT_SQL)
    .get("network", 20).retryCount;
  assert.equal(retryCount, 0);
  db.prepare(MARK_ATTENDANCE_FAILED_SQL).run(
    retryCount + 1,
    90,
    "Temporary service failure",
    1,
    "network",
    20,
  );
  assert.deepEqual(pendingIds(db, 100), ["network"]);
  assert.equal(isPermanentAttendanceSyncError("Student is not enrolled in this offering"), true);
  assert.equal(isPermanentAttendanceSyncError("Forbidden"), true);
  assert.equal(canRetryAttendanceRequest(503), true);
  assert.equal(canRetryAttendanceRequest(401), false);
  db.close();
});
