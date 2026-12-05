import * as SQLite from "expo-sqlite";
import { Platform } from "react-native";
import {
  canAcknowledgeAttendanceSync,
  canClaimAttendanceSync,
  canRetryAttendanceSync,
  CLAIM_ATTENDANCE_SQL,
  GET_PENDING_ATTENDANCE_SQL,
  GET_SYNCING_ATTENDANCE_RETRY_COUNT_SQL,
  MARK_ATTENDANCE_FAILED_SQL,
  MARK_ATTENDANCE_SYNCED_SQL,
  MARK_EDITED_ATTENDANCE_SERVER_VERSION_SQL,
} from "./attendance-sync-policy";

const DB_NAME = "piat_mobile.db";
const isWeb = Platform.OS === "web";
const db: SQLite.SQLiteDatabase = isWeb
  ? (null as unknown as SQLite.SQLiteDatabase)
  : SQLite.openDatabaseSync(DB_NAME);
const webOfferings = new Map<string, OfferingRecord>();
const webStudents = new Map<string, CachedStudent>();
const webOfferingStudents = new Map<string, Set<string>>();
const webOfferingRosterRefreshes = new Map<string, number>();
const webAttendance = new Map<string, AttendanceRecord>();
const webServerAttendance = new Map<string, ServerAttendanceSnapshot>();
const validAttendanceStatuses = new Set(["present", "late", "absent", "excused"]);
let initialization: Promise<void> | null = null;

// ---------------------------------------------------------------------
// Initialization
// ---------------------------------------------------------------------
async function initializeDb() {
  if (isWeb) return;
  await db.execAsync(`PRAGMA foreign_keys = ON;`);

  await db.execAsync(`
    CREATE TABLE IF NOT EXISTS faculty (
      id TEXT PRIMARY KEY,
      email TEXT,
      firstName TEXT,
      lastName TEXT,
      role TEXT,
      program TEXT,
      yearLevel TEXT,
      semester TEXT,
      academicYear TEXT
    );

    CREATE TABLE IF NOT EXISTS offerings (
      id TEXT PRIMARY KEY,
      subjectId TEXT,
      subjectCode TEXT,
      subjectTitle TEXT,
      units INTEGER,
      schedule TEXT,
      room TEXT,
      facultyId TEXT,
      academicYearCode TEXT,
      semesterName TEXT,
      yearLevel TEXT,
      programName TEXT,
      sectionName TEXT,
      enrolledStudentCount INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS students (
      id TEXT PRIMARY KEY,
      studentId TEXT UNIQUE,
      firstName TEXT,
      lastName TEXT,
      program TEXT,
      yearLevel TEXT,
      semester TEXT,
      academicYear TEXT
    );

    CREATE TABLE IF NOT EXISTS offering_students (
      offeringId TEXT NOT NULL,
      studentId TEXT NOT NULL,
      PRIMARY KEY (offeringId, studentId)
    );

    CREATE TABLE IF NOT EXISTS offering_roster_cache (
      offeringId TEXT PRIMARY KEY,
      refreshedAt INTEGER NOT NULL,
      studentCount INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS attendance (
      id TEXT PRIMARY KEY,
      studentId TEXT NOT NULL,
      studentName TEXT NOT NULL,
      offeringId TEXT NOT NULL,
      subjectCode TEXT NOT NULL,
      subjectName TEXT NOT NULL,
      facultyId TEXT NOT NULL,
      date TEXT NOT NULL,
      time TEXT NOT NULL,
      academicYear TEXT NOT NULL,
      semester TEXT NOT NULL,
      status TEXT NOT NULL,
      syncStatus TEXT NOT NULL,
      serverId TEXT,
      retryCount INTEGER NOT NULL DEFAULT 0,
      nextRetryAt INTEGER,
      lastAttemptAt INTEGER,
      lastSyncAt INTEGER,
      lastError TEXT,
      retryable INTEGER NOT NULL DEFAULT 1,
      serverUpdatedAt INTEGER,
      updatedAt INTEGER NOT NULL,
      UNIQUE(studentId, offeringId, date)
    );

    CREATE TABLE IF NOT EXISTS server_attendance (
      studentId TEXT NOT NULL,
      offeringId TEXT NOT NULL,
      date TEXT NOT NULL,
      serverId TEXT NOT NULL,
      status TEXT NOT NULL,
      time TEXT,
      updatedAt INTEGER NOT NULL,
      PRIMARY KEY (studentId, offeringId, date)
    );
  `);

  const attendanceColumns = (await db.getAllAsync(`PRAGMA table_info(attendance)`)) as Array<{ name: string }>;
  const attendanceColumnNames = new Set(attendanceColumns.map((column) => column.name));
  const attendanceMigrations: Array<[string, string]> = [
    ["serverId", "TEXT"],
    ["retryCount", "INTEGER NOT NULL DEFAULT 0"],
    ["nextRetryAt", "INTEGER"],
    ["lastAttemptAt", "INTEGER"],
    ["lastSyncAt", "INTEGER"],
    ["lastError", "TEXT"],
    ["retryable", "INTEGER NOT NULL DEFAULT 1"],
    ["serverUpdatedAt", "INTEGER"],
  ];
  for (const [name, definition] of attendanceMigrations) {
    if (!attendanceColumnNames.has(name)) {
      await db.execAsync(`ALTER TABLE attendance ADD COLUMN ${name} ${definition}`);
    }
  }
  await db.runAsync(
    `UPDATE attendance SET syncStatus = 'pending' WHERE syncStatus = 'syncing'`,
  );

  const offeringColumns = (await db.getAllAsync(`PRAGMA table_info(offerings)`)) as Array<{ name: string }>;
  if (!offeringColumns.some((column) => column.name === "enrolledStudentCount")) {
    await db.execAsync(`ALTER TABLE offerings ADD COLUMN enrolledStudentCount INTEGER NOT NULL DEFAULT 0`);
  }
}

export function initDb(): Promise<void> {
  initialization ??= initializeDb();
  return initialization;
}

// ---------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------
export type AttendanceSyncStatus = "pending" | "syncing" | "synced" | "failed";

export interface OfferingRecord {
  id: string;
  subjectId?: string;
  subjectCode?: string;
  subjectTitle?: string;
  units?: number;
  schedule?: string;
  room?: string;
  facultyId?: string;
  academicYearCode?: string;
  semesterName?: string;
  yearLevel?: string;
  programName?: string;
  sectionName?: string;
  enrolledStudentCount?: number;
}

export interface CachedStudent {
  id: string;
  studentId: string;
  firstName: string;
  lastName: string;
  program: string | null;
  yearLevel: string | null;
  semester: string | null;
  academicYear: string | null;
}

export interface AttendanceRecord {
  id: string;
  studentId: string;
  studentName: string;
  offeringId: string;
  subjectCode: string;
  subjectName: string;
  facultyId: string;
  date: string;
  time: string;
  academicYear: string;
  semester: string;
  status: string;
  syncStatus: AttendanceSyncStatus;
  serverId?: string | null;
  retryCount?: number;
  nextRetryAt?: number | null;
  lastAttemptAt?: number | null;
  lastSyncAt?: number | null;
  lastError?: string | null;
  retryable?: boolean | number;
  serverUpdatedAt?: number | null;
  updatedAt: number;
}

export interface AttendanceSaveResult extends AttendanceRecord {
  isUpdated: boolean;
  previousStatus: string | null;
}

export interface ServerAttendanceSnapshot {
  studentId: string;
  offeringId: string;
  date: string;
  serverId: string;
  status: string;
  time: string | null;
  updatedAt: number;
}

export interface CentralAttendanceRecord {
  id: string;
  studentId: string;
  studentIdHuman?: string;
  subjectOfferingId: string;
  date: string;
  status: string;
  time?: string | null;
  updatedAt?: number;
}

export interface RosterStudent extends CachedStudent {
  attendanceStatus?: string;
  attendanceSyncStatus?: AttendanceSyncStatus;
  attendanceId?: string;
  serverUpdatedAt?: number;
}

export interface OfferingRosterCacheInfo {
  refreshedAt: number;
  studentCount: number;
}

export interface AttendanceSyncSummary {
  pendingCount: number;
  syncingCount: number;
  syncedCount: number;
  failedCount: number;
  retryableFailedCount: number;
  lastSyncAt: number | null;
}

// ---------------------------------------------------------------------
// CRUD operations
// ---------------------------------------------------------------------
export async function upsertFaculty(faculty: Record<string, string | null>) {
  if (isWeb) return;
  await initDb();
  await db.runAsync(
    `INSERT OR REPLACE INTO faculty (id, email, firstName, lastName, role, program, yearLevel, semester, academicYear) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      faculty.id,
      faculty.email,
      faculty.firstName,
      faculty.lastName,
      faculty.role,
      faculty.program,
      faculty.yearLevel,
      faculty.semester,
      faculty.academicYear,
    ],
  );
}

export async function upsertOfferings(offerings: OfferingRecord[]) {
  if (isWeb) {
    offerings.forEach((offering) => webOfferings.set(offering.id, { ...offering }));
    return;
  }
  await initDb();
  await Promise.all(
    offerings.map((offering) =>
      db.runAsync(
        `INSERT OR REPLACE INTO offerings (id, subjectId, subjectCode, subjectTitle, units, schedule, room, facultyId, academicYearCode, semesterName, yearLevel, programName, sectionName, enrolledStudentCount) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          offering.id,
          offering.subjectId ?? null,
          offering.subjectCode ?? null,
          offering.subjectTitle ?? null,
          offering.units ?? null,
          offering.schedule ?? null,
          offering.room ?? null,
          offering.facultyId ?? null,
          offering.academicYearCode ?? null,
          offering.semesterName ?? null,
          offering.yearLevel ?? null,
          offering.programName ?? null,
          offering.sectionName ?? null,
          offering.enrolledStudentCount ?? 0,
        ],
      ),
    ),
  );
}

export async function upsertStudents(students: CachedStudent[]) {
  if (isWeb) {
    students.forEach((student) => {
      const key = student.studentId ?? student.id;
      if (key) webStudents.set(key, { ...student });
    });
    return;
  }
  await initDb();
  await Promise.all(
    students.map((student) =>
      db.runAsync(
        `INSERT OR REPLACE INTO students (id, studentId, firstName, lastName, program, yearLevel, semester, academicYear) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          student.id,
          student.studentId,
          student.firstName,
          student.lastName,
          student.program,
          student.yearLevel,
          student.semester,
          student.academicYear,
        ],
      ),
    ),
  );
}

export async function upsertOfferingStudents(offeringId: string, studentIds: string[]) {
  if (isWeb) {
    webOfferingStudents.set(offeringId, new Set(studentIds));
    return;
  }
  await initDb();
  await db.runAsync(`DELETE FROM offering_students WHERE offeringId = ?`, [offeringId]);
  await Promise.all(
    studentIds.map((studentId) =>
      db.runAsync(
        `INSERT OR IGNORE INTO offering_students (offeringId, studentId) VALUES (?, ?)`,
        [offeringId, studentId],
      ),
    ),
  );
}

export async function replaceFacultyAssignmentCache(
  facultyId: string,
  offerings: OfferingRecord[],
): Promise<void> {
  if (isWeb) {
    for (const [offeringId, offering] of webOfferings) {
      if (offering.facultyId === facultyId && !offerings.some((item) => item.id === offeringId)) {
        webOfferings.delete(offeringId);
        webOfferingStudents.delete(offeringId);
        webOfferingRosterRefreshes.delete(offeringId);
      }
    }
    offerings.forEach((offering) => webOfferings.set(offering.id, { ...offering, facultyId }));
    return;
  }
  await initDb();
  const assignedIds = offerings.map((offering) => String(offering.id));
  await db.withTransactionAsync(async () => {
    const cached = await db.getAllAsync(
      `SELECT id FROM offerings WHERE facultyId = ?`,
      [facultyId],
    ) as Array<{ id: string }>;
    for (const row of cached) {
      if (!assignedIds.includes(row.id)) {
        await db.runAsync(`DELETE FROM offering_students WHERE offeringId = ?`, [row.id]);
        await db.runAsync(`DELETE FROM offering_roster_cache WHERE offeringId = ?`, [row.id]);
        await db.runAsync(`DELETE FROM offerings WHERE id = ?`, [row.id]);
      }
    }
  });
  await upsertOfferings(offerings.map((offering) => ({ ...offering, facultyId })));
}

export async function replaceOfferingRosterCache(
  offeringId: string,
  studentIds: string[],
): Promise<void> {
  const refreshedAt = Date.now();
  if (isWeb) {
    webOfferingStudents.set(offeringId, new Set(studentIds));
    webOfferingRosterRefreshes.set(offeringId, refreshedAt);
    const offering = webOfferings.get(offeringId);
    if (offering) webOfferings.set(offeringId, { ...offering, enrolledStudentCount: studentIds.length });
    return;
  }
  await initDb();
  await db.withTransactionAsync(async () => {
    await db.runAsync(`DELETE FROM offering_students WHERE offeringId = ?`, [offeringId]);
    for (const studentId of studentIds) {
      await db.runAsync(
        `INSERT OR IGNORE INTO offering_students (offeringId, studentId) VALUES (?, ?)`,
        [offeringId, studentId],
      );
    }
    await db.runAsync(
      `INSERT INTO offering_roster_cache (offeringId, refreshedAt, studentCount)
       VALUES (?, ?, ?)
       ON CONFLICT(offeringId) DO UPDATE SET
         refreshedAt = excluded.refreshedAt,
         studentCount = excluded.studentCount`,
      [offeringId, refreshedAt, studentIds.length],
    );
    await db.runAsync(
      `UPDATE offerings SET enrolledStudentCount = ? WHERE id = ?`,
      [studentIds.length, offeringId],
    );
  });
}

export async function getOfferingRosterCacheInfo(
  offeringId: string,
): Promise<OfferingRosterCacheInfo | null> {
  if (isWeb) {
    const refreshedAt = webOfferingRosterRefreshes.get(offeringId);
    return refreshedAt == null
      ? null
      : {
          refreshedAt,
          studentCount: webOfferingStudents.get(offeringId)?.size ?? 0,
        };
  }
  await initDb();
  return await db.getFirstAsync<OfferingRosterCacheInfo>(
    `SELECT refreshedAt, studentCount FROM offering_roster_cache WHERE offeringId = ?`,
    [offeringId],
  );
}

export async function getCachedOfferingRosterStudentCount(
  offeringId: string,
): Promise<number> {
  if (isWeb) return webOfferingStudents.get(offeringId)?.size ?? 0;
  await initDb();
  const row = (await db.getFirstAsync(
    `SELECT COUNT(*) AS count FROM offering_students WHERE offeringId = ?`,
    [offeringId],
  )) as { count: number } | null;
  return row?.count ?? 0;
}

export async function upsertServerAttendance(
  records: CentralAttendanceRecord[],
): Promise<void> {
  if (isWeb) {
    for (const record of records) {
      const studentId = String(record.studentIdHuman ?? record.studentId);
      const offeringId = String(record.subjectOfferingId);
      const date = String(record.date);
      webServerAttendance.set(`${studentId}:${offeringId}:${date}`, {
        studentId,
        offeringId,
        date,
        serverId: record.id,
        status: record.status,
        time: record.time ?? null,
        updatedAt: Number(record.updatedAt),
      });
    }
    return;
  }
  await initDb();
  await db.withTransactionAsync(async () => {
    for (const record of records) {
      await db.runAsync(
        `INSERT INTO server_attendance (studentId, offeringId, date, serverId, status, time, updatedAt)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(studentId, offeringId, date) DO UPDATE SET
           serverId=excluded.serverId, status=excluded.status, time=excluded.time, updatedAt=excluded.updatedAt`,
        [
          String(record.studentId),
          String(record.subjectOfferingId),
          String(record.date),
          record.id,
          record.status,
          record.time ?? null,
          Number(record.updatedAt),
        ],
      );
    }
  });
}

export async function getOfferingById(offeringId: string): Promise<OfferingRecord | null> {
  if (isWeb) return webOfferings.get(offeringId) ?? null;
  await initDb();
  return (await db.getFirstAsync(`SELECT * FROM offerings WHERE id = ?`, [offeringId])) ?? null;
}

export async function getAttendanceRecord(
  studentId: string,
  offeringId: string,
  date: string,
): Promise<AttendanceRecord | null> {
  if (isWeb) {
    return [...webAttendance.values()].find(
      (record) => record.studentId === studentId && record.offeringId === offeringId && record.date === date,
    ) ?? null;
  }
  await initDb();
  const local = await db.getFirstAsync(
      `SELECT * FROM attendance WHERE studentId = ? AND offeringId = ? AND date = ?`,
      [studentId, offeringId, date],
    ) as AttendanceRecord | null;
  return local;
}

export async function getServerAttendanceSnapshot(
  studentId: string,
  offeringId: string,
  date: string,
): Promise<ServerAttendanceSnapshot | null> {
  if (isWeb) {
    return webServerAttendance.get(`${studentId}:${offeringId}:${date}`) ?? null;
  }
  await initDb();
  return (
    (await db.getFirstAsync(
      `SELECT st.studentId AS studentId, sa.offeringId, sa.date, sa.serverId, sa.status, sa.time, sa.updatedAt
       FROM server_attendance sa
       JOIN students st ON st.id = sa.studentId
       WHERE st.studentId = ? AND sa.offeringId = ? AND sa.date = ?`,
      [studentId, offeringId, date],
    )) ?? null
  );
}

export async function saveAttendanceRecord(
  record: AttendanceRecord,
): Promise<AttendanceSaveResult> {
  const parsedDate = new Date(`${record.date}T00:00:00Z`);
  if (!record.id || !record.studentId || !record.offeringId || !record.facultyId) {
    throw new Error("Attendance requires a local ID, student, offering, and faculty owner.");
  }
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(record.date) ||
    Number.isNaN(parsedDate.getTime()) ||
    parsedDate.toISOString().slice(0, 10) !== record.date
  ) {
    throw new Error("Attendance date must be a valid YYYY-MM-DD date.");
  }
  if (!validAttendanceStatuses.has(record.status)) {
    throw new Error("Attendance status must be present, late, absent, or excused.");
  }
  if (!Number.isFinite(record.updatedAt)) {
    throw new Error("Attendance requires a valid creation timestamp.");
  }
  if (isWeb) {
    const existing = await getAttendanceRecord(record.studentId, record.offeringId, record.date);
    const serverSnapshot = await getServerAttendanceSnapshot(record.studentId, record.offeringId, record.date);
    const id = existing?.id ?? record.id;
    const updatedAt = Math.max(record.updatedAt, (existing?.updatedAt ?? 0) + 1);
    const syncStatus =
      existing && existing.status === record.status && existing.syncStatus === "synced"
        ? "synced"
        : "pending";
    const saved: AttendanceRecord = {
      ...record,
      id,
      updatedAt,
      serverId: existing?.serverId ?? record.serverId ?? null,
      serverUpdatedAt: existing?.serverUpdatedAt ?? record.serverUpdatedAt ?? serverSnapshot?.updatedAt ?? null,
      lastSyncAt: existing?.lastSyncAt ?? record.lastSyncAt ?? null,
      retryCount: syncStatus === "synced" ? existing?.retryCount ?? 0 : 0,
      syncStatus,
    };
    webAttendance.set(`${record.studentId}:${record.offeringId}:${record.date}`, saved);
    return {
      ...saved,
      isUpdated: !!existing,
      previousStatus: existing?.status ?? null,
    };
  }
  await initDb();
  const existing = await getAttendanceRecord(record.studentId, record.offeringId, record.date);
  const serverSnapshot = await getServerAttendanceSnapshot(record.studentId, record.offeringId, record.date);
  const id = existing ? existing.id : record.id;
  const updatedAt = Math.max(record.updatedAt, (existing?.updatedAt ?? 0) + 1);
  const previousStatus = existing?.status ?? null;
  const syncStatus =
    existing && existing.status === record.status && existing.syncStatus === "synced"
      ? "synced"
      : "pending";

  await db.runAsync(
    `INSERT OR REPLACE INTO attendance (id, studentId, studentName, offeringId, subjectCode, subjectName, facultyId, date, time, academicYear, semester, status, syncStatus, serverId, retryCount, nextRetryAt, lastAttemptAt, lastSyncAt, lastError, retryable, serverUpdatedAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      id,
      record.studentId,
      record.studentName,
      record.offeringId,
      record.subjectCode,
      record.subjectName,
      record.facultyId,
      record.date,
      record.time,
      record.academicYear,
      record.semester,
      record.status,
      syncStatus,
      existing?.serverId ?? record.serverId ?? null,
      syncStatus === "synced" ? existing?.retryCount ?? 0 : 0,
      null,
      null,
      syncStatus === "synced" ? existing?.lastSyncAt ?? null : null,
      null,
      1,
      existing?.serverUpdatedAt ?? record.serverUpdatedAt ?? serverSnapshot?.updatedAt ?? null,
      updatedAt,
    ],
  );

  return {
    ...record,
    id,
    updatedAt,
    serverId: existing?.serverId ?? record.serverId ?? null,
    syncStatus,
    isUpdated: !!existing,
    previousStatus,
  };
}

export async function restoreAttendanceRecord(
  studentId: string,
  offeringId: string,
  date: string,
  previousRecord: AttendanceRecord | null,
): Promise<void> {
  const key = `${studentId}:${offeringId}:${date}`;
  if (isWeb) {
    if (previousRecord) webAttendance.set(key, previousRecord);
    else webAttendance.delete(key);
    return;
  }
  await initDb();
  if (!previousRecord) {
    await db.runAsync(
      `DELETE FROM attendance WHERE studentId = ? AND offeringId = ? AND date = ?`,
      [studentId, offeringId, date],
    );
    return;
  }
  await db.runAsync(
    `INSERT OR REPLACE INTO attendance (
       id, studentId, studentName, offeringId, subjectCode, subjectName, facultyId, date, time,
       academicYear, semester, status, syncStatus, serverId, retryCount, nextRetryAt,
       lastAttemptAt, lastSyncAt, lastError, retryable, serverUpdatedAt, updatedAt
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      previousRecord.id,
      previousRecord.studentId,
      previousRecord.studentName,
      previousRecord.offeringId,
      previousRecord.subjectCode,
      previousRecord.subjectName,
      previousRecord.facultyId,
      previousRecord.date,
      previousRecord.time,
      previousRecord.academicYear,
      previousRecord.semester,
      previousRecord.status,
      previousRecord.syncStatus,
      previousRecord.serverId ?? null,
      previousRecord.retryCount ?? 0,
      previousRecord.nextRetryAt ?? null,
      previousRecord.lastAttemptAt ?? null,
      previousRecord.lastSyncAt ?? null,
      previousRecord.lastError ?? null,
      previousRecord.retryable === false || previousRecord.retryable === 0 ? 0 : 1,
      previousRecord.serverUpdatedAt ?? null,
      previousRecord.updatedAt,
    ],
  );
}

export async function getOfferingRoster(offeringId: string, date: string): Promise<RosterStudent[]> {
  if (isWeb) {
    return [...(webOfferingStudents.get(offeringId) ?? [])]
      .map((studentId) => webStudents.get(studentId))
      .filter((student): student is CachedStudent => Boolean(student))
      .map((student) => {
        const attendance = [...webAttendance.values()].find(
          (record) => record.studentId === student!.studentId && record.offeringId === offeringId && record.date === date,
        );
        return {
          ...student,
          attendanceStatus:
            attendance?.status ??
            webServerAttendance.get(`${student!.studentId}:${offeringId}:${date}`)?.status,
          attendanceSyncStatus: attendance?.syncStatus,
          attendanceId:
            attendance?.id ??
            webServerAttendance.get(`${student!.studentId}:${offeringId}:${date}`)?.serverId,
          serverUpdatedAt:
            attendance?.serverUpdatedAt ??
            webServerAttendance.get(`${student!.studentId}:${offeringId}:${date}`)?.updatedAt,
        };
      })
      .sort((left, right) => `${left!.lastName} ${left!.firstName}`.localeCompare(`${right!.lastName} ${right!.firstName}`));
  }
  await initDb();
  return await db.getAllAsync(
    `SELECT st.*, COALESCE(a.status, sa.status) AS attendanceStatus,
            a.syncStatus AS attendanceSyncStatus, COALESCE(a.id, sa.serverId) AS attendanceId,
            sa.updatedAt AS serverUpdatedAt
     FROM offering_students os
     JOIN students st ON st.studentId = os.studentId
     LEFT JOIN attendance a ON a.studentId = st.studentId AND a.offeringId = os.offeringId AND a.date = ?
     LEFT JOIN server_attendance sa ON sa.studentId = st.id AND sa.offeringId = os.offeringId AND sa.date = ?
     WHERE os.offeringId = ?
     ORDER BY st.lastName, st.firstName`,
    [date, date, offeringId],
  );
}

export async function getTodayOfferings(facultyId: string): Promise<OfferingRecord[]> {
  if (isWeb) return [...webOfferings.values()].filter((offering) => offering.facultyId === facultyId);
  await initDb();
  return await db.getAllAsync(`SELECT * FROM offerings WHERE facultyId = ? ORDER BY subjectCode`, [
    facultyId,
  ]);
}

export async function getFacultyOfferings(facultyId: string): Promise<OfferingRecord[]> {
  if (isWeb) return [...webOfferings.values()].filter((offering) => offering.facultyId === facultyId);
  await initDb();
  return await db.getAllAsync(`SELECT * FROM offerings WHERE facultyId = ? ORDER BY subjectCode`, [
    facultyId,
  ]);
}

export async function getAttendanceHistory(facultyId: string): Promise<AttendanceRecord[]> {
  if (isWeb) {
    return [...webAttendance.values()]
      .filter((record) => record.facultyId === facultyId)
      .sort((left, right) => right.date.localeCompare(left.date));
  }
  await initDb();
  return await db.getAllAsync(
    `SELECT * FROM attendance WHERE facultyId = ? ORDER BY date DESC, updatedAt DESC`,
    [facultyId],
  );
}

export async function getTotalStudentsForFaculty(facultyId: string): Promise<number> {
  if (isWeb) {
    const studentIds = new Set<string>();
    for (const [offeringId, students] of webOfferingStudents) {
      if (webOfferings.get(offeringId)?.facultyId === facultyId) students.forEach((studentId) => studentIds.add(studentId));
    }
    return studentIds.size;
  }
  await initDb();
  const row = (await db.getFirstAsync(
    `SELECT COUNT(DISTINCT os.studentId) AS count
     FROM offering_students os
     JOIN offerings o ON o.id = os.offeringId
     WHERE o.facultyId = ?`,
    [facultyId],
  )) as { count: number } | null;
  return row?.count ?? 0;
}

export async function getPendingAttendance(): Promise<AttendanceRecord[]> {
  if (isWeb) {
    const now = Date.now();
    return [...webAttendance.values()].filter(
      (record) =>
        canRetryAttendanceSync(
          record.syncStatus,
          record.retryable ?? true,
          record.nextRetryAt,
          now,
        ),
    );
  }
  await initDb();
  return await db.getAllAsync(
    GET_PENDING_ATTENDANCE_SQL,
    [Date.now()],
  );
}

export async function getNextAttendanceRetryAt(): Promise<number | null> {
  if (isWeb) {
    const retryTimes = [...webAttendance.values()]
      .filter(
        (record) =>
          record.syncStatus === "failed" &&
          record.retryable !== false &&
          record.retryable !== 0 &&
          record.nextRetryAt != null,
      )
      .map((record) => Number(record.nextRetryAt));
    return retryTimes.length ? Math.min(...retryTimes) : null;
  }
  await initDb();
  const row = (await db.getFirstAsync(
    `SELECT MIN(nextRetryAt) AS nextRetryAt FROM attendance
     WHERE syncStatus = 'failed' AND retryable = 1 AND nextRetryAt IS NOT NULL`,
  )) as { nextRetryAt: number | null } | null;
  return row?.nextRetryAt ?? null;
}

export async function getAttendanceSyncSummary(): Promise<AttendanceSyncSummary> {
  if (isWeb) {
    const records = [...webAttendance.values()];
    return {
      pendingCount: records.filter((record) => record.syncStatus === "pending").length,
      syncingCount: records.filter((record) => record.syncStatus === "syncing").length,
      syncedCount: records.filter((record) => record.syncStatus === "synced").length,
      failedCount: records.filter((record) => record.syncStatus === "failed").length,
      retryableFailedCount: records.filter(
        (record) =>
          record.syncStatus === "failed" &&
          record.retryable !== false &&
          record.retryable !== 0,
      ).length,
      lastSyncAt: records.reduce<number | null>((latest, record) => {
        if (record.lastSyncAt == null) return latest;
        return latest == null ? record.lastSyncAt : Math.max(latest, record.lastSyncAt);
      }, null),
    };
  }
  await initDb();
  const row = (await db.getFirstAsync(
    `SELECT
       SUM(CASE WHEN syncStatus = 'pending' THEN 1 ELSE 0 END) AS pendingCount,
       SUM(CASE WHEN syncStatus = 'syncing' THEN 1 ELSE 0 END) AS syncingCount,
       SUM(CASE WHEN syncStatus = 'synced' THEN 1 ELSE 0 END) AS syncedCount,
       SUM(CASE WHEN syncStatus = 'failed' THEN 1 ELSE 0 END) AS failedCount,
       SUM(CASE WHEN syncStatus = 'failed' AND retryable = 1 THEN 1 ELSE 0 END) AS retryableFailedCount,
       MAX(lastSyncAt) AS lastSyncAt
     FROM attendance`,
  )) as Omit<AttendanceSyncSummary, "lastSyncAt"> & { lastSyncAt: number | null };
  return {
    pendingCount: row.pendingCount ?? 0,
    syncingCount: row.syncingCount ?? 0,
    syncedCount: row.syncedCount ?? 0,
    failedCount: row.failedCount ?? 0,
    retryableFailedCount: row.retryableFailedCount ?? 0,
    lastSyncAt: row.lastSyncAt ?? null,
  };
}

export async function markAttendanceSyncing(
  records: Array<Pick<AttendanceRecord, "id" | "updatedAt">>,
): Promise<string[]> {
  if (!records.length) return [];
  const now = Date.now();
  if (isWeb) {
    const claimed: string[] = [];
    for (const candidate of records) {
      for (const [key, record] of webAttendance) {
        if (
          record.id === candidate.id &&
          canClaimAttendanceSync(record.syncStatus, record.updatedAt, candidate.updatedAt)
        ) {
          webAttendance.set(key, { ...record, syncStatus: "syncing", lastAttemptAt: now });
          claimed.push(candidate.id);
          break;
        }
      }
    }
    return claimed;
  }
  await initDb();
  const claimed: string[] = [];
  await db.withTransactionAsync(async () => {
    for (const record of records) {
      const result = await db.runAsync(
        CLAIM_ATTENDANCE_SQL,
        [now, record.id, record.updatedAt],
      );
      if (result.changes > 0) claimed.push(record.id);
    }
  });
  return claimed;
}

export async function markAttendanceSynced(
  id: string,
  serverId: string,
  expectedUpdatedAt: number,
  serverUpdatedAt: number,
): Promise<void> {
  const now = Date.now();
  if (isWeb) {
    for (const [key, record] of webAttendance) {
      if (record.id === id) {
        if (canAcknowledgeAttendanceSync(record.syncStatus, record.updatedAt, expectedUpdatedAt)) {
          webAttendance.set(key, {
            ...record,
            serverId,
            serverUpdatedAt,
            syncStatus: "synced",
            lastSyncAt: now,
            lastError: null,
            retryCount: 0,
            nextRetryAt: null,
            retryable: true,
          });
        } else if (record.syncStatus === "pending" && record.updatedAt !== expectedUpdatedAt) {
          webAttendance.set(key, { ...record, serverId, serverUpdatedAt });
        }
      }
    }
    return;
  }
  await initDb();
  const result = await db.runAsync(
    MARK_ATTENDANCE_SYNCED_SQL,
    [serverId, serverUpdatedAt, now, id, expectedUpdatedAt],
  );
  if (result.changes === 0) {
    await db.runAsync(
      MARK_EDITED_ATTENDANCE_SERVER_VERSION_SQL,
      [serverId, serverUpdatedAt, id, expectedUpdatedAt],
    );
  }
}

const MAX_SYNC_ATTEMPTS = 8;
const INITIAL_RETRY_DELAY = 30_000;
const MAX_RETRY_DELAY = 60 * 60 * 1000;

export async function markAttendanceFailed(
  id: string,
  error: string,
  retryable: boolean,
  expectedUpdatedAt: number,
): Promise<void> {
  if (isWeb) {
    for (const [key, record] of webAttendance) {
      if (
        record.id !== id ||
        !canAcknowledgeAttendanceSync(
          record.syncStatus,
          record.updatedAt,
          expectedUpdatedAt,
        )
      ) continue;
      const retryCount = (record.retryCount ?? 0) + 1;
      const canRetry = retryable && retryCount < MAX_SYNC_ATTEMPTS;
      const delay = Math.min(MAX_RETRY_DELAY, INITIAL_RETRY_DELAY * 2 ** (retryCount - 1));
      webAttendance.set(key, {
        ...record,
        syncStatus: "failed",
        retryCount,
        nextRetryAt: canRetry ? Date.now() + delay : null,
        lastError: error,
        retryable: canRetry,
      });
    }
    return;
  }
  await initDb();
  const row = (await db.getFirstAsync(
    GET_SYNCING_ATTENDANCE_RETRY_COUNT_SQL,
    [id, expectedUpdatedAt],
  )) as { retryCount: number } | null;
  if (!row) return;
  const retryCount = row.retryCount + 1;
  const canRetry = retryable && retryCount < MAX_SYNC_ATTEMPTS;
  const delay = Math.min(MAX_RETRY_DELAY, INITIAL_RETRY_DELAY * 2 ** (retryCount - 1));
  await db.runAsync(
    MARK_ATTENDANCE_FAILED_SQL,
    [retryCount, canRetry ? Date.now() + delay : null, error, canRetry ? 1 : 0, id, expectedUpdatedAt],
  );
}

export async function retryFailedAttendance(): Promise<void> {
  if (isWeb) {
    for (const [key, record] of webAttendance) {
      if (
        record.syncStatus === "failed" &&
        record.retryable !== false &&
        record.retryable !== 0
      ) {
        webAttendance.set(key, { ...record, syncStatus: "pending", nextRetryAt: null });
      }
    }
    return;
  }
  await initDb();
  await db.runAsync(
    `UPDATE attendance SET syncStatus = 'pending', nextRetryAt = NULL
     WHERE syncStatus = 'failed' AND retryable = 1`,
  );
}