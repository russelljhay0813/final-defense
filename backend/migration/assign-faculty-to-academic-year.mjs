import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sqlite3 from "sqlite3";

const backendDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const repoDir = path.resolve(backendDir, "..");
const defaultDatabasePath = path.resolve(repoDir, "database", "piat.db");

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
      else resolve({ changes: this.changes });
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
  const options = { databasePath: defaultDatabasePath, academicYear: "2025-2026", dryRun: false };
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === "--dry-run") options.dryRun = true;
    else if (argument === "--database") {
      options.databasePath = path.resolve(argv[index + 1] || "");
      index += 1;
    } else if (argument === "--academic-year") {
      options.academicYear = argv[index + 1] || "";
      index += 1;
    } else {
      throw new Error(`Unknown argument: ${argument}`);
    }
  }
  return options;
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
    const academicYear = await get(
      database,
      "SELECT id, code FROM academicYears WHERE code = ?",
      [options.academicYear],
    );
    if (!academicYear) throw new Error("ACADEMIC_YEAR_NOT_FOUND");

    const faculty = await all(
      database,
      "SELECT id FROM faculty WHERE status = 'active' ORDER BY id",
    );
    if (faculty.length === 0) throw new Error("ACTIVE_FACULTY_MISSING");

    const offerings = await all(
      database,
      `SELECT o.id
       FROM subjectOfferings o
       WHERE o.academicYearId = ? AND o.status = 'active' AND o.facultyId IS NULL
       ORDER BY o.id`,
      [academicYear.id],
    );

    if (!options.dryRun) {
      await execute(database, "BEGIN IMMEDIATE");
      try {
        for (let index = 0; index < offerings.length; index += 1) {
          await execute(
            database,
            "UPDATE subjectOfferings SET facultyId = ? WHERE id = ? AND facultyId IS NULL",
            [faculty[index % faculty.length].id, offerings[index].id],
          );
        }
        await execute(database, "COMMIT");
      } catch (error) {
        await execute(database, "ROLLBACK");
        throw error;
      }
    }

    const remaining = await get(
      database,
      `SELECT COUNT(*) AS count
       FROM subjectOfferings
       WHERE academicYearId = ? AND status = 'active' AND facultyId IS NULL`,
      [academicYear.id],
    );
    const integrity = await get(database, "PRAGMA integrity_check");
    const violations = await all(database, "PRAGMA foreign_key_check");
    if (integrity?.integrity_check !== "ok" || violations.length !== 0) {
      throw new Error("DATABASE_INTEGRITY_FAILED");
    }

    process.stdout.write(
      `${JSON.stringify(
        {
          mode: options.dryRun ? "dry-run" : "applied",
          academicYear: options.academicYear,
          offeringsAssigned: offerings.length,
          remainingUnassigned: Number(remaining?.count || 0),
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
  process.stderr.write(`${error?.message || "FACULTY_ASSIGNMENT_FAILED"}\n`);
  process.exitCode = 1;
});
