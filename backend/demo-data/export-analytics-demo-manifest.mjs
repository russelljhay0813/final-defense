import fs from "node:fs";
import crypto from "node:crypto";
import path from "node:path";
import sqlite3 from "sqlite3";
import { fileURLToPath } from "node:url";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(scriptDir, "../..");
const databasePath = path.join(rootDir, "database", "piat-analytics-demo.sqlite");
const sourcePath = path.join(rootDir, "database", "piat.db");
const manifestPath = path.join(rootDir, "database", "piat-analytics-demo-manifest.csv");
const verificationPath = path.join(rootDir, "database", "piat-analytics-demo-verification.json");
const expectedMarker = "PIAT_ANALYTICS_DEMO_2027_SYNTHETIC_V1";

function openDatabase() {
  return new Promise((resolve, reject) => {
    const database = new sqlite3.Database(databasePath, sqlite3.OPEN_READONLY, (error) => {
      if (error) reject(error);
      else resolve(database);
    });
  });
}

function queryAll(database, sql, params = []) {
  return new Promise((resolve, reject) => {
    database.all(sql, params, (error, rows) => (error ? reject(error) : resolve(rows)));
  });
}

function queryOne(database, sql, params = []) {
  return new Promise((resolve, reject) => {
    database.get(sql, params, (error, row) => (error ? reject(error) : resolve(row)));
  });
}

function closeDatabase(database) {
  return new Promise((resolve, reject) => {
    database.close((error) => (error ? reject(error) : resolve()));
  });
}

function csvCell(value) {
  const text = value == null ? "" : String(value);
  return `"${text.replaceAll('"', '""')}"`;
}

function percentChange(current, previous) {
  return previous > 0 ? ((current - previous) / previous) * 100 : null;
}

function sourceHash() {
  return crypto.createHash("sha256").update(fs.readFileSync(sourcePath)).digest("hex");
}

async function main() {
  if (!fs.existsSync(databasePath)) throw new Error(`Demo database not found: ${databasePath}`);
  if (!fs.existsSync(sourcePath)) throw new Error(`Source database not found: ${sourcePath}`);
  if (fs.existsSync(manifestPath) || fs.existsSync(verificationPath)) {
    throw new Error("Demo manifest or verification output already exists; refusing to overwrite.");
  }
  const database = await openDatabase();
  try {
    const metadata = await queryAll(database, "SELECT key, value FROM syntheticDemoMetadata");
    const metadataMap = Object.fromEntries(metadata.map(({ key, value }) => [key, value]));
    if (metadataMap.marker !== expectedMarker) {
      throw new Error("The selected database is not marked as the expected synthetic demo.");
    }
    const currentSourceHash = sourceHash();

    const students = await queryAll(
      database,
      `SELECT s.id, s.studentId, s.firstName, s.lastName, s.status,
              application.yearLevel AS entryYearLevel,
              entryYear.code AS entryAcademicYear,
              program.name AS program
       FROM students s
       LEFT JOIN studentRegistrationApplications application ON application.studentId = s.id
       LEFT JOIN academicYears entryYear ON entryYear.id = application.academicYearId
       LEFT JOIN programs program ON program.id = application.programId
       ORDER BY s.studentId`,
    );
    const progressRows = await queryAll(
      database,
      `SELECT e.studentId, ay.code AS academicYear, sec.yearLevel
       FROM enrollments e
       JOIN subjectOfferings o ON o.id = e.subjectOfferingId
       JOIN sections sec ON sec.id = o.sectionId
       JOIN academicYears ay ON ay.id = o.academicYearId
       WHERE e.status IN ('enrolled', 'completed') AND o.status = 'active'
         AND ay.status = 'active'
       GROUP BY e.studentId, ay.code, sec.yearLevel
       ORDER BY ay.code, sec.yearLevel`,
    );
    const progressByStudent = new Map();
    for (const row of progressRows) {
      const progress = progressByStudent.get(row.studentId) || {};
      progress[row.academicYear] = row.yearLevel;
      progressByStudent.set(row.studentId, progress);
    }
    const csvRows = [
      [
        "synthetic_student_id",
        "synthetic_name",
        "program",
        "registration_year",
        "status",
        ...["2025-2026", "2026-2027"].map((year) => `${year}_year_level`),
        "enrolled_academic_years",
      ],
    ];
    for (const student of students) {
      const progress = progressByStudent.get(student.id) || {};
      csvRows.push([
        student.studentId,
        `${student.firstName} ${student.lastName}`,
        student.program || "Applicant without enrollment",
        student.entryAcademicYear || "",
        student.status,
        progress["2025-2026"] || "",
        progress["2026-2027"] || "",
        Object.keys(progress).length,
      ]);
    }

    const annualRows = await queryAll(
      database,
      `SELECT ay.code AS academicYear,
              COUNT(DISTINCT e.studentId) AS distinctStudents,
              COUNT(DISTINCT e.id) AS subjectEnrollmentRecords
       FROM academicYears ay
       LEFT JOIN subjectOfferings o ON o.academicYearId = ay.id AND o.status = 'active'
       LEFT JOIN enrollments e ON e.subjectOfferingId = o.id
         AND e.status IN ('enrolled', 'completed')
       WHERE ay.status = 'active'
       GROUP BY ay.id, ay.code
       ORDER BY ay.code`,
    );
    const annualComparison = annualRows.map((row, index, rows) => {
      const previous = rows[index - 1];
      return {
        academicYear: row.academicYear,
        distinctStudents: Number(row.distinctStudents),
        subjectEnrollmentRecords: Number(row.subjectEnrollmentRecords),
        studentChange: previous
          ? Number(row.distinctStudents) - Number(previous.distinctStudents)
          : null,
        studentChangePercent: previous
          ? percentChange(Number(row.distinctStudents), Number(previous.distinctStudents))
          : null,
        subjectEnrollmentRecordChange: previous
          ? Number(row.subjectEnrollmentRecords) - Number(previous.subjectEnrollmentRecords)
          : null,
        subjectEnrollmentRecordChangePercent: previous
          ? percentChange(
              Number(row.subjectEnrollmentRecords),
              Number(previous.subjectEnrollmentRecords),
            )
          : null,
      };
    });
    const programBreakdown = await queryAll(
      database,
      `SELECT ay.code AS academicYear, program.name AS program,
              COUNT(DISTINCT e.studentId) AS distinctStudents,
              COUNT(DISTINCT e.id) AS subjectEnrollmentRecords
       FROM academicYears ay
       CROSS JOIN programs program
       LEFT JOIN sections sec ON sec.programId = program.id
       LEFT JOIN subjectOfferings o ON o.sectionId = sec.id
         AND o.academicYearId = ay.id AND o.status = 'active'
       LEFT JOIN enrollments e ON e.subjectOfferingId = o.id
         AND e.status IN ('enrolled', 'completed')
       WHERE program.status = 'active' AND ay.status = 'active'
       GROUP BY ay.code, program.id, program.name
       ORDER BY ay.code, program.name`,
    );
    const yearLevelBreakdown = await queryAll(
      database,
      `SELECT ay.code AS academicYear, sec.yearLevel,
              COUNT(DISTINCT e.studentId) AS distinctStudents,
              COUNT(DISTINCT e.id) AS subjectEnrollmentRecords
       FROM academicYears ay
       LEFT JOIN subjectOfferings o ON o.academicYearId = ay.id AND o.status = 'active'
       LEFT JOIN sections sec ON sec.id = o.sectionId
       LEFT JOIN enrollments e ON e.subjectOfferingId = o.id
         AND e.status IN ('enrolled', 'completed')
       WHERE sec.yearLevel IS NOT NULL AND ay.status = 'active'
       GROUP BY ay.code, sec.yearLevel
       ORDER BY ay.code, sec.yearLevel`,
    );
    const applicationStatuses = await queryAll(
      database,
      "SELECT status, COUNT(*) AS count FROM students GROUP BY status ORDER BY status",
    );
    const tableRows = await queryAll(
      database,
      `SELECT tableName, COUNT(*) AS count
       FROM syntheticDemoRecords
       GROUP BY tableName
       ORDER BY tableName`,
    );
    const integrity = await queryOne(database, "PRAGMA integrity_check");
    const foreignKeyErrors = await queryAll(database, "PRAGMA foreign_key_check");
    const schemaTables = await queryOne(
      database,
      "SELECT COUNT(*) AS count FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'",
    );
    const recordCounts = await queryAll(
      database,
      `SELECT
         (SELECT COUNT(*) FROM enrollments) AS subjectEnrollmentRecords,
         (SELECT COUNT(*) FROM grades) AS gradeRows,
         (SELECT COUNT(*) FROM attendance) AS attendanceRows,
         (SELECT COUNT(*) FROM faculty) AS facultyRows,
         (SELECT COUNT(*) FROM studentRegistrationApplications) AS applicationRows`,
    );
    const verification = {
      marker: metadataMap.marker,
      createdAt: metadataMap.createdAt,
      sourceDatabaseHashAtCreation: metadataMap.sourceSchemaHash,
      currentSourceDatabaseHash: currentSourceHash,
      sourceDatabaseHashStillMatches: currentSourceHash === metadataMap.sourceSchemaHash,
      integrity: integrity.integrity_check,
      foreignKeyErrors: foreignKeyErrors.length,
      schemaTableCount: schemaTables.count,
      generatedRecordCounts: tableRows,
      recordCounts: recordCounts[0],
      applicationStudentStatusCounts: applicationStatuses,
      annualComparison,
      programBreakdown,
      yearLevelBreakdown,
      attendanceFormula: "(present + late) / (present + late + absent) * 100; excused excluded",
      gradeRule:
        "Finalized valid grade records only; PIAT period weights 30/30/40; missing periods omitted",
    };

    fs.writeFileSync(
      manifestPath,
      `${csvRows.map((row) => row.map(csvCell).join(",")).join("\r\n")}\r\n`,
      { flag: "wx" },
    );
    fs.writeFileSync(verificationPath, `${JSON.stringify(verification, null, 2)}\n`, {
      flag: "wx",
    });
    console.log(JSON.stringify({ manifestPath, verificationPath, annualComparison }, null, 2));
  } finally {
    await closeDatabase(database);
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
