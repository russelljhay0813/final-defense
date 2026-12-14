import path from "node:path";
import sqlite3 from "sqlite3";
import { all } from "../db.js";

function argument(name) {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 ? process.argv[index + 1] : null;
}

const requestedDatabase = argument("database");
if (!requestedDatabase) {
  throw new Error("Usage: node correct-panel-academic-data.mjs --database <sqlite-file>");
}
if (process.env.DATABASE_URL) {
  throw new Error("REFUSING_REMOTE_DATABASE_URL");
}

const databasePath = path.resolve(requestedDatabase);
const db = await new Promise((resolve, reject) => {
  const connection = new sqlite3.Database(databasePath, sqlite3.OPEN_READONLY, (error) => {
    if (error) reject(error);
    else resolve(connection);
  });
});

try {
  const studentPopulation = await all(
    db,
    `SELECT LOWER(COALESCE(status, 'unknown')) AS status, COUNT(*) AS studentCount
     FROM students
     GROUP BY LOWER(COALESCE(status, 'unknown'))
     ORDER BY status`,
  );
  const registrationPopulation = await all(
    db,
    `SELECT program.name AS program, application.yearLevel,
            academicYear.code AS academicYear, semester.name AS semester,
            COUNT(DISTINCT student.id) AS studentCount
     FROM studentRegistrationApplications application
     JOIN students student ON student.id = application.studentId
     JOIN programs program ON program.id = application.programId
     JOIN academicYears academicYear ON academicYear.id = application.academicYearId
     JOIN semesters semester ON semester.id = application.semesterId
     GROUP BY program.id, application.yearLevel, academicYear.id, semester.id
     ORDER BY academicYear.code, semester.sequence, program.name, application.yearLevel`,
  );
  const enrollmentCoverage = await all(
    db,
    `SELECT academicYear.code AS academicYear, semester.name AS semester,
            enrollment.status, COUNT(*) AS enrollmentRecordCount,
            COUNT(DISTINCT enrollment.studentId) AS studentsWithEnrollment
     FROM enrollments enrollment
     JOIN subjectOfferings offering ON offering.id = enrollment.subjectOfferingId
     JOIN academicYears academicYear ON academicYear.id = offering.academicYearId
     JOIN semesters semester ON semester.id = offering.semesterId
     GROUP BY academicYear.id, semester.id, enrollment.status
     ORDER BY academicYear.code, semester.sequence, enrollment.status`,
  );

  console.log(
    JSON.stringify(
      {
        database: databasePath,
        mode: "read-only-audit",
        studentPopulation,
        registrationPopulation,
        enrollmentCoverage,
      },
      null,
      2,
    ),
  );
} finally {
  await new Promise((resolve, reject) => {
    db.close((error) => (error ? reject(error) : resolve()));
  });
}
