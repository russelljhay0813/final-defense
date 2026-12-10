import "dotenv/config";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import sqlite3 from "sqlite3";
import { fileURLToPath } from "node:url";
import { hashPassword } from "../password-auth.js";

const backendDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const root = path.resolve(backendDir, "..");
const defaultDatabase = path.join(root, "database", "piat.db");
const legacyDatabase = path.join(backendDir, "piat.db");
const sourcePath = process.env.PIAT_DB_PATH
  ? path.resolve(process.cwd(), process.env.PIAT_DB_PATH)
  : (await fs.stat(legacyDatabase).catch(() => null))
    ? legacyDatabase
    : defaultDatabase;
const demoPath = path.resolve(
  root,
  process.env.PIAT_JOYCE_DEMO_DB_PATH ||
    path.join("database", "piat-joyce-cruz-teaching-history-demo.sqlite"),
);
const marker = "[SYNTHETIC-DEMO:JOYCE-HISTORY]";
const years = ["2024-2025", "2025-2026", "2026-2027", "2027-2028"];
const classSizes = [15, 20, 25, 30];
const fictionalStudents = [
  ["Althea", "Cruz"],
  ["Beatriz", "Santos"],
  ["Carlo", "Reyes"],
  ["Danica", "Garcia"],
  ["Elias", "Mendoza"],
  ["Francesca", "Navarro"],
  ["Gabriel", "Bautista"],
  ["Hannah", "Aquino"],
  ["Iñigo", "Castillo"],
  ["Jasmine", "Flores"],
  ["Kenji", "Lim"],
  ["Lourdes", "Ramos"],
  ["Miguel", "Torres"],
  ["Nadine", "Mercado"],
  ["Paolo", "Pascual"],
  ["Rafael", "Rivera"],
  ["Sofia", "Villanueva"],
  ["Tristan", "Domingo"],
  ["Valerie", "Salazar"],
  ["Xavier", "Tan"],
  ["Andrea", "Dela Cruz"],
  ["Benedict", "Santiago"],
  ["Camille", "Manalo"],
  ["Darius", "Villanueva"],
  ["Erika", "Soriano"],
  ["Felix", "Mercado"],
  ["Giselle", "Pascual"],
  ["Harold", "Aguilar"],
  ["Iris", "Rivera"],
  ["Jonas", "Torres"],
];

if (process.env.DATABASE_URL && !process.env.PIAT_DB_PATH) {
  throw new Error(
    "Refusing to seed from DATABASE_URL. Set PIAT_DB_PATH to the verified local SQLite application database.",
  );
}
if (!(await fs.stat(sourcePath).catch(() => null))) {
  throw new Error(`Configured local SQLite source does not exist: ${sourcePath}`);
}
if (sourcePath.toLowerCase() === demoPath.toLowerCase()) {
  throw new Error("The isolated demo path must not be the configured source database.");
}

async function sha256(filePath) {
  return crypto
    .createHash("sha256")
    .update(await fs.readFile(filePath))
    .digest("hex");
}

function openReadOnly(filePath) {
  return new Promise((resolve, reject) => {
    const database = new sqlite3.Database(filePath, sqlite3.OPEN_READONLY, (error) => {
      if (error) reject(error);
      else resolve(database);
    });
  });
}

function backupDatabase(source, destination) {
  return new Promise((resolve, reject) => {
    const database = new sqlite3.Database(source, sqlite3.OPEN_READONLY, (openError) => {
      if (openError) return reject(openError);
      let completed = false;
      const finish = (error) => {
        if (completed) return;
        completed = true;
        database.close((closeError) => {
          const failure = error || closeError;
          if (failure) reject(failure);
          else resolve();
        });
      };
      const backup = database.backup(destination, (initializeError) => {
        if (initializeError) return finish(initializeError);
        const step = () => {
          backup.step(-1, (stepError, done) => {
            if (stepError) return finish(stepError);
            if (done) backup.finish(finish);
            else step();
          });
        };
        step();
      });
      backup.once("error", finish);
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

function close(database) {
  return new Promise((resolve, reject) => {
    database.close((error) => (error ? reject(error) : resolve()));
  });
}

const sourceHashBefore = await sha256(sourcePath);
const sourceDb = await openReadOnly(sourcePath);
let sourceJoyce;
let sourceOfferingIds;
let sourceCurrentTerm;
let sourcePrograms;
let sourceCurriculum;
try {
  sourceJoyce = await get(
    sourceDb,
    `SELECT f.id AS facultyId, f.userId, u.id AS userId, u.role, u.status
     FROM faculty f JOIN users u ON u.id=f.userId
     WHERE lower(u.email)=lower(?)`,
    ["joyce.cruz@piat.edu.ph"],
  );
  if (!sourceJoyce || sourceJoyce.role !== "faculty" || sourceJoyce.status !== "active") {
    throw new Error("The configured source does not contain an active Joyce Cruz faculty account.");
  }
  sourceOfferingIds = await all(
    sourceDb,
    `SELECT id, subjectId, academicYearId, semesterId, sectionId, facultyId, schedule, room, status
     FROM subjectOfferings
     WHERE facultyId=? AND id NOT LIKE 'demo-joyce-offering-%' ORDER BY id`,
    [sourceJoyce.facultyId],
  );
  const sourceTerms = await all(
    sourceDb,
    `SELECT a.code AS academicYear, sem.name AS semester
     FROM subjectOfferings o
     JOIN academicYears a ON a.id=o.academicYearId
     JOIN semesters sem ON sem.id=o.semesterId
     WHERE o.facultyId=? AND o.id NOT LIKE 'demo-joyce-offering-%'`,
    [sourceJoyce.facultyId],
  );
  sourceCurrentTerm = await get(sourceDb, "SELECT value FROM settings WHERE key='academicYear'");
  const currentSemester = await get(sourceDb, "SELECT value FROM settings WHERE key='semester'");
  sourceCurrentTerm = {
    academicYear: sourceCurrentTerm?.value,
    semester: currentSemester?.value,
  };
  sourcePrograms = await all(
    sourceDb,
    "SELECT id, name FROM programs WHERE status='active' ORDER BY name",
  );
  sourceCurriculum = await all(
    sourceDb,
    `SELECT c.programId, p.name AS programName, c.yearLevel, c.semester,
            c.subjectId, s.code AS subjectCode, s.title AS subjectTitle, s.units
     FROM curriculum c
     JOIN programs p ON p.id=c.programId
     JOIN subjects s ON s.id=c.subjectId
     WHERE p.status='active'
     ORDER BY p.name, c.yearLevel, c.semester, s.code`,
  );
} finally {
  await close(sourceDb);
}
if (!sourceOfferingIds || sourceOfferingIds.length !== 8) {
  throw new Error(
    `Expected Joyce's original 8 offerings; found ${sourceOfferingIds?.length ?? 0}.`,
  );
}
if (sourcePrograms.length < 2 || sourceCurriculum.length === 0) {
  throw new Error("The source database lacks active program curriculum reference data.");
}

await fs.mkdir(path.dirname(demoPath), { recursive: true });
const priorDemo = await fs.stat(demoPath).catch(() => null);
let backupPath = null;
if (priorDemo) {
  const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
  backupPath = `${demoPath}.backup-${timestamp}`;
  await backupDatabase(demoPath, backupPath);
  await fs.rm(demoPath);
}
await backupDatabase(sourcePath, demoPath);
process.env.PIAT_DB_PATH = demoPath;
const dbApi = await import("../db.js");
const db = await dbApi.openDb();
await dbApi.initDb(db);

try {
  for (const [table, column] of [
    ["attendance", "subjectOfferingId"],
    ["grades", "subjectOfferingId"],
    ["enrollments", "subjectOfferingId"],
    ["academicRecords", "subjectOfferingId"],
  ]) {
    await dbApi.run(
      db,
      `DELETE FROM ${table}
       WHERE ${column} LIKE 'demo-joyce-offering-%'
          OR id LIKE 'demo-joyce-${table === "attendance" ? "attendance" : table === "grades" ? "grade" : table === "enrollments" ? "enrollment" : "record"}-%'`,
    );
  }
  await dbApi.run(db, "DELETE FROM subjectOfferings WHERE id LIKE 'demo-joyce-offering-%'");
  await dbApi.run(db, "DELETE FROM sections WHERE id LIKE 'demo-joyce-section-%'");
  await dbApi.run(
    db,
    "DELETE FROM studentRegistrationApplications WHERE studentId LIKE 'demo-joyce-student-%'",
  );
  await dbApi.run(db, "DELETE FROM students WHERE id LIKE 'demo-joyce-student-%'");
  await dbApi.run(db, "DELETE FROM semesters WHERE id LIKE 'demo-joyce-sem-%'");
  await dbApi.run(db, "DELETE FROM academicYears WHERE id LIKE 'demo-joyce-ay-%'");
  await dbApi.run(
    db,
    "DELETE FROM semesters WHERE code='Summer (2024-2025)' AND academicYearId IS NULL",
  );

  const now = Date.now();
  for (const yearCode of years) {
    const found = await dbApi.get(db, "SELECT id FROM academicYears WHERE code=?", [yearCode]);
    if (!found && yearCode === "2024-2025") {
      await dbApi.run(
        db,
        `INSERT INTO academicYears (id,code,name,startDate,endDate,status,createdAt)
         VALUES (?,?,?,?,?,'inactive',?)`,
        [
          "demo-joyce-ay-2024-2025",
          "2024-2025",
          `Academic Year 2024-2025 ${marker}`,
          "2024-08-01",
          "2025-05-31",
          now,
        ],
      );
    } else if (!found) {
      throw new Error(`Required academic year ${yearCode} is missing from source reference data.`);
    }
  }

  const periodIds = new Map();
  for (const yearCode of years) {
    const year = await dbApi.get(db, "SELECT id FROM academicYears WHERE code=?", [yearCode]);
    for (const sequence of [1, 2]) {
      let semester = await dbApi.get(
        db,
        "SELECT id,name,sequence FROM semesters WHERE academicYearId=? AND sequence=? ORDER BY id LIMIT 1",
        [year.id, sequence],
      );
      if (!semester && yearCode === "2024-2025") {
        const name = sequence === 1 ? "First Semester" : "Second Semester";
        const code = `${sequence === 1 ? "1st" : "2nd"} Semester (2024-2025) ${marker}`;
        const id = `demo-joyce-sem-2024-2025-${sequence}`;
        await dbApi.run(
          db,
          `INSERT INTO semesters (id,code,name,sequence,academicYearId,status,createdAt)
           VALUES (?,?,?,?,?,'inactive',?)`,
          [id, code, name, sequence, year.id, now],
        );
        semester = { id, name, sequence };
      }
      if (!semester) {
        throw new Error(`${yearCode} is missing semester sequence ${sequence}.`);
      }
      periodIds.set(`${yearCode}:${sequence}`, { yearId: year.id, semesterId: semester.id });
    }
  }
  const firstAcademicYear = await dbApi.get(
    db,
    "SELECT id FROM academicYears WHERE code='2024-2025'",
  );
  const summerSemester = await dbApi.get(
    db,
    "SELECT id FROM semesters WHERE academicYearId=? AND sequence=3",
    [firstAcademicYear.id],
  );
  if (!summerSemester) {
    await dbApi.run(
      db,
      `INSERT INTO semesters (id,code,name,sequence,academicYearId,status,createdAt)
       VALUES (?,?,?,3,?,'inactive',?)`,
      [
        "demo-joyce-sem-2024-2025-3",
        `Summer (2024-2025) ${marker}`,
        "Summer Term",
        firstAcademicYear.id,
        now,
      ],
    );
  }

  const studentIds = [];
  for (let index = 0; index < fictionalStudents.length; index += 1) {
    const [firstName, lastName] = fictionalStudents[index];
    const id = `demo-joyce-student-${String(index + 1).padStart(3, "0")}`;
    const studentId = `DEMO-JC-${String(index + 1).padStart(4, "0")}`;
    const student = await dbApi.get(db, "SELECT id FROM students WHERE id=?", [id]);
    if (!student) {
      await dbApi.run(
        db,
        `INSERT INTO students
          (id,studentId,firstName,lastName,email,password,gender,nationality,educationLevel,status,submittedAt)
         VALUES (?,?,?,?,?,?,?,'Filipino','College','approved',?)`,
        [
          id,
          studentId,
          firstName,
          lastName,
          `${studentId.toLowerCase()}@example.test`,
          hashPassword(crypto.randomBytes(24).toString("hex")),
          index % 2 === 0 ? "Female" : "Male",
          now,
        ],
      );
    }
    studentIds.push({ id, studentId, firstName, lastName });
  }

  const semesterLabels = new Map([
    [1, ["1st Semester", "First Semester"]],
    [2, ["2nd Semester", "Second Semester"]],
  ]);
  let newOfferingCount = 0;
  for (let yearIndex = 0; yearIndex < years.length; yearIndex += 1) {
    const yearCode = years[yearIndex];
    for (const sequence of [1, 2]) {
      if (yearCode === "2025-2026" && sequence === 1) continue;

      const { yearId, semesterId } = periodIds.get(`${yearCode}:${sequence}`);
      const [curriculumLabel, semesterName] = semesterLabels.get(sequence);
      const curriculum = sourceCurriculum.filter(
        (row) => row.semester.trim().toLowerCase() === curriculumLabel.toLowerCase(),
      );
      if (curriculum.length < 2) {
        throw new Error(`Fewer than two curriculum subjects are available for ${semesterName}.`);
      }
      const selectedSubjects = [];
      for (let slot = 0; slot < 2; slot += 1) {
        const offset = (yearIndex * 7 + sequence * 3 + slot * 11) % curriculum.length;
        const candidate = Array.from(
          { length: curriculum.length },
          (_, step) => curriculum[(offset + step) % curriculum.length],
        ).find(
          (item) =>
            !selectedSubjects.some(
              (selected) =>
                selected.subjectId === item.subjectId &&
                selected.programId === item.programId &&
                selected.yearLevel === item.yearLevel,
            ),
        );
        if (!candidate)
          throw new Error(`Could not choose a unique curriculum subject for ${yearCode}.`);
        selectedSubjects.push(candidate);
      }

      for (let slot = 0; slot < selectedSubjects.length; slot += 1) {
        const course = selectedSubjects[slot];
        const offeringId = `demo-joyce-offering-${yearCode}-${sequence}-${slot + 1}`;
        const sectionId = `demo-joyce-section-${yearCode}-${sequence}-${slot + 1}`;
        const existing = await dbApi.get(db, "SELECT id FROM subjectOfferings WHERE id=?", [
          offeringId,
        ]);
        if (existing) continue;
        const sectionCode = `DEMO-JC-${yearCode}-${sequence}-${slot + 1}`;
        const sectionName = `${course.yearLevel} ${semesterName} - Demo ${slot + 1}`;
        const year = Number(yearCode.slice(0, 4));
        const enrollmentDate = Date.UTC(year, sequence === 1 ? 8 : 1, 15);
        const periodIsCurrent =
          yearCode === sourceCurrentTerm.academicYear &&
          sourceCurrentTerm.semester &&
          sourceCurrentTerm.semester.toLowerCase().startsWith(sequence === 1 ? "first" : "second");
        const enrollmentStatus = periodIsCurrent ? "enrolled" : "completed";
        await dbApi.run(
          db,
          `INSERT INTO sections
            (id,code,name,programId,yearLevel,semesterId,academicYearId,capacity,status,createdAt)
           VALUES (?,?,?,?,?,?,?,?,?,?)`,
          [
            sectionId,
            sectionCode,
            `${sectionName} ${marker}`,
            course.programId,
            course.yearLevel,
            semesterId,
            yearId,
            30,
            "active",
            now,
          ],
        );
        await dbApi.run(
          db,
          `INSERT INTO subjectOfferings
            (id,subjectId,academicYearId,semesterId,sectionId,facultyId,schedule,room,capacity,status,createdAt)
           VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
          [
            offeringId,
            course.subjectId,
            yearId,
            semesterId,
            sectionId,
            sourceJoyce.facultyId,
            slot === 0 ? "MWF 8:00-9:30 AM" : "TTh 10:00-11:30 AM",
            `Demo Room ${slot + 1}`,
            30,
            "closed",
            now,
          ],
        );
        newOfferingCount += 1;

        const rosterSize = classSizes[(yearIndex + sequence + slot) % classSizes.length];
        for (let studentIndex = 0; studentIndex < rosterSize; studentIndex += 1) {
          const student = studentIds[(studentIndex + yearIndex * 7 + slot * 9) % studentIds.length];
          const enrollmentId = `demo-joyce-enrollment-${yearCode}-${sequence}-${slot + 1}-${student.id}`;
          await dbApi.run(
            db,
            `INSERT INTO enrollments (id,studentId,subjectOfferingId,status,enrolledAt)
             VALUES (?,?,?,?,?)`,
            [enrollmentId, student.id, offeringId, enrollmentStatus, enrollmentDate],
          );
          const overall =
            studentIndex % 5 === 0
              ? 62 + (studentIndex % 8)
              : 76 + ((studentIndex * 7 + slot * 3) % 20);
          const overallRemark = overall >= 75 ? "Passed" : "Failed";
          for (const [periodIndex, period] of ["prelim", "midterm", "final", "overall"].entries()) {
            if (period === "prelim" && studentIndex % 17 === 0) continue;
            const score =
              period === "overall"
                ? overall
                : Math.max(50, Math.min(100, overall + (periodIndex - 1) * 2));
            const gradeId = `demo-joyce-grade-${yearCode}-${sequence}-${slot + 1}-${student.id}-${period}`;
            await dbApi.run(
              db,
              `INSERT INTO grades
                (id,studentId,subjectOfferingId,grade,remarks,period,type,component,maxPoints,status,submittedAt)
               VALUES (?,?,?,?,?,?, 'overall', ?,100,'finalized',?)`,
              [
                gradeId,
                student.id,
                offeringId,
                score,
                `${marker} ${overallRemark}`,
                period,
                `Synthetic ${period} grade`,
                enrollmentDate,
              ],
            );
          }
          for (let day = 0; day < 3; day += 1) {
            const month = sequence === 1 ? 9 : 2;
            const attendanceDate = `${year}-${String(month).padStart(2, "0")}-${String(10 + day).padStart(2, "0")}`;
            const attendanceStatus =
              (studentIndex + day) % 13 === 0
                ? "absent"
                : (studentIndex + day) % 11 === 0
                  ? "late"
                  : "present";
            await dbApi.run(
              db,
              `INSERT INTO attendance (id,studentId,subjectOfferingId,date,time,status,updatedAt)
               VALUES (?,?,?,?,?,?,?)`,
              [
                `demo-joyce-attendance-${yearCode}-${sequence}-${slot + 1}-${student.id}-${day}`,
                student.id,
                offeringId,
                attendanceDate,
                "08:00",
                attendanceStatus,
                enrollmentDate,
              ],
            );
          }
        }
      }
    }
  }

  const yearCounts = await dbApi.all(
    db,
    `SELECT ay.code AS academicYear,
            COUNT(DISTINCT o.id) AS offerings,
            COUNT(DISTINCT o.facultyId) AS assignedFaculty,
            (SELECT COUNT(*) FROM enrollments e
             JOIN subjectOfferings eo ON eo.id=e.subjectOfferingId
             WHERE eo.facultyId=? AND eo.academicYearId=ay.id) AS enrollments,
            (SELECT COUNT(*) FROM grades g
             JOIN subjectOfferings go ON go.id=g.subjectOfferingId
             WHERE go.facultyId=? AND go.academicYearId=ay.id) AS grades,
            (SELECT COUNT(*) FROM attendance at
             JOIN subjectOfferings ao ON ao.id=at.subjectOfferingId
             WHERE ao.facultyId=? AND ao.academicYearId=ay.id) AS attendance
     FROM academicYears ay
     LEFT JOIN subjectOfferings o ON o.academicYearId=ay.id AND o.facultyId=?
     WHERE ay.code IN (?,?,?,?)
     GROUP BY ay.id,ay.code ORDER BY ay.code`,
    [
      sourceJoyce.facultyId,
      sourceJoyce.facultyId,
      sourceJoyce.facultyId,
      sourceJoyce.facultyId,
      ...years,
    ],
  );
  const currentOfferings = await dbApi.all(
    db,
    `SELECT id,subjectId,academicYearId,semesterId,sectionId,facultyId,schedule,room,status
     FROM subjectOfferings WHERE facultyId=? ORDER BY id`,
    [sourceJoyce.facultyId],
  );
  const offeringsById = new Map(currentOfferings.map((offering) => [offering.id, offering]));
  for (const original of sourceOfferingIds) {
    if (JSON.stringify(offeringsById.get(original.id)) !== JSON.stringify(original)) {
      throw new Error(`An original Joyce offering changed: ${original.id}`);
    }
  }
  const integrity = await dbApi.all(db, "PRAGMA foreign_key_check");
  if (integrity.length)
    throw new Error(`Foreign-key integrity failed: ${JSON.stringify(integrity[0])}`);
  const sourceHashAfter = await sha256(sourcePath);
  if (sourceHashAfter !== sourceHashBefore) {
    throw new Error("The source database checksum changed during isolated demonstration seeding.");
  }
  console.log(
    JSON.stringify(
      {
        marker,
        sourcePath,
        sourceSha256: sourceHashBefore,
        sourceSha256After: sourceHashAfter,
        demoPath,
        backupPath,
        facultyId: sourceJoyce.facultyId,
        preservedOriginalOfferings: sourceOfferingIds.length,
        newSyntheticOfferings: newOfferingCount,
        years: yearCounts,
      },
      null,
      2,
    ),
  );
} finally {
  await dbApi.closeDb(db);
}
