import crypto from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sqlite3 from "sqlite3";
import { extractSyntheticGradeProvenance } from "../grades/provenance.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const actualDatabasePath = path.join(root, "database", "piat.db");
const markerPattern = /\[[^\]\r\n]*(?:SYNTHETIC|MOCK|DEMO|GENERATED)[^\]\r\n]*\]/gi;
const recognizedMarkers = new Set(
  extractSyntheticGradeProvenance(
    "[SYNTHETIC-DEMO:JOYCE-HISTORY][MOCK-DATA:PIAT-SYSTEM-TEST][MOCK-DATA:FACULTY-TEACHING-HISTORY]",
  ).markers,
);

function openDatabase(databasePath) {
  return new Promise((resolve, reject) => {
    const database = new sqlite3.Database(databasePath, sqlite3.OPEN_READWRITE, (error) =>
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

function get(database, sql, parameters = []) {
  return new Promise((resolve, reject) => {
    database.get(sql, parameters, (error, row) => (error ? reject(error) : resolve(row)));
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

function executeSql(database, sql) {
  return new Promise((resolve, reject) => {
    database.exec(sql, (error) => (error ? reject(error) : resolve()));
  });
}

async function sha256(filePath) {
  const contents = await readFile(filePath);
  return crypto.createHash("sha256").update(contents).digest("hex");
}

async function ensureProvenanceColumn(database) {
  const columns = await all(database, "PRAGMA table_info(grades)");
  if (!columns.some((column) => column.name === "syntheticMarker")) {
    await execute(database, "ALTER TABLE grades ADD COLUMN syntheticMarker TEXT");
  }
}

function countMarkers(rows) {
  const unknown = new Set();
  let ambiguous = 0;
  for (const row of rows) {
    const tags = String(row.remarks || "").match(markerPattern) || [];
    const candidates = [...new Set(tags.filter((tag) => !recognizedMarkers.has(tag)))];
    if (candidates.length) unknown.add(row.id);

    const recognized = extractSyntheticGradeProvenance(row.remarks).markers;
    if (recognized.length > 1) ambiguous += 1;
  }
  return { unknownRecordCount: unknown.size, ambiguousRecordCount: ambiguous };
}

function sameGradeValues(left, right) {
  const fields = [
    "id",
    "studentId",
    "subjectOfferingId",
    "grade",
    "status",
    "period",
    "type",
    "component",
    "maxPoints",
    "submittedAt",
  ];
  return fields
    .filter((field) => Object.prototype.hasOwnProperty.call(left, field))
    .every((field) => left[field] === right[field]);
}

function expectedCleanRemark(originalRemark) {
  const extracted = extractSyntheticGradeProvenance(originalRemark);
  return extracted.markers.length === 1 ? extracted.remark : originalRemark;
}

async function validateManifestRows(database, manifestRows) {
  for (const original of manifestRows) {
    const current = await get(
      database,
      `SELECT id, studentId, subjectOfferingId, grade, remarks, status, period, type,
              component, maxPoints, submittedAt, syntheticMarker
       FROM grades WHERE id = ?`,
      [original.id],
    );
    if (!current) throw new Error(`BASELINE_GRADE_MISSING:${original.id}`);

    const cleanedRemark = expectedCleanRemark(original.remarks);
    const originalState =
      current.remarks === original.remarks &&
      (current.syntheticMarker === null || current.syntheticMarker === undefined);
    const migratedState =
      current.remarks === cleanedRemark &&
      current.syntheticMarker === extractSyntheticGradeProvenance(original.remarks).marker;

    if (!sameGradeValues(original, current) || (!originalState && !migratedState)) {
      throw new Error(`GRADE_BASELINE_MISMATCH:${original.id}`);
    }
  }
}

export async function applyAcademicRemarksMigration(databasePath, manifestRows) {
  const database = await openDatabase(databasePath);
  let inTransaction = false;
  try {
    await executeSql(database, "PRAGMA foreign_keys = ON; BEGIN IMMEDIATE;");
    inTransaction = true;

    const integrity = await all(database, "PRAGMA integrity_check");
    const foreignKeys = await all(database, "PRAGMA foreign_key_check");
    if (integrity.length !== 1 || integrity[0].integrity_check !== "ok" || foreignKeys.length) {
      throw new Error("DATABASE_INTEGRITY_CHECK_FAILED");
    }

    await ensureProvenanceColumn(database);
    await validateManifestRows(database, manifestRows);

    const markerRows = await all(
      database,
      "SELECT id, remarks, syntheticMarker FROM grades WHERE remarks IS NOT NULL",
    );
    const manifestIds = new Set(manifestRows.map((row) => row.id));
    for (const row of markerRows) {
      if (extractSyntheticGradeProvenance(row.remarks).markers.length && !manifestIds.has(row.id)) {
        throw new Error(`UNMANIFESTED_GRADE_MARKER:${row.id}`);
      }
    }
    const classification = countMarkers(markerRows);
    let extractedCount = 0;
    let markerOnlyCount = 0;
    const extractedMarkers = new Map();

    for (const row of markerRows) {
      const { markers, marker, remark } = extractSyntheticGradeProvenance(row.remarks);
      if (!markers.length) continue;
      if (markers.length !== 1 || !marker) continue;
      if (row.syntheticMarker && row.syntheticMarker !== marker) {
        throw new Error(`PROVENANCE_CONFLICT:${row.id}`);
      }
      if (row.remarks !== remark || row.syntheticMarker !== marker) {
        await execute(database, "UPDATE grades SET remarks = ?, syntheticMarker = ? WHERE id = ?", [
          remark,
          marker,
          row.id,
        ]);
      }
      extractedMarkers.set(row.id, marker);
      extractedCount += 1;
      if (remark === null) markerOnlyCount += 1;
    }

    for (const [gradeId, marker] of extractedMarkers) {
      const current = await get(
        database,
        "SELECT remarks, syntheticMarker FROM grades WHERE id = ?",
        [gradeId],
      );
      if (
        !current ||
        extractSyntheticGradeProvenance(current.remarks).markers.length ||
        current.syntheticMarker !== marker
      ) {
        throw new Error(`PROVENANCE_POSTCHECK_FAILED:${gradeId}`);
      }
    }

    const foreignKeysAfter = await all(database, "PRAGMA foreign_key_check");
    const integrityAfter = await all(database, "PRAGMA integrity_check");
    if (
      foreignKeysAfter.length ||
      integrityAfter.length !== 1 ||
      integrityAfter[0].integrity_check !== "ok"
    ) {
      throw new Error("POST_MIGRATION_INTEGRITY_CHECK_FAILED");
    }

    await executeSql(database, "COMMIT");
    inTransaction = false;
    return {
      extractedCount,
      markerOnlyCount,
      ...classification,
      integrity: integrityAfter[0].integrity_check,
      foreignKeyViolations: foreignKeysAfter.length,
    };
  } catch (error) {
    if (inTransaction) {
      await executeSql(database, "ROLLBACK").catch(() => {});
    }
    throw error;
  } finally {
    await close(database);
  }
}

export async function rollbackAcademicRemarksMigration(databasePath, manifestRows) {
  const database = await openDatabase(databasePath);
  let inTransaction = false;
  try {
    await executeSql(database, "PRAGMA foreign_keys = ON; BEGIN IMMEDIATE;");
    inTransaction = true;
    await ensureProvenanceColumn(database);

    let restoredCount = 0;
    for (const original of manifestRows) {
      const extraction = extractSyntheticGradeProvenance(original.remarks);
      if (extraction.markers.length !== 1) continue;
      const current = await get(
        database,
        `SELECT id, studentId, subjectOfferingId, grade, remarks, status, period, type,
                component, maxPoints, submittedAt, syntheticMarker
         FROM grades WHERE id = ?`,
        [original.id],
      );
      if (!current) throw new Error(`BASELINE_GRADE_MISSING:${original.id}`);
      if (!sameGradeValues(original, current)) {
        throw new Error(`GRADE_BASELINE_MISMATCH:${original.id}`);
      }

      if (current.remarks !== extraction.remark || current.syntheticMarker !== extraction.marker) {
        throw new Error(`MIGRATED_GRADE_MISMATCH:${original.id}`);
      }
      await execute(
        database,
        "UPDATE grades SET remarks = ?, syntheticMarker = NULL WHERE id = ?",
        [original.remarks, original.id],
      );
      restoredCount += 1;
    }

    const foreignKeys = await all(database, "PRAGMA foreign_key_check");
    const integrity = await all(database, "PRAGMA integrity_check");
    if (foreignKeys.length || integrity.length !== 1 || integrity[0].integrity_check !== "ok") {
      throw new Error("ROLLBACK_INTEGRITY_CHECK_FAILED");
    }
    await executeSql(database, "COMMIT");
    inTransaction = false;
    return {
      restoredCount,
      integrity: integrity[0].integrity_check,
      foreignKeyViolations: foreignKeys.length,
    };
  } catch (error) {
    if (inTransaction) {
      await executeSql(database, "ROLLBACK").catch(() => {});
    }
    throw error;
  } finally {
    await close(database);
  }
}

async function loadManifest(manifestPath) {
  const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
  if (!Array.isArray(manifest.records) || !manifest.records.length) {
    throw new Error("VALID_ORIGINAL_RECORD_MANIFEST_REQUIRED");
  }
  return manifest;
}

function parseArguments(argv) {
  const options = {};
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === "--apply" || argument === "--rollback") {
      if (options.mode) throw new Error("CHOOSE_APPLY_OR_ROLLBACK");
      options.mode = argument.slice(2);
    } else if (argument.startsWith("--")) {
      const value = argv[index + 1];
      if (!value || value.startsWith("--")) throw new Error(`VALUE_REQUIRED:${argument}`);
      options[argument.slice(2)] = value;
      index += 1;
    } else {
      throw new Error(`UNKNOWN_ARGUMENT:${argument}`);
    }
  }
  return options;
}

async function main() {
  const options = parseArguments(process.argv.slice(2));
  if (!options.mode) {
    throw new Error(
      "Usage: --apply --backup <file> --expected-sha256 <hash> --expected-backup-sha256 <hash> --manifest <file> | --rollback --manifest <file>",
    );
  }

  const databasePath = path.resolve(options.db || actualDatabasePath);
  if (databasePath !== actualDatabasePath) {
    throw new Error("THIS_SCRIPT_ONLY_MODIFIES_DATABASE_PIAT_DB");
  }

  if (!options.manifest) throw new Error("ORIGINAL_RECORD_MANIFEST_REQUIRED");
  const manifestPath = path.resolve(options.manifest);
  const manifest = await loadManifest(manifestPath);

  if (options.mode === "apply") {
    if (!options.backup || !options["expected-sha256"] || !options["expected-backup-sha256"]) {
      throw new Error("BACKUP_AND_EXPECTED_HASHES_REQUIRED");
    }
    const backupPath = path.resolve(options.backup);
    if ((await sha256(databasePath)) !== options["expected-sha256"]) {
      throw new Error("DATABASE_HASH_MISMATCH");
    }
    if ((await sha256(backupPath)) !== options["expected-backup-sha256"]) {
      throw new Error("BACKUP_HASH_MISMATCH");
    }
    if (path.resolve(manifest.sourceDatabase) !== databasePath) {
      throw new Error("MANIFEST_DATABASE_MISMATCH");
    }
    if (
      (manifest.databaseSha256 && manifest.databaseSha256 !== options["expected-sha256"]) ||
      (manifest.backupSha256 && manifest.backupSha256 !== options["expected-backup-sha256"])
    ) {
      throw new Error("MANIFEST_CHECKSUM_MISMATCH");
    }
    console.log(
      JSON.stringify(await applyAcademicRemarksMigration(databasePath, manifest.records)),
    );
    return;
  }

  if (options.mode === "rollback") {
    console.log(
      JSON.stringify(await rollbackAcademicRemarksMigration(databasePath, manifest.records)),
    );
    return;
  }

  throw new Error("UNSUPPORTED_MIGRATION_MODE");
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
