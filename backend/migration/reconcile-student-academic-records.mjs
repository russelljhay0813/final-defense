import crypto from "node:crypto";
import path from "node:path";
import fs from "node:fs";
import sqlite3 from "sqlite3";

const argument = (name) => {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 ? process.argv[index + 1] : null;
};

if (process.env.DATABASE_URL) throw new Error("REFUSING_REMOTE_DATABASE_URL");

const requestedDatabase = argument("database");
if (!requestedDatabase) {
  throw new Error(
    "Usage: node reconcile-student-academic-records.mjs --database <sqlite-file> [--apply --expected-source-sha256 <sha256>]",
  );
}

const apply = process.argv.includes("--apply");
const databasePath = path.resolve(requestedDatabase);
const expectedSourceSha256 = argument("expected-source-sha256");

function openDatabase(readOnly) {
  return new Promise((resolve, reject) => {
    const flags = readOnly ? sqlite3.OPEN_READONLY : sqlite3.OPEN_READWRITE;
    const db = new sqlite3.Database(databasePath, flags, (error) => {
      if (error) reject(error);
      else resolve(db);
    });
  });
}

function all(db, sql, params = []) {
  return new Promise((resolve, reject) => {
    db.all(sql, params, (error, rows) => (error ? reject(error) : resolve(rows)));
  });
}

function get(db, sql, params = []) {
  return new Promise((resolve, reject) => {
    db.get(sql, params, (error, row) => (error ? reject(error) : resolve(row)));
  });
}

function run(db, sql, params = []) {
  return new Promise((resolve, reject) => {
    db.run(sql, params, function onRun(error) {
      if (error) reject(error);
      else resolve({ changes: this.changes, lastID: this.lastID });
    });
  });
}

function close(db) {
  return new Promise((resolve, reject) => {
    db.close((error) => (error ? reject(error) : resolve()));
  });
}

function semesterLabels(name) {
  const normalized = String(name || "").toLowerCase();
  if (normalized.includes("first") || normalized.includes("1st")) {
    return ["1st Semester", "First Semester"];
  }
  if (normalized.includes("second") || normalized.includes("2nd")) {
    return ["2nd Semester", "Second Semester"];
  }
  if (normalized.includes("summer")) return ["Summer", "Summer Term"];
  return [String(name || "")];
}

const sourceSha256 = crypto
  .createHash("sha256")
  .update(fs.readFileSync(databasePath))
  .digest("hex");

if (apply && !expectedSourceSha256) {
  throw new Error("--apply requires --expected-source-sha256");
}
if (apply && expectedSourceSha256.toLowerCase() !== sourceSha256.toLowerCase()) {
  throw new Error("Source checksum mismatch; refusing to modify the database");
}

const db = await openDatabase(!apply);

try {
  const integrity = await get(db, "PRAGMA integrity_check");
  if (!integrity || integrity.integrity_check !== "ok") {
    throw new Error("SQLite integrity_check failed");
  }

  const applications = await all(
    db,
    `SELECT student.id AS studentUuid,
            student.studentId, student.firstName, student.lastName, student.status,
            program.id AS programId, program.name AS program,
            application.yearLevel, academicYear.id AS academicYearId,
            academicYear.code AS academicYear, semester.id AS semesterId,
            semester.name AS semester
     FROM studentRegistrationApplications application
     JOIN students student ON student.id = application.studentId
     JOIN programs program ON program.id = application.programId
     JOIN academicYears academicYear ON academicYear.id = application.academicYearId
     JOIN semesters semester ON semester.id = application.semesterId
     ORDER BY student.studentId, academicYear.code, semester.sequence`,
  );
  const enrollmentContexts = await all(
    db,
    `SELECT DISTINCT student.id AS studentUuid, student.studentId,
            student.firstName, student.lastName, student.status,
            program.id AS programId, program.name AS program,
            section.yearLevel, academicYear.id AS academicYearId,
            academicYear.code AS academicYear, semester.id AS semesterId,
            semester.name AS semester
     FROM enrollments enrollment
     JOIN students student ON student.id = enrollment.studentId
     JOIN subjectOfferings offering ON offering.id = enrollment.subjectOfferingId
     JOIN sections section ON section.id = offering.sectionId
     JOIN programs program ON program.id = section.programId
     JOIN academicYears academicYear ON academicYear.id = offering.academicYearId
     JOIN semesters semester ON semester.id = offering.semesterId
     ORDER BY student.studentId, academicYear.code, semester.sequence`,
  );
  const contextsByKey = new Map();
  for (const context of [...applications, ...enrollmentContexts]) {
    const key = [
      context.studentUuid,
      context.programId,
      context.yearLevel,
      context.academicYearId,
      context.semesterId,
    ].join("|");
    contextsByKey.set(key, context);
  }
  const auditedContexts = [...contextsByKey.values()];
  const totalStudents = await get(db, "SELECT COUNT(*) AS count FROM students");
  const totalEnrollments = await get(db, "SELECT COUNT(*) AS count FROM enrollments");

  const studentAudit = [];
  const proposedEnrollments = [];
  const reviewEnrollments = [];
  const duplicatePairs = await all(
    db,
    `SELECT studentId, subjectOfferingId, COUNT(*) AS duplicateCount
     FROM enrollments
     GROUP BY studentId, subjectOfferingId
     HAVING COUNT(*) > 1`,
  );

  for (const application of auditedContexts) {
    const labels = [...new Set(semesterLabels(application.semester))];
    const curriculum = await all(
      db,
      `SELECT DISTINCT subjectId
       FROM curriculum
       WHERE programId = ? AND yearLevel = ? AND semester IN (${labels.map(() => "?").join(",")})`,
      [application.programId, application.yearLevel, ...labels],
    );
    const curriculumSubjectIds = curriculum.map((row) => row.subjectId);

    const existing = await all(
      db,
      `SELECT enrollment.id, enrollment.status, offering.subjectId,
              subject.code AS subjectCode, subject.title AS subjectTitle,
              offering.id AS subjectOfferingId
       FROM enrollments enrollment
       JOIN subjectOfferings offering ON offering.id = enrollment.subjectOfferingId
       JOIN sections section ON section.id = offering.sectionId
       JOIN subjects subject ON subject.id = offering.subjectId
       WHERE enrollment.studentId = ?
         AND offering.academicYearId = ? AND offering.semesterId = ?
         AND section.programId = ? AND section.yearLevel = ?
       ORDER BY subject.code`,
      [
        application.studentUuid,
        application.academicYearId,
        application.semesterId,
        application.programId,
        application.yearLevel,
      ],
    );

    const expected = (
      await all(
        db,
        `SELECT DISTINCT subject.code
         FROM subjects subject
         WHERE subject.id IN (${curriculumSubjectIds.map(() => "?").join(",") || "NULL"})
         ORDER BY subject.code`,
        curriculumSubjectIds,
      )
    ).map((row) => row.code);
    const missing = [];
    const verified = [];
    const existingIds = new Set(existing.map((row) => row.subjectId));

    for (const subjectId of curriculumSubjectIds) {
      if (existingIds.has(subjectId)) continue;
      const subject = await get(db, "SELECT id, code, title FROM subjects WHERE id = ?", [
        subjectId,
      ]);
      if (!subject) continue;
      const previous = await all(
        db,
        `SELECT enrollment.status, grade.status AS gradeStatus, grade.grade
         FROM enrollments enrollment
         JOIN subjectOfferings offering ON offering.id = enrollment.subjectOfferingId
         LEFT JOIN grades grade ON grade.studentId = enrollment.studentId
           AND grade.subjectOfferingId = enrollment.subjectOfferingId
         WHERE enrollment.studentId = ? AND offering.subjectId = ?`,
        [application.studentUuid, subjectId],
      );
      const hasFinalAcademicRecord = previous.some(
        (row) =>
          row.status === "completed" || row.status === "dropped" || row.gradeStatus === "finalized",
      );
      const hasUnresolvedPriorEnrollment = previous.some(
        (row) => row.status === "enrolled" && row.gradeStatus !== "finalized",
      );
      if (hasFinalAcademicRecord || hasUnresolvedPriorEnrollment) {
        reviewEnrollments.push({
          studentId: application.studentId,
          studentName: `${application.firstName || ""} ${application.lastName || ""}`.trim(),
          academicYear: application.academicYear,
          semester: application.semester,
          subjectCode: subject.code,
          reason: hasUnresolvedPriorEnrollment
            ? "Prior enrollment has no finalized outcome and requires registrar review"
            : "Prior academic, dropped, or finalized grade record exists",
        });
        continue;
      }

      const offerings = await all(
        db,
        `SELECT offering.id
         FROM subjectOfferings offering
         JOIN sections section ON section.id = offering.sectionId
         WHERE offering.subjectId = ?
           AND offering.academicYearId = ? AND offering.semesterId = ?
           AND section.programId = ? AND section.yearLevel = ?
           AND section.status = 'active' AND offering.status = 'active'`,
        [
          subjectId,
          application.academicYearId,
          application.semesterId,
          application.programId,
          application.yearLevel,
        ],
      );
      if (offerings.length !== 1) {
        missing.push(subject.code);
        reviewEnrollments.push({
          studentId: application.studentId,
          studentName: `${application.firstName || ""} ${application.lastName || ""}`.trim(),
          academicYear: application.academicYear,
          semester: application.semester,
          subjectCode: subject.code,
          reason:
            offerings.length === 0
              ? "No verified active subject offering"
              : "Multiple active subject offerings require manual section selection",
        });
        continue;
      }

      missing.push(subject.code);
      verified.push({
        studentUuid: application.studentUuid,
        studentId: application.studentId,
        subjectOfferingId: offerings[0].id,
        subjectCode: subject.code,
        academicYear: application.academicYear,
        semester: application.semester,
      });
    }

    if (missing.length > 0) {
      studentAudit.push({
        studentId: application.studentId,
        studentName: `${application.firstName || ""} ${application.lastName || ""}`.trim(),
        program: application.program,
        yearLevel: application.yearLevel,
        academicYear: application.academicYear,
        semester: application.semester,
        existingSubjects: [...new Set(existing.map((row) => row.subjectCode))],
        expectedSubjects: expected,
        missingSubjects: missing,
      });
    }
    proposedEnrollments.push(...verified);
  }

  let restored = [];
  if (apply) {
    await run(db, "BEGIN");
    try {
      for (const record of proposedEnrollments) {
        const existing = await get(
          db,
          "SELECT id FROM enrollments WHERE studentId = ? AND subjectOfferingId = ?",
          [record.studentUuid, record.subjectOfferingId],
        );
        if (existing) continue;
        await run(
          db,
          `INSERT INTO enrollments (id, studentId, subjectOfferingId, status, enrolledAt)
           VALUES (?, ?, ?, 'enrolled', ?)`,
          [crypto.randomUUID(), record.studentUuid, record.subjectOfferingId, Date.now()],
        );
        restored.push(record);
      }
      await run(db, "COMMIT");
    } catch (error) {
      await run(db, "ROLLBACK");
      throw error;
    }
  }

  const report = {
    database: databasePath,
    mode: apply ? "transactional-reconciliation" : "read-only-audit",
    sourceSha256,
    integrityCheck: "ok",
    duplicateEnrollmentPairs: duplicatePairs,
    totalStudentsAudited: Number(totalStudents?.count || 0),
    totalEnrollmentsAudited: Number(totalEnrollments?.count || 0),
    totalStudentTermContextsAudited: auditedContexts.length,
    studentsWithMissingSubjects: studentAudit,
    proposedVerifiedEnrollments: proposedEnrollments,
    recordsRequiringManualReview: reviewEnrollments,
    restored,
  };
  console.log(JSON.stringify(report, null, 2));
} finally {
  await close(db);
}
