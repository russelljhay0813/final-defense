import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sqlite3 from "sqlite3";

const sourcePath = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../database/piat.db",
);

function openDatabase(databasePath) {
  return new sqlite3.Database(databasePath, sqlite3.OPEN_READONLY);
}

function get(db, sql, params = []) {
  return new Promise((resolve, reject) => {
    db.get(sql, params, (error, row) => {
      if (error) reject(error);
      else resolve(row);
    });
  });
}

function all(db, sql, params = []) {
  return new Promise((resolve, reject) => {
    db.all(sql, params, (error, rows) => {
      if (error) reject(error);
      else resolve(rows);
    });
  });
}

test("panel academic populations and 2026-2027 empty state are exact", async () => {
  const tempDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "piat-panel-"));
  const copyPath = path.join(tempDirectory, "piat.db");
  fs.copyFileSync(sourcePath, copyPath);
  const db = openDatabase(copyPath);

  try {
    const counts = await all(
      db,
      `SELECT ay.code,
              COUNT(DISTINCT e.studentId) AS distinctStudents
       FROM academicYears ay
       LEFT JOIN subjectOfferings o ON o.academicYearId = ay.id
       LEFT JOIN enrollments e ON e.subjectOfferingId = o.id
         AND e.status IN ('enrolled', 'completed')
       WHERE ay.code IN ('2024-2025', '2025-2026', '2026-2027')
       GROUP BY ay.code`,
    );
    const byCode = Object.fromEntries(
      counts.map((row) => [row.code, Number(row.distinctStudents || 0)]),
    );
    assert.equal(byCode["2024-2025"], 120);
    assert.equal(byCode["2025-2026"], 170);
    assert.equal(byCode["2026-2027"], 0);

    const announcementColumns = await all(db, "PRAGMA table_info(announcements)");
    assert.ok(announcementColumns.some((column) => column.name === "status"));

    const foreignKeys = await all(db, "PRAGMA foreign_key_check");
    assert.equal(foreignKeys.length, 0);
  } finally {
    await new Promise((resolve) => db.close(resolve));
    fs.rmSync(tempDirectory, { recursive: true, force: true });
  }
});
