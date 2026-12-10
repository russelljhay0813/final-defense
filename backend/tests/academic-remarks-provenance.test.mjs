import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import sqlite3 from "sqlite3";
import { extractSyntheticGradeProvenance } from "../grades/provenance.js";
import {
  applyAcademicRemarksMigration,
  rollbackAcademicRemarksMigration,
} from "../migration/cleanup-academic-remarks-provenance.mjs";

const marker = "[SYNTHETIC-DEMO:JOYCE-HISTORY]";

function openDatabase(databasePath) {
  return new Promise((resolve, reject) => {
    const database = new sqlite3.Database(databasePath, (error) =>
      error ? reject(error) : resolve(database),
    );
  });
}

function execute(database, sql, parameters = []) {
  return new Promise((resolve, reject) => {
    database.run(sql, parameters, function (error) {
      if (error) reject(error);
      else resolve(this);
    });
  });
}

function all(database, sql, parameters = []) {
  return new Promise((resolve, reject) => {
    database.all(sql, parameters, (error, rows) => (error ? reject(error) : resolve(rows)));
  });
}

function close(database) {
  return new Promise((resolve, reject) => {
    database.close((error) => (error ? reject(error) : resolve()));
  });
}

async function createFixture(databasePath) {
  const database = await openDatabase(databasePath);
  try {
    await execute(
      database,
      `CREATE TABLE grades (
        id TEXT PRIMARY KEY,
        studentId TEXT NOT NULL,
        subjectOfferingId TEXT NOT NULL,
        grade REAL,
        remarks TEXT,
        period TEXT,
        type TEXT,
        component TEXT,
        maxPoints REAL NOT NULL,
        status TEXT NOT NULL,
        submittedAt INTEGER NOT NULL
      )`,
    );
    const records = [
      {
        id: "marked",
        grade: 82,
        remarks: `${marker} Passed`,
        status: "finalized",
      },
      {
        id: "marker-only",
        grade: 61,
        remarks: marker,
        status: "finalized",
      },
      {
        id: "unknown-marker",
        grade: 91,
        remarks: "[SYNTHETIC-DEMO:UNRECOGNIZED] Review",
        status: "submitted",
      },
      {
        id: "ordinary-brackets",
        grade: 84,
        remarks: "[See Appendix A] Passed",
        status: "finalized",
      },
      {
        id: "plain-word",
        grade: 79,
        remarks: "Synthetic rubric adjustment",
        status: "finalized",
      },
    ];
    for (const record of records) {
      await execute(
        database,
        `INSERT INTO grades
          (id, studentId, subjectOfferingId, grade, remarks, period, type, component,
           maxPoints, status, submittedAt)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          record.id,
          `student-${record.id}`,
          `offering-${record.id}`,
          record.grade,
          record.remarks,
          "overall",
          "overall",
          null,
          100,
          record.status,
          1,
        ],
      );
    }
    return records;
  } finally {
    await close(database);
  }
}

async function readOriginalRows(databasePath) {
  const database = await openDatabase(databasePath);
  try {
    return await all(
      database,
      `SELECT id, studentId, subjectOfferingId, grade, remarks, status, period, type,
              component, maxPoints, submittedAt
       FROM grades ORDER BY id`,
    );
  } finally {
    await close(database);
  }
}

test("recognized markers are removed without changing other remark text", () => {
  assert.deepEqual(extractSyntheticGradeProvenance(`${marker} Passed`), {
    marker,
    markers: [marker],
    remark: "Passed",
  });
  assert.equal(extractSyntheticGradeProvenance(marker).remark, null);
  assert.equal(
    extractSyntheticGradeProvenance(`[SYNTHETIC-DEMO:UNRECOGNIZED] Review`).remark,
    "[SYNTHETIC-DEMO:UNRECOGNIZED] Review",
  );
  assert.equal(
    extractSyntheticGradeProvenance("[See Appendix A] Passed").remark,
    "[See Appendix A] Passed",
  );
  assert.equal(
    extractSyntheticGradeProvenance("Synthetic rubric adjustment").remark,
    "Synthetic rubric adjustment",
  );
  assert.equal(extractSyntheticGradeProvenance(`Note ${marker} Passed`).remark, "Note Passed");
});

test("migration is transactional, repeat-safe, preserves grade data, and can roll back", async () => {
  const tempDir = await mkdtemp(path.join(os.tmpdir(), "piat-academic-remarks-"));
  const databasePath = path.join(tempDir, "grades.sqlite");
  try {
    await createFixture(databasePath);
    const originalRows = await readOriginalRows(databasePath);

    const first = await applyAcademicRemarksMigration(databasePath, originalRows);
    assert.equal(first.extractedCount, 2);
    assert.equal(first.markerOnlyCount, 1);
    assert.equal(first.unknownRecordCount, 1);
    assert.equal(first.ambiguousRecordCount, 0);
    assert.equal(first.integrity, "ok");
    assert.equal(first.foreignKeyViolations, 0);

    const afterFirst = await readOriginalRows(databasePath);
    assert.deepEqual(
      afterFirst.map(({ id, grade, status }) => ({ id, grade, status })),
      originalRows.map(({ id, grade, status }) => ({ id, grade, status })),
    );

    const database = await openDatabase(databasePath);
    let rows;
    try {
      rows = await all(database, "SELECT id, remarks, syntheticMarker FROM grades ORDER BY id");
    } finally {
      await close(database);
    }
    const byId = Object.fromEntries(rows.map((row) => [row.id, row]));
    assert.equal(byId.marked.remarks, "Passed");
    assert.equal(byId.marked.syntheticMarker, marker);
    assert.equal(byId["marker-only"].remarks, null);
    assert.equal(byId["marker-only"].syntheticMarker, marker);
    assert.equal(byId["unknown-marker"].remarks, "[SYNTHETIC-DEMO:UNRECOGNIZED] Review");
    assert.equal(byId["unknown-marker"].syntheticMarker, null);
    assert.equal(byId["ordinary-brackets"].remarks, "[See Appendix A] Passed");

    const repeated = await applyAcademicRemarksMigration(databasePath, originalRows);
    assert.equal(repeated.extractedCount, 0);
    assert.equal(byId.marked.syntheticMarker, marker);

    const rollback = await rollbackAcademicRemarksMigration(databasePath, originalRows);
    assert.equal(rollback.restoredCount, 2);
    assert.equal(rollback.integrity, "ok");
    assert.equal(rollback.foreignKeyViolations, 0);
    assert.deepEqual(await readOriginalRows(databasePath), originalRows);
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
});
