import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sqlite3 from "sqlite3";

const backendDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const repoDir = path.resolve(backendDir, "..");
const defaultDatabasePath = path.resolve(repoDir, "database", "piat.db");
const syntheticMarker = "[MOCK-DATA:PIAT-SYSTEM-TEST]";
const targetCounts = new Map([
  ["2024-2025", 100],
  ["2025-2026", 150],
]);

function openDatabase(databasePath) {
  return new Promise((resolve, reject) => {
    const database = new sqlite3.Database(databasePath, sqlite3.OPEN_READWRITE, (error) =>
      error ? reject(error) : resolve(database),
    );
  });
}

function closeDatabase(database) {
  return new Promise((resolve, reject) => {
    database.close((error) => (error ? reject(error) : resolve()));
  });
}

function execute(database, sql, params = []) {
  return new Promise((resolve, reject) => {
    database.run(sql, params, function onRun(error) {
      if (error) reject(error);
      else resolve({ changes: this.changes, lastID: this.lastID });
    });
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

function parseArguments(argv) {
  const options = {
    databasePath: defaultDatabasePath,
    dryRun: false,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === "--dry-run") options.dryRun = true;
    else if (argument === "--database") {
      options.databasePath = path.resolve(argv[index + 1] || "");
      index += 1;
    } else {
      throw new Error(`Unknown argument: ${argument}`);
    }
  }
  return options;
}

async function countDistinctStudents(database, academicYear) {
  const row = await get(
    database,
    `SELECT COUNT(DISTINCT e.studentId) AS count
     FROM enrollments e
     JOIN subjectOfferings o ON o.id = e.subjectOfferingId
     JOIN academicYears ay ON ay.id = o.academicYearId
     WHERE ay.code = ?`,
    [academicYear],
  );
  return Number(row?.count || 0);
}

async function selectRemovableStudents(database, academicYear, excess) {
  return all(
    database,
    `SELECT DISTINCT s.id, s.studentId, s.firstName, s.lastName
     FROM students s
     JOIN enrollments e ON e.studentId = s.id
     JOIN subjectOfferings o ON o.id = e.subjectOfferingId
     JOIN academicYears ay ON ay.id = o.academicYearId
     WHERE ay.code = ?
       AND s.reviewNote LIKE ?
     ORDER BY s.studentId, s.id
     LIMIT ?`,
    [academicYear, `%${syntheticMarker}%`, excess],
  );
}

async function removeStudentAcademicYear(database, studentUuid, academicYearId) {
  const offeringIds = await all(
    database,
    `SELECT o.id
     FROM subjectOfferings o
     WHERE o.academicYearId = ?`,
    [academicYearId],
  );
  const placeholders = offeringIds.map(() => "?").join(",");
  if (placeholders) {
    await execute(
      database,
      `DELETE FROM grades WHERE studentId = ? AND subjectOfferingId IN (${placeholders})`,
      [studentUuid, ...offeringIds.map((row) => row.id)],
    );
    await execute(
      database,
      `DELETE FROM attendance WHERE studentId = ? AND subjectOfferingId IN (${placeholders})`,
      [studentUuid, ...offeringIds.map((row) => row.id)],
    );
  }
  await execute(
    database,
    `DELETE FROM academicRecords
     WHERE studentId = ? AND academicYearId = ?`,
    [studentUuid, academicYearId],
  );
  await execute(
    database,
    `DELETE FROM enrollments
     WHERE studentId = ?
       AND subjectOfferingId IN (
         SELECT id FROM subjectOfferings WHERE academicYearId = ?
       )`,
    [studentUuid, academicYearId],
  );
}

async function setAcademicYearConfiguration(database) {
  await execute(
    database,
    `UPDATE academicYears
     SET status = CASE WHEN code IN ('2024-2025', '2025-2026') THEN 'active' ELSE 'inactive' END`,
  );
  await execute(
    database,
    `UPDATE semesters
     SET status = CASE
       WHEN academicYearId IN (
         SELECT id FROM academicYears WHERE code IN ('2024-2025', '2025-2026')
       ) AND sequence IN (1, 2) THEN 'active'
       ELSE 'inactive'
     END`,
  );
  await execute(
    database,
    `UPDATE settings SET value = '2025-2026', updatedAt = ?
     WHERE key = 'academicYear'`,
    [Date.now()],
  );
  await execute(
    database,
    `UPDATE settings SET value = '1st Semester', updatedAt = ?
     WHERE key = 'semester'`,
    [Date.now()],
  );
}

async function main() {
  if (String(process.env.DATABASE_URL || "").trim()) {
    throw new Error("REFUSING_REMOTE_DATABASE_URL");
  }

  const options = parseArguments(process.argv.slice(2));
  await fs.access(options.databasePath);
  const database = await openDatabase(options.databasePath);
  try {
    await execute(database, "PRAGMA foreign_keys = ON");
    const academicYears = await all(
      database,
      "SELECT id, code, status FROM academicYears WHERE code IN ('2024-2025', '2025-2026')",
    );
    if (academicYears.length !== 2) {
      throw new Error("REQUIRED_ACADEMIC_YEARS_MISSING");
    }

    const removals = [];
    for (const [academicYear, targetCount] of targetCounts) {
      const currentCount = await countDistinctStudents(database, academicYear);
      const excess = currentCount - targetCount;
      if (excess < 0) {
        throw new Error(`${academicYear}_COUNT_BELOW_TARGET:${currentCount}`);
      }
      if (excess === 0) continue;
      const students = await selectRemovableStudents(database, academicYear, excess);
      if (students.length !== excess) {
        throw new Error(
          `${academicYear}_INSUFFICIENT_MARKED_EXCESS:${students.length}/${excess}`,
        );
      }
      removals.push({
        academicYear,
        targetCount,
        currentCount,
        students,
      });
    }

    if (!options.dryRun) {
      await execute(database, "BEGIN IMMEDIATE");
      try {
        for (const removal of removals) {
          const year = academicYears.find((row) => row.code === removal.academicYear);
          for (const student of removal.students) {
            await removeStudentAcademicYear(database, student.id, year.id);
          }
        }
        await setAcademicYearConfiguration(database);
        await execute(database, "COMMIT");
      } catch (error) {
        await execute(database, "ROLLBACK");
        throw error;
      }
    }

    const finalCounts = {};
    for (const academicYear of targetCounts.keys()) {
      finalCounts[academicYear] = options.dryRun
        ? (await countDistinctStudents(database, academicYear)) -
          (removals.find((item) => item.academicYear === academicYear)?.students.length || 0)
        : await countDistinctStudents(database, academicYear);
    }

    const integrity = await get(database, "PRAGMA integrity_check");
    const violations = await all(database, "PRAGMA foreign_key_check");
    if (integrity?.integrity_check !== "ok" || violations.length !== 0) {
      throw new Error("DATABASE_INTEGRITY_FAILED");
    }

    process.stdout.write(
      `${JSON.stringify(
        {
          mode: options.dryRun ? "dry-run" : "applied",
          marker: syntheticMarker,
          removals: removals.map(({ academicYear, currentCount, targetCount, students }) => ({
            academicYear,
            currentCount,
            targetCount,
            removedStudentCount: students.length,
            studentIds: students.map((student) => student.studentId),
          })),
          finalCounts,
          integrity: integrity.integrity_check,
          foreignKeyViolations: violations.length,
          runId: crypto.randomUUID(),
        },
        null,
        2,
      )}\n`,
    );
  } finally {
    await closeDatabase(database);
  }
}

main().catch((error) => {
  process.stderr.write(`${error?.message || "GLOBAL_ACADEMIC_RECONCILIATION_FAILED"}\n`);
  process.exitCode = 1;
});
