import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import sqlite3 from "sqlite3";
import { extractSyntheticGradeProvenance } from "../grades/provenance.js";

const backendDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const root = path.resolve(backendDir, "..");
const configuredDatabase = path.join(root, "database", "piat.db");
const legacyDatabase = path.join(backendDir, "piat.db");
const stagingDatabase = path.join(root, "database", "piat-joyce-cruz-teaching-history-demo.sqlite");
const facultyId = "76e2dfd4-6049-43f5-9e26-bc6f2d7889ff";
const accountEmail = "joyce.cruz@piat.edu.ph";
const syntheticMarker = "[SYNTHETIC-DEMO:JOYCE-HISTORY]";
const expectedRows = {
  academicYears: 1,
  semesters: 3,
  students: 30,
  sections: 14,
  subjectOfferings: 14,
  enrollments: 305,
  grades: 1196,
  attendance: 915,
};
const copyPlan = [
  ["academicYears", "demo-joyce-ay-%"],
  ["semesters", "demo-joyce-sem-%"],
  ["students", "demo-joyce-student-%"],
  ["sections", "demo-joyce-section-%"],
  ["subjectOfferings", "demo-joyce-offering-%"],
  ["enrollments", "demo-joyce-enrollment-%"],
  ["grades", "demo-joyce-grade-%"],
  ["attendance", "demo-joyce-attendance-%"],
];

dotenv.config({ path: path.join(backendDir, ".env") });

function openDatabase(filePath, flags = sqlite3.OPEN_READONLY) {
  return new Promise((resolve, reject) => {
    const database = new sqlite3.Database(filePath, flags, (error) => {
      if (error) reject(error);
      else resolve(database);
    });
  });
}

function closeDatabase(database) {
  return new Promise((resolve, reject) => {
    database.close((error) => (error ? reject(error) : resolve()));
  });
}

function get(database, sql, params = []) {
  return new Promise((resolve, reject) => {
    database.get(sql, params, (error, row) => (error ? reject(error) : resolve(row)));
  });
}

function all(database, sql, params = []) {
  return new Promise((resolve, reject) => {
    database.all(sql, params, (error, rows) => (error ? reject(error) : resolve(rows)));
  });
}

function run(database, sql, params = []) {
  return new Promise((resolve, reject) => {
    database.run(sql, params, function (error) {
      if (error) reject(error);
      else resolve({ changes: this.changes, lastID: this.lastID });
    });
  });
}

function quoteIdentifier(identifier) {
  return `"${identifier.replaceAll('"', '""')}"`;
}

async function hashFile(filePath) {
  const hash = crypto.createHash("sha256");
  const file = await fs.open(filePath, "r");
  try {
    for await (const chunk of file.createReadStream()) hash.update(chunk);
  } finally {
    await file.close();
  }
  return hash.digest("hex");
}

async function integrity(database) {
  const result = await get(database, "PRAGMA integrity_check");
  const foreignKeyViolations = await all(database, "PRAGMA foreign_key_check");
  if (result?.integrity_check !== "ok" || foreignKeyViolations.length) {
    throw new Error(
      `DATABASE_INTEGRITY_FAILED:${result?.integrity_check || "unknown"}:${foreignKeyViolations.length}`,
    );
  }
  return { integrity: result.integrity_check, foreignKeyViolations: 0 };
}

async function inventory(database) {
  const tables = await all(
    database,
    `SELECT name FROM sqlite_master
     WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name`,
  );
  const result = {};
  for (const { name } of tables) {
    const count = await get(database, `SELECT COUNT(*) AS count FROM ${quoteIdentifier(name)}`);
    result[name] = Number(count.count);
  }
  return result;
}

async function tableColumns(database, schema, table) {
  return (
    await all(database, `PRAGMA ${quoteIdentifier(schema)}.table_info(${quoteIdentifier(table)})`)
  ).map((column) => column.name);
}

async function readSyntheticRows(database, schema, table, pattern, columns) {
  const selectedColumns = columns.map(quoteIdentifier).join(",");
  return all(
    database,
    `SELECT ${selectedColumns} FROM ${quoteIdentifier(schema)}.${quoteIdentifier(table)}
     WHERE id LIKE ? ORDER BY id`,
    [pattern],
  );
}

function rowsEqual(left, right) {
  return JSON.stringify(left) === JSON.stringify(right);
}

function syntheticRowsEqual(left, right) {
  const generatedFields = new Set(["createdAt", "password", "submittedAt"]);
  const withoutGeneratedFields = (row) =>
    Object.fromEntries(Object.entries(row).filter(([column]) => !generatedFields.has(column)));
  const normalizedLeft = withoutGeneratedFields(left);
  const normalizedRight = withoutGeneratedFields(right);
  return Object.entries(normalizedRight).every(
    ([column, value]) => normalizedLeft[column] === value,
  );
}

async function rowsForFaculty(db, facultyFilter) {
  const queries = {
    subjectOfferings: `SELECT o.* FROM subjectOfferings o WHERE ${facultyFilter} ORDER BY o.id`,
    enrollments: `SELECT e.* FROM enrollments e JOIN subjectOfferings o ON o.id=e.subjectOfferingId WHERE ${facultyFilter} ORDER BY e.id`,
    grades: `SELECT g.* FROM grades g JOIN subjectOfferings o ON o.id=g.subjectOfferingId WHERE ${facultyFilter} ORDER BY g.id`,
    attendance: `SELECT a.* FROM attendance a JOIN subjectOfferings o ON o.id=a.subjectOfferingId WHERE ${facultyFilter} ORDER BY a.id`,
  };
  const params = facultyFilter.includes("?") ? [facultyId] : [];
  const snapshot = {};
  for (const table of Object.keys(queries)) {
    snapshot[table] = await all(db, queries[table], params);
  }
  return crypto.createHash("sha256").update(JSON.stringify(snapshot)).digest("hex");
}

async function originalJoyceSnapshot(db, schema = "main") {
  const account = await get(
    db,
    `SELECT u.*, f.id AS facultyId, f.userId AS facultyUserId
     FROM ${quoteIdentifier(schema)}.users u
     JOIN ${quoteIdentifier(schema)}.faculty f ON f.userId=u.id
     WHERE lower(u.email)=lower(?)`,
    [accountEmail],
  );
  if (
    !account ||
    account.facultyId !== facultyId ||
    account.facultyUserId !== account.id ||
    account.role !== "faculty" ||
    account.status !== "active"
  ) {
    throw new Error("JOYCE_ACCOUNT_OR_FACULTY_RELATIONSHIP_CHANGED");
  }
  const offerings = await all(
    db,
    `SELECT o.* FROM ${quoteIdentifier(schema)}.subjectOfferings o
     WHERE o.facultyId=? AND o.id NOT LIKE 'demo-joyce-offering-%'
       AND (
         SELECT COUNT(*) FROM ${quoteIdentifier(schema)}.enrollments e
         WHERE e.subjectOfferingId=o.id AND e.status='enrolled'
       )=5
       AND (
         SELECT COUNT(*) FROM ${quoteIdentifier(schema)}.enrollments e
         WHERE e.subjectOfferingId=o.id
       )=6
       AND (
         SELECT COUNT(*) FROM ${quoteIdentifier(schema)}.enrollments e
         WHERE e.subjectOfferingId=o.id AND e.status='completed'
       )=1
     ORDER BY o.id`,
    [facultyId],
  );
  if (offerings.length < 8) throw new Error("JOYCE_ORIGINAL_OFFERINGS_MISSING");
  const firstTerm = await get(
    db,
    `SELECT ay.id AS academicYearId,sem.id AS semesterId
     FROM ${quoteIdentifier(schema)}.academicYears ay
     JOIN ${quoteIdentifier(schema)}.semesters sem ON sem.academicYearId=ay.id
     WHERE ay.code='2025-2026' AND sem.sequence=1 ORDER BY sem.id LIMIT 1`,
  );
  if (!firstTerm) throw new Error("JOYCE_ORIGINAL_TERM_MISSING");
  const originalOfferingIds = offerings.filter(
    (offering) =>
      offering.academicYearId === firstTerm.academicYearId &&
      offering.semesterId === firstTerm.semesterId,
  );
  if (originalOfferingIds.length < 8)
    throw new Error("JOYCE_ORIGINAL_TERM_OFFERINGS_MISSING");
  const idList = originalOfferingIds.map((offering) => offering.id);
  const placeholders = idList.map(() => "?").join(",");
  const dependentRows = {};
  for (const table of ["enrollments", "grades", "attendance"]) {
    dependentRows[table] = await all(
      db,
      `SELECT ${table === "grades" ? "id,studentId,subjectOfferingId,grade,remarks,period,type,component,maxPoints,status,submittedAt" : "*"}
       FROM ${quoteIdentifier(schema)}.${quoteIdentifier(table)}
       WHERE subjectOfferingId IN (${placeholders}) ORDER BY id`,
      idList,
    );
  }
  return {
    account: {
      id: account.id,
      password: account.password,
      facultyId: account.facultyId,
      facultyUserId: account.facultyUserId,
      role: account.role,
      status: account.status,
    },
    offerings,
    originalOfferingIds: idList,
    dependentRows,
    counts: {
      offerings: offerings.length,
      firstTermOfferings: idList.length,
      enrollments: dependentRows.enrollments.length,
      grades: dependentRows.grades.length,
      attendance: dependentRows.attendance.length,
    },
  };
}

function equalJoyceBaseline(before, after, { includeAttendance = true } = {}) {
  return (
    rowsEqual(before.account, after.account) &&
    rowsEqual(before.offerings, after.offerings) &&
    rowsEqual(before.originalOfferingIds, after.originalOfferingIds) &&
    rowsEqual(before.dependentRows.enrollments, after.dependentRows.enrollments) &&
    rowsEqual(before.dependentRows.grades, after.dependentRows.grades) &&
    (!includeAttendance ||
      rowsEqual(before.dependentRows.attendance, after.dependentRows.attendance))
  );
}

async function readCopyPlan(database, targetColumns, stagingColumns) {
  const result = {};
  for (const [table, pattern] of copyPlan) {
    const columns = targetColumns[table].filter((column) => stagingColumns[table].includes(column));
    result[table] = await readSyntheticRows(database, "staging", table, pattern, columns);
    if (result[table].length !== expectedRows[table]) {
      throw new Error(`STAGING_COUNT_MISMATCH:${table}:${result[table].length}`);
    }
    if (table === "grades") {
      for (const row of result[table]) {
        const extraction = extractSyntheticGradeProvenance(row.remarks);
        if (extraction.markers.length > 1) {
          throw new Error(`AMBIGUOUS_SYNTHETIC_GRADE_MARKERS:${row.id}`);
        }
        if (extraction.marker) {
          row.remarks = extraction.remark;
          row.syntheticMarker = extraction.marker;
        } else if (!("syntheticMarker" in row)) {
          row.syntheticMarker = null;
        }
      }
    }
  }
  return result;
}

async function validateStagingReferences(db, rows) {
  const studentIds = new Set(rows.students.map((student) => student.id));
  const sectionIds = new Set(rows.sections.map((section) => section.id));
  const offeringIds = new Set(rows.subjectOfferings.map((offering) => offering.id));
  const enrollmentIds = new Set(rows.enrollments.map((enrollment) => enrollment.id));
  if (
    rows.students.some((student) => !student.studentId.startsWith("DEMO-JC-")) ||
    rows.sections.some((section) => !section.name.includes(syntheticMarker)) ||
    rows.subjectOfferings.some((offering) => offering.facultyId !== facultyId) ||
    rows.grades.some(
      (grade) =>
        grade.syntheticMarker !== syntheticMarker ||
        String(grade.remarks || "").includes(syntheticMarker),
    )
  ) {
    throw new Error("SYNTHETIC_DATA_MARKER_OR_OWNERSHIP_INVALID");
  }
  if (rows.subjectOfferings.some((offering) => !sectionIds.has(offering.sectionId))) {
    throw new Error("SYNTHETIC_OFFERING_SECTION_INVALID");
  }
  if (
    rows.enrollments.some(
      (enrollment) =>
        !studentIds.has(enrollment.studentId) || !offeringIds.has(enrollment.subjectOfferingId),
    )
  ) {
    throw new Error("SYNTHETIC_ENROLLMENT_REFERENCE_INVALID");
  }
  if (
    rows.grades.some(
      (grade) =>
        !studentIds.has(grade.studentId) ||
        !offeringIds.has(grade.subjectOfferingId) ||
        !rows.enrollments.some(
          (enrollment) =>
            enrollment.studentId === grade.studentId &&
            enrollment.subjectOfferingId === grade.subjectOfferingId,
        ),
    )
  ) {
    throw new Error("SYNTHETIC_GRADE_ENROLLMENT_INVALID");
  }
  if (
    rows.attendance.some(
      (attendance) =>
        !studentIds.has(attendance.studentId) ||
        !offeringIds.has(attendance.subjectOfferingId) ||
        !rows.enrollments.some(
          (enrollment) =>
            enrollment.studentId === attendance.studentId &&
            enrollment.subjectOfferingId === attendance.subjectOfferingId,
        ),
    )
  ) {
    throw new Error("SYNTHETIC_ATTENDANCE_ENROLLMENT_INVALID");
  }
  const duplicates = await get(
    db,
    `SELECT
       (SELECT COUNT(*) FROM (
          SELECT studentId,subjectOfferingId FROM staging.enrollments
          WHERE id LIKE 'demo-joyce-enrollment-%'
          GROUP BY studentId,subjectOfferingId HAVING COUNT(*)>1
        )) AS enrollments,
       (SELECT COUNT(*) FROM (
          SELECT studentId,subjectOfferingId,date FROM staging.attendance
          WHERE id LIKE 'demo-joyce-attendance-%'
          GROUP BY studentId,subjectOfferingId,date HAVING COUNT(*)>1
        )) AS attendance`,
  );
  if (duplicates.enrollments || duplicates.attendance) {
    throw new Error("SYNTHETIC_DUPLICATE_ENROLLMENT_OR_ATTENDANCE");
  }
  const invalidCurriculum = await get(
    db,
    `SELECT COUNT(*) AS count
     FROM staging.subjectOfferings o
     JOIN staging.sections sec ON sec.id=o.sectionId
     JOIN staging.semesters sem ON sem.id=o.semesterId
     WHERE o.id LIKE 'demo-joyce-offering-%'
       AND NOT EXISTS (
         SELECT 1 FROM main.curriculum c
         WHERE c.subjectId=o.subjectId AND c.programId=sec.programId
           AND c.yearLevel=sec.yearLevel
           AND lower(trim(c.semester))=CASE sem.sequence
             WHEN 1 THEN '1st semester' WHEN 2 THEN '2nd semester' END
       )`,
  );
  if (invalidCurriculum.count) throw new Error("SYNTHETIC_SUBJECT_CURRICULUM_RELATION_INVALID");
}

async function findAdoptableSummer(db, rows) {
  const summer = rows.semesters.find((semester) => semester.sequence === 3);
  if (!summer) return null;
  const candidates = await all(
    db,
    `SELECT * FROM main.semesters
     WHERE academicYearId=? AND name='Summer Term' AND sequence=3 AND id<>?`,
    [summer.academicYearId, summer.id],
  );
  if (candidates.length === 0) return null;
  if (
    candidates.length !== 1 ||
    candidates[0].code !== "Summer (2024-2025)" ||
    candidates[0].status !== "active"
  ) {
    throw new Error("UNEXPECTED_EXISTING_SUMMER_SEMESTER");
  }
  const tables = await all(
    db,
    "SELECT name FROM main.sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'",
  );
  for (const { name } of tables) {
    const foreignKeys = await all(db, `PRAGMA main.foreign_key_list(${quoteIdentifier(name)})`);
    for (const foreignKey of foreignKeys) {
      if (foreignKey.table !== "semesters") continue;
      const reference = await get(
        db,
        `SELECT COUNT(*) AS count FROM main.${quoteIdentifier(name)}
         WHERE ${quoteIdentifier(foreignKey.from)}=?`,
        [candidates[0].id],
      );
      if (Number(reference.count) !== 0) {
        throw new Error(`SUMMER_SEMESTER_ALREADY_REFERENCED:${name}`);
      }
    }
  }
  return { sourceId: candidates[0].id, stagedRow: summer };
}

async function validateNoCollisions(db, rows, columns, legacySummer) {
  let present = 0;
  let expected = 0;
  const missingRows = {};
  for (const [table] of copyPlan) {
    const stagingRows = rows[table];
    const targetRows = await all(
      db,
      `SELECT ${columns[table].map(quoteIdentifier).join(",")}
       FROM main.${quoteIdentifier(table)} WHERE id LIKE ? ORDER BY id`,
      [copyPlan.find(([name]) => name === table)[1]],
    );
    expected += stagingRows.length;
    present += targetRows.length;
    const byId = new Map(targetRows.map((row) => [row.id, row]));
    for (const row of targetRows) {
      const staged = stagingRows.find((candidate) => candidate.id === row.id);
      if (!staged || !syntheticRowsEqual(row, staged)) {
        throw new Error(`SYNTHETIC_ID_COLLISION:${table}:${row.id}`);
      }
    }
    const adoptedCount = table === "semesters" && legacySummer ? 1 : 0;
    present += adoptedCount;
    if (
      targetRows.length + adoptedCount !== 0 &&
      targetRows.length + adoptedCount !== stagingRows.length
    ) {
      throw new Error(`PARTIAL_SYNTHETIC_IMPORT:${table}`);
    }
    if (
      targetRows.length + adoptedCount === stagingRows.length &&
      byId.size + adoptedCount !== stagingRows.length
    ) {
      throw new Error(`SYNTHETIC_ID_SET_MISMATCH:${table}`);
    }
    missingRows[table] = stagingRows.filter(
      (row) =>
        !byId.has(row.id) && !(table === "semesters" && legacySummer?.stagedRow.id === row.id),
    );
  }
  if (present !== 0 && present !== expected) {
    throw new Error("PARTIAL_SYNTHETIC_IMPORT_ACROSS_TABLES");
  }
  return { allPresent: present === expected, missingRows, legacySummer };
}

async function insertSyntheticRows(db, rows, targetColumns, missingRows, legacySummer) {
  let inserted = 0;
  let adopted = 0;
  for (const [table] of copyPlan) {
    const columns = targetColumns[table];
    const placeholders = columns.map(() => "?").join(",");
    const sql = `INSERT INTO main.${quoteIdentifier(table)}
      (${columns.map(quoteIdentifier).join(",")}) VALUES (${placeholders})`;
    if (table === "semesters" && legacySummer) {
      const updateColumns = columns.filter((column) => column !== "id");
      const updates = [`id=?`, ...updateColumns.map((column) => `${quoteIdentifier(column)}=?`)];
      const result = await run(db, `UPDATE main.semesters SET ${updates.join(",")} WHERE id=?`, [
        legacySummer.stagedRow.id,
        ...updateColumns.map((column) => legacySummer.stagedRow[column]),
        legacySummer.sourceId,
      ]);
      if (result.changes !== 1) throw new Error("SUMMER_SEMESTER_ADOPTION_FAILED");
      adopted += 1;
    }
    for (const row of missingRows[table]) {
      await run(
        db,
        sql,
        columns.map((column) => row[column]),
      );
      inserted += 1;
    }
  }
  return { inserted, adopted };
}

async function validateFinalData(db, baseline, otherFacultyHashBefore, targetColumns) {
  const after = await originalJoyceSnapshot(db);
  if (!equalJoyceBaseline(baseline, after)) {
    throw new Error("EXISTING_JOYCE_RECORDS_CHANGED");
  }
  const otherFacultyHashAfter = await rowsForFaculty(
    db,
    "o.facultyId IS NOT NULL AND o.facultyId<>?",
  );
  if (otherFacultyHashAfter !== otherFacultyHashBefore) {
    throw new Error("OTHER_FACULTY_RECORDS_CHANGED");
  }
  const rowCounts = {};
  for (const [table, pattern] of copyPlan) {
    const result = await get(
      db,
      `SELECT COUNT(*) AS count FROM main.${quoteIdentifier(table)} WHERE id LIKE ?`,
      [pattern],
    );
    rowCounts[table] = Number(result.count);
    if (rowCounts[table] !== expectedRows[table]) {
      throw new Error(`INTEGRATED_COUNT_MISMATCH:${table}:${rowCounts[table]}`);
    }
  }
  const integrityResult = await integrity(db);
  const afterRows = await readSyntheticRows(
    db,
    "main",
    "subjectOfferings",
    "demo-joyce-offering-%",
    targetColumns.subjectOfferings,
  );
  const periodCounts = {};
  for (const offering of afterRows) {
    const period = await get(
      db,
      `SELECT ay.code academicYear,sem.name semester
       FROM main.academicYears ay JOIN main.semesters sem ON sem.academicYearId=ay.id
       WHERE ay.id=? AND sem.id=?`,
      [offering.academicYearId, offering.semesterId],
    );
    if (!period) throw new Error(`SYNTHETIC_PERIOD_INVALID:${offering.id}`);
    const key = `${period.academicYear} / ${period.semester}`;
    if (!periodCounts[key])
      periodCounts[key] = { offerings: 0, enrollments: 0, grades: 0, attendance: 0 };
    periodCounts[key].offerings += 1;
    for (const [table, countKey] of [
      ["enrollments", "enrollments"],
      ["grades", "grades"],
      ["attendance", "attendance"],
    ]) {
      const count = await get(
        db,
        `SELECT COUNT(*) AS count FROM main.${quoteIdentifier(table)}
         WHERE subjectOfferingId=? AND id LIKE ?`,
        [
          offering.id,
          `demo-joyce-${table === "enrollments" ? "enrollment" : table === "attendance" ? "attendance" : "grade"}-%`,
        ],
      );
      periodCounts[key][countKey] += Number(count.count);
    }
  }
  return { integrity: integrityResult, rowCounts, periodCounts };
}

export async function integrateJoyceHistory({
  targetPath,
  stagingPath = stagingDatabase,
  backupPath,
  expectedSourceSha256,
  expectedBackupSha256,
  dryRun = false,
}) {
  if (!targetPath || !backupPath || !expectedSourceSha256 || !expectedBackupSha256) {
    throw new Error("TARGET_BACKUP_AND_EXPECTED_SHA256_VALUES_REQUIRED");
  }
  const resolvedTarget = path.resolve(targetPath);
  const resolvedStage = path.resolve(stagingPath);
  const resolvedBackup = path.resolve(backupPath);
  if (
    resolvedTarget === resolvedStage ||
    resolvedTarget === resolvedBackup ||
    resolvedStage === resolvedBackup
  ) {
    throw new Error("DATABASE_PATHS_MUST_BE_DISTINCT");
  }
  if (!(await fs.stat(resolvedStage).catch(() => null))) {
    throw new Error("STAGING_DATABASE_NOT_FOUND");
  }
  if (!(await fs.stat(resolvedBackup).catch(() => null))) {
    throw new Error("VERIFIED_BACKUP_NOT_FOUND");
  }
  if ((await hashFile(resolvedTarget)) !== expectedSourceSha256.toLowerCase()) {
    throw new Error("SOURCE_SHA256_MISMATCH");
  }
  if ((await hashFile(resolvedBackup)) !== expectedBackupSha256.toLowerCase()) {
    throw new Error("BACKUP_SHA256_MISMATCH");
  }

  const db = await openDatabase(resolvedTarget, sqlite3.OPEN_READWRITE);
  db.configure("busyTimeout", 10000);
  try {
    await run(db, "PRAGMA foreign_keys=ON");
    const beforeIntegrity = await integrity(db);
    await run(db, "ATTACH DATABASE ? AS staging", [resolvedStage]);
    const backupDb = await openDatabase(resolvedBackup);
    let stagingIntegrity;
    let backupInventory;
    let sourceInventory;
    let targetColumns = {};
    let stagingColumnInventory = {};
    let baseline;
    let otherFacultyHashBefore;
    let stagedRows;
    let collisionPlan;
    try {
      const stagingDb = await openDatabase(resolvedStage);
      try {
        stagingIntegrity = await integrity(stagingDb);
      } finally {
        await closeDatabase(stagingDb);
      }
      const targetInventory = await inventory(db);
      backupInventory = await inventory(backupDb);
      sourceInventory = targetInventory;
      for (const table of new Set([
        ...Object.keys(sourceInventory),
        ...Object.keys(backupInventory),
      ])) {
        const baselineCount = backupInventory[table];
        const currentCount = sourceInventory[table];
        const expectedDelta = expectedRows[table] || 0;
        if (
          baselineCount === undefined ||
          currentCount === undefined ||
          (currentCount !== baselineCount && currentCount !== baselineCount + expectedDelta)
        ) {
          throw new Error(`BACKUP_INVENTORY_MISMATCH:${table}`);
        }
      }
      if ((await hashFile(resolvedTarget)) !== expectedSourceSha256.toLowerCase()) {
        throw new Error("SOURCE_CHANGED_DURING_PREFLIGHT");
      }
      baseline = await originalJoyceSnapshot(db);
      const stagingBaseline = await originalJoyceSnapshot(db, "staging");
      if (!equalJoyceBaseline(baseline, stagingBaseline, { includeAttendance: false })) {
        throw new Error(
          `STAGING_SOURCE_BASELINE_MISMATCH target=${JSON.stringify(baseline.counts)} staging=${JSON.stringify(stagingBaseline.counts)}`,
        );
      }
      otherFacultyHashBefore = await rowsForFaculty(
        db,
        "o.facultyId IS NOT NULL AND o.facultyId<>?",
      );
      for (const [table] of copyPlan) {
        const target = await tableColumns(db, "main", table);
        const staging = await tableColumns(db, "staging", table);
        if (!staging.includes("id")) {
          throw new Error(`STAGING_SCHEMA_INCOMPATIBLE:${table}`);
        }
        targetColumns[table] = target;
        stagingColumnInventory[table] = staging;
      }
      stagedRows = await readCopyPlan(db, targetColumns, stagingColumnInventory);
      await validateStagingReferences(db, stagedRows);
      const legacySummer = await findAdoptableSummer(db, stagedRows);
      collisionPlan = await validateNoCollisions(db, stagedRows, targetColumns, legacySummer);
      if (collisionPlan.allPresent && !legacySummer) {
        const postCheck = await validateFinalData(
          db,
          baseline,
          otherFacultyHashBefore,
          targetColumns,
        );
        return {
          mode: "already-integrated",
          inserted: 0,
          adopted: 0,
          beforeIntegrity,
          stagingIntegrity,
          postCheck,
          originalJoyceCounts: baseline.counts,
          sourceSha256: await hashFile(resolvedTarget),
        };
      }
    } finally {
      await closeDatabase(backupDb);
    }

    await run(db, "BEGIN IMMEDIATE");
    try {
      const accountNow = await originalJoyceSnapshot(db);
      if (!equalJoyceBaseline(baseline, accountNow)) {
        throw new Error("SOURCE_CHANGED_AFTER_PREFLIGHT");
      }
      const currentHash = await hashFile(resolvedTarget);
      if (currentHash !== expectedSourceSha256.toLowerCase()) {
        throw new Error("SOURCE_SHA256_CHANGED_BEFORE_TRANSACTION");
      }
      const { inserted, adopted } = await insertSyntheticRows(
        db,
        stagedRows,
        targetColumns,
        collisionPlan.missingRows,
        collisionPlan.legacySummer,
      );
      const postCheck = await validateFinalData(
        db,
        baseline,
        otherFacultyHashBefore,
        targetColumns,
      );
      if (dryRun) {
        await run(db, "ROLLBACK");
        const afterRollback = await originalJoyceSnapshot(db);
        const inventoryAfterRollback = await inventory(db);
        const otherFacultyHashAfterRollback = await rowsForFaculty(
          db,
          "o.facultyId IS NOT NULL AND o.facultyId<>?",
        );
        const rollbackIntegrity = await integrity(db);
        if (
          !equalJoyceBaseline(baseline, afterRollback) ||
          !rowsEqual(sourceInventory, inventoryAfterRollback) ||
          otherFacultyHashAfterRollback !== otherFacultyHashBefore
        ) {
          throw new Error("DRY_RUN_ROLLBACK_VALIDATION_FAILED");
        }
        for (const [table, pattern] of copyPlan) {
          const count = await get(
            db,
            `SELECT COUNT(*) AS count FROM main.${quoteIdentifier(table)} WHERE id LIKE ?`,
            [pattern],
          );
          if (Number(count.count) !== 0) throw new Error("DRY_RUN_LEFT_SYNTHETIC_ROWS");
        }
        return {
          mode: "dry-run-rolled-back",
          wouldInsert: inserted,
          wouldAdopt: adopted,
          beforeIntegrity,
          stagingIntegrity,
          postCheck: rollbackIntegrity,
          originalJoyceCounts: baseline.counts,
          logicalStateUnchanged: true,
        };
      }
      await run(db, "COMMIT");
      const afterHash = await hashFile(resolvedTarget);
      return {
        mode: "committed",
        inserted,
        adopted,
        beforeIntegrity,
        stagingIntegrity,
        postCheck,
        originalJoyceCounts: baseline.counts,
        sourceSha256Before: expectedSourceSha256,
        sourceSha256After: afterHash,
        backupPath: resolvedBackup,
        backupSha256: expectedBackupSha256,
      };
    } catch (error) {
      await run(db, "ROLLBACK").catch(() => {});
      throw error;
    }
  } finally {
    await closeDatabase(db);
  }
}

function configuredTargetPath() {
  const databaseUrl = String(process.env.DATABASE_URL || "").trim();
  if (databaseUrl && !process.env.PIAT_DB_PATH) {
    throw new Error("REFUSING_REMOTE_DATABASE_URL");
  }
  const selected = process.env.PIAT_DB_PATH
    ? path.resolve(process.cwd(), process.env.PIAT_DB_PATH)
    : fs
        .stat(legacyDatabase)
        .then(() => legacyDatabase)
        .catch(() => configuredDatabase);
  return selected;
}

function readArguments(args) {
  const values = {};
  for (let index = 0; index < args.length; index += 1) {
    const key = args[index];
    if (key === "--apply" || key === "--restore-backup") {
      values.mode = key;
      continue;
    }
    if (!key.startsWith("--") || !args[index + 1]) throw new Error("INVALID_ARGUMENTS");
    values[key.slice(2)] = args[++index];
  }
  return values;
}

async function restoreBackup({
  targetPath,
  backupPath,
  expectedBackupSha256,
  expectedCurrentSha256,
}) {
  if (!expectedCurrentSha256) throw new Error("EXPECTED_CURRENT_SHA256_REQUIRED_FOR_RESTORE");
  const target = path.resolve(targetPath);
  const backup = path.resolve(backupPath);
  if (target === backup) throw new Error("BACKUP_AND_TARGET_MUST_DIFFER");
  if ((await hashFile(target)) !== expectedCurrentSha256.toLowerCase()) {
    throw new Error("CURRENT_DATABASE_CHANGED_SINCE_INTEGRATION");
  }
  if ((await hashFile(backup)) !== expectedBackupSha256.toLowerCase()) {
    throw new Error("BACKUP_SHA256_MISMATCH");
  }
  for (const suffix of ["-wal", "-shm"]) {
    if (await fs.stat(`${target}${suffix}`).catch(() => null)) {
      throw new Error("STOP_BACKEND_AND_REMOVE_SQLITE_SIDECARS_BEFORE_RESTORE");
    }
  }
  const backupDb = await openDatabase(backup);
  try {
    await integrity(backupDb);
  } finally {
    await closeDatabase(backupDb);
  }
  const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
  const replacement = `${target}.restore-${timestamp}`;
  const preservedCurrent = `${target}.post-integration-${timestamp}`;
  await fs.copyFile(backup, replacement);
  if ((await hashFile(replacement)) !== expectedBackupSha256.toLowerCase()) {
    await fs.rm(replacement, { force: true });
    throw new Error("RESTORE_COPY_HASH_MISMATCH");
  }
  await fs.rename(target, preservedCurrent);
  try {
    await fs.rename(replacement, target);
  } catch (error) {
    await fs.rename(preservedCurrent, target);
    throw error;
  }
  return { restoredPath: target, preservedIntegratedPath: preservedCurrent };
}

async function main() {
  const args = readArguments(process.argv.slice(2));
  const selectedTarget = await configuredTargetPath();
  if (path.resolve(selectedTarget).toLowerCase() !== configuredDatabase.toLowerCase()) {
    throw new Error("ACTIVE_DATABASE_IS_NOT_THE_VERIFIED_LOCAL_PIAT_DB");
  }
  if (args.mode === "--restore-backup") {
    const result = await restoreBackup({
      targetPath: selectedTarget,
      backupPath: args.backup,
      expectedBackupSha256: args["backup-sha256"],
      expectedCurrentSha256: args["expected-current-sha256"],
    });
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    return;
  }
  if (args.mode !== "--apply") throw new Error("MODE_REQUIRED");
  const result = await integrateJoyceHistory({
    targetPath: selectedTarget,
    backupPath: args.backup,
    expectedSourceSha256: args["expected-source-sha256"],
    expectedBackupSha256: args["backup-sha256"],
  });
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    const safeMessage = /^[A-Z0-9_:.-]{2,120}$/.test(error?.message || "")
      ? error.message
      : "JOYCE_HISTORY_INTEGRATION_FAILED";
    process.stderr.write(`Integration stopped: ${safeMessage}\n`);
    process.exitCode = 1;
  });
}
