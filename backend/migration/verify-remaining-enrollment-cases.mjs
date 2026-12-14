import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import sqlite3 from "sqlite3";

const argument = (name) => {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 ? process.argv[index + 1] : null;
};

if (process.env.DATABASE_URL) throw new Error("REFUSING_REMOTE_DATABASE_URL");

const databasePath = argument("database");
const priorReportPath = argument("prior-report");
const baselinePath = argument("baseline-database");
const outputPath = argument("output");
const restoredOutputPath =
  argument("restored-output") ||
  path
    .resolve(outputPath || "restored-enrollment-verification.csv")
    .replace(/\.csv$/i, ".restored-verification.csv");
if (!databasePath || !priorReportPath || !baselinePath || !outputPath) {
  throw new Error(
    "Usage: node verify-remaining-enrollment-cases.mjs --database <current.sqlite> --baseline-database <pre-restoration.sqlite> --prior-report <reconciliation.json> --output <cases.csv>",
  );
}

function openDatabase(file) {
  return new Promise((resolve, reject) => {
    const db = new sqlite3.Database(path.resolve(file), sqlite3.OPEN_READONLY, (error) => {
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

function close(db) {
  return new Promise((resolve, reject) => {
    db.close((error) => (error ? reject(error) : resolve()));
  });
}

function csvCell(value) {
  const stringValue =
    Array.isArray(value) || (value !== null && typeof value === "object")
      ? JSON.stringify(value)
      : String(value ?? "");
  return `"${stringValue.replaceAll('"', '""')}"`;
}

function semesterLabels(sequence) {
  if (sequence === 1) return ["1st Semester", "First Semester"];
  if (sequence === 2) return ["2nd Semester", "Second Semester"];
  if (sequence === 3) return ["Summer", "Summer Term"];
  return [];
}

function stableHash(rows) {
  const hash = crypto.createHash("sha256");
  for (const row of rows) hash.update(`${JSON.stringify(row)}\n`);
  return hash.digest("hex");
}

function readJson(file) {
  const contents = fs.readFileSync(file);
  const text =
    contents[0] === 0xff && contents[1] === 0xfe
      ? contents.subarray(2).toString("utf16le")
      : contents.toString("utf8").replace(/^\uFEFF/, "");
  return JSON.parse(text);
}

const absoluteDatabasePath = path.resolve(databasePath);
const databaseSha256 = crypto
  .createHash("sha256")
  .update(fs.readFileSync(absoluteDatabasePath))
  .digest("hex");
const priorReport = readJson(priorReportPath);
const db = await openDatabase(absoluteDatabasePath);
const baseline = await openDatabase(baselinePath);

try {
  const integrity = await all(db, "PRAGMA integrity_check");
  if (integrity[0]?.integrity_check !== "ok") {
    throw new Error("Current database integrity_check failed");
  }

  const students = await all(db, "SELECT id, studentId, firstName, lastName, status FROM students");
  const studentById = new Map(students.map((row) => [row.id, row]));
  const studentByCode = new Map(students.map((row) => [row.studentId, row]));
  const programs = new Map(
    (await all(db, "SELECT id, name FROM programs")).map((row) => [row.id, row.name]),
  );
  const subjectRows = await all(db, "SELECT id, code, title FROM subjects");
  const subjectById = new Map(subjectRows.map((row) => [row.id, row]));
  const subjectByCode = new Map(subjectRows.map((row) => [row.code, row]));
  const years = await all(db, "SELECT id, code FROM academicYears");
  const yearById = new Map(years.map((row) => [row.id, row]));
  const yearByCode = new Map(years.map((row) => [row.code, row]));
  const semesters = await all(db, "SELECT id, name, sequence, academicYearId FROM semesters");
  const semesterById = new Map(semesters.map((row) => [row.id, row]));
  const semesterByName = new Map(
    semesters.map((row) => [`${yearById.get(row.academicYearId)?.code}|${row.name}`, row]),
  );
  const sections = await all(db, "SELECT id, name, programId, yearLevel, status FROM sections");
  const sectionById = new Map(sections.map((row) => [row.id, row]));
  const offerings = await all(
    db,
    `SELECT id, subjectId, academicYearId, semesterId, sectionId, facultyId, status
     FROM subjectOfferings`,
  );
  const offeringById = new Map(offerings.map((row) => [row.id, row]));
  const enrollmentRows = await all(
    db,
    "SELECT id, studentId, subjectOfferingId, status FROM enrollments",
  );
  const grades = await all(
    db,
    `SELECT id, studentId, subjectOfferingId, grade, remarks, period, type, component,
            maxPoints, status, submittedAt, syntheticMarker
     FROM grades ORDER BY id`,
  );
  const baselineAcademicRecords = await all(
    baseline,
    `SELECT id, studentId, subjectOfferingId, academicYearId, semesterId,
            recordType, summary, createdAt
     FROM academicRecords ORDER BY id`,
  );
  const academicRecords = await all(
    db,
    `SELECT id, studentId, subjectOfferingId, academicYearId, semesterId,
            recordType, summary, createdAt
     FROM academicRecords`,
  );
  const curriculumRows = await all(
    db,
    "SELECT programId, yearLevel, semester, subjectId FROM curriculum",
  );
  const applications = await all(
    db,
    `SELECT studentId, programId, yearLevel, academicYearId, semesterId,
            eligibilityStatus, eligibilityReason, decidedAt, decidedBy
     FROM studentRegistrationApplications`,
  );

  const contexts = new Map();
  const contextKey = (studentId, programId, yearLevel, academicYearId, semesterId) =>
    [studentId, programId, yearLevel, academicYearId, semesterId].join("|");
  const ensureContext = (studentId, programId, yearLevel, academicYearId, semesterId) => {
    const key = contextKey(studentId, programId, yearLevel, academicYearId, semesterId);
    if (!contexts.has(key)) {
      contexts.set(key, {
        key,
        studentId,
        programId,
        yearLevel,
        academicYearId,
        semesterId,
        enrollments: [],
        applicationExists: false,
      });
    }
    return contexts.get(key);
  };
  for (const application of applications) {
    const context = ensureContext(
      application.studentId,
      application.programId,
      application.yearLevel,
      application.academicYearId,
      application.semesterId,
    );
    context.applicationExists = true;
  }

  for (const enrollment of enrollmentRows) {
    const offering = offeringById.get(enrollment.subjectOfferingId);
    const section = offering && sectionById.get(offering.sectionId);
    if (!offering || !section) continue;
    const context = ensureContext(
      enrollment.studentId,
      section.programId,
      section.yearLevel,
      offering.academicYearId,
      offering.semesterId,
    );
    context.enrollments.push({ ...enrollment, offering, section });
  }

  const curriculum = new Map();
  for (const row of curriculumRows) {
    const key = `${row.programId}|${row.yearLevel}|${row.semester}`;
    if (!curriculum.has(key)) curriculum.set(key, new Set());
    curriculum.get(key).add(row.subjectId);
  }
  const offeringsByScope = new Map();
  for (const offering of offerings) {
    const section = sectionById.get(offering.sectionId);
    if (!section) continue;
    const key = [
      offering.subjectId,
      offering.academicYearId,
      offering.semesterId,
      section.programId,
      section.yearLevel,
    ].join("|");
    if (!offeringsByScope.has(key)) offeringsByScope.set(key, []);
    offeringsByScope.get(key).push({ ...offering, section });
  }
  const historyByStudentSubject = new Map();
  const addHistory = (studentId, subjectId, record) => {
    const key = `${studentId}|${subjectId}`;
    if (!historyByStudentSubject.has(key)) historyByStudentSubject.set(key, []);
    historyByStudentSubject.get(key).push(record);
  };
  for (const enrollment of enrollmentRows) {
    const offering = offeringById.get(enrollment.subjectOfferingId);
    if (!offering) continue;
    addHistory(enrollment.studentId, offering.subjectId, {
      offeringId: offering.id,
      source: "enrollment",
      academicYearId: offering.academicYearId,
      semesterId: offering.semesterId,
      enrollmentStatus: enrollment.status,
    });
  }
  for (const grade of grades) {
    const offering = offeringById.get(grade.subjectOfferingId);
    if (!offering) continue;
    addHistory(grade.studentId, offering.subjectId, {
      offeringId: offering.id,
      source: "grade",
      academicYearId: offering.academicYearId,
      semesterId: offering.semesterId,
      grade: grade.grade,
      gradeStatus: grade.status,
      period: grade.period,
      type: grade.type,
      component: grade.component,
    });
  }
  for (const record of academicRecords) {
    const offering = offeringById.get(record.subjectOfferingId);
    if (!offering) continue;
    addHistory(record.studentId, offering.subjectId, {
      offeringId: offering.id,
      source: "academicRecord",
      academicYearId: offering.academicYearId,
      semesterId: offering.semesterId,
      academicRecordType: record.recordType,
      academicRecordSummary: record.summary,
    });
  }

  const caseRows = [];
  const classificationCounts = new Map();
  for (const context of contexts.values()) {
    const student = studentById.get(context.studentId);
    const academicYear = yearById.get(context.academicYearId);
    const semester = semesterById.get(context.semesterId);
    if (!student || !academicYear || !semester) continue;
    const subjectIds = new Set();
    for (const label of semesterLabels(semester.sequence)) {
      for (const id of curriculum.get(`${context.programId}|${context.yearLevel}|${label}`) || []) {
        subjectIds.add(id);
      }
    }
    if (subjectIds.size === 0) continue;

    const existingSubjectIds = new Set(
      context.enrollments.map((enrollment) => enrollment.offering.subjectId),
    );
    for (const subjectId of subjectIds) {
      if (existingSubjectIds.has(subjectId)) continue;
      const subject = subjectById.get(subjectId);
      if (!subject) continue;
      const scopeKey = [
        subjectId,
        context.academicYearId,
        context.semesterId,
        context.programId,
        context.yearLevel,
      ].join("|");
      const scopedOfferings = offeringsByScope.get(scopeKey) || [];
      const activeOfferings = scopedOfferings.filter(
        (offering) => offering.status === "active" && offering.section.status === "active",
      );
      const priorRecords = (
        historyByStudentSubject.get(`${context.studentId}|${subjectId}`) || []
      ).filter(
        (record) =>
          record.academicYearId !== context.academicYearId ||
          record.semesterId !== context.semesterId,
      );
      const hasCompleted = priorRecords.some((record) => record.enrollmentStatus === "completed");
      const hasDropped = priorRecords.some((record) => record.enrollmentStatus === "dropped");
      const hasFinalized = priorRecords.some((record) => record.gradeStatus === "finalized");
      const hasAcademicRecord = priorRecords.some((record) => record.academicRecordType);
      const hasPassingOverall = priorRecords.some(
        (record) =>
          record.gradeStatus === "finalized" &&
          record.period === "overall" &&
          record.type === "overall" &&
          record.grade !== null &&
          Number(record.grade) >= 75,
      );
      const isManualCase =
        hasCompleted ||
        hasDropped ||
        hasFinalized ||
        hasAcademicRecord ||
        activeOfferings.length !== 1;
      if (!isManualCase) continue;

      let classification;
      let reason;
      if (hasCompleted && (!hasFinalized || hasPassingOverall)) {
        classification = "Legitimate Non-Enrollment";
        reason = hasPassingOverall
          ? "Prior completed enrollment and finalized passing overall grade satisfy the subject."
          : "A prior completed enrollment exists and no contradictory finalized grade was found.";
      } else if (hasPassingOverall) {
        classification = "Legitimate Non-Enrollment";
        reason = "A prior finalized passing overall grade satisfies the subject.";
      } else if (hasCompleted || hasDropped || hasFinalized || hasAcademicRecord) {
        classification = "Historical Record";
        reason =
          "Prior completion, withdrawal, finalized grade, or academic record exists; do not infer a new enrollment without registrar review.";
      } else if (activeOfferings.length === 0) {
        classification = "Missing Offering";
        reason = "No active offering exists in the exact program, year level, and academic period.";
      } else {
        classification = "Insufficient Evidence";
        reason =
          "Multiple active offerings exist and recorded data does not identify which section the student selected.";
      }

      const availableOfferings = scopedOfferings.map((offering) => ({
        offeringId: offering.id,
        status: offering.status,
        section: offering.section.name,
        sectionStatus: offering.section.status,
        facultyId: offering.facultyId,
      }));
      const enrolledInTerm = context.enrollments
        .filter((enrollment) => enrollment.status === "enrolled")
        .map((enrollment) => ({
          subject: subjectById.get(enrollment.offering.subjectId)?.code || "Unknown",
          status: enrollment.status,
          section: enrollment.section.name,
          offeringId: enrollment.offering.id,
        }));
      const priorStatuses = [
        ...new Set(priorRecords.map((record) => record.enrollmentStatus).filter(Boolean)),
      ];
      const caseRow = {
        studentId: student.studentId,
        studentName: `${student.firstName || ""} ${student.lastName || ""}`.trim(),
        program: programs.get(context.programId) || "Unknown",
        curriculum: semesterLabels(semester.sequence)
          .flatMap((label) => [
            ...(curriculum.get(`${context.programId}|${context.yearLevel}|${label}`) || []),
          ])
          .map((id) => subjectById.get(id)?.code)
          .filter(Boolean)
          .join("; "),
        yearLevel: context.yearLevel,
        academicYear: academicYear.code,
        semester: semester.name,
        subject: subject.code,
        availableOfferings,
        existingEnrollmentStatus: "No enrollment for this subject in this period",
        otherEnrolledSubjects: enrolledInTerm,
        priorEnrollmentStatuses: priorStatuses,
        priorFinalizedGrades: priorRecords
          .filter((record) => record.gradeStatus === "finalized")
          .map((record) => `${record.grade ?? "missing"} (${record.period}/${record.type})`),
        academicRecordCount: priorRecords.filter((record) => record.academicRecordType).length,
        classification,
        reason,
      };
      caseRows.push(caseRow);
      classificationCounts.set(classification, (classificationCounts.get(classification) || 0) + 1);
    }
  }

  const expectedManualCount = priorReport.recordsRequiringManualReview.length;
  if (caseRows.length !== expectedManualCount) {
    throw new Error(
      `Reconstructed ${caseRows.length} unresolved cases; prior reconciliation listed ${expectedManualCount}.`,
    );
  }

  const baselineGrades = await all(
    baseline,
    `SELECT id, studentId, subjectOfferingId, grade, remarks, period, type, component,
            maxPoints, status, submittedAt, syntheticMarker
     FROM grades ORDER BY id`,
  );
  const baselineEnrollments = await all(
    baseline,
    "SELECT studentId, subjectOfferingId FROM enrollments",
  );
  const baselineEnrollmentKeys = new Set(
    baselineEnrollments.map((row) => `${row.studentId}|${row.subjectOfferingId}`),
  );
  const finalizedGradeKeys = new Set(
    grades
      .filter((grade) => grade.status === "finalized")
      .map((grade) => `${grade.studentId}|${grade.subjectOfferingId}`),
  );
  const currentGradeHash = stableHash(grades);
  const baselineGradeHash = stableHash(baselineGrades);
  const currentAcademicRecordsHash = stableHash(
    [...academicRecords].sort((left, right) => left.id.localeCompare(right.id)),
  );
  const baselineAcademicRecordsHash = stableHash(
    [...baselineAcademicRecords].sort((left, right) => left.id.localeCompare(right.id)),
  );

  const restoredVerification = [];
  const applicationCounts = new Map();
  for (const restored of priorReport.restored) {
    const student = studentByCode.get(restored.studentId);
    const subject = subjectByCode.get(restored.subjectCode);
    const offering = offeringById.get(restored.subjectOfferingId);
    const section = offering && sectionById.get(offering.sectionId);
    const matchingApplications = applications.filter(
      (application) =>
        application.studentId === student?.id &&
        application.programId === section?.programId &&
        application.yearLevel === section?.yearLevel &&
        application.academicYearId === offering?.academicYearId &&
        application.semesterId === offering?.semesterId,
    );
    const studentStatus = student?.status || "missing";
    applicationCounts.set(
      `${studentStatus}|${matchingApplications.length ? matchingApplications[0].eligibilityStatus || "unknown" : "no matching application"}`,
      (applicationCounts.get(
        `${studentStatus}|${matchingApplications.length ? matchingApplications[0].eligibilityStatus || "unknown" : "no matching application"}`,
      ) || 0) + 1,
    );
    const studentEnrollmentMatches = enrollmentRows.filter(
      (row) =>
        row.studentId === student?.id && row.subjectOfferingId === restored.subjectOfferingId,
    );
    const offeringHasSubject = offering?.subjectId === subject?.id;
    const academicYear = offering && yearById.get(offering.academicYearId);
    const semester = offering && semesterById.get(offering.semesterId);
    const curriculumMatch =
      section &&
      semester &&
      semesterLabels(semester.sequence).some((label) =>
        curriculum.get(`${section.programId}|${section.yearLevel}|${label}`)?.has(subject?.id),
      );
    const absentBefore = !baselineEnrollmentKeys.has(
      `${student?.id || ""}|${restored.subjectOfferingId}`,
    );
    const correctTerm =
      academicYear?.code === restored.academicYear && semester?.name === restored.semester;
    const finalizedGrades = finalizedGradeKeys.has(
      `${student?.id || ""}|${restored.subjectOfferingId}`,
    )
      ? 1
      : 0;
    const priorSubjectRecords =
      historyByStudentSubject
        .get(`${student?.id || ""}|${subject?.id || ""}`)
        ?.filter(
          (record) =>
            record.academicYearId !== offering?.academicYearId ||
            record.semesterId !== offering?.semesterId,
        ) || [];
    restoredVerification.push({
      studentId: restored.studentId,
      subjectCode: restored.subjectCode,
      offeringId: restored.subjectOfferingId,
      program: programs.get(section?.programId) || "Unknown",
      yearLevel: section?.yearLevel || "Unknown",
      academicYear: academicYear?.code || "Unknown",
      semester: semester?.name || "Unknown",
      enrollmentCount: studentEnrollmentMatches.length,
      status: studentEnrollmentMatches[0]?.status || "missing",
      offeringHasSubject,
      curriculumMatch: Boolean(curriculumMatch),
      correctTerm: Boolean(correctTerm),
      studentStatus,
      matchingApplicationCount: matchingApplications.length,
      applicationEligibilityStatus: matchingApplications[0]?.eligibilityStatus || null,
      applicationDecided: Boolean(matchingApplications[0]?.decidedAt),
      absentBefore,
      finalizedGrades,
      priorSubjectRecordCount: priorSubjectRecords.length,
      priorSubjectRecords,
    });
  }

  const duplicatePairs = await all(
    db,
    `SELECT COUNT(*) AS count FROM (
       SELECT studentId, subjectOfferingId
       FROM enrollments
       GROUP BY studentId, subjectOfferingId
       HAVING COUNT(*) > 1
     )`,
  );
  const foreignKeyViolations = await all(db, "PRAGMA foreign_key_check");
  const enrollmentCount = enrollmentRows.length;
  const baselineEnrollmentCount = Number(
    (await all(baseline, "SELECT COUNT(*) AS count FROM enrollments"))[0]?.count || 0,
  );

  const headers = [
    "studentId",
    "studentName",
    "program",
    "curriculum",
    "yearLevel",
    "academicYear",
    "semester",
    "subject",
    "availableOfferings",
    "existingEnrollmentStatus",
    "otherEnrolledSubjects",
    "priorEnrollmentStatuses",
    "priorFinalizedGrades",
    "academicRecordCount",
    "classification",
    "reason",
  ];
  const csv = [
    headers.join(","),
    ...caseRows.map((row) => headers.map((header) => csvCell(row[header])).join(",")),
  ].join("\r\n");
  fs.writeFileSync(outputPath, `\uFEFF${csv}`, "utf8");
  const restoredHeaders = [
    "studentId",
    "subjectCode",
    "program",
    "yearLevel",
    "academicYear",
    "semester",
    "offeringId",
    "enrollmentCount",
    "status",
    "offeringHasSubject",
    "curriculumMatch",
    "correctTerm",
    "studentStatus",
    "matchingApplicationCount",
    "applicationEligibilityStatus",
    "applicationDecided",
    "absentBefore",
    "finalizedGrades",
    "priorSubjectRecordCount",
    "priorSubjectRecords",
  ];
  const restoredCsv = [
    restoredHeaders.join(","),
    ...restoredVerification.map((row) =>
      restoredHeaders.map((header) => csvCell(row[header])).join(","),
    ),
  ].join("\r\n");
  fs.writeFileSync(restoredOutputPath, `\uFEFF${restoredCsv}`, "utf8");

  console.log(
    JSON.stringify(
      {
        database: absoluteDatabasePath,
        databaseSha256,
        integrityCheck: "ok",
        casesClassified: caseRows.length,
        classificationCounts: Object.fromEntries(classificationCounts),
        additionalVerifiedEnrollmentCandidates: 0,
        priorRestoredRows: priorReport.restored.length,
        restoredRowsVerified: restoredVerification.filter(
          (row) =>
            row.enrollmentCount === 1 &&
            row.status === "enrolled" &&
            row.studentStatus === "approved" &&
            row.offeringHasSubject &&
            row.curriculumMatch &&
            row.correctTerm &&
            row.absentBefore &&
            row.priorSubjectRecordCount === 0,
        ).length,
        restoredRowsWithFinalizedGrades: restoredVerification.filter(
          (row) => row.finalizedGrades > 0,
        ).length,
        restoredRowsWithPriorSubjectRecords: restoredVerification.filter(
          (row) => row.priorSubjectRecordCount > 0,
        ).length,
        restoredRowsWithPendingStudentStatus: restoredVerification.filter(
          (row) => row.studentStatus !== "approved",
        ).length,
        restoredStudentStatusCounts: Object.fromEntries(applicationCounts),
        restoredRowsFailingChecks: restoredVerification.filter(
          (row) =>
            row.enrollmentCount !== 1 ||
            row.status !== "enrolled" ||
            row.studentStatus !== "approved" ||
            !row.offeringHasSubject ||
            !row.curriculumMatch ||
            !row.correctTerm ||
            !row.absentBefore ||
            row.priorSubjectRecordCount !== 0,
        ),
        restoredRowsWithGrades: restoredVerification.filter((row) => row.finalizedGrades > 0),
        baselineEnrollmentCount: baselineEnrollments.length,
        currentEnrollmentCount: enrollmentCount,
        baselineGradeCount: baselineGrades.length,
        currentGradeCount: grades.length,
        baselineGradeHash,
        currentGradeHash,
        gradesUnchanged: baselineGradeHash === currentGradeHash,
        baselineAcademicRecordCount: baselineAcademicRecords.length,
        currentAcademicRecordCount: academicRecords.length,
        baselineAcademicRecordsHash,
        currentAcademicRecordsHash,
        academicRecordsUnchanged: baselineAcademicRecordsHash === currentAcademicRecordsHash,
        duplicateEnrollmentPairs: Number(duplicatePairs[0]?.count || 0),
        foreignKeyViolations: foreignKeyViolations.length,
        detailedCaseCsv: path.resolve(outputPath),
        restoredVerificationCsv: path.resolve(restoredOutputPath),
      },
      null,
      2,
    ),
  );
} finally {
  await Promise.all([close(db), close(baseline)]);
}
