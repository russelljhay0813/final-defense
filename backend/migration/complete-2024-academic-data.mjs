import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sqlite3 from "sqlite3";

const backendDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const repoDir = path.resolve(backendDir, "..");
const defaultDatabasePath = path.resolve(repoDir, "database", "piat.db");
const syntheticMarker = "[MOCK-DATA:PIAT-SYSTEM-TEST]";
const targetAcademicYear = "2024-2025";
const targetStudentCount = 100;
const yearLevels = ["1st Year", "2nd Year", "3rd Year"];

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
  const options = { databasePath: defaultDatabasePath, dryRun: false };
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

function stableNumber(value, modulo) {
  const digest = crypto.createHash("sha256").update(String(value)).digest();
  return digest.readUInt32BE(0) % modulo;
}

function getGrade(studentId, subjectId) {
  const value = stableNumber(`${studentId}:${subjectId}`, 100);
  if (value < 7) {
    return { grade: null, status: "draft", remarks: "Incomplete" };
  }
  if (value < 17) {
    return {
      grade: 65 + (value % 10),
      status: "finalized",
      remarks: "Failed",
    };
  }
  return {
    grade: 75 + (value % 21),
    status: "finalized",
    remarks: "Passed",
  };
}

function getAttendanceStatus(studentId, subjectId, dateIndex) {
  const value = stableNumber(`${studentId}:${subjectId}:${dateIndex}`, 100);
  if (value < 5) return "absent";
  if (value < 10) return "late";
  if (value < 13) return "excused";
  return "present";
}

async function countDistinctStudents(database) {
  const row = await get(
    database,
    `SELECT COUNT(DISTINCT e.studentId) AS count
     FROM enrollments e
     JOIN subjectOfferings o ON o.id = e.subjectOfferingId
     JOIN academicYears ay ON ay.id = o.academicYearId
     WHERE ay.code = ?`,
    [targetAcademicYear],
  );
  return Number(row?.count || 0);
}

async function countPrograms(database) {
  const row = await get(
    database,
    `SELECT COUNT(DISTINCT p.id) AS count
     FROM enrollments e
     JOIN subjectOfferings o ON o.id = e.subjectOfferingId
     JOIN academicYears ay ON ay.id = o.academicYearId
     JOIN sections sec ON sec.id = o.sectionId
     JOIN programs p ON p.id = sec.programId
     WHERE ay.code = ?`,
    [targetAcademicYear],
  );
  return Number(row?.count || 0);
}

async function removeSyntheticAcademicData(database, studentIds, academicYearId) {
  const placeholders = studentIds.map(() => "?").join(",");
  await execute(
    database,
    `DELETE FROM grades
     WHERE studentId IN (${placeholders})
       AND subjectOfferingId IN (
         SELECT id FROM subjectOfferings WHERE academicYearId = ?
       )`,
    [...studentIds, academicYearId],
  );
  await execute(
    database,
    `DELETE FROM attendance
     WHERE studentId IN (${placeholders})
       AND subjectOfferingId IN (
         SELECT id FROM subjectOfferings WHERE academicYearId = ?
       )`,
    [...studentIds, academicYearId],
  );
  await execute(
    database,
    `DELETE FROM academicRecords
     WHERE studentId IN (${placeholders}) AND academicYearId = ?`,
    [...studentIds, academicYearId],
  );
  await execute(
    database,
    `DELETE FROM enrollments
     WHERE studentId IN (${placeholders})
       AND subjectOfferingId IN (
         SELECT id FROM subjectOfferings WHERE academicYearId = ?
       )`,
    [...studentIds, academicYearId],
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
    const studentCount = await countDistinctStudents(database);
    const programCount = await countPrograms(database);
    if (studentCount !== targetStudentCount) {
      throw new Error(`EXPECTED_${targetStudentCount}_STUDENTS_FOUND_${studentCount}`);
    }
    if (programCount > 1) {
      process.stdout.write(
        `${JSON.stringify({
          mode: "already-complete",
          academicYear: targetAcademicYear,
          studentCount,
          programCount,
        })}\n`,
      );
      return;
    }

    const academicYear = await get(
      database,
      "SELECT id, code FROM academicYears WHERE code = ?",
      [targetAcademicYear],
    );
    if (!academicYear) throw new Error("ACADEMIC_YEAR_NOT_FOUND");

    const semesters = await all(
      database,
      `SELECT id, code, name, sequence
       FROM semesters
       WHERE academicYearId = ? AND status = 'active'
       ORDER BY sequence`,
      [academicYear.id],
    );
    if (semesters.length !== 2) throw new Error("REQUIRED_SEMESTERS_MISSING");

    const programs = await all(
      database,
      "SELECT id, name FROM programs WHERE status = 'active' ORDER BY name",
    );
    if (programs.length !== 5) throw new Error(`EXPECTED_5_PROGRAMS_FOUND_${programs.length}`);

    const faculty = await all(
      database,
      "SELECT id FROM faculty WHERE status = 'active' ORDER BY id",
    );
    if (faculty.length === 0) throw new Error("ACTIVE_FACULTY_MISSING");

    const syntheticStudents = await all(
      database,
      `SELECT DISTINCT s.id, s.studentId,
              COALESCE(
                (SELECT sec.yearLevel
                 FROM enrollments studentEnrollment
                 JOIN subjectOfferings studentOffering ON studentOffering.id = studentEnrollment.subjectOfferingId
                 JOIN sections sec ON sec.id = studentOffering.sectionId
                 WHERE studentEnrollment.studentId = s.id
                   AND studentOffering.academicYearId = ?
                 ORDER BY studentOffering.id
                 LIMIT 1),
                '1st Year'
              ) AS yearLevel
       FROM students s
       JOIN enrollments e ON e.studentId = s.id
       JOIN subjectOfferings o ON o.id = e.subjectOfferingId
       WHERE o.academicYearId = ?
         AND s.reviewNote LIKE ?
       ORDER BY s.studentId`,
      [academicYear.id, academicYear.id, `%${syntheticMarker}%`],
    );
    if (syntheticStudents.length !== 70) {
      throw new Error(`EXPECTED_70_MARKED_STUDENTS_FOUND_${syntheticStudents.length}`);
    }

    const assignedStudents = syntheticStudents.map((student, index) => ({
      ...student,
      programId: programs[index % programs.length].id,
      programName: programs[index % programs.length].name,
    }));

    const curriculum = await all(
      database,
      `SELECT c.programId, c.yearLevel, c.semester, c.subjectId,
              s.code AS subjectCode, s.title AS subjectTitle, s.units
       FROM curriculum c
       JOIN subjects s ON s.id = c.subjectId
       WHERE c.programId IN (${programs.map(() => "?").join(",")})
       ORDER BY c.programId,c.yearLevel,c.semester,s.code`,
      programs.map((program) => program.id),
    );
    if (curriculum.length === 0) throw new Error("CURRICULUM_MISSING");

    const sectionMap = new Map();
    const offeringMap = new Map();
    let offeringIndex = 0;
    let enrollmentCount = 0;
    let gradeCount = 0;
    let attendanceCount = 0;
    let academicRecordCount = 0;

    if (!options.dryRun) {
      await execute(database, "BEGIN IMMEDIATE");
      try {
        await removeSyntheticAcademicData(
          database,
          assignedStudents.map((student) => student.id),
          academicYear.id,
        );

        for (const program of programs) {
          for (const yearLevel of yearLevels) {
            for (const semester of semesters) {
              const sectionCode = `HIST24-${crypto
                .createHash("md5")
                .update(`${program.id}:${yearLevel}:${semester.id}`)
                .digest("hex")
                .slice(0, 10)
                .toUpperCase()}`;
              const sectionId = crypto.randomUUID();
              await execute(
                database,
                `INSERT INTO sections
                   (id, code, name, programId, yearLevel, semesterId, academicYearId, status, createdAt)
                 VALUES (?, ?, ?, ?, ?, ?, ?, 'active', ?)`,
                [
                  sectionId,
                  sectionCode,
                  `${yearLevel} - Historical Section`,
                  program.id,
                  yearLevel,
                  semester.id,
                  academicYear.id,
                  Date.now(),
                ],
              );
              sectionMap.set(`${program.id}:${yearLevel}:${semester.id}`, sectionId);

              const items = curriculum.filter(
                (item) =>
                  item.programId === program.id &&
                  item.yearLevel === yearLevel &&
                  (item.semester === semester.code ||
                    item.semester === semester.name ||
                    item.semester === "1st Semester" && semester.sequence === 1 ||
                    item.semester === "2nd Semester" && semester.sequence === 2),
              );
              for (const item of items) {
                const offeringId = crypto.randomUUID();
                const assignedFaculty = faculty[offeringIndex % faculty.length];
                await execute(
                  database,
                  `INSERT INTO subjectOfferings
                     (id, subjectId, academicYearId, semesterId, sectionId, facultyId, schedule, room, status, createdAt)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'active', ?)`,
                  [
                    offeringId,
                    item.subjectId,
                    academicYear.id,
                    semester.id,
                    sectionId,
                    assignedFaculty.id,
                    `${offeringIndex % 2 === 0 ? "Mon/Wed" : "Tue/Thu"} 08:00-09:30`,
                    `${program.name.includes("Multimedia") ? "LAB" : "RM"}-${100 + (offeringIndex % 20)}`,
                    Date.now(),
                  ],
                );
                offeringMap.set(
                  `${program.id}:${yearLevel}:${semester.id}:${item.subjectId}`,
                  offeringId,
                );
                offeringIndex += 1;
              }
            }
          }
        }

        for (const student of assignedStudents) {
          for (const semester of semesters) {
            const sectionId = sectionMap.get(
              `${student.programId}:${student.yearLevel}:${semester.id}`,
            );
            const semesterOfferings = [...offeringMap.entries()]
              .filter(([key]) =>
                key.startsWith(`${student.programId}:${student.yearLevel}:${semester.id}:`),
              )
              .map(([, offeringId]) => offeringId);

            for (const offeringId of semesterOfferings) {
              const enrollmentId = crypto.randomUUID();
              await execute(
                database,
                `INSERT INTO enrollments (id, studentId, subjectOfferingId, status, enrolledAt)
                 VALUES (?, ?, ?, 'completed', ?)`,
                [enrollmentId, student.id, offeringId, Date.now()],
              );
              enrollmentCount += 1;

              const subjectId = await get(
                database,
                "SELECT subjectId FROM subjectOfferings WHERE id = ?",
                [offeringId],
              );
              const grade = getGrade(student.id, subjectId.subjectId);
              await execute(
                database,
                `INSERT INTO grades
                   (id, studentId, subjectOfferingId, grade, remarks, period, type, component,
                    maxPoints, status, submittedAt)
                 VALUES (?, ?, ?, ?, ?, 'overall', 'overall', NULL, 100, ?, ?)`,
                [
                  crypto.randomUUID(),
                  student.id,
                  offeringId,
                  grade.grade,
                  grade.remarks,
                  grade.status,
                  Date.now(),
                ],
              );
              gradeCount += 1;

              const baseDate =
                semester.sequence === 1 ? "2024-07-" : "2025-01-";
              for (let dateIndex = 1; dateIndex <= 6; dateIndex += 1) {
                await execute(
                  database,
                  `INSERT INTO attendance
                     (id, studentId, subjectOfferingId, date, time, status, updatedAt)
                   VALUES (?, ?, ?, ?, '08:00', ?, ?)`,
                  [
                    crypto.randomUUID(),
                    student.id,
                    offeringId,
                    `${baseDate}${String(dateIndex * 4).padStart(2, "0")}`,
                    getAttendanceStatus(student.id, subjectId.subjectId, dateIndex),
                    Date.now(),
                  ],
                );
                attendanceCount += 1;
              }
            }
          }

          await execute(
            database,
            `INSERT INTO academicRecords
               (id, studentId, academicYearId, recordType, summary, createdAt)
             VALUES (?, ?, ?, 'summary', ?, ?)`,
            [
              crypto.randomUUID(),
              student.id,
              academicYear.id,
              `Historical academic record for ${targetAcademicYear} - ${student.yearLevel}.`,
              Date.now(),
            ],
          );
          academicRecordCount += 1;
        }

        await execute(database, "COMMIT");
      } catch (error) {
        await execute(database, "ROLLBACK");
        throw error;
      }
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
          academicYear: targetAcademicYear,
          studentCount,
          programCount: options.dryRun ? 1 : await countPrograms(database),
          syntheticStudentsRebalanced: assignedStudents.length,
          offeringsCreated: options.dryRun ? 0 : offeringIndex,
          enrollmentsCreated: options.dryRun ? 0 : enrollmentCount,
          gradesCreated: options.dryRun ? 0 : gradeCount,
          attendanceCreated: options.dryRun ? 0 : attendanceCount,
          academicRecordsCreated: options.dryRun ? 0 : academicRecordCount,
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
  process.stderr.write(`${error?.message || "HISTORICAL_ACADEMIC_COMPLETION_FAILED"}\n`);
  process.exitCode = 1;
});
