import "dotenv/config";
import express from "express";
import cors from "cors";
import crypto from "crypto";
import jwt from "jsonwebtoken";
import { openDb, initDb, run, all, get, withTransaction, checkDbHealth, closeDb } from "./db.js";
import { normalizeStudentPayload, normalizeUserPayload } from "./students/normalize.js";
import {
  getSemesterSequence,
  inferReenrollmentTarget,
  resolveProgramIdForStudent,
} from "./enrollment/reenrollment.js";
import { resolveAutoApprovalStatus, validateRegistrationPayload } from "./registration/workflow.js";
import { resolveRequestIdentity } from "./auth/identity.js";
import { hashPassword, verifyPassword } from "./password-auth.js";
import { buildAttendanceRecordPayload } from "./attendance/record.js";
import { buildGradeFinalizationQuery } from "./grades/finalization.js";
import { registerFacultyEvaluationRoutes } from "./faculty-evaluations.js";
import { AnalyticsFilterError, buildAnalytics } from "./analytics.js";
import {
  getGradeRemark,
  getProgramDurationYears,
  getValidYearLevels,
  isValidYearLevel,
  PASSING_THRESHOLD,
} from "./academic-rules.js";
import { extractSyntheticGradeProvenance } from "./grades/provenance.js";

const app = express();
const PORT = Number(process.env.PORT || 4000);
const RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000;
const RATE_LIMIT_MAX_REQUESTS = 8;
const JWT_SECRET = String(process.env.JWT_SECRET || "").trim();
if (!JWT_SECRET || JWT_SECRET.length < 32) {
  throw new Error(
    "JWT_SECRET environment variable is required and must be at least 32 characters.",
  );
}
const READ_ONLY_MODE = process.env.PIAT_DB_READ_ONLY === "true";
const loginRateLimitStore = new Map();
// ---------------------------------------------------------------------
// Helpers (unchanged)
// ---------------------------------------------------------------------
function generateJwtToken(user) {
  return jwt.sign(
    {
      id: user.id,
      role: user.role,
      studentId: user.studentId || null,
    },
    JWT_SECRET,
    { expiresIn: "7d" },
  );
}

function getCurriculumSemesterLabels(semester) {
  const sequence = getSemesterSequence(semester);
  if (sequence === 1) return ["1st Semester", "First Semester", semester];
  if (sequence === 2) return ["2nd Semester", "Second Semester", semester];
  if (sequence === 3) return ["Summer", "Summer Term", semester];
  return [semester];
}

function curriculumSemesterMatchSql(curriculumAlias, semesterAlias) {
  return `(
    ${curriculumAlias}.semester = ${semesterAlias}.name
    OR ${curriculumAlias}.semester = ${semesterAlias}.code
    OR (${semesterAlias}.sequence = 1 AND ${curriculumAlias}.semester IN ('1st Semester', 'First Semester'))
    OR (${semesterAlias}.sequence = 2 AND ${curriculumAlias}.semester IN ('2nd Semester', 'Second Semester'))
    OR (${semesterAlias}.sequence = 3 AND ${curriculumAlias}.semester IN ('Summer', 'Summer Term'))
  )`;
}

async function getOfferingCurriculumClassification(offeringId) {
  const row = await get(
    db,
    `SELECT (
       SELECT c.classification
       FROM curriculum c
       WHERE c.programId = sec.programId AND c.yearLevel = sec.yearLevel
         AND c.subjectId = o.subjectId
         AND ${curriculumSemesterMatchSql("c", "sem")}
       LIMIT 1
     ) AS classification
     FROM subjectOfferings o
     JOIN sections sec ON sec.id = o.sectionId
     JOIN semesters sem ON sem.id = o.semesterId
     WHERE o.id = ?`,
    [offeringId],
  );
  return row?.classification ?? null;
}

async function getEnrollmentPlan(
  studentUuid,
  programId,
  yearLevel,
  academicYearId,
  semesterId,
  semester,
) {
  const semesterLabels = [...new Set(getCurriculumSemesterLabels(semester))];
  const curriculum = await all(
    db,
    `SELECT DISTINCT subjectId
     FROM curriculum
     WHERE programId = ? AND yearLevel = ?
       AND semester IN (${semesterLabels.map(() => "?").join(",")})`,
    [programId, yearLevel, ...semesterLabels],
  );
  const curriculumSubjectIds = curriculum.map((row) => row.subjectId);
  if (curriculumSubjectIds.length === 0) {
    return {
      curriculumSubjectIds,
      offerings: [],
      eligibleOfferings: [],
      autoOfferings: [],
      satisfiedSubjectIds: new Set(),
      expectedSubjectIds: new Set(),
      reviewSubjectIds: [],
      unavailableSubjectIds: [],
      targetEnrollments: [],
    };
  }

  const subjectPlaceholders = curriculumSubjectIds.map(() => "?").join(",");
  const offerings = await all(
    db,
    `SELECT o.id, o.subjectId, o.sectionId, sec.name AS sectionName,
            s.code AS subjectCode, s.title AS subjectTitle, s.units,
            o.schedule, o.room, o.facultyId, o.status,
            ay.code AS academicYear, sem.name AS semester,
            (SELECT c.classification FROM curriculum c
             WHERE c.programId = sec.programId AND c.yearLevel = sec.yearLevel
               AND c.subjectId = o.subjectId
               AND ${curriculumSemesterMatchSql("c", "sem")}
             LIMIT 1) AS classification,
            u.firstName || ' ' || u.lastName AS facultyName
     FROM subjectOfferings o
     JOIN sections sec ON sec.id = o.sectionId
     JOIN subjects s ON s.id = o.subjectId
     JOIN academicYears ay ON ay.id = o.academicYearId
     JOIN semesters sem ON sem.id = o.semesterId
     LEFT JOIN faculty f ON f.id = o.facultyId
     LEFT JOIN users u ON u.id = f.userId
     WHERE o.subjectId IN (${subjectPlaceholders})
       AND o.academicYearId = ? AND o.semesterId = ?
       AND sec.programId = ? AND sec.yearLevel = ? AND sec.status = 'active'
       AND o.status = 'active'
     ORDER BY s.code, sec.name, o.id`,
    [...curriculumSubjectIds, academicYearId, semesterId, programId, yearLevel],
  );
  const targetEnrollments = await all(
    db,
    `SELECT e.subjectOfferingId, e.status, o.subjectId, o.sectionId
     FROM enrollments e
     JOIN subjectOfferings o ON o.id = e.subjectOfferingId
     JOIN sections sec ON sec.id = o.sectionId
     WHERE e.studentId = ? AND o.academicYearId = ? AND o.semesterId = ?
       AND sec.programId = ? AND sec.yearLevel = ?`,
    [studentUuid, academicYearId, semesterId, programId, yearLevel],
  );
  const previousEnrollments = await all(
    db,
    `SELECT o.subjectId, e.status,
            EXISTS (
              SELECT 1 FROM grades g
              WHERE g.studentId = e.studentId
                AND g.subjectOfferingId = e.subjectOfferingId
                AND g.status = 'finalized'
            ) AS hasFinalizedGrade,
            (
              SELECT g.grade FROM grades g
              WHERE g.studentId = e.studentId
                AND g.subjectOfferingId = e.subjectOfferingId
                AND g.status = 'finalized'
                AND g.period = 'overall' AND g.type = 'overall'
              ORDER BY g.submittedAt DESC, g.id DESC
              LIMIT 1
            ) AS overallGrade
     FROM enrollments e
     JOIN subjectOfferings o ON o.id = e.subjectOfferingId
     WHERE e.studentId = ? AND o.subjectId IN (${subjectPlaceholders})
       AND NOT (o.academicYearId = ? AND o.semesterId = ?)`,
    [studentUuid, ...curriculumSubjectIds, academicYearId, semesterId],
  );

  const satisfiedSubjectIds = new Set();
  const targetCompletedSubjectIds = new Set();
  const reviewSubjectIds = new Set();
  for (const enrollment of targetEnrollments) {
    if (enrollment.status === "enrolled") {
      satisfiedSubjectIds.add(enrollment.subjectId);
    } else if (enrollment.status === "completed") {
      satisfiedSubjectIds.add(enrollment.subjectId);
      targetCompletedSubjectIds.add(enrollment.subjectId);
    } else if (enrollment.status === "dropped") {
      reviewSubjectIds.add(enrollment.subjectId);
    }
  }
  const historicallySatisfiedSubjectIds = new Set();
  for (const enrollment of previousEnrollments) {
    if (enrollment.status === "dropped" || satisfiedSubjectIds.has(enrollment.subjectId)) continue;
    if (
      enrollment.status === "completed" &&
      (enrollment.overallGrade == null || Number(enrollment.overallGrade) >= PASSING_THRESHOLD)
    ) {
      satisfiedSubjectIds.add(enrollment.subjectId);
      historicallySatisfiedSubjectIds.add(enrollment.subjectId);
    } else if (
      enrollment.status === "enrolled" &&
      Number(enrollment.overallGrade) >= PASSING_THRESHOLD
    ) {
      satisfiedSubjectIds.add(enrollment.subjectId);
      historicallySatisfiedSubjectIds.add(enrollment.subjectId);
    } else if (
      enrollment.status === "completed" ||
      enrollment.status === "enrolled" ||
      enrollment.hasFinalizedGrade
    ) {
      reviewSubjectIds.add(enrollment.subjectId);
    }
  }

  const offeringsBySubject = new Map();
  for (const offering of offerings) {
    if (!offeringsBySubject.has(offering.subjectId)) {
      offeringsBySubject.set(offering.subjectId, []);
    }
    offeringsBySubject.get(offering.subjectId).push(offering);
  }
  const preferredSectionId =
    targetEnrollments.find((enrollment) => enrollment.status === "enrolled")?.sectionId || null;
  const eligibleOfferings = offerings.filter(
    (offering) =>
      !satisfiedSubjectIds.has(offering.subjectId) && !reviewSubjectIds.has(offering.subjectId),
  );
  const autoOfferings = [];
  for (const [subjectId, subjectOfferings] of offeringsBySubject) {
    if (satisfiedSubjectIds.has(subjectId) || reviewSubjectIds.has(subjectId)) continue;
    autoOfferings.push(
      subjectOfferings.find((offering) => offering.sectionId === preferredSectionId) ||
        subjectOfferings[0],
    );
  }
  const offeredSubjectIds = new Set(offerings.map((offering) => offering.subjectId));
  const expectedSubjectIds = new Set(
    offerings
      .map((offering) => offering.subjectId)
      .filter(
        (subjectId) =>
          !targetCompletedSubjectIds.has(subjectId) &&
          !historicallySatisfiedSubjectIds.has(subjectId) &&
          !reviewSubjectIds.has(subjectId),
      ),
  );
  const unavailableSubjectIds = curriculumSubjectIds.filter(
    (subjectId) =>
      !offeredSubjectIds.has(subjectId) &&
      !satisfiedSubjectIds.has(subjectId) &&
      !reviewSubjectIds.has(subjectId),
  );

  return {
    curriculumSubjectIds,
    offerings,
    eligibleOfferings,
    autoOfferings,
    satisfiedSubjectIds,
    expectedSubjectIds,
    reviewSubjectIds: [...reviewSubjectIds],
    unavailableSubjectIds,
    targetEnrollments,
  };
}

async function autoEnrollStudent(studentId, registration) {
  if (
    !registration ||
    !registration.program ||
    !registration.yearLevel ||
    !registration.semester ||
    !registration.academicYear
  ) {
    throw new Error("Registration academic data is incomplete");
  }

  const student = await get(db, "SELECT id, studentId, status FROM students WHERE studentId = ?", [
    studentId,
  ]);
  if (!student) {
    throw new Error("Student record not found");
  }

  const program = await get(
    db,
    "SELECT id, name, durationYears FROM programs WHERE name = ? AND status = 'active'",
    [registration.program],
  );
  if (!program) {
    throw new Error("Program not found for enrollment");
  }
  if (!isValidYearLevel(program.name, registration.yearLevel)) {
    throw new Error(`${program.name} accepts only: ${getValidYearLevels(program.name).join(", ")}`);
  }

  const academicYear = await get(
    db,
    "SELECT id, code FROM academicYears WHERE code = ? AND status = 'active'",
    registration.academicYear,
  );
  if (!academicYear) {
    throw new Error("Academic year not found for enrollment");
  }

  const semester = await get(
    db,
    `SELECT id, code, name FROM semesters
     WHERE academicYearId = ? AND status = 'active'
       AND (code = ? OR name = ? OR code LIKE ?)`,
    [academicYear.id, registration.semester, registration.semester, `%${registration.semester}%`],
  );
  if (!semester) {
    throw new Error("Semester not found for enrollment");
  }

  const plan = await getEnrollmentPlan(
    student.id,
    program.id,
    registration.yearLevel,
    academicYear.id,
    semester.id,
    semester.name || registration.semester,
  );
  if (plan.curriculumSubjectIds.length === 0) {
    throw new Error("No curriculum found for this registration");
  }
  let created = 0;
  for (const offering of plan.autoOfferings) {
    const existing = await get(
      db,
      "SELECT id FROM enrollments WHERE studentId = ? AND subjectOfferingId = ?",
      [student.id, offering.id],
    );
    if (!existing) {
      const classification = await getOfferingCurriculumClassification(offering.id);
      await run(
        db,
        `INSERT INTO enrollments
         (id, studentId, subjectOfferingId, status, enrolledAt, classification)
         VALUES (?, ?, ?, 'enrolled', ?, ?)`,
        [crypto.randomUUID(), student.id, offering.id, Date.now(), classification],
      );
      created += 1;
    }
  }

  await run(
    db,
    "UPDATE students SET status = ?, reviewedAt = COALESCE(reviewedAt, ?), reviewNote = COALESCE(reviewNote, ?) WHERE id = ?",
    ["approved", Date.now(), "Registration approved", student.id],
  );

  return {
    studentId: student.studentId,
    enrollmentCount: created,
    eligibleOfferingCount: plan.expectedSubjectIds.size,
    enrollmentStatus:
      plan.reviewSubjectIds.length === 0 && plan.unavailableSubjectIds.length === 0
        ? "complete"
        : "partial",
    reviewSubjectCount: plan.reviewSubjectIds.length,
    unavailableSubjectCount: plan.unavailableSubjectIds.length,
    coveredSubjectCount: plan.expectedSubjectIds.size,
  };
}

async function reconcileStudentRegistrationState(studentId) {
  const student = await get(db, "SELECT * FROM students WHERE studentId = ?", [studentId]);
  if (!student) return null;

  const enrollmentCount = await get(
    db,
    `SELECT COUNT(*) AS cnt
     FROM enrollments e
     JOIN subjectOfferings o ON o.id = e.subjectOfferingId
     WHERE e.studentId = ?`,
    [student.id],
  );

  if (
    String(student.status).toLowerCase() === "approved" &&
    Number(enrollmentCount?.cnt || 0) === 0
  ) {
    await run(
      db,
      "UPDATE students SET status = ?, reviewedAt = NULL, reviewNote = ? WHERE id = ?",
      [
        "pending",
        "Created by admin; registration requires completion before approval.",
        student.id,
      ],
    );
    student.status = "pending";
    student.reviewNote = "Created by admin; registration requires completion before approval.";
    student.reviewedAt = null;
  }

  return student;
}

function getRequestIdentity(req) {
  return resolveRequestIdentity(req, JWT_SECRET);
}

app.use(cors());
app.use(express.json());

const db = await openDb({ readOnly: READ_ONLY_MODE });
await checkDbHealth(db);
if (db.driver === "postgres" || !READ_ONLY_MODE) await initDb(db);

app.get("/health", async (_req, res) => {
  try {
    await checkDbHealth(db);
    res.json({ status: "ok" });
  } catch (error) {
    console.error("Database health check failed.", error?.code || "unknown");
    res.status(503).json({ status: "error" });
  }
});

function sendError(res, status, message, details = null) {
  return res.status(status).json({ error: message, ...(details ? { details } : {}) });
}

if (READ_ONLY_MODE) {
  app.use((req, res, next) => {
    if (!["GET", "HEAD", "OPTIONS"].includes(req.method)) {
      return sendError(res, 403, "Read-only verification mode does not allow changes.");
    }
    return next();
  });
}

function validateBody(schema) {
  return (req, res, next) => {
    const errors = [];
    const body = req.body || {};
    for (const [field, rules] of Object.entries(schema)) {
      const value = body[field];
      if (
        rules.required &&
        (value === undefined || value === null || (typeof value === "string" && !value.trim()))
      ) {
        errors.push(`${field} is required`);
        continue;
      }
      if (value === undefined || value === null) continue;
      if (rules.type === "string" && typeof value !== "string") {
        errors.push(`${field} must be a string`);
      }
      if (rules.type === "email" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) {
        errors.push(`${field} must be a valid email`);
      }
      if (rules.type === "integer" && !Number.isInteger(Number(value))) {
        errors.push(`${field} must be an integer`);
      }
      if (rules.type === "array" && !Array.isArray(value)) {
        errors.push(`${field} must be an array`);
      }
      if (rules.enum && !rules.enum.includes(value)) {
        errors.push(`${field} must be one of: ${rules.enum.join(", ")}`);
      }
    }
    if (errors.length) {
      return sendError(res, 400, "Validation error", errors);
    }
    next();
  };
}

function paginateResults(rows, page, limit) {
  const pageNum = Math.max(1, parseInt(page, 10) || 1);
  const limitNum = Math.max(1, Math.min(100, parseInt(limit, 10) || 20));
  const total = rows.length;
  const totalPages = Math.max(1, Math.ceil(total / limitNum));
  const start = (pageNum - 1) * limitNum;
  return {
    data: rows.slice(start, start + limitNum),
    total,
    page: pageNum,
    limit: limitNum,
    totalPages,
  };
}

function getPaginationParams(req) {
  return {
    page: parseInt(req.query.page, 10) || 1,
    limit: parseInt(req.query.limit, 10) || 20,
  };
}

function getApplicationListCriteria(req, res) {
  const clauses = [];
  const params = [];
  const status = String(req.query.status || "")
    .trim()
    .toLowerCase();
  const search = String(req.query.search || "").trim();
  const filters = [
    ["programId", "application.programId"],
    ["yearLevel", "application.yearLevel"],
    ["academicYearId", "application.academicYearId"],
    ["semesterId", "application.semesterId"],
  ];

  if (status && status !== "all") {
    if (!["pending", "approved", "rejected"].includes(status)) {
      sendError(res, 400, "Invalid application status filter");
      return null;
    }
    clauses.push("LOWER(COALESCE(student.status, '')) = ?");
    params.push(status);
  }
  if (search) {
    if (search.length > 120) {
      sendError(res, 400, "Search text must be 120 characters or fewer");
      return null;
    }
    clauses.push(
      "(LOWER(student.firstName || ' ' || COALESCE(student.middleName || ' ', '') || student.lastName) LIKE ? OR LOWER(COALESCE(student.email, '')) LIKE ? OR LOWER(program.name) LIKE ? OR LOWER(student.studentId) LIKE ?)",
    );
    const searchTerm = `%${search.toLowerCase()}%`;
    params.push(searchTerm, searchTerm, searchTerm, searchTerm);
  }
  for (const [key, column] of filters) {
    const value = String(req.query[key] || "").trim();
    if (value) {
      clauses.push(`${column} = ?`);
      params.push(value);
    }
  }

  for (const [key, operator] of [
    ["submittedFrom", ">="],
    ["submittedTo", "<"],
  ]) {
    const value = String(req.query[key] || "").trim();
    if (!value) continue;
    const parsedDate = /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T00:00:00Z`) : null;
    if (
      !parsedDate ||
      Number.isNaN(parsedDate.getTime()) ||
      parsedDate.toISOString().slice(0, 10) !== value
    ) {
      sendError(res, 400, `Invalid ${key} date`);
      return null;
    }
    const timestamp = parsedDate.getTime();
    const boundary = key === "submittedTo" ? timestamp + 24 * 60 * 60 * 1000 : timestamp;
    clauses.push(`application.submittedAt ${operator} ?`);
    params.push(boundary);
  }

  const sortBy = String(req.query.sortBy || "").trim();
  const sortColumns = {
    studentName: "LOWER(student.lastName || ' ' || student.firstName)",
    submittedAt: "application.submittedAt",
    program: "LOWER(program.name)",
    yearLevel: "LOWER(application.yearLevel)",
    status: "LOWER(COALESCE(student.status, ''))",
  };
  const sortDirection = String(req.query.sortDirection || "asc").toLowerCase();
  if (sortBy && !Object.hasOwn(sortColumns, sortBy)) {
    sendError(res, 400, "Invalid application sort column");
    return null;
  }
  if (!["asc", "desc"].includes(sortDirection)) {
    sendError(res, 400, "Invalid application sort direction");
    return null;
  }

  const orderBy = sortBy
    ? `${sortColumns[sortBy]} ${sortDirection.toUpperCase()}, student.id ASC`
    : "CASE WHEN LOWER(COALESCE(student.status, '')) = 'pending' THEN 0 ELSE 1 END ASC, application.submittedAt ASC, student.id ASC";
  return {
    where: clauses.length ? `WHERE ${clauses.join(" AND ")}` : "",
    params,
    orderBy,
  };
}

const APPLICATION_SELECT = `SELECT
  student.id,
  student.studentId,
  student.firstName,
  student.middleName,
  student.lastName,
  student.suffix,
  student.email,
  student.contactNumber,
  student.address,
  student.dob,
  student.gender,
  student.civilStatus,
  student.nationality,
  student.region,
  student.province,
  student.city,
  student.barangay,
  student.zip,
  student.parentName,
  student.parentRelationship,
  student.parentContact,
  student.status,
  student.reviewNote,
  application.programId,
  program.name AS program,
  application.yearLevel,
  application.semesterId,
  semester.name AS semester,
  semester.code AS semesterCode,
  application.academicYearId,
  academicYear.code AS academicYear,
  application.submittedAt
FROM studentRegistrationApplications application
JOIN students student ON student.id = application.studentId
LEFT JOIN programs program ON program.id = application.programId
LEFT JOIN semesters semester ON semester.id = application.semesterId
LEFT JOIN academicYears academicYear ON academicYear.id = application.academicYearId`;

async function getApplicationRows(criteria, { limit, offset = 0 } = {}) {
  const pagination = Number.isInteger(limit) ? " LIMIT ? OFFSET ?" : "";
  const params = Number.isInteger(limit) ? [...criteria.params, limit, offset] : criteria.params;
  const rows = await all(
    db,
    `${APPLICATION_SELECT} ${criteria.where} ORDER BY ${criteria.orderBy}${pagination}`,
    params,
  );
  return rows.map((row) => {
    const validation = validateRegistrationPayload({
      ...row,
      program: row.program,
      semester: row.semester || row.semesterCode,
      academicYear: row.academicYear,
    });
    return {
      ...row,
      isComplete: validation.isValid,
      missingFields: validation.missing,
    };
  });
}

class ApplicationActionError extends Error {
  constructor(status, message, details = null) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

async function processRegistrationApplication(
  applicationId,
  action,
  reason = "",
  note = "",
  actor = null,
) {
  return withTransaction(db, async () => {
    const student = await get(
      db,
      `SELECT student.*
       FROM studentRegistrationApplications application
       JOIN students student ON student.id = application.studentId
       WHERE application.studentId = ?`,
      [applicationId],
    );
    if (!student) throw new ApplicationActionError(404, "Application not found");
    if (String(student.status || "").toLowerCase() !== "pending") {
      throw new ApplicationActionError(
        409,
        `Application cannot be processed because its status is ${student.status || "not set"}.`,
      );
    }

    const academicData = await getStudentRegistrationApplication(student.id);
    const registration = { ...student, ...academicData };
    const reviewedAt = Date.now();
    let enrollmentSummary = null;
    if (action === "approve") {
      const validation = validateRegistrationPayload(registration);
      if (!validation.isValid) {
        throw new ApplicationActionError(
          400,
          "Application is incomplete and cannot be approved.",
          validation.missing.map(formatRegistrationValidationMessage),
        );
      }

      const claimed = await run(
        db,
        "UPDATE students SET status = 'approved' WHERE id = ? AND LOWER(status) = 'pending'",
        [student.id],
      );
      if (claimed.changes !== 1) {
        throw new ApplicationActionError(409, "Application has already been processed.");
      }
      enrollmentSummary = await autoEnrollStudent(student.studentId, registration);
      await run(db, "UPDATE students SET reviewedAt = ?, reviewNote = ? WHERE id = ?", [
        reviewedAt,
        note || "Registration approved",
        student.id,
      ]);
      await createNotificationRecord(
        student.studentId,
        "registration",
        "Registration Approved",
        enrollmentSummary.enrollmentStatus === "complete"
          ? "Your registration has been approved and your eligible subject offerings have been assigned."
          : `Your registration has been approved with a partial enrollment. ${enrollmentSummary.reviewSubjectCount} subject(s) require academic review and ${enrollmentSummary.unavailableSubjectCount} curriculum subject(s) have no active offering.`,
        student.studentId,
      );
    } else {
      const updated = await run(
        db,
        "UPDATE students SET status = 'rejected', reviewedAt = ?, reviewNote = ? WHERE id = ? AND LOWER(status) = 'pending'",
        [reviewedAt, reason, student.id],
      );
      if (updated.changes !== 1) {
        throw new ApplicationActionError(409, "Application has already been processed.");
      }
      await createNotificationRecord(
        student.studentId,
        "registration",
        "Registration Rejected",
        `Your registration was rejected. Reason: ${reason}`,
        student.studentId,
      );
    }
    await createActivityLog(
      actor?.userId || "system",
      actor?.role || "system",
      action === "approve" ? "Approved student registration" : "Rejected student registration",
      `${student.studentId} -> ${action}`,
      actor?.role || "system",
    );

    return {
      id: student.id,
      studentId: student.studentId,
      status: action === "approve" ? "approved" : "rejected",
      ...(enrollmentSummary ? { enrollment: enrollmentSummary } : {}),
    };
  });
}

class SimpleCache {
  constructor(ttlMs = 30000) {
    this.ttlMs = ttlMs;
    this.cache = new Map();
  }

  get(key) {
    const entry = this.cache.get(key);
    if (!entry) return null;
    if (Date.now() > entry.expiresAt) {
      this.cache.delete(key);
      return null;
    }
    return entry.value;
  }

  set(key, value, ttlMs) {
    this.cache.set(key, {
      value,
      expiresAt: Date.now() + (ttlMs || this.ttlMs),
    });
  }

  clear() {
    this.cache.clear();
  }
}

const defaultCache = new SimpleCache(30000);
const programCache = new SimpleCache(300000);

function validateRequiredFields(fields) {
  return (req, res, next) => {
    const missing = fields.filter((field) => {
      const value = req.body?.[field];
      return value === undefined || value === null || (typeof value === "string" && !value.trim());
    });

    if (missing.length) {
      return sendError(res, 400, "Missing required fields", missing);
    }

    return next();
  };
}

function validateArrayField(fieldName) {
  return (req, res, next) => {
    const value = req.body?.[fieldName];
    if (!Array.isArray(value) || value.length === 0) {
      return sendError(res, 400, `${fieldName} must be a non-empty array`);
    }
    return next();
  };
}

function getClientKey(req) {
  return req.socket.remoteAddress || req.ip || "unknown";
}

function getLoginRateLimitKey(req) {
  const clientKey = getClientKey(req);
  const identifier = String(req.body?.email ?? req.body?.username ?? req.body?.identifier ?? "")
    .trim()
    .toLowerCase();
  return identifier ? `${clientKey}:${identifier}` : clientKey;
}

function applyRateLimit(req, res, next) {
  const key = getLoginRateLimitKey(req);
  const now = Date.now();
  const entries = loginRateLimitStore.get(key) || [];
  const recent = entries.filter((timestamp) => now - timestamp < RATE_LIMIT_WINDOW_MS);

  if (recent.length >= RATE_LIMIT_MAX_REQUESTS) {
    return sendError(res, 429, "Too many login attempts. Please try again later.");
  }

  recent.push(now);
  loginRateLimitStore.set(key, recent);
  return next();
}

function requireRole(...allowedRoles) {
  return async (req, res, next) => {
    const authHeader = req.get("Authorization") || "";
    const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
    if (!token) return res.status(401).json({ error: "Authentication required" });

    let payload;
    try {
      payload = jwt.verify(token, JWT_SECRET);
    } catch {
      return res.status(401).json({ error: "Invalid or expired token" });
    }

    let userContext;
    try {
      const role = String(payload.role || "").toLowerCase();
      const userId = String(payload.id || "");
      if (!userId) return res.status(401).json({ error: "Invalid or expired token" });

      const user = await get(db, "SELECT id, role, status FROM users WHERE id = ?", [userId]);
      if (role === "student") {
        if (user) {
          if (user.role !== "student" || user.status !== "active") {
            return res.status(401).json({ error: "Invalid or expired token" });
          }
          const student = await get(db, "SELECT status FROM students WHERE userId = ?", [user.id]);
          if (student?.status === "inactive") {
            return res.status(401).json({ error: "Invalid or expired token" });
          }
        } else {
          const student = await get(
            db,
            "SELECT studentId, userId, status FROM students WHERE id = ?",
            [userId],
          );
          if (
            !student ||
            (payload.studentId && String(student.studentId) !== String(payload.studentId)) ||
            student.status === "inactive"
          ) {
            return res.status(401).json({ error: "Invalid or expired token" });
          }
          const linkedUser = student.userId
            ? await get(db, "SELECT role, status FROM users WHERE id = ?", [student.userId])
            : null;
          if (linkedUser && (linkedUser.role !== "student" || linkedUser.status !== "active")) {
            return res.status(401).json({ error: "Invalid or expired token" });
          }
        }
      } else if (!user || user.role !== role || user.status !== "active") {
        return res.status(401).json({ error: "Invalid or expired token" });
      }
      if (!allowedRoles.includes(role)) return res.status(403).json({ error: "Forbidden" });

      userContext = {
        role,
        userId,
        studentId: String(payload.studentId || ""),
      };
    } catch (error) {
      return next(error);
    }

    req.userContext = userContext;
    return next();
  };
}

function optionalRole(...allowedRoles) {
  const authenticate = requireRole(...allowedRoles);
  return (req, res, next) => {
    if (!req.get("Authorization")) return next();
    return authenticate(req, res, next);
  };
}

function requireJwtRole(...allowedRoles) {
  return requireRole(...allowedRoles);
}

function withoutSyntheticGradeProvenance(row) {
  const { markers, remark } = extractSyntheticGradeProvenance(row.remarks);
  const publicRow = { ...row };
  delete publicRow.syntheticMarker;
  if (markers.length) publicRow.remarks = remark || getGradeRemark(row.grade);
  return publicRow;
}

function sanitizeVisiblePersonName(name) {
  if (typeof name !== "string") return null;
  const cleaned = name
    .replace(/\bsynthetic\b[\s_-]*/gi, "")
    .replace(/\b(mock|demo|generated)\b[\s_-]*\b(data|record|faculty)?\b[\s_-]*/gi, "")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned || null;
}

function sanitizeVisibleSectionName(name) {
  if (typeof name !== "string") return null;
  const cleaned = name
    .replace(/\s*\[[^\]\r\n]*(?:SYNTHETIC|MOCK|DEMO|GENERATED)[^\]\r\n]*\]\s*/gi, "")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned || null;
}

function sanitizeVisibleAcademicYearName(name) {
  if (typeof name !== "string") return name;
  return name
    .replace(/\s*\[[^\]\r\n]*(?:SYNTHETIC|MOCK|DEMO|GENERATED)[^\]\r\n]*\]\s*/gi, "")
    .replace(/\s+/g, " ")
    .trim();
}

function requireSelfOrRole(resourceParamName, ...allowedRoles) {
  const authenticate = requireRole("student", ...allowedRoles);
  return (req, res, next) => {
    return authenticate(req, res, () => {
      const { role, userId, studentId } = req.userContext;
      const requested = req.params[resourceParamName];
      const isSelf =
        role === "student" && requested && (userId === requested || studentId === requested);
      if (!allowedRoles.includes(role) && !isSelf) {
        return res.status(403).json({ error: "Forbidden" });
      }
      return next();
    });
  };
}

registerFacultyEvaluationRoutes(app, db, { requireRole });

function formatRegistrationValidationMessage(field) {
  const labels = { region: "Region" };
  return `${labels[field] || field} is required.`;
}

function sanitizeStudentRecord(student) {
  if (!student) return student;
  const { password, ...rest } = student;
  return rest;
}

function studentWithAcademicContext(student, context, application = {}) {
  const storedYearLevel = student.yearLevel || null;
  const programName = application.program || context?.program || student.program;
  const studentYearLevel =
    storedYearLevel && (!programName || isValidYearLevel(programName, storedYearLevel))
      ? storedYearLevel
      : null;
  return {
    ...sanitizeStudentRecord(student),
    ...context,
    ...application,
    yearLevel: storedYearLevel
      ? studentYearLevel
      : application.yearLevel || context?.yearLevel || null,
    studentYearLevel,
  };
}

function sanitizeUserRecord(user) {
  if (!user) return user;
  const { password, temporaryPassword, ...rest } = user;
  return rest;
}

async function facultyOwnsOffering(offeringFacultyId, userId) {
  const faculty = await get(db, "SELECT id FROM faculty WHERE id = ? OR userId = ?", [
    userId,
    userId,
  ]);
  return Boolean(faculty && String(offeringFacultyId) === String(faculty.id));
}

const ATTENDANCE_STATUSES = new Set(["present", "late", "absent", "excused"]);

function isValidAttendanceDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value))) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function resolveAttendanceConflict(
  existing,
  incomingStatus,
  incomingTime,
  baseUpdatedAt,
  allowUnbaselinedOverwrite = false,
) {
  if (!existing) return null;
  const parsedBase = baseUpdatedAt == null ? null : Number(baseUpdatedAt);
  const sameAttendance =
    existing.status === incomingStatus &&
    String(existing.time ?? "") === String(incomingTime ?? "");
  if (
    parsedBase != null &&
    Number.isFinite(parsedBase) &&
    Number(existing.updatedAt) !== parsedBase &&
    !sameAttendance
  ) {
    return {
      error: "Attendance conflict: the server record changed after this device saved its snapshot.",
      serverStatus: existing.status,
      serverTime: existing.time,
      serverUpdatedAt: existing.updatedAt,
    };
  }
  if (
    parsedBase == null &&
    !allowUnbaselinedOverwrite &&
    (existing.status !== incomingStatus ||
      (incomingTime && existing.time && String(existing.time) !== String(incomingTime)))
  ) {
    return {
      error: "Attendance conflict: the server record changed after this device saved attendance.",
      serverStatus: existing.status,
      serverTime: existing.time,
      serverUpdatedAt: existing.updatedAt,
    };
  }
  return null;
}

async function resolveAttendanceAuthorization(studentUuid, subjectOfferingId, identity) {
  const offering = await get(
    db,
    `SELECT o.id, o.facultyId, e.id AS enrollmentId,
            ay.status AS academicYearStatus, sem.status AS semesterStatus
     FROM subjectOfferings o
     JOIN academicYears ay ON ay.id = o.academicYearId
     JOIN semesters sem ON sem.id = o.semesterId
     LEFT JOIN enrollments e ON e.subjectOfferingId = o.id AND e.studentId = ? AND e.status = 'enrolled'
     WHERE o.id = ?`,
    [studentUuid, subjectOfferingId],
  );
  if (!offering) return { error: "Offering not found", status: 404 };
  if (offering.academicYearStatus !== "active" || offering.semesterStatus !== "active") {
    return { error: "Attendance cannot be recorded for an inactive academic period", status: 400 };
  }
  if (
    identity.role === "faculty" &&
    !(await facultyOwnsOffering(offering.facultyId, identity.userId))
  ) {
    return { error: "Forbidden", status: 403 };
  }
  if (!offering.enrollmentId)
    return { error: "Student is not enrolled in this offering", status: 403 };
  return { offering };
}

function generateTemporaryPassword() {
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  let password = "";
  for (let index = 0; index < 10; index += 1) {
    password += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return password;
}

function normalizeNamePart(value) {
  return String(value || "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

async function generateUniqueStaffUsername(firstName, lastName) {
  const base = `${normalizeNamePart(firstName)}.${normalizeNamePart(lastName)}`.replace(
    /\.+/g,
    ".",
  );
  for (let suffix = 0; suffix < 10000; suffix += 1) {
    const username = `${base}${suffix ? suffix + 1 : ""}@piat.edu.ph`;
    if (!(await get(db, "SELECT id FROM users WHERE LOWER(username) = LOWER(?)", [username]))) {
      return username;
    }
  }
  throw new Error("Unable to generate a unique staff username");
}

async function generateUniqueStudentUsername(firstName, lastName) {
  const base = `${normalizeNamePart(firstName)}.${normalizeNamePart(lastName)}`.replace(
    /\.+/g,
    ".",
  );
  for (let suffix = 0; suffix < 10000; suffix += 1) {
    const username = `${base}${suffix ? suffix + 1 : ""}@piat.edu.ph`;
    if (!(await get(db, "SELECT id FROM users WHERE LOWER(username) = LOWER(?)", [username]))) {
      return username;
    }
  }
  throw new Error("Unable to generate a unique student username");
}

async function getStudentIdYear() {
  const setting = await get(db, "SELECT value FROM settings WHERE key = ?", ["academicYear"]);
  const configuredYears = String(setting?.value || "").match(/\b(20\d{2})\b/g);
  const currentYear = new Date().getFullYear();

  if (configuredYears?.length) {
    const matchingYear = configuredYears.find((year) => Number(year) === currentYear);
    return matchingYear || configuredYears[configuredYears.length - 1];
  }

  const currentAcademicYear = await get(
    db,
    "SELECT code FROM academicYears WHERE status = 'active' AND code LIKE ? ORDER BY startDate DESC LIMIT 1",
    [`${currentYear}%`],
  );
  const currentAcademicYearMatch = String(currentAcademicYear?.code || "").match(/\b(20\d{2})\b/);
  if (currentAcademicYearMatch) return currentAcademicYearMatch[1];

  const activeYear = await get(
    db,
    "SELECT code FROM academicYears WHERE status = 'active' ORDER BY startDate DESC, code DESC LIMIT 1",
  );
  const activeYearMatch = String(activeYear?.code || "").match(/\b(20\d{2})\b/);
  return activeYearMatch?.[1] || String(currentYear);
}

async function generateUniqueStudentId() {
  const year = await getStudentIdYear();
  for (let attempt = 0; attempt < 10000; attempt += 1) {
    const randomNumber = String(Math.floor(Math.random() * 10000)).padStart(4, "0");
    const studentId = `STD${year}-${randomNumber}`;
    const existing = await get(db, "SELECT id FROM students WHERE studentId = ?", [studentId]);
    if (!existing) return studentId;
  }
  throw new Error("Unable to generate a unique student ID");
}

async function generateUniqueStaffId() {
  const year = await getStudentIdYear();
  for (let attempt = 0; attempt < 10000; attempt += 1) {
    const randomNumber = String(Math.floor(Math.random() * 10000)).padStart(4, "0");
    const staffId = `${year}-${randomNumber}`;
    if (!(await get(db, "SELECT id FROM users WHERE userId = ?", [staffId]))) {
      return staffId;
    }
  }
  throw new Error("Unable to generate a unique staff ID");
}

async function createNotificationRecord(userId, type, title, message, relatedId = null) {
  const resolvedUserId = await resolveUserId(userId);
  if (!resolvedUserId) return null;

  const notification = {
    id: crypto.randomUUID(),
    userId: resolvedUserId,
    type: String(type),
    title: String(title).trim(),
    message: String(message).trim(),
    read: 0,
    createdAt: Date.now(),
    relatedId: relatedId ? String(relatedId) : null,
  };

  await run(
    db,
    `INSERT INTO notifications (id, userId, type, title, message, read, createdAt, relatedId)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      notification.id,
      notification.userId,
      notification.type,
      notification.title,
      notification.message,
      notification.read,
      notification.createdAt,
      notification.relatedId,
    ],
  );

  return notification;
}

async function notifyUsers(userIds, type, title, message, relatedId = null) {
  const notifications = [];
  for (const userId of userIds) {
    const notification = await createNotificationRecord(userId, type, title, message, relatedId);
    if (notification) notifications.push(notification);
  }
  return notifications;
}

async function notifyRoleUsers(role, type, title, message, relatedId = null) {
  const users = await all(db, "SELECT id FROM users WHERE role = ? AND status = 'active'", [role]);
  return notifyUsers(
    users.map((user) => user.id),
    type,
    title,
    message,
    relatedId,
  );
}

async function notifyRegistrarUsers(type, title, message, relatedId = null) {
  return notifyRoleUsers("registrar", type, title, message, relatedId);
}

async function notifyAdminUsers(type, title, message, relatedId = null) {
  return notifyRoleUsers("admin", type, title, message, relatedId);
}

async function createActivityLog(actorId, actorName, action, details, role) {
  const actor =
    (await resolveUserId(actorId).then((id) => (id ? { id } : null))) ||
    (await get(db, "SELECT id FROM users WHERE role = 'admin' ORDER BY createdAt LIMIT 1"));

  if (!actor) return null;

  const entry = {
    id: crypto.randomUUID(),
    actorId: actor.id,
    actorName: String(actorName || "System").trim() || "System",
    action: String(action).trim(),
    details: String(details).trim(),
    role: String(role || "system"),
    createdAt: new Date().toISOString(),
  };

  await run(
    db,
    `INSERT INTO activityLogs (id, actorId, actorName, action, details, role, createdAt)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [
      entry.id,
      entry.actorId,
      entry.actorName,
      entry.action,
      entry.details,
      entry.role,
      entry.createdAt,
    ],
  );

  return entry;
}

async function resolveUserId(userId) {
  const key = String(userId || "");
  if (!key) return null;

  const user = await get(db, "SELECT id FROM users WHERE id = ? OR userId = ?", [key, key]);
  if (user) return user.id;

  const student = await get(
    db,
    "SELECT u.id FROM users u JOIN students s ON s.userId = u.id WHERE s.id = ? OR s.studentId = ?",
    [key, key],
  );
  return student?.id ?? null;
}

// ---------------------------------------------------------------------
// Helper: Resolve internal student UUID from studentId string
// ---------------------------------------------------------------------
async function resolveStudentUuid(studentIdStr) {
  if (!studentIdStr) return null;
  const student = await get(db, "SELECT id FROM students WHERE studentId = ?", [studentIdStr]);
  return student ? student.id : null;
}

// ---------------------------------------------------------------------
// Helper: Get current academic info for a student (from latest enrollment)
// ---------------------------------------------------------------------
async function getStudentCurrentContext(studentUuid) {
  const row = await get(
    db,
    `SELECT
       a.code AS academicYear,
       a.id AS academicYearId,
       sem.name AS semester,
       sem.id AS semesterId,
       sec.yearLevel,
       p.name AS program,
       sec.id AS sectionId,
       sec.name AS section,
       e.status AS enrollmentStatus
     FROM enrollments e
     JOIN subjectOfferings o ON o.id = e.subjectOfferingId
     JOIN academicYears a ON a.id = o.academicYearId
     JOIN semesters sem ON sem.id = o.semesterId
     JOIN sections sec ON sec.id = o.sectionId
     JOIN programs p ON p.id = sec.programId
     WHERE e.studentId = ? AND e.status IN ('enrolled', 'completed')
     ORDER BY a.code DESC, sem.sequence DESC, e.enrolledAt DESC, o.id DESC
     LIMIT 1`,
    [studentUuid],
  );
  return row;
}

async function hasFinalizedGradesForCurrentTerm(studentUuid, context) {
  if (!context?.academicYearId || !context?.semesterId) return false;
  const counts = await get(
    db,
    `SELECT COUNT(DISTINCT e.subjectOfferingId) AS enrollmentCount,
            COUNT(DISTINCT CASE
              WHEN EXISTS (
                SELECT 1
                FROM grades g
                WHERE g.studentId = e.studentId
                  AND g.subjectOfferingId = e.subjectOfferingId
                  AND g.status = 'finalized'
              ) THEN e.subjectOfferingId
            END) AS finalizedCount
     FROM enrollments e
     JOIN subjectOfferings o ON o.id = e.subjectOfferingId
     WHERE e.studentId = ?
       AND e.status = 'enrolled'
       AND o.academicYearId = ?
       AND o.semesterId = ?`,
    [studentUuid, context.academicYearId, context.semesterId],
  );
  return (
    Number(counts?.enrollmentCount || 0) > 0 &&
    Number(counts.enrollmentCount) === Number(counts.finalizedCount)
  );
}

function targetMatchesContext(target, context) {
  return (
    target.academicYear === context.academicYear &&
    target.yearLevel === context.yearLevel &&
    getSemesterSequence(target.semester) === getSemesterSequence(context.semester)
  );
}

async function getReenrollmentState(studentUuid) {
  const activeContext = await getStudentCurrentContext(studentUuid);
  if (!activeContext) return { current: null, target: null, ready: false };
  if (await hasFinalizedGradesForCurrentTerm(studentUuid, activeContext)) {
    return {
      current: activeContext,
      target: inferReenrollmentTarget(
        {
          academicYear: activeContext.academicYear,
          yearLevel: activeContext.yearLevel,
          semester: activeContext.semester,
        },
        new Date().getFullYear(),
        activeContext.program,
      ),
      ready: true,
    };
  }

  const previousContexts = await all(
    db,
    `SELECT DISTINCT a.code AS academicYear, a.id AS academicYearId,
            sem.name AS semester, sem.id AS semesterId,
            sec.yearLevel, p.name AS program
     FROM enrollments e
     JOIN subjectOfferings o ON o.id = e.subjectOfferingId
     JOIN academicYears a ON a.id = o.academicYearId
     JOIN semesters sem ON sem.id = o.semesterId
     JOIN sections sec ON sec.id = o.sectionId
     JOIN programs p ON p.id = sec.programId
     WHERE e.studentId = ? AND e.status = 'enrolled'
       AND NOT (o.academicYearId = ? AND o.semesterId = ?)
     ORDER BY a.code DESC, sem.sequence DESC`,
    [studentUuid, activeContext.academicYearId, activeContext.semesterId],
  );
  for (const context of previousContexts) {
    if (!(await hasFinalizedGradesForCurrentTerm(studentUuid, context))) continue;
    const target = inferReenrollmentTarget(
      {
        academicYear: context.academicYear,
        yearLevel: context.yearLevel,
        semester: context.semester,
      },
      new Date().getFullYear(),
      context.program,
    );
    if (targetMatchesContext(target, activeContext)) {
      return { current: context, target, ready: true, continuingPartialTerm: true };
    }
    break;
  }
  return { current: activeContext, target: null, ready: false };
}

async function getStudentRegistrationApplication(studentUuid) {
  const application = await get(
    db,
    `SELECT
       p.name AS program,
       application.yearLevel,
       semester.name AS semester,
       academicYear.code AS academicYear
     FROM studentRegistrationApplications application
     JOIN programs p ON p.id = application.programId
     JOIN semesters semester ON semester.id = application.semesterId
     JOIN academicYears academicYear ON academicYear.id = application.academicYearId
     WHERE application.studentId = ?`,
    [studentUuid],
  );
  return application
    ? { ...application, hasRegistrationApplication: true }
    : { hasRegistrationApplication: false };
}

async function getCurrentAcademicContext() {
  const settings = await all(
    db,
    "SELECT key, value FROM settings WHERE key IN ('academicYear', 'semester')",
  );
  const currentSettings = Object.fromEntries(settings.map(({ key, value }) => [key, value]));
  if (!currentSettings.academicYear || !currentSettings.semester) return null;

  const academicYear = await get(
    db,
    "SELECT id, code FROM academicYears WHERE status = 'active' AND (code = ? OR name = ?) LIMIT 1",
    [currentSettings.academicYear, currentSettings.academicYear],
  );
  if (!academicYear) return null;

  const semester = await get(
    db,
    `SELECT id, code, name, sequence
     FROM semesters
     WHERE academicYearId = ? AND status = 'active'
       AND (code = ? OR name = ? OR code LIKE ?)
     ORDER BY sequence
     LIMIT 1`,
    [
      academicYear.id,
      currentSettings.semester,
      currentSettings.semester,
      `${currentSettings.semester}%`,
    ],
  );
  return semester ? { academicYear, semester } : null;
}

// ---------------------------------------------------------------------
// SUBJECTS (global list)
// ---------------------------------------------------------------------
app.get("/api/subjects", async (req, res) => {
  const cacheKey = "subjects:all";
  const cached = defaultCache.get(cacheKey);
  if (cached) return res.json(cached);

  const rows = await all(
    db,
    "SELECT id, code, title, units, description FROM subjects ORDER BY code",
  );
  const result = paginateResults(rows, req.query.page, req.query.limit);
  defaultCache.set(cacheKey, result, 60000);
  res.json(result);
});

app.get("/api/subjects/:id", async (req, res) => {
  const row = await get(
    db,
    "SELECT id, code, title, units, description FROM subjects WHERE id = ?",
    [req.params.id],
  );
  if (!row) return res.status(404).json({ error: "Subject not found" });
  res.json(row);
});

app.post(
  "/api/subjects",
  requireRole("admin", "registrar"),
  validateBody({ code: { required: true }, title: { required: true }, units: { type: "integer" } }),
  async (req, res) => {
    const { code, title, units, description } = req.body;
    const subject = {
      id: crypto.randomUUID(),
      code: String(code).toUpperCase(),
      title: String(title).trim(),
      units: Number(units) || 3,
      description: description ? String(description).trim() : null,
    };
    await run(
      db,
      `INSERT INTO subjects (id, code, title, units, description) VALUES (?, ?, ?, ?, ?)`,
      [subject.id, subject.code, subject.title, subject.units, subject.description],
    );
    res.status(201).json(subject);
  },
);

app.put("/api/subjects/:id", requireRole("admin", "registrar"), async (req, res) => {
  const existing = await get(db, "SELECT * FROM subjects WHERE id = ?", [req.params.id]);
  if (!existing) return res.status(404).json({ error: "Subject not found" });
  const { code, title, units, description } = req.body;
  const updated = {
    ...existing,
    code: code ? String(code).toUpperCase() : existing.code,
    title: title ? String(title).trim() : existing.title,
    units: units !== undefined ? Number(units) || existing.units : existing.units,
    description: description !== undefined ? String(description).trim() : existing.description,
  };
  await run(
    db,
    `UPDATE subjects SET code = ?, title = ?, units = ?, description = ? WHERE id = ?`,
    [updated.code, updated.title, updated.units, updated.description, req.params.id],
  );
  res.json(updated);
});

app.delete("/api/subjects/:id", requireRole("admin"), async (req, res) => {
  await run(db, "DELETE FROM subjects WHERE id = ?", [req.params.id]);
  res.status(204).end();
});

// ---------------------------------------------------------------------
// SUBJECT OFFERINGS
// ---------------------------------------------------------------------
app.get(
  "/api/subject-offerings",
  requireJwtRole("admin", "registrar", "faculty"),
  async (req, res) => {
    const { academicYear, semester, sectionId, facultyId, subjectId, programName, yearLevel } =
      req.query;
    let where = "a.status = 'active' AND sem.status = 'active'";
    const params = [];
    if (req.userContext.role === "faculty") {
      where += " AND o.facultyId = (SELECT id FROM faculty WHERE id = ? OR userId = ?)";
      params.push(req.userContext.userId, req.userContext.userId);
    }
    if (academicYear) {
      where += " AND a.code = ?";
      params.push(academicYear);
    }
    if (semester) {
      where += " AND sem.name = ?";
      params.push(semester);
    }
    if (programName) {
      where += " AND p.name = ?";
      params.push(programName);
    }
    if (yearLevel) {
      where += " AND sec.yearLevel = ?";
      params.push(yearLevel);
    }
    if (sectionId) {
      where += " AND o.sectionId = ?";
      params.push(sectionId);
    }
    if (facultyId) {
      const faculty = await get(db, "SELECT id FROM faculty WHERE id = ? OR userId = ?", [
        facultyId,
        facultyId,
      ]);
      where += " AND o.facultyId = ?";
      params.push(faculty?.id || facultyId);
    }
    if (subjectId) {
      where += " AND o.subjectId = ?";
      params.push(subjectId);
    }
    const rows = await all(
      db,
      `SELECT
       o.*,
       s.code AS subjectCode, s.title AS subjectTitle, s.units,
       a.code AS academicYearCode, a.name AS academicYearName,
       sem.name AS semesterName, sem.sequence AS semesterSequence,
       sec.name AS sectionName, sec.yearLevel,
       p.name AS programName,
       u.firstName || ' ' || u.lastName AS facultyName,
       (SELECT COUNT(DISTINCT e.studentId)
        FROM enrollments e
        JOIN subjectOfferings eo ON eo.id = e.subjectOfferingId
        WHERE eo.subjectId = o.subjectId
          AND eo.status = 'active'
          AND e.status = 'enrolled') AS enrolledStudentCount
     FROM subjectOfferings o
     JOIN subjects s ON s.id = o.subjectId
     JOIN academicYears a ON a.id = o.academicYearId
     JOIN semesters sem ON sem.id = o.semesterId
     JOIN sections sec ON sec.id = o.sectionId
     JOIN programs p ON p.id = sec.programId
     LEFT JOIN faculty f ON f.id = o.facultyId
     LEFT JOIN users u ON u.id = f.userId
     WHERE ${where}
     ORDER BY a.code DESC, sem.sequence, sec.name, s.code`,
      params,
    );
    const publicRows = rows.map((row) => ({
      ...row,
      facultyName: sanitizeVisiblePersonName(row.facultyName),
      sectionName: sanitizeVisibleSectionName(row.sectionName),
    }));
    res.json(paginateResults(publicRows, req.query.page, req.query.limit));
  },
);

app.get(
  "/api/subject-offerings/:id",
  requireJwtRole("admin", "registrar", "faculty"),
  async (req, res) => {
    const row = await get(
      db,
      `SELECT
       o.*,
       s.code AS subjectCode, s.title AS subjectTitle, s.units,
       a.code AS academicYearCode, a.name AS academicYearName,
       sem.name AS semesterName,
       sec.name AS sectionName, sec.yearLevel,
       p.name AS programName,
       u.firstName || ' ' || u.lastName AS facultyName
     FROM subjectOfferings o
     JOIN subjects s ON s.id = o.subjectId
     JOIN academicYears a ON a.id = o.academicYearId
     JOIN semesters sem ON sem.id = o.semesterId
     JOIN sections sec ON sec.id = o.sectionId
     JOIN programs p ON p.id = sec.programId
     LEFT JOIN faculty f ON f.id = o.facultyId
     LEFT JOIN users u ON u.id = f.userId
     WHERE o.id = ?`,
      [req.params.id],
    );
    if (!row) return res.status(404).json({ error: "Offering not found" });
    if (
      req.userContext.role === "faculty" &&
      !(await facultyOwnsOffering(row.facultyId, req.userContext.userId))
    ) {
      return res.status(403).json({ error: "Forbidden" });
    }
    res.json(row);
  },
);

app.get("/api/faculty/offerings", requireJwtRole("faculty"), async (req, res) => {
  const academicYear = req.query.academicYear ? String(req.query.academicYear) : null;
  const semester = req.query.semester ? String(req.query.semester) : null;
  const currentContext = await getCurrentAcademicContext();
  const enrollmentCountFilter = currentContext
    ? "(e.status='enrolled' OR (e.status='completed' AND (o.academicYearId<>? OR o.semesterId<>?)))"
    : "e.status='enrolled'";
  let termWhere = "";
  const params = currentContext
    ? [currentContext.academicYear.id, currentContext.semester.id, req.userContext.userId]
    : [req.userContext.userId];
  if (academicYear) {
    termWhere += " AND a.code = ?";
    params.push(academicYear);
  }
  if (semester) {
    termWhere += " AND sem.name = ?";
    params.push(semester);
  }
  const rows = await all(
    db,
    `SELECT
       o.*,
       s.code AS subjectCode, s.title AS subjectTitle, s.units,
       a.code AS academicYearCode,
       sem.name AS semesterName,
       sec.name AS sectionName, sec.yearLevel,
       p.name AS programName,
       u.firstName || ' ' || u.lastName AS facultyName,
       (SELECT COUNT(*) FROM enrollments e
        WHERE e.subjectOfferingId=o.id AND ${enrollmentCountFilter}) AS enrolledStudentCount
     FROM subjectOfferings o
     JOIN subjects s ON s.id = o.subjectId
     JOIN academicYears a ON a.id = o.academicYearId
     JOIN semesters sem ON sem.id = o.semesterId
     JOIN sections sec ON sec.id = o.sectionId
     JOIN programs p ON p.id = sec.programId
     JOIN faculty f ON f.id = o.facultyId
     JOIN users u ON u.id = f.userId
     WHERE f.userId = ?${termWhere}
     ORDER BY a.code DESC, sem.sequence, sec.name, s.code`,
    params,
  );
  res.json(rows);
});

app.post("/api/subject-offerings", requireRole("admin", "registrar"), async (req, res) => {
  const { subjectId, academicYearId, semesterId, sectionId, facultyId, schedule, room, capacity } =
    req.body;
  // Validate existence
  const subject = await get(db, "SELECT id FROM subjects WHERE id = ?", [subjectId]);
  if (!subject) return res.status(404).json({ error: "Subject not found" });
  const ay = await get(db, "SELECT id FROM academicYears WHERE id = ? AND status = 'active'", [
    academicYearId,
  ]);
  if (!ay) return res.status(400).json({ error: "Academic year is not active or does not exist" });
  const sem = await get(
    db,
    `SELECT id FROM semesters
     WHERE id = ? AND academicYearId = ? AND status = 'active'`,
    [semesterId, academicYearId],
  );
  if (!sem) return res.status(400).json({ error: "Semester is not active for this academic year" });
  const sec = await get(db, "SELECT id FROM sections WHERE id = ?", [sectionId]);
  if (!sec) return res.status(404).json({ error: "Section not found" });

  // Check for duplicate offering (same subject, year, semester, section)
  const existing = await get(
    db,
    "SELECT id FROM subjectOfferings WHERE subjectId = ? AND academicYearId = ? AND semesterId = ? AND sectionId = ?",
    [subjectId, academicYearId, semesterId, sectionId],
  );
  if (existing)
    return res.status(400).json({ error: "Offering already exists for this section and semester" });

  const offering = {
    id: crypto.randomUUID(),
    subjectId,
    academicYearId,
    semesterId,
    sectionId,
    facultyId: facultyId || null,
    schedule: schedule || "TBA",
    room: room || "TBA",
    capacity: capacity ? Number(capacity) : null,
    status: "active",
    createdAt: Date.now(),
  };
  await run(
    db,
    `INSERT INTO subjectOfferings (id, subjectId, academicYearId, semesterId, sectionId, facultyId, schedule, room, capacity, status, createdAt)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      offering.id,
      offering.subjectId,
      offering.academicYearId,
      offering.semesterId,
      offering.sectionId,
      offering.facultyId,
      offering.schedule,
      offering.room,
      offering.capacity,
      offering.status,
      offering.createdAt,
    ],
  );
  res.status(201).json(offering);
});

app.post("/api/subject-offerings/assign", requireRole("admin", "registrar"), async (req, res) => {
  const { facultyId, offeringIds } = req.body;
  if (!facultyId || !Array.isArray(offeringIds) || offeringIds.length === 0) {
    return res.status(400).json({ error: "facultyId and at least one offeringId are required" });
  }

  let faculty = await get(db, "SELECT id FROM faculty WHERE id = ? OR userId = ?", [
    facultyId,
    facultyId,
  ]);
  if (!faculty) {
    const user = await get(
      db,
      "SELECT id, userId, firstName, lastName, middleName, email FROM users WHERE role = 'faculty' AND (id = ? OR userId = ?)",
      [facultyId, facultyId],
    );
    if (user) {
      const existingFaculty = await get(db, "SELECT id FROM faculty WHERE userId = ?", [user.id]);
      if (existingFaculty) {
        faculty = existingFaculty;
      } else {
        const facultyRecord = {
          id: crypto.randomUUID(),
          userId: user.id,
          employeeId: user.userId,
          firstName: user.firstName,
          middleName: user.middleName || null,
          lastName: user.lastName,
          email: user.email,
          createdAt: Date.now(),
        };
        await run(
          db,
          `INSERT INTO faculty (id, userId, employeeId, firstName, middleName, lastName, email, createdAt)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            facultyRecord.id,
            facultyRecord.userId,
            facultyRecord.employeeId,
            facultyRecord.firstName,
            facultyRecord.middleName,
            facultyRecord.lastName,
            facultyRecord.email,
            facultyRecord.createdAt,
          ],
        );
        faculty = { id: facultyRecord.id };
      }
    }
  }
  if (!faculty) return res.status(404).json({ error: "Faculty member not found" });

  const uniqueOfferingIds = [...new Set(offeringIds.map(String).filter(Boolean))];
  let assignedCount = 0;
  let alreadyAssignedCount = 0;
  let skippedCount = 0;

  await withTransaction(db, async () => {
    for (const offeringId of uniqueOfferingIds) {
      const offering = await get(
        db,
        `SELECT o.id, o.facultyId
         FROM subjectOfferings o
         JOIN academicYears ay ON ay.id = o.academicYearId
         JOIN semesters sem ON sem.id = o.semesterId
         WHERE o.id = ? AND o.status = 'active'
           AND ay.status = 'active' AND sem.status = 'active'`,
        [offeringId],
      );
      if (!offering) {
        skippedCount += 1;
      } else if (offering.facultyId === faculty.id) {
        alreadyAssignedCount += 1;
      } else if (!offering.facultyId) {
        await run(db, "UPDATE subjectOfferings SET facultyId = ? WHERE id = ?", [
          faculty.id,
          offering.id,
        ]);
        assignedCount += 1;
      } else {
        skippedCount += 1;
      }
    }
  });

  res.json({
    assignedCount,
    alreadyAssignedCount,
    skippedCount,
    totalAssigned: assignedCount + alreadyAssignedCount,
  });
});

app.put("/api/subject-offerings/:id", requireRole("admin", "registrar"), async (req, res) => {
  const existing = await get(db, "SELECT * FROM subjectOfferings WHERE id = ?", [req.params.id]);
  if (!existing) return res.status(404).json({ error: "Offering not found" });
  const { facultyId, schedule, room, capacity, status } = req.body;
  const updated = {
    ...existing,
    facultyId: facultyId !== undefined ? facultyId : existing.facultyId,
    schedule: schedule || existing.schedule,
    room: room || existing.room,
    capacity: capacity !== undefined ? Number(capacity) : existing.capacity,
    status: status || existing.status,
  };
  await run(
    db,
    `UPDATE subjectOfferings SET facultyId = ?, schedule = ?, room = ?, capacity = ?, status = ? WHERE id = ?`,
    [
      updated.facultyId,
      updated.schedule,
      updated.room,
      updated.capacity,
      updated.status,
      req.params.id,
    ],
  );
  res.json(updated);
});

app.delete("/api/subject-offerings/:id", requireRole("admin"), async (req, res) => {
  await run(db, "DELETE FROM subjectOfferings WHERE id = ?", [req.params.id]);
  res.status(204).end();
});

// ---------------------------------------------------------------------
// SECTIONS (manage class sections)
// ---------------------------------------------------------------------
app.get("/api/sections", async (req, res) => {
  const rows = await all(
    db,
    `SELECT sec.*, p.name AS programName, ay.code AS academicYear, sem.name AS semester
     FROM sections sec
     JOIN programs p ON p.id = sec.programId
     JOIN academicYears ay ON ay.id = sec.academicYearId
     JOIN semesters sem ON sem.id = sec.semesterId
     WHERE sec.status = 'active' AND ay.status = 'active' AND sem.status = 'active'
     ORDER BY ay.code DESC, sem.sequence, p.name, sec.yearLevel, sec.name`,
  );
  res.json(paginateResults(rows, req.query.page, req.query.limit));
});

app.post("/api/sections", requireRole("admin", "registrar"), async (req, res) => {
  const { code, name, programId, yearLevel, semesterId, academicYearId, capacity } = req.body;
  const existing = await get(db, "SELECT id FROM sections WHERE code = ?", [code]);
  if (existing) return res.status(400).json({ error: "Section code already exists" });
  const activeTerm = await get(
    db,
    `SELECT academicYears.id
     FROM academicYears
     JOIN semesters ON semesters.academicYearId = academicYears.id
     WHERE academicYears.id = ? AND academicYears.status = 'active'
       AND semesters.id = ? AND semesters.status = 'active'`,
    [academicYearId, semesterId],
  );
  if (!activeTerm) {
    return res.status(400).json({ error: "Academic term is not active or does not exist" });
  }
  const section = {
    id: crypto.randomUUID(),
    code,
    name,
    programId,
    yearLevel,
    semesterId,
    academicYearId,
    capacity: capacity ? Number(capacity) : null,
    status: "active",
    createdAt: Date.now(),
  };
  await run(
    db,
    `INSERT INTO sections (id, code, name, programId, yearLevel, semesterId, academicYearId, capacity, status, createdAt)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      section.id,
      section.code,
      section.name,
      section.programId,
      section.yearLevel,
      section.semesterId,
      section.academicYearId,
      section.capacity,
      section.status,
      section.createdAt,
    ],
  );
  res.status(201).json(section);
});

// ---------------------------------------------------------------------
// STUDENTS (personal info only)
// ---------------------------------------------------------------------
app.get(
  "/api/students/eligible-for-reenrollment",
  requireJwtRole("admin", "registrar"),
  async (req, res) => {
    const includeManualReview = req.query.includeAll === "true";
    const rows = await all(
      db,
      `SELECT DISTINCT s.id, s.studentId, s.firstName, s.middleName, s.suffix, s.lastName
       FROM students s
       JOIN enrollments e ON e.studentId = s.id
       WHERE s.status = 'approved' AND e.status = 'enrolled'
       ORDER BY s.studentId`,
    );
    const students = await Promise.all(
      rows.map(async (student) => {
        const reenrollmentState = await getReenrollmentState(student.id);
        if (!reenrollmentState.current) {
          return {
            ...student,
            eligibilityStatus: "ineligible",
            eligibilityReason: "No active enrollment context",
            canProcess: false,
          };
        }
        if (!reenrollmentState.ready) {
          return {
            ...student,
            ...reenrollmentState.current,
            eligibilityStatus: "manual_review",
            eligibilityReason:
              "One or more current-term enrollments have missing or unfinalized grades.",
            canProcess: false,
          };
        }
        const context = reenrollmentState.current;
        const inferred = reenrollmentState.target;
        const year = await get(
          db,
          "SELECT id FROM academicYears WHERE code = ? AND status = 'active'",
          inferred.academicYear,
        );
        const semester = year
          ? await get(
              db,
              "SELECT id FROM semesters WHERE academicYearId = ? AND sequence = ? AND status = 'active'",
              [year.id, getSemesterSequence(inferred.semester)],
            )
          : null;
        if (!year || !semester) {
          return {
            ...student,
            ...context,
            target: inferred,
            eligibilityStatus: "manual_review",
            eligibilityReason: "The inferred target academic term is not configured.",
            canProcess: false,
          };
        }
        const programs = await all(db, "SELECT id, name FROM programs");
        const programId = resolveProgramIdForStudent(context.program, programs);
        if (!programId) {
          return {
            ...student,
            ...context,
            target: inferred,
            eligibilityStatus: "manual_review",
            eligibilityReason: "The student's program is not configured.",
            canProcess: false,
          };
        }
        const plan = await getEnrollmentPlan(
          student.id,
          programId,
          inferred.yearLevel,
          year.id,
          semester.id,
          inferred.semester,
        );
        if (plan.curriculumSubjectIds.length === 0) {
          return {
            ...student,
            ...context,
            target: inferred,
            eligibilityStatus: "manual_review",
            eligibilityReason: "No curriculum exists for the target term.",
            canProcess: false,
          };
        }
        const needsReview =
          plan.reviewSubjectIds.length > 0 || plan.unavailableSubjectIds.length > 0;
        if (plan.autoOfferings.length === 0 && !needsReview) {
          return {
            ...student,
            ...context,
            target: inferred,
            eligibilityStatus: "processed",
            eligibilityReason: "All eligible offerings are already covered.",
            canProcess: false,
          };
        }
        return {
          ...student,
          ...context,
          target: inferred,
          eligibilityStatus: "eligible",
          eligibilityReason: needsReview
            ? "Eligible offerings can be reconciled; some subjects require review or have no active offering."
            : "Applicable documented eligibility checks passed.",
          eligibleOfferingCount: plan.expectedSubjectIds.size,
          enrollmentStatus: needsReview ? "partial" : "complete",
          canProcess: true,
        };
      }),
    );
    res.json(
      includeManualReview
        ? students
        : students.filter(
            (student) =>
              student.eligibilityStatus === "eligible" || student.eligibilityStatus === "processed",
          ),
    );
  },
);

app.get(
  "/api/registrar/applications/counts",
  requireRole("admin", "registrar"),
  async (_req, res) => {
    const rows = await all(
      db,
      `SELECT LOWER(COALESCE(student.status, 'unknown')) AS status, COUNT(*) AS count
       FROM studentRegistrationApplications application
       JOIN students student ON student.id = application.studentId
       GROUP BY LOWER(COALESCE(student.status, 'unknown'))`,
    );
    const counts = Object.fromEntries(rows.map((row) => [row.status, Number(row.count)]));
    res.json({
      total: Object.values(counts).reduce((sum, count) => sum + count, 0),
      pending: counts.pending || 0,
      approved: counts.approved || 0,
      rejected: counts.rejected || 0,
    });
  },
);

app.get("/api/registrar/applications", requireRole("admin", "registrar"), async (req, res) => {
  const criteria = getApplicationListCriteria(req, res);
  if (!criteria) return;

  const pageValue = String(req.query.page || "1");
  const pageSizeValue = String(req.query.pageSize || "10").toLowerCase();
  const requestedPage = Number(pageValue);
  if (!Number.isInteger(requestedPage) || requestedPage < 1) {
    return sendError(res, 400, "Page must be a positive whole number");
  }
  if (!["10", "25", "50", "100", "all"].includes(pageSizeValue)) {
    return sendError(res, 400, "Page size must be 10, 25, 50, 100, or all");
  }

  const count = await get(
    db,
    `SELECT COUNT(*) AS total
       FROM studentRegistrationApplications application
       JOIN students student ON student.id = application.studentId
       LEFT JOIN programs program ON program.id = application.programId
       ${criteria.where}`,
    criteria.params,
  );
  const total = Number(count?.total || 0);
  const requestedLimit = pageSizeValue === "all" ? Math.max(total, 1) : Number(pageSizeValue);
  const totalPages = Math.max(1, Math.ceil(total / requestedLimit));
  const page = Math.min(requestedPage, totalPages);
  const data = await getApplicationRows(criteria, {
    limit: requestedLimit,
    offset: (page - 1) * requestedLimit,
  });
  const [statusCounts, programs, yearLevels, academicYears, semesters] = await Promise.all([
    all(
      db,
      `SELECT LOWER(COALESCE(student.status, 'unknown')) AS status, COUNT(*) AS count
         FROM studentRegistrationApplications application
         JOIN students student ON student.id = application.studentId
         GROUP BY LOWER(COALESCE(student.status, 'unknown'))`,
    ),
    all(
      db,
      `SELECT DISTINCT program.id, program.name
         FROM studentRegistrationApplications application
         JOIN programs program ON program.id = application.programId
         ORDER BY program.name`,
    ),
    all(db, "SELECT DISTINCT yearLevel FROM studentRegistrationApplications ORDER BY yearLevel"),
    all(
      db,
      `SELECT DISTINCT academicYear.id, academicYear.code
         FROM studentRegistrationApplications application
         JOIN academicYears academicYear ON academicYear.id = application.academicYearId
         WHERE academicYear.status = 'active'
         ORDER BY academicYear.code DESC`,
    ),
    all(
      db,
      `SELECT DISTINCT semester.id, semester.name
         FROM studentRegistrationApplications application
         JOIN semesters semester ON semester.id = application.semesterId
         JOIN academicYears academicYear ON academicYear.id = semester.academicYearId
         WHERE semester.status = 'active' AND academicYear.status = 'active'
         ORDER BY semester.name`,
    ),
  ]);

  res.json({
    data,
    total,
    page,
    pageSize: pageSizeValue === "all" ? "all" : requestedLimit,
    totalPages,
    statusCounts: Object.fromEntries(statusCounts.map((row) => [row.status, Number(row.count)])),
    filterOptions: {
      programs,
      yearLevels: yearLevels.map((row) => row.yearLevel),
      academicYears,
      semesters,
    },
  });
});

app.get(
  "/api/registrar/applications/export",
  requireRole("admin", "registrar"),
  async (req, res) => {
    const criteria = getApplicationListCriteria(req, res);
    if (!criteria) return;
    const rows = await getApplicationRows(criteria);
    const columns = [
      ["Student Name", (row) => `${row.firstName || ""} ${row.lastName || ""}`.trim()],
      ["Student ID", (row) => row.studentId],
      ["Email", (row) => row.email || "Not yet provided"],
      ["Program", (row) => row.program || "Not yet provided"],
      ["Year Level", (row) => row.yearLevel || "Not yet provided"],
      ["Academic Year", (row) => row.academicYear || "Not yet provided"],
      ["Semester", (row) => row.semester || row.semesterCode || "Not yet provided"],
      [
        "Submission Date",
        (row) =>
          row.submittedAt != null && Number.isFinite(Number(row.submittedAt))
            ? new Date(Number(row.submittedAt)).toLocaleDateString("en-GB", {
                day: "2-digit",
                month: "long",
                year: "numeric",
                timeZone: "UTC",
              })
            : "Date not recorded",
      ],
      ["Application Status", (row) => row.status || "Status not set"],
    ];
    const escapeCsv = (value) => {
      let cell = String(value ?? "");
      if (/^[\t\r\n ]*[=+\-@]/.test(cell)) cell = `'${cell}`;
      return `"${cell.replace(/"/g, '""')}"`;
    };
    const csv = [
      columns.map(([heading]) => escapeCsv(heading)).join(","),
      ...rows.map((row) => columns.map(([, value]) => escapeCsv(value(row))).join(",")),
    ].join("\r\n");
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", 'attachment; filename="student-applications.csv"');
    res.send(`\uFEFF${csv}`);
  },
);

app.post(
  "/api/registrar/applications/bulk",
  requireRole("admin", "registrar"),
  async (req, res) => {
    const { applicationIds, action, reason } = req.body || {};
    if (
      !Array.isArray(applicationIds) ||
      applicationIds.length === 0 ||
      applicationIds.length > 1000
    ) {
      return sendError(res, 400, "Select between 1 and 1000 applications");
    }
    if (applicationIds.some((id) => typeof id !== "string" || !id.trim())) {
      return sendError(res, 400, "Application IDs must be non-empty strings");
    }
    if (new Set(applicationIds).size !== applicationIds.length) {
      return sendError(res, 400, "Application IDs must be unique");
    }
    if (!["approve", "reject"].includes(action)) {
      return sendError(res, 400, "Action must be approve or reject");
    }
    if (reason != null && typeof reason !== "string") {
      return sendError(res, 400, "Rejection reason must be text");
    }
    const rejectionReason = typeof reason === "string" ? reason.trim() : "";
    if (action === "reject" && !rejectionReason) {
      return sendError(res, 400, "A rejection reason is required");
    }
    if (rejectionReason.length > 1000) {
      return sendError(res, 400, "Rejection reason must be 1000 characters or fewer");
    }

    const successful = [];
    const failed = [];
    for (const applicationId of applicationIds) {
      try {
        successful.push(
          await processRegistrationApplication(
            applicationId,
            action,
            rejectionReason,
            "",
            req.userContext,
          ),
        );
      } catch (error) {
        if (!(error instanceof ApplicationActionError)) {
          console.error(`Bulk application ${applicationId} failed`, error);
        }
        failed.push({
          id: applicationId,
          error:
            error instanceof ApplicationActionError
              ? error.message
              : "Unexpected database failure while processing this application.",
          ...(error instanceof ApplicationActionError && error.details
            ? { details: error.details }
            : {}),
        });
      }
    }
    res.json({ successful, failed });
  },
);

app.post(
  "/api/registrar/applications/:applicationId/action",
  requireRole("admin", "registrar"),
  async (req, res) => {
    const { action, reason, note } = req.body || {};
    if (!["approve", "reject"].includes(action)) {
      return sendError(res, 400, "Action must be approve or reject");
    }
    if (reason != null && typeof reason !== "string") {
      return sendError(res, 400, "Rejection reason must be text");
    }
    const rejectionReason = typeof reason === "string" ? reason.trim() : "";
    if (action === "reject" && !rejectionReason) {
      return sendError(res, 400, "A rejection reason is required");
    }
    if (rejectionReason.length > 1000) {
      return sendError(res, 400, "Rejection reason must be 1000 characters or fewer");
    }
    if (note != null && typeof note !== "string") {
      return sendError(res, 400, "Approval note must be text");
    }
    if (typeof note === "string" && note.length > 1000) {
      return sendError(res, 400, "Approval note must be 1000 characters or fewer");
    }
    try {
      const application = await processRegistrationApplication(
        req.params.applicationId,
        action,
        rejectionReason,
        String(note || "").trim(),
        req.userContext,
      );
      return res.json({
        application,
        message: `Application ${application.status}.`,
      });
    } catch (error) {
      if (error instanceof ApplicationActionError) {
        return sendError(res, error.status, error.message, error.details);
      }
      console.error(`Application ${req.params.applicationId} failed`, error);
      return sendError(res, 500, "Could not process this application. No changes were committed.");
    }
  },
);

app.get("/api/students", requireRole("admin", "registrar"), async (req, res) => {
  const status = req.query.status ? String(req.query.status) : null;
  const query = status
    ? {
        sql: "SELECT * FROM students WHERE status = ? ORDER BY lastName, firstName",
        params: [status],
      }
    : { sql: "SELECT * FROM students ORDER BY lastName, firstName", params: [] };
  const rows = await all(db, query.sql, query.params);
  const reconciledRows = await Promise.all(
    rows.map(async (row) => {
      const refreshed = await reconcileStudentRegistrationState(row.studentId);
      const student = refreshed || row;
      const context = await getStudentCurrentContext(student.id);
      const application = await getStudentRegistrationApplication(student.id);
      return studentWithAcademicContext(student, context, application);
    }),
  );
  const result = paginateResults(reconciledRows, req.query.page, req.query.limit);
  res.json(result);
});

const STUDENT_PROFILE_FIELDS = {
  firstName: 100,
  middleName: 100,
  lastName: 100,
  suffix: 30,
  gender: 20,
  dob: 10,
  civilStatus: 40,
  nationality: 80,
  religion: 80,
  placeOfBirth: 150,
  email: 254,
  contactNumber: 20,
  address: 250,
  barangay: 100,
  city: 100,
  province: 100,
  region: 100,
  zip: 4,
  fatherName: 150,
  fatherOccupation: 100,
  fatherContact: 20,
  motherName: 150,
  motherOccupation: 100,
  motherContact: 20,
  guardianName: 150,
  guardianOccupation: 100,
  guardianContact: 20,
  guardianRelation: 60,
};
const STUDENT_PROFILE_PROTECTED_FIELDS = new Set([
  "id",
  "studentid",
  "userid",
  "role",
  "password",
  "educationlevel",
  "previousschool",
  "lastgrade",
  "program",
  "programid",
  "course",
  "courseid",
  "yearlevel",
  "section",
  "sectionid",
  "semester",
  "semesterid",
  "academicyear",
  "academicyearid",
  "enrollment",
  "enrollmentid",
  "enrollmentstatus",
  "enrollmentrecords",
  "registrationstatus",
  "applicationstatus",
  "reviewstatus",
  "reviewedby",
  "approvalstatus",
  "status",
  "assignedsubjects",
  "subjects",
  "academicrecords",
  "facultyassignments",
  "faculty",
  "grades",
  "attendancerecords",
  "attendance",
  "submittedat",
  "reviewedat",
  "reviewnote",
]);
const STUDENT_PROFILE_PHONE_FIELDS = new Set([
  "contactNumber",
  "fatherContact",
  "motherContact",
  "guardianContact",
]);
const STUDENT_REGISTRATION_FIELD_LIMITS = {
  ...STUDENT_PROFILE_FIELDS,
  educationLevel: 30,
  previousSchool: 200,
  lastGrade: 50,
  parentName: 150,
  parentContact: 20,
  parentRelationship: 60,
  parentAddress: 250,
  emergencyName: 150,
  emergencyContact: 20,
  emergencyAddress: 250,
  emergencyRelation: 60,
  program: 200,
  yearLevel: 20,
  semester: 50,
  academicYear: 15,
};

function normalizeProfileFieldName(field) {
  return String(field)
    .toLowerCase()
    .replace(/[-_\s]/g, "");
}

function isValidProfileDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

app.put("/api/students/me/profile", requireRole("student"), async (req, res) => {
  const body = req.body;
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return sendError(res, 400, "A profile object is required");
  }

  const suppliedFields = Object.keys(body);
  const protectedField = suppliedFields.find((field) =>
    STUDENT_PROFILE_PROTECTED_FIELDS.has(normalizeProfileFieldName(field)),
  );
  if (protectedField) {
    return sendError(res, 403, `${protectedField} cannot be changed by a student`);
  }

  const unknownFields = suppliedFields.filter(
    (field) => !Object.hasOwn(STUDENT_PROFILE_FIELDS, field),
  );
  if (unknownFields.length > 0) {
    return sendError(res, 400, "Unsupported profile fields", {
      fields: Object.fromEntries(
        unknownFields.map((field) => [field, "This field cannot be updated."]),
      ),
    });
  }
  if (suppliedFields.length === 0) {
    return sendError(res, 400, "At least one personal information field is required");
  }

  const identity = req.userContext;
  let student = identity.userId
    ? await get(db, "SELECT * FROM students WHERE id = ?", [identity.userId])
    : null;
  if (!student && identity.userId) {
    student = await get(db, "SELECT * FROM students WHERE userId = ?", [identity.userId]);
  }
  if (!student || (identity.studentId && student.studentId !== identity.studentId)) {
    return sendError(res, 403, "Student profile not found for the authenticated account");
  }

  const errors = {};
  const updates = {};
  for (const field of suppliedFields) {
    const rawValue = body[field];
    if (rawValue !== null && typeof rawValue !== "string") {
      errors[field] = "Enter a text value.";
      continue;
    }

    const value = typeof rawValue === "string" ? rawValue.trim() : "";
    if (value.length > STUDENT_PROFILE_FIELDS[field]) {
      errors[field] = `Must be ${STUDENT_PROFILE_FIELDS[field]} characters or fewer.`;
      continue;
    }

    if ((field === "firstName" || field === "lastName") && !value) {
      errors[field] = "This field is required.";
      continue;
    }

    if (field === "email" && !value) {
      errors[field] = "This field is required.";
      continue;
    }

    if (field === "gender" && value && !["Male", "Female", "Other"].includes(value)) {
      errors[field] = "Choose Male, Female, or Other.";
      continue;
    }

    if (
      field === "dob" &&
      value &&
      (!isValidProfileDate(value) || value > new Date().toISOString().slice(0, 10))
    ) {
      errors[field] = "Enter a valid date of birth that is not in the future.";
      continue;
    }

    if (field === "email" && value && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value)) {
      errors[field] = "Enter a valid email address.";
      continue;
    }

    if (STUDENT_PROFILE_PHONE_FIELDS.has(field) && value) {
      const digits = value.replace(/\D/g, "");
      if (
        !/^\+?[0-9][0-9()\-\s]{5,18}[0-9]$/.test(value) ||
        digits.length < 7 ||
        digits.length > 15
      ) {
        errors[field] = "Enter a valid contact number.";
        continue;
      }
    }

    if (field === "zip" && value && !/^\d{4}$/.test(value)) {
      errors[field] = "Enter a valid 4-digit ZIP code.";
      continue;
    }

    updates[field] = field === "email" ? value.toLowerCase() || null : value || null;
  }

  const finalFirstName = updates.firstName ?? student.firstName;
  const finalLastName = updates.lastName ?? student.lastName;
  const finalEmail = Object.hasOwn(updates, "email") ? updates.email : student.email;
  if (!String(finalFirstName || "").trim()) errors.firstName = "This field is required.";
  if (!String(finalLastName || "").trim()) errors.lastName = "This field is required.";
  if (!finalEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(finalEmail)) {
    errors.email = "Enter a valid email address.";
  }

  if (Object.keys(errors).length > 0) {
    return sendError(res, 400, "Please correct the highlighted fields.", errors);
  }

  const duplicateEmail = await get(
    db,
    "SELECT id FROM students WHERE LOWER(email) = LOWER(?) AND id != ? LIMIT 1",
    [finalEmail, student.id],
  );
  if (duplicateEmail) {
    return sendError(res, 400, "Please correct the highlighted fields.", {
      email: "This email address is already in use.",
    });
  }

  const fieldsToUpdate = Object.keys(updates);
  await run(
    db,
    `UPDATE students SET ${fieldsToUpdate.map((field) => `${field} = ?`).join(", ")} WHERE id = ?`,
    [...fieldsToUpdate.map((field) => updates[field]), student.id],
  );

  const updatedStudent = await get(db, "SELECT * FROM students WHERE id = ?", [student.id]);
  const academicContext = await getStudentCurrentContext(student.id);
  res.json(studentWithAcademicContext(updatedStudent, academicContext));
});

app.get(
  "/api/students/:studentId",
  requireSelfOrRole("studentId", "admin", "registrar"),
  async (req, res) => {
    const row = await get(db, "SELECT * FROM students WHERE studentId = ?", [req.params.studentId]);
    if (!row) return res.status(404).json({ error: "Student not found" });
    const reconciled = await reconcileStudentRegistrationState(req.params.studentId);
    const context = await getStudentCurrentContext((reconciled || row).id);
    const application = await getStudentRegistrationApplication((reconciled || row).id);
    res.json(studentWithAcademicContext(reconciled || row, context, application));
  },
);

app.post(
  "/api/students",
  requireRole("admin", "registrar"),
  validateRequiredFields(["firstName", "lastName", "email", "password", "educationLevel"]),
  async (req, res) => {
    const {
      firstName,
      lastName,
      middleName,
      suffix,
      email,
      password,
      gender,
      dob,
      civilStatus,
      nationality,
      religion,
      educationLevel,
      previousSchool,
      lastGrade,
      contactNumber,
      address,
      region,
      city,
      province,
      zip,
      fatherName,
      fatherOccupation,
      fatherContact,
      motherName,
      motherOccupation,
      motherContact,
      guardianName,
      guardianOccupation,
      guardianContact,
      guardianRelation,
      parentName,
      parentContact,
      parentAddress,
      emergencyName,
      emergencyContact,
      emergencyAddress,
      emergencyRelation,
      placeOfBirth,
      barangay,
      parentRelationship,
    } = req.body;

    // Generate studentId
    const count = await get(db, "SELECT COUNT(*) AS cnt FROM students");
    const nextId = `${new Date().getFullYear()}-${String((count?.cnt || 0) + 1).padStart(5, "0")}`;
    const passwordHash = hashPassword(String(password));

    const registrationValidation = validateRegistrationPayload(req.body);
    if (!registrationValidation.isValid) {
      return res.status(400).json({
        error: "Validation error",
        details: registrationValidation.missing.map(formatRegistrationValidationMessage),
      });
    }

    const student = {
      id: crypto.randomUUID(),
      studentId: nextId,
      firstName,
      lastName,
      middleName,
      suffix,
      email: email.toLowerCase(),
      password: passwordHash,
      gender,
      dob,
      civilStatus,
      nationality,
      religion,
      educationLevel,
      previousSchool,
      lastGrade,
      contactNumber,
      address,
      region,
      city,
      province,
      zip,
      fatherName,
      fatherOccupation,
      fatherContact,
      motherName,
      motherOccupation,
      motherContact,
      guardianName,
      guardianOccupation,
      guardianContact,
      guardianRelation,
      parentName,
      parentContact,
      parentAddress,
      emergencyName,
      emergencyContact,
      emergencyAddress,
      emergencyRelation,
      placeOfBirth,
      barangay,
      parentRelationship,
      status: resolveAutoApprovalStatus(req.body.status || "pending", registrationValidation),
      submittedAt: Date.now(),
      reviewedAt: null,
      reviewNote: null,
    };

    await run(
      db,
      `INSERT INTO students (
        id, studentId, firstName, lastName, middleName, suffix, email, password,
        gender, dob, civilStatus, nationality, religion, educationLevel,
        previousSchool, lastGrade, contactNumber, address, region, city, province, zip,
        fatherName, fatherOccupation, fatherContact,
        motherName, motherOccupation, motherContact,
        guardianName, guardianOccupation, guardianContact, guardianRelation,
        parentName, parentContact, parentAddress,
        emergencyName, emergencyContact, emergencyAddress, emergencyRelation,
        placeOfBirth, barangay, parentRelationship,
        status, submittedAt, reviewedAt, reviewNote
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        student.id,
        student.studentId,
        student.firstName,
        student.lastName,
        student.middleName,
        student.suffix,
        student.email,
        student.password,
        student.gender,
        student.dob,
        student.civilStatus,
        student.nationality,
        student.religion,
        student.educationLevel,
        student.previousSchool,
        student.lastGrade,
        student.contactNumber,
        student.address,
        student.region,
        student.city,
        student.province,
        student.zip,
        student.fatherName,
        student.fatherOccupation,
        student.fatherContact,
        student.motherName,
        student.motherOccupation,
        student.motherContact,
        student.guardianName,
        student.guardianOccupation,
        student.guardianContact,
        student.guardianRelation,
        student.parentName,
        student.parentContact,
        student.parentAddress,
        student.emergencyName,
        student.emergencyContact,
        student.emergencyAddress,
        student.emergencyRelation,
        student.placeOfBirth,
        student.barangay,
        student.parentRelationship,
        student.status,
        student.submittedAt,
        student.reviewedAt,
        student.reviewNote,
      ],
    );

    if (student.status === "approved") {
      await autoEnrollStudent(student.studentId, req.body);
    }

    await createActivityLog(
      req.userContext?.userId || "system",
      req.userContext?.role || "system",
      "Created student registration",
      `${student.firstName} ${student.lastName} (${student.studentId})`,
      req.userContext?.role || "system",
    );
    await notifyRegistrarUsers(
      "registration",
      "New Registration Submitted",
      `${student.firstName} ${student.lastName} submitted a new application.`,
      student.studentId,
    );

    res.status(201).json(sanitizeStudentRecord(student));
  },
);

app.put(
  "/api/students/:studentId",
  requireSelfOrRole("studentId", "admin", "registrar"),
  async (req, res) => {
    if (req.userContext.role === "student") {
      const body = req.body;
      if (!body || typeof body !== "object" || Array.isArray(body)) {
        return sendError(res, 400, "A profile object is required");
      }

      const suppliedFields = Object.keys(body);
      const protectedField = suppliedFields.find((field) =>
        STUDENT_PROFILE_PROTECTED_FIELDS.has(normalizeProfileFieldName(field)),
      );
      if (protectedField) {
        return sendError(res, 403, `${protectedField} cannot be changed by a student`);
      }
      const unsupportedFields = suppliedFields.filter(
        (field) => !Object.hasOwn(STUDENT_PROFILE_FIELDS, field),
      );
      if (unsupportedFields.length > 0) {
        return sendError(res, 400, "Unsupported profile fields", {
          fields: Object.fromEntries(
            unsupportedFields.map((field) => [field, "This field cannot be updated."]),
          ),
        });
      }
      if (suppliedFields.length === 0) {
        return sendError(res, 400, "At least one personal information field is required");
      }

      const identity = req.userContext;
      let student = await get(db, "SELECT * FROM students WHERE id = ?", [identity.userId]);
      if (!student) {
        student = await get(db, "SELECT * FROM students WHERE userId = ?", [identity.userId]);
      }
      if (!student || (identity.studentId && student.studentId !== identity.studentId)) {
        return sendError(res, 403, "Student profile not found for the authenticated account");
      }

      const errors = {};
      const updates = {};
      for (const field of suppliedFields) {
        const rawValue = body[field];
        if (rawValue !== null && typeof rawValue !== "string") {
          errors[field] = "Enter a text value.";
          continue;
        }

        const value = typeof rawValue === "string" ? rawValue.trim() : "";
        if (value.length > STUDENT_PROFILE_FIELDS[field]) {
          errors[field] = `Must be ${STUDENT_PROFILE_FIELDS[field]} characters or fewer.`;
          continue;
        }
        if ((field === "firstName" || field === "lastName" || field === "email") && !value) {
          errors[field] = "This field is required.";
          continue;
        }
        if (field === "gender" && value && !["Male", "Female", "Other"].includes(value)) {
          errors[field] = "Choose Male, Female, or Other.";
          continue;
        }
        if (
          field === "dob" &&
          value &&
          (!isValidProfileDate(value) || value > new Date().toISOString().slice(0, 10))
        ) {
          errors[field] = "Enter a valid date of birth that is not in the future.";
          continue;
        }
        if (field === "email" && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value)) {
          errors[field] = "Enter a valid email address.";
          continue;
        }
        if (STUDENT_PROFILE_PHONE_FIELDS.has(field) && value) {
          const digits = value.replace(/\D/g, "");
          if (
            !/^\+?[0-9][0-9()\-\s]{5,18}[0-9]$/.test(value) ||
            digits.length < 7 ||
            digits.length > 15
          ) {
            errors[field] = "Enter a valid contact number.";
            continue;
          }
        }
        if (field === "zip" && value && !/^\d{4}$/.test(value)) {
          errors[field] = "Enter a valid 4-digit ZIP code.";
          continue;
        }

        updates[field] = field === "email" ? value.toLowerCase() : value || null;
      }
      if (Object.keys(errors).length > 0) {
        return sendError(res, 400, "Please correct the highlighted fields.", errors);
      }

      const finalFirstName = updates.firstName ?? student.firstName;
      const finalLastName = updates.lastName ?? student.lastName;
      const finalEmail = updates.email ?? student.email;
      if (
        !finalFirstName ||
        !finalLastName ||
        !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(finalEmail || "")
      ) {
        return sendError(res, 400, "A valid name and email address are required");
      }
      if (updates.email) {
        const duplicateEmail = await get(
          db,
          "SELECT id FROM students WHERE LOWER(email) = LOWER(?) AND id != ? LIMIT 1",
          [updates.email, student.id],
        );
        if (duplicateEmail) {
          return sendError(res, 400, "Please correct the highlighted fields.", {
            email: "This email address is already in use.",
          });
        }
      }

      const fieldsToUpdate = Object.keys(updates);
      await run(
        db,
        `UPDATE students SET ${fieldsToUpdate.map((field) => `${field} = ?`).join(", ")} WHERE id = ?`,
        [...fieldsToUpdate.map((field) => updates[field]), student.id],
      );
      const updatedStudent = await get(db, "SELECT * FROM students WHERE id = ?", [student.id]);
      return res.json(sanitizeStudentRecord(updatedStudent));
    }

    const existing = await get(db, "SELECT * FROM students WHERE studentId = ?", [
      req.params.studentId,
    ]);
    if (!existing) return res.status(404).json({ error: "Student not found" });

    const validationResult = validateRegistrationPayload(req.body);
    if (req.body.status === "submitted" && !validationResult.isValid) {
      return res.status(400).json({
        error: "Validation error",
        details: validationResult.missing.map(formatRegistrationValidationMessage),
      });
    }

    const updates = {
      ...existing,
      firstName: req.body.firstName ?? existing.firstName,
      lastName: req.body.lastName ?? existing.lastName,
      middleName: req.body.middleName ?? existing.middleName,
      suffix: req.body.suffix ?? existing.suffix,
      email: req.body.email ? String(req.body.email).trim().toLowerCase() : existing.email,
      password: req.body.password ? hashPassword(String(req.body.password)) : existing.password,
      gender: req.body.gender ?? existing.gender,
      dob: req.body.dob ?? existing.dob,
      civilStatus: req.body.civilStatus ?? existing.civilStatus,
      nationality: req.body.nationality ?? existing.nationality,
      religion: req.body.religion ?? existing.religion,
      educationLevel: req.body.educationLevel ?? existing.educationLevel,
      previousSchool: req.body.previousSchool ?? existing.previousSchool,
      lastGrade: req.body.lastGrade ?? existing.lastGrade,
      contactNumber: req.body.contactNumber ?? existing.contactNumber,
      address: req.body.address ?? existing.address,
      region: req.body.region ?? existing.region,
      city: req.body.city ?? existing.city,
      province: req.body.province ?? existing.province,
      zip: req.body.zip ?? existing.zip,
      fatherName: req.body.fatherName ?? existing.fatherName,
      fatherOccupation: req.body.fatherOccupation ?? existing.fatherOccupation,
      fatherContact: req.body.fatherContact ?? existing.fatherContact,
      motherName: req.body.motherName ?? existing.motherName,
      motherOccupation: req.body.motherOccupation ?? existing.motherOccupation,
      motherContact: req.body.motherContact ?? existing.motherContact,
      guardianName: req.body.guardianName ?? existing.guardianName,
      guardianOccupation: req.body.guardianOccupation ?? existing.guardianOccupation,
      guardianContact: req.body.guardianContact ?? existing.guardianContact,
      guardianRelation: req.body.guardianRelation ?? existing.guardianRelation,
      parentName: req.body.parentName ?? existing.parentName,
      parentContact: req.body.parentContact ?? existing.parentContact,
      parentAddress: req.body.parentAddress ?? existing.parentAddress,
      emergencyName: req.body.emergencyName ?? existing.emergencyName,
      emergencyContact: req.body.emergencyContact ?? existing.emergencyContact,
      emergencyAddress: req.body.emergencyAddress ?? existing.emergencyAddress,
      emergencyRelation: req.body.emergencyRelation ?? existing.emergencyRelation,
      placeOfBirth: req.body.placeOfBirth ?? existing.placeOfBirth,
      barangay: req.body.barangay ?? existing.barangay,
      parentRelationship: req.body.parentRelationship ?? existing.parentRelationship,
      status:
        req.body.status === "submitted"
          ? resolveAutoApprovalStatus(existing.status, validationResult)
          : (req.body.status ?? existing.status),
      reviewedAt: req.body.reviewedAt ?? existing.reviewedAt,
      reviewNote: req.body.reviewNote ?? existing.reviewNote,
    };

    await run(
      db,
      `UPDATE students SET
        firstName = ?, lastName = ?, middleName = ?, suffix = ?, email = ?, password = ?,
        gender = ?, dob = ?, civilStatus = ?, nationality = ?, religion = ?, educationLevel = ?,
        previousSchool = ?, lastGrade = ?, contactNumber = ?, address = ?, region = ?, city = ?, province = ?, zip = ?,
        fatherName = ?, fatherOccupation = ?, fatherContact = ?,
        motherName = ?, motherOccupation = ?, motherContact = ?,
        guardianName = ?, guardianOccupation = ?, guardianContact = ?, guardianRelation = ?,
        parentName = ?, parentContact = ?, parentAddress = ?,
        emergencyName = ?, emergencyContact = ?, emergencyAddress = ?, emergencyRelation = ?,
        placeOfBirth = ?, barangay = ?, parentRelationship = ?,
        status = ?, reviewedAt = ?, reviewNote = ?
      WHERE studentId = ?`,
      [
        updates.firstName,
        updates.lastName,
        updates.middleName,
        updates.suffix,
        updates.email,
        updates.password,
        updates.gender,
        updates.dob,
        updates.civilStatus,
        updates.nationality,
        updates.religion,
        updates.educationLevel,
        updates.previousSchool,
        updates.lastGrade,
        updates.contactNumber,
        updates.address,
        updates.region,
        updates.city,
        updates.province,
        updates.zip,
        updates.fatherName,
        updates.fatherOccupation,
        updates.fatherContact,
        updates.motherName,
        updates.motherOccupation,
        updates.motherContact,
        updates.guardianName,
        updates.guardianOccupation,
        updates.guardianContact,
        updates.guardianRelation,
        updates.parentName,
        updates.parentContact,
        updates.parentAddress,
        updates.emergencyName,
        updates.emergencyContact,
        updates.emergencyAddress,
        updates.emergencyRelation,
        updates.placeOfBirth,
        updates.barangay,
        updates.parentRelationship,
        updates.status,
        updates.reviewedAt,
        updates.reviewNote,
        req.params.studentId,
      ],
    );

    if (updates.status === "approved" && existing.status !== "approved") {
      if (req.body.status === "submitted") {
        await autoEnrollStudent(req.params.studentId, req.body);
      }
      await createNotificationRecord(
        req.params.studentId,
        "schedule",
        "Registration Approved",
        "Your registration has been approved and your enrollment has been generated.",
        req.params.studentId,
      );
    }

    await createActivityLog(
      req.userContext?.userId || "system",
      req.userContext?.role || "system",
      "Updated student",
      `${req.params.studentId} -> ${updates.status}`,
      req.userContext?.role || "system",
    );
    res.json(sanitizeStudentRecord(updates));
  },
);

app.post("/api/students/me/registration", requireRole("student"), async (req, res) => {
  const body = req.body;
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return sendError(res, 400, "A registration object is required");
  }

  const suppliedFields = Object.keys(body);
  const applicationFields = new Set(["program", "yearLevel", "semester", "academicYear"]);
  const forbiddenField = suppliedFields.find(
    (field) =>
      STUDENT_PROFILE_PROTECTED_FIELDS.has(normalizeProfileFieldName(field)) &&
      !applicationFields.has(field),
  );
  if (forbiddenField) {
    return sendError(res, 403, `${forbiddenField} cannot be changed by a student`);
  }
  const unsupportedFields = suppliedFields.filter(
    (field) => !Object.hasOwn(STUDENT_REGISTRATION_FIELD_LIMITS, field),
  );
  if (unsupportedFields.length > 0) {
    return sendError(res, 400, "Unsupported registration fields", {
      fields: Object.fromEntries(
        unsupportedFields.map((field) => [field, "This field is not accepted."]),
      ),
    });
  }

  const validationResult = validateRegistrationPayload(body);
  if (!validationResult.isValid) {
    return sendError(
      res,
      400,
      "Validation error",
      validationResult.missing.map(formatRegistrationValidationMessage),
    );
  }

  const errors = {};
  const updates = {};
  for (const field of suppliedFields) {
    const rawValue = body[field];
    if (typeof rawValue !== "string") {
      errors[field] = "Enter a text value.";
      continue;
    }

    const value = rawValue.trim();
    if (value.length > STUDENT_REGISTRATION_FIELD_LIMITS[field]) {
      errors[field] = `Must be ${STUDENT_REGISTRATION_FIELD_LIMITS[field]} characters or fewer.`;
      continue;
    }
    if (field === "email" && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value)) {
      errors[field] = "Enter a valid email address.";
      continue;
    }
    if (
      field === "dob" &&
      (!isValidProfileDate(value) || value > new Date().toISOString().slice(0, 10))
    ) {
      errors[field] = "Enter a valid date of birth that is not in the future.";
      continue;
    }
    if (field === "gender" && !["Male", "Female", "Other", "Prefer not to say"].includes(value)) {
      errors[field] = "Choose a supported gender value.";
      continue;
    }
    if (
      STUDENT_PROFILE_PHONE_FIELDS.has(field) ||
      ["parentContact", "emergencyContact"].includes(field)
    ) {
      const digits = value.replace(/\D/g, "");
      if (
        value &&
        (!/^\+?[0-9][0-9()\-\s]{5,18}[0-9]$/.test(value) || digits.length < 7 || digits.length > 15)
      ) {
        errors[field] = "Enter a valid contact number.";
        continue;
      }
    }
    if (field === "zip" && !/^\d{4}$/.test(value)) {
      errors[field] = "Enter a valid 4-digit ZIP code.";
      continue;
    }

    if (!applicationFields.has(field)) {
      updates[field] =
        field === "email"
          ? value.toLowerCase()
          : field === "gender" && value === "Prefer not to say"
            ? "Other"
            : value || null;
    }
  }
  if (Object.keys(errors).length > 0) {
    return sendError(res, 400, "Please correct the highlighted fields.", errors);
  }

  const identity = req.userContext;
  let student = await get(db, "SELECT * FROM students WHERE id = ?", [identity.userId]);
  if (!student) {
    student = await get(db, "SELECT * FROM students WHERE userId = ?", [identity.userId]);
  }
  if (!student || (identity.studentId && student.studentId !== identity.studentId)) {
    return sendError(res, 403, "Student profile not found for the authenticated account");
  }
  if (
    !["pending", "rejected", "in_progress", "not_started", "submitted", "under_review"].includes(
      student.status,
    )
  ) {
    return sendError(res, 409, "This registration is no longer available for submission");
  }

  const duplicateEmail = await get(
    db,
    "SELECT id FROM students WHERE LOWER(email) = LOWER(?) AND id != ? LIMIT 1",
    [updates.email, student.id],
  );
  if (duplicateEmail) {
    return sendError(res, 400, "Please correct the highlighted fields.", {
      email: "This email address is already in use.",
    });
  }

  const program = await get(db, "SELECT id FROM programs WHERE name = ? AND status = 'active'", [
    body.program.trim(),
  ]);
  if (!program) return sendError(res, 400, "Program not found");
  const academicYear = await get(
    db,
    "SELECT id FROM academicYears WHERE code = ? AND status = 'active'",
    [body.academicYear.trim()],
  );
  if (!academicYear) return sendError(res, 400, "Academic year not found");
  const semester = await get(
    db,
    `SELECT id, code, name FROM semesters
     WHERE academicYearId = ? AND status = 'active'
       AND (code = ? OR name = ? OR code LIKE ?)`,
    [academicYear.id, body.semester.trim(), body.semester.trim(), `%${body.semester.trim()}%`],
  );
  if (!semester) return sendError(res, 400, "Semester not found");
  const curriculum = await get(
    db,
    "SELECT subjectId FROM curriculum WHERE programId = ? AND yearLevel = ? AND semester IN (?, ?, ?) LIMIT 1",
    [
      program.id,
      body.yearLevel.trim(),
      body.semester.trim(),
      String(semester.code || "").split(" (")[0],
      semester.name === "First Semester"
        ? "1st Semester"
        : semester.name === "Second Semester"
          ? "2nd Semester"
          : semester.name,
    ],
  );
  if (!curriculum) return sendError(res, 400, "No curriculum found for this year and semester");

  const fieldsToUpdate = Object.keys(updates);
  const submittedAt = Date.now();
  await withTransaction(db, async () => {
    await run(
      db,
      `UPDATE students SET ${fieldsToUpdate.map((field) => `${field} = ?`).join(", ")},
        status = 'pending', submittedAt = ?, reviewedAt = NULL, reviewNote = NULL
       WHERE id = ?`,
      [...fieldsToUpdate.map((field) => updates[field]), submittedAt, student.id],
    );
    await run(
      db,
      `INSERT INTO studentRegistrationApplications
        (studentId, programId, yearLevel, semesterId, academicYearId, submittedAt)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(studentId) DO UPDATE SET
         programId = excluded.programId,
         yearLevel = excluded.yearLevel,
         semesterId = excluded.semesterId,
         academicYearId = excluded.academicYearId,
         submittedAt = excluded.submittedAt`,
      [student.id, program.id, body.yearLevel.trim(), semester.id, academicYear.id, submittedAt],
    );
  });

  const updatedStudent = await get(db, "SELECT * FROM students WHERE id = ?", [student.id]);
  const registrationApplication = await getStudentRegistrationApplication(student.id);
  await createActivityLog(
    identity.userId,
    "student",
    "Submitted registration",
    `${student.studentId} submitted registration`,
    "student",
  );
  await notifyRegistrarUsers(
    "registration",
    "New Registration Submitted",
    "A student submitted a registration application.",
    student.studentId,
  );
  return res.json({
    ...sanitizeStudentRecord(updatedStudent),
    ...registrationApplication,
  });
});

app.post(
  "/api/students/login",
  applyRateLimit,
  validateRequiredFields(["email", "password"]),
  async (req, res) => {
    const { email, password } = req.body;
    const student = await get(db, "SELECT * FROM students WHERE LOWER(email) = LOWER(?)", [email]);
    if (!student || !verifyPassword(password, student.password)) {
      await createActivityLog("system", "system", "Failed student login", email, "student");
      return res.status(401).json({ error: "Invalid credentials" });
    }
    const linkedUser = student.userId
      ? await get(db, "SELECT role, status FROM users WHERE id = ?", [student.userId])
      : null;
    if (
      student.status === "inactive" ||
      (linkedUser && (linkedUser.role !== "student" || linkedUser.status !== "active"))
    ) {
      return res.status(401).json({ error: "Invalid credentials" });
    }

    await reconcileStudentRegistrationState(student.studentId);
    const reconciledStudent = await get(db, "SELECT * FROM students WHERE id = ?", [student.id]);

    const now = Date.now();
    const isFirstLogin = !student.firstLoginAt;
    if (!String(student.password).startsWith("scrypt$")) {
      await run(
        db,
        "UPDATE students SET password = ?, firstLoginAt = COALESCE(firstLoginAt, ?), lastLoginAt = ? WHERE id = ?",
        [hashPassword(String(password)), now, now, student.id],
      );
    } else {
      await run(
        db,
        "UPDATE students SET firstLoginAt = COALESCE(firstLoginAt, ?), lastLoginAt = ? WHERE id = ?",
        [now, now, student.id],
      );
    }
    if (isFirstLogin) {
      await createNotificationRecord(
        student.id,
        "schedule",
        "Welcome to PIAT",
        "Welcome! Your student account is ready.",
        student.id,
      );
    }
    await createActivityLog(
      student.studentId,
      student.firstName || "Student",
      "Successful student login",
      "Student signed in",
      "student",
    );
    const updatedStudent = await get(db, "SELECT * FROM students WHERE id = ?", [
      reconciledStudent.id,
    ]);
    const token = generateJwtToken({ ...updatedStudent, role: "student" });
    res.json({ ...sanitizeStudentRecord(updatedStudent), token });
  },
);

// ---------------------------------------------------------------------
// ENROLLMENTS (using subjectOfferings)
// ---------------------------------------------------------------------
app.get(
  "/api/enrollments",
  requireRole("admin", "registrar", "student", "faculty"),
  async (req, res) => {
    const identity = req.userContext;
    const studentIdStr = req.query.studentId ? String(req.query.studentId) : null;
    const studentUuid = studentIdStr ? await resolveStudentUuid(studentIdStr) : null;
    const offeringId = req.query.offeringId ? String(req.query.offeringId) : null;
    const status = req.query.status ? String(req.query.status) : null;

    let where = "1=1";
    const params = [];

    if (identity.role === "student") {
      const currentStudentUuid = await resolveStudentUuid(identity.studentId || identity.userId);
      if (!currentStudentUuid) return res.status(403).json({ error: "Forbidden" });
      where += " AND e.studentId = ?";
      params.push(currentStudentUuid);
    }

    if (identity.role === "faculty") {
      const faculty = await get(db, "SELECT id FROM faculty WHERE userId = ? OR id = ?", [
        identity.userId,
        identity.userId,
      ]);
      if (!faculty) return res.status(403).json({ error: "Forbidden" });
      where += " AND o.facultyId = ?";
      params.push(faculty.id);
    }

    if (studentUuid) {
      if (
        identity.role === "student" &&
        String(identity.studentId || identity.userId) !== String(studentIdStr)
      ) {
        return res.status(403).json({ error: "Forbidden" });
      }
      where += " AND e.studentId = ?";
      params.push(studentUuid);
    }
    if (offeringId) {
      where += " AND e.subjectOfferingId = ?";
      params.push(offeringId);
    }
    if (status) {
      where += " AND e.status = ?";
      params.push(status);
    }

    const rows = await all(
      db,
      `SELECT
       e.*,
       s.studentId AS studentIdHuman,
       s.firstName AS studentFirstName,
       s.lastName AS studentLastName,
       sub.id AS subjectId, sub.code AS subjectCode, sub.title AS subjectTitle,
       a.code AS academicYear,
       a.id AS academicYearId,
       sem.name AS semester,
       sem.id AS semesterId,
       sec.yearLevel,
      p.name AS programName,
       e.classification AS classification,
       sec.name AS sectionName,
       o.schedule,
       o.room,
       sub.units,
       u.firstName || ' ' || u.lastName AS facultyName
     FROM enrollments e
     JOIN students s ON s.id = e.studentId
     JOIN subjectOfferings o ON o.id = e.subjectOfferingId
     JOIN subjects sub ON sub.id = o.subjectId
     JOIN academicYears a ON a.id = o.academicYearId
     JOIN semesters sem ON sem.id = o.semesterId
     JOIN sections sec ON sec.id = o.sectionId
    LEFT JOIN programs p ON p.id = sec.programId
     LEFT JOIN faculty f ON f.id = o.facultyId
     LEFT JOIN users u ON u.id = f.userId
     WHERE ${where}
     ORDER BY e.enrolledAt DESC`,
      params,
    );
    res.json(paginateResults(rows, req.query.page, req.query.limit));
  },
);

app.get(
  "/api/academic-history/:studentId",
  requireSelfOrRole("studentId", "admin", "registrar"),
  async (req, res) => {
    const requestedStudentId = String(req.params.studentId);
    const student = await get(db, "SELECT * FROM students WHERE studentId = ?", [
      requestedStudentId,
    ]);
    if (!student) return res.status(404).json({ error: "Student not found" });

    const rows = await all(
      db,
      `SELECT e.*,
              sub.id AS subjectId, sub.code AS subjectCode, sub.title AS subjectTitle, sub.units,
              a.code AS academicYear, a.id AS academicYearId,
              sem.name AS semester, sem.id AS semesterId,
              sec.yearLevel, p.name AS programName, sec.name AS sectionName,
              e.classification AS classification,
              u.firstName || ' ' || u.lastName AS facultyName,
              o.schedule, o.room,
              g.grade, g.gradeStatus, g.gradePeriod, g.remarks,
              g.syntheticMarker AS provenanceMarker
       FROM enrollments e
       JOIN subjectOfferings o ON o.id = e.subjectOfferingId
       JOIN students s ON s.id = e.studentId
       JOIN subjects sub ON sub.id = o.subjectId
       JOIN academicYears a ON a.id = o.academicYearId AND a.status = 'active'
       JOIN semesters sem ON sem.id = o.semesterId
         AND sem.academicYearId = o.academicYearId AND sem.status = 'active'
       JOIN sections sec ON sec.id = o.sectionId
         AND sec.academicYearId = o.academicYearId AND sec.semesterId = o.semesterId
       LEFT JOIN programs p ON p.id = sec.programId
       LEFT JOIN faculty f ON f.id = o.facultyId
       LEFT JOIN users u ON u.id = f.userId
       LEFT JOIN (
         SELECT studentId, subjectOfferingId, grade, remarks, syntheticMarker,
                status AS gradeStatus, period AS gradePeriod,
                ROW_NUMBER() OVER (
                  PARTITION BY studentId, subjectOfferingId
                  ORDER BY CASE status WHEN 'finalized' THEN 0 ELSE 1 END,
                           CASE period WHEN 'final' THEN 0 WHEN 'overall' THEN 1 ELSE 2 END,
                           submittedAt DESC
                ) AS rn
         FROM grades
         WHERE (period = 'final' OR type = 'overall') AND status <> 'draft'
       ) g ON g.studentId = e.studentId
         AND g.subjectOfferingId = e.subjectOfferingId AND g.rn = 1
       WHERE e.studentId = ? AND e.status <> 'dropped'
       ORDER BY a.startDate, sem.sequence, sub.code, e.id`,
      [student.id],
    );

    const name = [student.firstName, student.middleName, student.lastName, student.suffix]
      .map(sanitizeVisiblePersonName)
      .filter(Boolean)
      .join(" ");
    res.json({
      student: {
        studentId: student.studentId,
        name: name || "Student",
      },
      enrollments: rows.map((row) => ({
        ...row,
        facultyName: sanitizeVisiblePersonName(row.facultyName),
        sectionName: sanitizeVisibleSectionName(row.sectionName),
      })),
    });
  },
);

app.get(
  "/api/cor/:studentId",
  requireSelfOrRole("studentId", "admin", "registrar"),
  async (req, res) => {
    const requestedStudentId = String(req.params.studentId);
    const student = await get(db, "SELECT * FROM students WHERE studentId = ?", [
      requestedStudentId,
    ]);
    if (!student) return res.status(404).json({ error: "Student not found" });

    const requestedAcademicYearId = req.query.academicYearId
      ? String(req.query.academicYearId)
      : null;
    const requestedSemesterId = req.query.semesterId ? String(req.query.semesterId) : null;
    if (Boolean(requestedAcademicYearId) !== Boolean(requestedSemesterId)) {
      return res.status(400).json({
        error: "academicYearId and semesterId must be supplied together",
      });
    }

    const eligibleStatusCondition = "(e.status = 'enrolled' OR e.status = 'completed')";
    const eligibleStatusParams = [];
    let context = await getStudentCurrentContext(student.id);

    if (requestedAcademicYearId || requestedSemesterId) {
      context = await get(
        db,
        `SELECT a.code AS academicYear, a.id AS academicYearId,
                sem.name AS semester, sem.id AS semesterId,
                sec.yearLevel, p.name AS program, sec.id AS sectionId, sec.name AS section
         FROM enrollments e
         JOIN subjectOfferings o ON o.id = e.subjectOfferingId
         JOIN academicYears a ON a.id = o.academicYearId
         JOIN semesters sem ON sem.id = o.semesterId AND sem.academicYearId = o.academicYearId
         JOIN sections sec ON sec.id = o.sectionId
           AND sec.academicYearId = o.academicYearId AND sec.semesterId = o.semesterId
         JOIN programs p ON p.id = sec.programId
         WHERE e.studentId = ? AND ${eligibleStatusCondition}
           AND (? IS NULL OR a.id = ?) AND (? IS NULL OR sem.id = ?)
         ORDER BY a.code DESC, sem.sequence DESC, e.enrolledAt DESC
         LIMIT 1`,
        [
          student.id,
          ...eligibleStatusParams,
          requestedAcademicYearId,
          requestedAcademicYearId,
          requestedSemesterId,
          requestedSemesterId,
        ],
      );
    }

    if (!context) {
      return res
        .status(404)
        .json({ error: "No eligible enrollment record found for this student and period" });
    }

    const subjects = await all(
      db,
      `SELECT e.id AS enrollmentId,
              sub.id AS subjectId, sub.code AS subjectCode, sub.title AS subjectTitle, sub.units,
              e.classification AS classification,
              o.schedule, o.room,
              sec.name AS sectionName,
              u.firstName || ' ' || u.lastName AS facultyName,
              g.grade, g.remarks, g.status AS gradeStatus, g.period AS gradePeriod
       FROM enrollments e
       JOIN subjectOfferings o ON o.id = e.subjectOfferingId
       JOIN subjects sub ON sub.id = o.subjectId
       JOIN academicYears a ON a.id = o.academicYearId
       JOIN semesters sem ON sem.id = o.semesterId AND sem.academicYearId = o.academicYearId
       JOIN sections sec ON sec.id = o.sectionId
         AND sec.academicYearId = o.academicYearId AND sec.semesterId = o.semesterId
       LEFT JOIN faculty f ON f.id = o.facultyId
       LEFT JOIN users u ON u.id = f.userId
       LEFT JOIN (
         SELECT studentId, subjectOfferingId, grade, remarks, status, period,
                ROW_NUMBER() OVER (
                  PARTITION BY studentId, subjectOfferingId
                  ORDER BY CASE status WHEN 'finalized' THEN 0 ELSE 1 END,
                           CASE period WHEN 'final' THEN 0 WHEN 'overall' THEN 1 ELSE 2 END,
                           submittedAt DESC
                ) AS rn
         FROM grades
         WHERE period = 'final' OR type = 'overall'
       ) g ON g.studentId = e.studentId AND g.subjectOfferingId = e.subjectOfferingId AND g.rn = 1
       WHERE e.studentId = ? AND ${eligibleStatusCondition}
         AND o.academicYearId = ? AND o.semesterId = ?
       ORDER BY sub.code, e.id`,
      [student.id, ...eligibleStatusParams, context.academicYearId, context.semesterId],
    );
    const publicSubjects = subjects.map((subject) => {
      const publicGrade =
        subject.grade === null || subject.grade === undefined
          ? null
          : withoutSyntheticGradeProvenance({
              grade: subject.grade,
              remarks: subject.remarks,
              status: subject.gradeStatus,
              period: subject.gradePeriod,
              syntheticMarker: null,
            });
      return {
        ...subject,
        facultyName: sanitizeVisiblePersonName(subject.facultyName),
        sectionName: sanitizeVisibleSectionName(subject.sectionName),
        grade: publicGrade?.grade ?? null,
        remarks: publicGrade?.remarks ?? null,
        gradeStatus: publicGrade?.status ?? null,
        gradePeriod: publicGrade?.period ?? null,
      };
    });
    const totalUnits = publicSubjects.reduce((sum, subject) => sum + Number(subject.units || 0), 0);
    res.json({
      student: {
        studentId: student.studentId,
        name: [student.firstName, student.middleName, student.lastName, student.suffix]
          .filter(Boolean)
          .join(" "),
        firstName: student.firstName,
        middleName: student.middleName,
        lastName: student.lastName,
      },
      academicContext: {
        ...context,
        yearLevel: context.yearLevel,
      },
      subjects: publicSubjects,
      totalUnits,
    });
  },
);

app.post(
  "/api/enrollments",
  requireRole("admin", "registrar"),
  validateRequiredFields(["studentId"]),
  validateArrayField("offeringIds"),
  async (req, res) => {
    const { studentId, offeringIds, academicYear, semester, programName, yearLevel } = req.body;
    const studentUuid = await resolveStudentUuid(studentId);
    if (!studentUuid) return res.status(404).json({ error: "Student not found" });
    const student = await get(db, "SELECT id FROM students WHERE id = ?", [studentUuid]);
    if (!student) return res.status(404).json({ error: "Student not found" });

    const offerings = await all(
      db,
      `SELECT o.id, o.subjectId, o.status, o.academicYearId, o.semesterId,
              sec.programId, sec.yearLevel, sec.status AS sectionStatus,
              p.name AS programName, ay.code AS academicYear, ay.status AS academicYearStatus,
              sem.name AS semester, sem.status AS semesterStatus
       FROM subjectOfferings o
       JOIN sections sec ON sec.id = o.sectionId
       JOIN programs p ON p.id = sec.programId
       JOIN academicYears ay ON ay.id = o.academicYearId
       JOIN semesters sem ON sem.id = o.semesterId
       WHERE o.id IN (${offeringIds.map(() => "?").join(",")})`,
      offeringIds,
    );
    if (offerings.length !== offeringIds.length) {
      return res.status(400).json({ error: "One or more offering IDs are invalid" });
    }
    const scope = offerings[0];
    const hasEnrollmentContext = [academicYear, semester, programName, yearLevel].some(Boolean);
    if (hasEnrollmentContext && !(academicYear && semester && programName && yearLevel)) {
      return res
        .status(400)
        .json({ error: "Complete program, year level, and term context is required" });
    }
    const invalidOffering = offerings.find(
      (offering) =>
        offering.status !== "active" ||
        offering.sectionStatus !== "active" ||
        offering.academicYearStatus !== "active" ||
        offering.semesterStatus !== "active" ||
        !isValidYearLevel(offering.programName, offering.yearLevel) ||
        offering.programId !== scope.programId ||
        offering.yearLevel !== scope.yearLevel ||
        offering.academicYearId !== scope.academicYearId ||
        offering.semesterId !== scope.semesterId ||
        (programName && offering.programName !== programName) ||
        (yearLevel && offering.yearLevel !== yearLevel) ||
        (academicYear && offering.academicYear !== academicYear) ||
        (semester && offering.semester !== semester),
    );
    if (invalidOffering) {
      return res.status(400).json({
        error: "Selected offerings must be active and belong to one program, year level, and term",
      });
    }
    if (new Set(offerings.map((offering) => offering.subjectId)).size !== offerings.length) {
      return res.status(400).json({ error: "Select no more than one section for each subject" });
    }

    const registrationApplication = await get(
      db,
      "SELECT programId FROM studentRegistrationApplications WHERE studentId = ?",
      [studentUuid],
    );
    const currentContext = await getStudentCurrentContext(studentUuid);
    const currentProgramId = currentContext
      ? resolveProgramIdForStudent(
          currentContext.program,
          await all(db, "SELECT id, name FROM programs"),
        )
      : null;
    const studentProgramId = registrationApplication?.programId || currentProgramId;
    if (studentProgramId && studentProgramId !== scope.programId) {
      return res.status(400).json({
        error: "Selected offerings do not match the student's registered program",
      });
    }

    let eligibleOfferingIds = new Set(offerings.map((offering) => offering.id));
    if (hasEnrollmentContext) {
      const plan = await getEnrollmentPlan(
        studentUuid,
        scope.programId,
        scope.yearLevel,
        scope.academicYearId,
        scope.semesterId,
        scope.semester,
      );
      if (plan.curriculumSubjectIds.length === 0) {
        return res.status(400).json({ error: "No curriculum exists for the selected term" });
      }
      eligibleOfferingIds = new Set(plan.eligibleOfferings.map((offering) => offering.id));
      const targetSubjectIds = new Set(plan.targetEnrollments.map((row) => row.subjectId));
      const invalidCurriculumOffering = offerings.find(
        (offering) =>
          !plan.offerings.some((eligible) => eligible.id === offering.id) ||
          plan.reviewSubjectIds.includes(offering.subjectId) ||
          (plan.satisfiedSubjectIds.has(offering.subjectId) &&
            !targetSubjectIds.has(offering.subjectId)),
      );
      if (invalidCurriculumOffering) {
        return res.status(409).json({
          error:
            "A selected subject is outside the eligible enrollment set or requires academic review",
        });
      }
    }

    const created = [];
    await withTransaction(db, async () => {
      for (const off of offerings) {
        const existing = await get(
          db,
          "SELECT id FROM enrollments WHERE studentId = ? AND subjectOfferingId = ?",
          [studentUuid, off.id],
        );
        if (existing) continue;
        if (!eligibleOfferingIds.has(off.id)) continue;

        const enrollment = {
          id: crypto.randomUUID(),
          studentId: studentUuid,
          subjectOfferingId: off.id,
          status: "enrolled",
          enrolledAt: Date.now(),
          classification: await getOfferingCurriculumClassification(off.id),
        };
        await run(
          db,
          `INSERT INTO enrollments
           (id, studentId, subjectOfferingId, status, enrolledAt, classification)
           VALUES (?, ?, ?, ?, ?, ?)`,
          [
            enrollment.id,
            enrollment.studentId,
            enrollment.subjectOfferingId,
            enrollment.status,
            enrollment.enrolledAt,
            enrollment.classification,
          ],
        );
        created.push(enrollment);
      }
    });

    await createActivityLog(
      req.userContext?.userId || "system",
      req.userContext?.role || "system",
      "Created enrollments",
      `${studentId} -> ${created.length} records`,
      req.userContext?.role || "system",
    );
    res.status(201).json(created);
  },
);

// ---------------------------------------------------------------------
// GRADES (using subjectOfferingId)
// ---------------------------------------------------------------------
app.get(
  "/api/grades",
  requireRole("admin", "faculty", "registrar", "student"),
  async (req, res) => {
    const identity = req.userContext;
    const { subjectOfferingId } = req.query;
    const requestedStudentId = req.query.studentId ? String(req.query.studentId) : null;
    const isSelf =
      identity.role === "student" &&
      (!requestedStudentId ||
        requestedStudentId === identity.studentId ||
        requestedStudentId === identity.userId);
    if (!["admin", "faculty", "registrar"].includes(identity.role) && !isSelf) {
      return res.status(403).json({ error: "Forbidden" });
    }

    let studentUuid = null;
    if (requestedStudentId) {
      studentUuid = await resolveStudentUuid(requestedStudentId);
      if (!studentUuid) return res.status(404).json({ error: "Student not found" });
    } else if (identity.role === "student") {
      studentUuid = await resolveStudentUuid(identity.studentId);
    }

    let where = "1=1";
    const params = [];
    if (identity.role === "faculty") {
      where += ` AND g.subjectOfferingId IN (
      SELECT id FROM subjectOfferings
      WHERE facultyId = (SELECT id FROM faculty WHERE id = ? OR userId = ?)
    )`;
      params.push(identity.userId, identity.userId);
    }
    if (subjectOfferingId) {
      if (identity.role === "faculty") {
        const offering = await get(db, "SELECT facultyId FROM subjectOfferings WHERE id = ?", [
          subjectOfferingId,
        ]);
        if (!offering || !(await facultyOwnsOffering(offering.facultyId, identity.userId))) {
          return res.status(403).json({ error: "Forbidden" });
        }
      }
      where += " AND g.subjectOfferingId = ?";
      params.push(subjectOfferingId);
    }
    if (studentUuid) {
      where += " AND g.studentId = ?";
      params.push(studentUuid);
    }

    const rows = await all(
      db,
      `SELECT
       g.*,
       s.studentId AS studentIdHuman,
       s.firstName AS studentFirstName,
       s.lastName AS studentLastName,
       sub.code AS subjectCode,
       sub.title AS subjectTitle,
       o.academicYearId, o.semesterId,
       a.code AS academicYear,
       sem.name AS semester
     FROM grades g
     JOIN students s ON s.id = g.studentId
     JOIN subjectOfferings o ON o.id = g.subjectOfferingId
     JOIN subjects sub ON sub.id = o.subjectId
     JOIN academicYears a ON a.id = o.academicYearId
     JOIN semesters sem ON sem.id = o.semesterId
     WHERE ${where}
     ORDER BY g.submittedAt DESC`,
      params,
    );
    const enrichedRows = rows.map((row) => {
      const publicRow = withoutSyntheticGradeProvenance(row);
      return {
        ...publicRow,
        remarks: publicRow.remarks || getGradeRemark(row.grade),
        passingThreshold: PASSING_THRESHOLD,
      };
    });
    res.json(paginateResults(enrichedRows, req.query.page, req.query.limit));
  },
);

app.get("/api/admin/grade-provenance", requireRole("admin"), async (_req, res) => {
  const rows = await all(
    db,
    `SELECT id AS gradeId, syntheticMarker
     FROM grades
     WHERE syntheticMarker IS NOT NULL
     ORDER BY id`,
  );
  res.json(rows);
});

app.post("/api/grades", requireRole("admin", "faculty"), async (req, res) => {
  const {
    studentId,
    subjectOfferingId,
    grade,
    maxPoints = 100,
    remarks,
    period,
    type,
    component,
    status,
  } = req.body;
  if (!studentId || !subjectOfferingId || grade === undefined) {
    return res.status(400).json({ error: "studentId, subjectOfferingId, and grade are required" });
  }
  if (grade === null || grade === "") {
    return res
      .status(400)
      .json({ error: "Missing grades must be represented by omission, not zero" });
  }
  if (!Number.isFinite(Number(grade)) || Number(grade) < 0 || Number(grade) > 100) {
    return res.status(400).json({ error: "grade must be a percentage between 0 and 100" });
  }
  if (!Number.isFinite(Number(maxPoints)) || Number(maxPoints) <= 0) {
    return res.status(400).json({ error: "maxPoints must be greater than 0" });
  }
  if (status !== undefined && !["draft", "submitted"].includes(status)) {
    return status === "finalized"
      ? res.status(403).json({ error: "Grades must be finalized through the authorized workflow" })
      : res.status(400).json({ error: "Invalid grade status" });
  }

  const studentUuid = await resolveStudentUuid(studentId);
  if (!studentUuid) return res.status(404).json({ error: "Student not found" });

  const offering = await get(
    db,
    `SELECT o.id, o.facultyId, ay.status AS academicYearStatus, sem.status AS semesterStatus
     FROM subjectOfferings o
     JOIN academicYears ay ON ay.id = o.academicYearId
     JOIN semesters sem ON sem.id = o.semesterId
     WHERE o.id = ?`,
    [subjectOfferingId],
  );
  if (!offering) return res.status(404).json({ error: "Offering not found" });
  if (offering.academicYearStatus !== "active" || offering.semesterStatus !== "active") {
    return res
      .status(400)
      .json({ error: "Grades cannot be recorded for an inactive academic period" });
  }

  // Faculty can only grade their own offerings
  if (
    req.userContext.role === "faculty" &&
    !(await facultyOwnsOffering(offering.facultyId, req.userContext.userId))
  ) {
    return res.status(403).json({ error: "Forbidden" });
  }
  if (req.userContext.role === "faculty") {
    const enrollment = await get(
      db,
      "SELECT id FROM enrollments WHERE studentId = ? AND subjectOfferingId = ? AND status = 'enrolled'",
      [studentUuid, subjectOfferingId],
    );
    if (!enrollment)
      return res.status(403).json({ error: "Student is not enrolled in this offering" });
  }

  const existing = await get(
    db,
    `SELECT * FROM grades
     WHERE studentId = ? AND subjectOfferingId = ?
       AND COALESCE(period, 'overall') = ? AND COALESCE(type, 'overall') = ?
       AND COALESCE(component, '') = ?`,
    [studentUuid, subjectOfferingId, period || "overall", type || "overall", component || ""],
  );

  if (existing) {
    if (existing.status === "finalized") {
      return res
        .status(409)
        .json({ error: "Finalized grades cannot be changed through this endpoint" });
    }
    await run(
      db,
      `UPDATE grades SET grade = ?, maxPoints = ?, remarks = ?, period = COALESCE(?, period), type = COALESCE(?, type), component = COALESCE(?, component), status = COALESCE(?, status), submittedAt = ? WHERE id = ?`,
      [
        Number(grade),
        Number(maxPoints),
        remarks || null,
        period || null,
        type || null,
        component || null,
        status ?? null,
        Date.now(),
        existing.id,
      ],
    );
    const updated = await get(db, "SELECT * FROM grades WHERE id = ?", [existing.id]);
    await createActivityLog(
      req.userContext.userId,
      req.userContext.role || "faculty",
      "Updated grade",
      `${studentId} / ${subjectOfferingId} = ${grade}`,
      req.userContext.role,
    );
    return res.json(withoutSyntheticGradeProvenance(updated));
  }

  const entry = {
    id: crypto.randomUUID(),
    studentId: studentUuid,
    subjectOfferingId,
    grade: Number(grade),
    remarks: remarks ? String(remarks).trim() : null,
    period: period ? String(period) : "overall",
    type: type ? String(type) : "overall",
    component: component ? String(component) : null,
    maxPoints: Number(maxPoints),
    status: status || "draft",
    submittedAt: Date.now(),
  };
  await run(
    db,
    `INSERT INTO grades (id, studentId, subjectOfferingId, grade, remarks, period, type, component, maxPoints, status, submittedAt)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      entry.id,
      entry.studentId,
      entry.subjectOfferingId,
      entry.grade,
      entry.remarks,
      entry.period,
      entry.type,
      entry.component,
      entry.maxPoints,
      entry.status,
      entry.submittedAt,
    ],
  );
  if (entry.status === "submitted" || entry.status === "finalized") {
    await createNotificationRecord(
      studentId,
      "grade",
      "Grade Posted",
      `Your grades have been submitted for ${subjectOfferingId}.`,
      entry.subjectOfferingId,
    );
  }
  await createActivityLog(
    req.userContext.userId,
    req.userContext.role || "faculty",
    "Created grade",
    `${studentId} / ${subjectOfferingId} = ${grade}`,
    req.userContext.role,
  );
  res.status(201).json(entry);
});

app.get(
  "/api/gradebook/:offeringId/export",
  requireRole("admin", "registrar", "faculty"),
  async (req, res) => {
    const offering = await get(
      db,
      `SELECT o.id, o.academicYearId, o.semesterId, o.schedule, o.room,
              s.code AS subjectCode, s.title AS subjectTitle, s.units,
              a.code AS academicYear, sem.name AS semester,
             sec.name AS sectionName, sec.yearLevel,
             p.name AS programName,
              f.id AS facultyRecordId, f.userId AS facultyUserId,
              u.firstName || ' ' || u.lastName AS facultyName
       FROM subjectOfferings o
       JOIN subjects s ON s.id = o.subjectId
       JOIN academicYears a ON a.id = o.academicYearId
       JOIN semesters sem ON sem.id = o.semesterId
       JOIN sections sec ON sec.id = o.sectionId
       LEFT JOIN programs p ON p.id = sec.programId
       LEFT JOIN faculty f ON f.id = o.facultyId
       LEFT JOIN users u ON u.id = f.userId
       WHERE o.id = ?`,
      [req.params.offeringId],
    );
    if (!offering) return res.status(404).json({ error: "Subject offering not found" });
    if (
      req.userContext.role === "faculty" &&
      !(await facultyOwnsOffering(offering.facultyRecordId, req.userContext.userId))
    ) {
      return res.status(403).json({ error: "Forbidden" });
    }

    const currentContext = await getCurrentAcademicContext();
    const isHistorical =
      !currentContext ||
      offering.academicYearId !== currentContext.academicYear.id ||
      offering.semesterId !== currentContext.semester.id;
    const enrollmentStatuses = isHistorical ? "('enrolled', 'completed')" : "('enrolled')";
    const students = await all(
      db,
      `      SELECT s.id, s.studentId, s.firstName, s.middleName, s.lastName, s.suffix
       FROM enrollments e
       JOIN students s ON s.id = e.studentId
      WHERE e.subjectOfferingId = ? AND e.status IN ${enrollmentStatuses}
       ORDER BY s.lastName, s.firstName, s.studentId`,
      [req.params.offeringId],
    );
    const grades = await all(
      db,
      `SELECT id, studentId, grade, remarks, period, type, component, maxPoints, status
       FROM grades
       WHERE subjectOfferingId = ?`,
      [req.params.offeringId],
    );

    const periodWeights = { prelim: 0.3, midterm: 0.3, final: 0.4 };
    const categoryWeights = { activity: 0.3, quiz: 0.3, exam: 0.4 };
    const average = (values) =>
      values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
    const periodGrade = (entries, period) => {
      const explicit = entries.find((entry) => entry.period === period && entry.type === "overall");
      if (explicit && explicit.status === "finalized") return Number(explicit.grade);
      let weightedTotal = 0;
      let includedWeight = 0;
      for (const [type, weight] of Object.entries(categoryWeights)) {
        const values = entries
          .filter((entry) => entry.period === period && entry.type === type)
          .filter((entry) => entry.status !== "draft")
          .map((entry) => Number(entry.grade));
        const componentAverage = average(values);
        if (componentAverage !== null) {
          weightedTotal += componentAverage * weight;
          includedWeight += weight;
        }
      }
      return includedWeight ? weightedTotal / includedWeight : null;
    };

    const rows = students.map((student) => {
      const entries = grades.filter((grade) => grade.studentId === student.id);
      const periodResults = {};
      for (const period of ["prelim", "midterm", "final"]) {
        const value = periodGrade(entries, period);
        periodResults[period] = value === null ? null : Math.round(value * 100) / 100;
      }
      const periodValues = ["prelim", "midterm", "final"]
        .map((period) => [periodResults[period], periodWeights[period]])
        .filter(([value]) => value !== null);
      const weight = periodValues.reduce((sum, [, part]) => sum + part, 0);
      const computedFinal = weight
        ? periodValues.reduce((sum, [value, part]) => sum + value * part, 0) / weight
        : null;
      const explicitFinal = entries.find(
        (entry) =>
          entry.period === "overall" && entry.type === "overall" && entry.status === "finalized",
      );
      const finalGrade =
        explicitFinal?.grade != null
          ? Number(explicitFinal.grade)
          : computedFinal === null
            ? null
            : Math.round(computedFinal * 100) / 100;
      const activeStatuses = entries.filter((entry) => entry.status !== "draft");
      const remark =
        activeStatuses
          .map((entry) => extractSyntheticGradeProvenance(entry.remarks).remark)
          .find(Boolean) || getGradeRemark(finalGrade);
      const components = {};
      for (const period of ["prelim", "midterm", "final"]) {
        for (const type of ["activity", "quiz", "exam"]) {
          const values = entries
            .filter(
              (entry) => entry.period === period && entry.type === type && entry.status !== "draft",
            )
            .map((entry) => ({
              grade: Number(entry.grade),
              maxPoints: Number(entry.maxPoints),
              component: entry.component,
            }));
          components[`${period}_${type}`] = values;
        }
      }
      return {
        studentId: student.studentId,
        name: [student.firstName, student.middleName, student.lastName, student.suffix]
          .filter(Boolean)
          .join(" "),
        programName: offering.programName,
        yearLevel: offering.yearLevel,
        periodResults,
        components,
        finalGrade,
        remarks: remark,
        finalized: Boolean(explicitFinal) || entries.some((entry) => entry.status === "finalized"),
      };
    });

    res.json({
      offering,
      generatedAt: Date.now(),
      passingThreshold: 75,
      rows,
    });
  },
);

app.delete("/api/grades", requireRole("admin", "faculty"), async (req, res) => {
  const { studentId, subjectOfferingId } = req.query;
  if (!studentId || !subjectOfferingId)
    return res.status(400).json({ error: "studentId and subjectOfferingId are required" });

  const studentUuid = await resolveStudentUuid(studentId);
  if (!studentUuid) return res.status(404).json({ error: "Student not found" });

  if (req.userContext.role === "faculty") {
    const offering = await get(db, "SELECT facultyId FROM subjectOfferings WHERE id = ?", [
      subjectOfferingId,
    ]);
    if (!offering || !(await facultyOwnsOffering(offering.facultyId, req.userContext.userId))) {
      return res.status(403).json({ error: "Forbidden" });
    }
  }

  await run(db, "DELETE FROM grades WHERE studentId = ? AND subjectOfferingId = ?", [
    studentUuid,
    subjectOfferingId,
  ]);
  await createActivityLog(
    req.userContext.userId,
    req.userContext.role || "faculty",
    "Deleted grade",
    `${studentId} / ${subjectOfferingId}`,
    req.userContext.role,
  );
  res.status(204).end();
});

// ---------------------------------------------------------------------
// ATTENDANCE (using subjectOfferingId)
// ---------------------------------------------------------------------
app.get(
  "/api/attendance",
  requireJwtRole("admin", "faculty", "registrar", "student"),
  async (req, res) => {
    const subjectOfferingId = req.query.subjectOfferingId
      ? String(req.query.subjectOfferingId)
      : null;
    const date = req.query.date ? String(req.query.date) : null;
    const requestedStudentId = req.query.studentId ? String(req.query.studentId) : null;
    const identity = req.userContext;

    if (identity.role === "student") {
      const selfStudentId = identity.studentId || identity.userId;
      if (!selfStudentId) return res.status(403).json({ error: "Forbidden" });
      if (requestedStudentId && String(requestedStudentId) !== String(selfStudentId)) {
        return res.status(403).json({ error: "Forbidden" });
      }
    }

    if (!subjectOfferingId && !requestedStudentId && identity.role !== "student") {
      return sendError(res, 400, "subjectOfferingId or studentId is required");
    }

    let where = "1=1";
    const params = [];
    if (subjectOfferingId) {
      if (identity.role === "faculty") {
        const offering = await get(db, "SELECT facultyId FROM subjectOfferings WHERE id = ?", [
          subjectOfferingId,
        ]);
        if (!offering || !(await facultyOwnsOffering(offering.facultyId, identity.userId))) {
          return res.status(403).json({ error: "Forbidden" });
        }
      }
      where += " AND a.subjectOfferingId = ?";
      params.push(subjectOfferingId);
    }
    if (identity.role === "faculty") {
      where += ` AND a.subjectOfferingId IN (
      SELECT id FROM subjectOfferings
      WHERE facultyId = (SELECT id FROM faculty WHERE id = ? OR userId = ?)
    )`;
      params.push(identity.userId, identity.userId);
    }
    if (identity.role === "student") {
      const selfUuid = await resolveStudentUuid(identity.studentId || identity.userId);
      if (!selfUuid) return res.status(403).json({ error: "Forbidden" });
      where += " AND a.studentId = ?";
      params.push(selfUuid);
    } else if (requestedStudentId) {
      const uuid = await resolveStudentUuid(requestedStudentId);
      if (!uuid) return res.status(404).json({ error: "Student not found" });
      where += " AND a.studentId = ?";
      params.push(uuid);
    }
    if (date) {
      where += " AND a.date = ?";
      params.push(date);
    }

    const rows = await all(
      db,
      `SELECT
       a.*,
       s.studentId AS studentIdHuman,
       s.firstName || ' ' || s.lastName AS studentName,
       sub.code AS subjectCode,
       sub.title AS subjectTitle,
       o.schedule, o.room,
       ayr.code AS academicYear,
       sem.name AS semester,
       sec.name AS sectionName
     FROM attendance a
     JOIN students s ON s.id = a.studentId
     JOIN subjectOfferings o ON o.id = a.subjectOfferingId
     JOIN subjects sub ON sub.id = o.subjectId
     JOIN academicYears ayr ON ayr.id = o.academicYearId
     JOIN semesters sem ON sem.id = o.semesterId
     JOIN sections sec ON sec.id = o.sectionId
     WHERE ${where}
     ORDER BY a.date DESC, s.lastName`,
      params,
    );
    res.json(rows);
  },
);

app.post("/api/attendance", requireJwtRole("admin", "faculty"), async (req, res) => {
  const { studentId, subjectOfferingId, date, status, time, baseUpdatedAt } = req.body ?? {};
  if (!studentId || !subjectOfferingId || !date || !status) {
    return sendError(res, 400, "studentId, subjectOfferingId, date, and status are required");
  }
  const normalizedStatus = String(status).toLowerCase();
  if (!ATTENDANCE_STATUSES.has(normalizedStatus)) {
    return sendError(res, 400, "status must be present, late, absent, or excused");
  }
  if (!isValidAttendanceDate(date)) return sendError(res, 400, "date must be a valid ISO date");

  const studentUuid = await resolveStudentUuid(studentId);
  if (!studentUuid) return res.status(404).json({ error: "Student not found" });

  const authorization = await resolveAttendanceAuthorization(
    studentUuid,
    subjectOfferingId,
    req.userContext,
  );
  if (authorization.error) return sendError(res, authorization.status, authorization.error);

  const existing = await get(
    db,
    "SELECT id, status, time, updatedAt FROM attendance WHERE studentId = ? AND subjectOfferingId = ? AND date = ?",
    [studentUuid, subjectOfferingId, date],
  );
  const conflict = resolveAttendanceConflict(existing, normalizedStatus, time, baseUpdatedAt, true);
  if (conflict) {
    return res.status(409).json({
      error: conflict.error,
      code: "ATTENDANCE_CONFLICT",
      serverStatus: conflict.serverStatus,
      serverTime: conflict.serverTime,
      serverUpdatedAt: conflict.serverUpdatedAt,
    });
  }
  const entryId = existing?.id ?? crypto.randomUUID();
  const updatedAt = Math.max(Date.now(), Number(existing?.updatedAt ?? 0) + 1);
  await run(
    db,
    `INSERT INTO attendance (id, studentId, subjectOfferingId, date, time, status, updatedAt)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(studentId, subjectOfferingId, date) DO UPDATE SET
       time = excluded.time, status = excluded.status, updatedAt = excluded.updatedAt`,
    [entryId, studentUuid, subjectOfferingId, date, time || null, normalizedStatus, updatedAt],
  );
  const stored = await get(
    db,
    "SELECT * FROM attendance WHERE studentId = ? AND subjectOfferingId = ? AND date = ?",
    [studentUuid, subjectOfferingId, date],
  );
  await createActivityLog(
    req.userContext.userId,
    req.userContext.role || "faculty",
    existing ? "Updated attendance" : "Created attendance",
    `${studentId} / ${subjectOfferingId} / ${date} -> ${normalizedStatus}`,
    req.userContext.role,
  );
  res.status(existing ? 200 : 201).json(stored);
});

// Bulk attendance - adapt similarly
app.post("/api/attendance/bulk", requireJwtRole("admin", "faculty"), async (req, res) => {
  const records = Array.isArray(req.body?.records) ? req.body.records : null;
  if (!records || records.length === 0) {
    return sendError(res, 400, "records must be a non-empty array");
  }

  const results = [];
  for (const record of records) {
    if (!record || typeof record !== "object" || Array.isArray(record)) {
      results.push({ localId: null, status: "failed", error: "Invalid attendance record" });
      continue;
    }
    const localId = record.localId || null;
    const { studentId, subjectOfferingId, date, status, time, baseUpdatedAt } = record;
    if (!studentId || !subjectOfferingId || !date || !status) {
      results.push({ localId, status: "failed", error: "Missing required fields" });
      continue;
    }
    const normalizedStatus = String(status).toLowerCase();
    if (!ATTENDANCE_STATUSES.has(normalizedStatus)) {
      results.push({ localId, status: "failed", error: "Invalid attendance status" });
      continue;
    }
    if (!isValidAttendanceDate(date)) {
      results.push({ localId, status: "failed", error: "Invalid attendance date" });
      continue;
    }

    const studentUuid = await resolveStudentUuid(studentId);
    if (!studentUuid) {
      results.push({ localId, status: "failed", error: "Student not found" });
      continue;
    }

    const authorization = await resolveAttendanceAuthorization(
      studentUuid,
      subjectOfferingId,
      req.userContext,
    );
    if (authorization.error) {
      results.push({ localId, status: "failed", error: authorization.error });
      continue;
    }

    const existing = await get(
      db,
      "SELECT id, status, time, updatedAt FROM attendance WHERE studentId = ? AND subjectOfferingId = ? AND date = ?",
      [studentUuid, subjectOfferingId, date],
    );
    const conflict = resolveAttendanceConflict(existing, normalizedStatus, time, baseUpdatedAt);
    if (conflict) {
      results.push({
        localId,
        id: existing.id,
        status: "failed",
        error: conflict.error,
        code: "ATTENDANCE_CONFLICT",
        serverStatus: conflict.serverStatus,
        serverTime: conflict.serverTime,
        serverUpdatedAt: conflict.serverUpdatedAt,
      });
      continue;
    }
    const entryId = existing?.id ?? crypto.randomUUID();
    const updatedAt = Math.max(Date.now(), Number(existing?.updatedAt ?? 0) + 1);
    await run(
      db,
      `INSERT INTO attendance (id, studentId, subjectOfferingId, date, time, status, updatedAt)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(studentId, subjectOfferingId, date) DO UPDATE SET
         time = excluded.time, status = excluded.status, updatedAt = excluded.updatedAt`,
      [entryId, studentUuid, subjectOfferingId, date, time || null, normalizedStatus, updatedAt],
    );
    const stored = await get(
      db,
      "SELECT id, status, time, updatedAt FROM attendance WHERE studentId = ? AND subjectOfferingId = ? AND date = ?",
      [studentUuid, subjectOfferingId, date],
    );
    results.push({
      localId,
      id: stored.id,
      status: existing ? "updated" : "created",
      serverStatus: stored.status,
      serverTime: stored.time,
      serverUpdatedAt: stored.updatedAt,
    });
  }

  await createActivityLog(
    req.userContext.userId,
    req.userContext.role || "faculty",
    "Bulk modified attendance",
    `recordsAffected=${results.filter((r) => r.status !== "failed").length}`,
    req.userContext.role,
  );
  res.json(results);
});

// ---------------------------------------------------------------------
// FACULTY ENDPOINTS (adapted)
// ---------------------------------------------------------------------
app.get("/api/faculty/subjects", requireJwtRole("admin", "faculty"), async (req, res) => {
  const academicYear = req.query.academicYear ? String(req.query.academicYear) : null;
  const semester = req.query.semester ? String(req.query.semester) : null;
  let termWhere = "";
  const params = [req.userContext.userId, req.userContext.userId];
  if (academicYear) {
    termWhere += " AND a.code = ?";
    params.push(academicYear);
  }
  if (semester) {
    termWhere += " AND sem.name = ?";
    params.push(semester);
  }
  const rows = await all(
    db,
    `SELECT o.*, s.code, s.title, s.units,
            a.code AS academicYear, sem.name AS semester, sec.name AS sectionName
     FROM subjectOfferings o
     JOIN subjects s ON s.id = o.subjectId
     JOIN academicYears a ON a.id = o.academicYearId
     JOIN semesters sem ON sem.id = o.semesterId
     JOIN sections sec ON sec.id = o.sectionId
    WHERE o.facultyId = (SELECT id FROM faculty WHERE id = ? OR userId = ?)${termWhere}
     ORDER BY a.code DESC, sem.sequence, sec.name, s.code`,
    params,
  );
  res.json(rows);
});

app.get(
  "/api/faculty/subjects/:subjectId/students",
  requireJwtRole("admin", "faculty", "registrar"),
  async (req, res) => {
    const offering = await get(
      db,
      `SELECT o.id, o.facultyId, o.academicYearId, o.semesterId
       FROM subjectOfferings o
       WHERE o.id = ?`,
      [req.params.subjectId],
    );
    if (!offering) return res.status(404).json({ error: "Offering not found" });
    if (
      req.userContext.role === "faculty" &&
      !(await facultyOwnsOffering(offering.facultyId, req.userContext.userId))
    ) {
      return res.status(403).json({ error: "Forbidden" });
    }
    const currentContext = await getCurrentAcademicContext();
    const isHistorical =
      !currentContext ||
      offering.academicYearId !== currentContext.academicYear.id ||
      offering.semesterId !== currentContext.semester.id;
    const includeCompleted =
      isHistorical && String(req.query.includeCompleted || "").toLowerCase() === "true";
    const enrollmentStatuses = includeCompleted ? "('enrolled', 'completed')" : "('enrolled')";
    const rows = await all(
      db,
      `SELECT s.id, s.studentId, s.firstName, s.lastName
       FROM enrollments e
       JOIN students s ON s.id = e.studentId
       WHERE e.subjectOfferingId = ? AND e.status IN ${enrollmentStatuses}
       ORDER BY s.lastName, s.firstName`,
      [req.params.subjectId],
    );
    res.json(rows.map(sanitizeStudentRecord));
  },
);

// ---------------------------------------------------------------------
// STUDENT REQUEST FORMS
// ---------------------------------------------------------------------
app.get(
  "/api/student-request-types",
  requireRole("student", "admin", "registrar"),
  async (_req, res) => {
    const rows = await all(
      db,
      "SELECT id, code, name, description FROM studentRequestTypes WHERE status = 'active' ORDER BY name",
    );
    res.json(rows);
  },
);

app.post("/api/student-requests", requireRole("student"), async (req, res) => {
  const identity = req.userContext;
  let student = await get(db, "SELECT * FROM students WHERE id = ?", [identity.userId]);
  if (!student)
    student = await get(db, "SELECT * FROM students WHERE userId = ?", [identity.userId]);
  if (!student || (identity.studentId && student.studentId !== identity.studentId)) {
    return res.status(403).json({ error: "Student account not found" });
  }
  const { requestTypeId, purpose, details, subject, academicYear } = req.body || {};
  if (!requestTypeId || !String(requestTypeId).trim()) {
    return res.status(400).json({ error: "Request type is required" });
  }
  if (!String(purpose || "").trim()) {
    return res.status(400).json({ error: "Request reason is required" });
  }
  if (String(purpose).length > 2000 || String(details || "").length > 10000) {
    return res.status(400).json({ error: "Request content exceeds the allowed length" });
  }
  const requestType = await get(
    db,
    "SELECT id FROM studentRequestTypes WHERE id = ? AND status = 'active'",
    [requestTypeId],
  );
  if (!requestType) return res.status(404).json({ error: "Request type not found" });

  const duplicate = await get(
    db,
    `SELECT id FROM studentRequests
       WHERE studentId = ? AND requestTypeId = ? AND status IN ('pending', 'under_review')`,
    [student.id, requestTypeId],
  );
  if (duplicate) {
    return res.status(409).json({ error: "A pending request of this type already exists" });
  }

  const id = crypto.randomUUID();
  const now = Date.now();
  const referenceNumber = `PIAT-REQ-${new Date(now).getUTCFullYear()}-${crypto.randomUUID().toUpperCase()}`;
  const application = await get(
    db,
    `SELECT ay.code AS academicYear
       FROM studentRegistrationApplications application
       LEFT JOIN academicYears ay ON ay.id = application.academicYearId
       WHERE application.studentId = ?`,
    [student.id],
  );
  const savedAcademicYear = String(academicYear || application?.academicYear || "").trim();
  await withTransaction(db, async () => {
    await run(
      db,
      `INSERT INTO studentRequests
         (id, studentId, requestTypeId, details, purpose, referenceNumber, subject, academicYear,
          status, submittedAt, updatedAt)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)`,
      [
        id,
        student.id,
        requestTypeId,
        details ? String(details).trim() : null,
        purpose ? String(purpose).trim() : null,
        referenceNumber,
        subject ? String(subject).trim() : null,
        savedAcademicYear || null,
        now,
        now,
      ],
    );
    await run(
      db,
      `INSERT INTO studentRequestHistory
         (id, requestId, status, remarks, changedBy, changedAt)
         VALUES (?, ?, 'pending', 'Submitted', ?, ?)`,
      [crypto.randomUUID(), id, identity.userId, now],
    );
  });
  const created = await get(
    db,
    `SELECT r.*, rt.code AS requestTypeCode, rt.name AS requestTypeName,
            s.studentId AS studentNumber, s.firstName, s.middleName, s.lastName, s.suffix,
            p.name AS programName, application.yearLevel
       FROM studentRequests r
       JOIN studentRequestTypes rt ON rt.id = r.requestTypeId
       JOIN students s ON s.id = r.studentId
       LEFT JOIN studentRegistrationApplications application ON application.studentId = s.id
       LEFT JOIN programs p ON p.id = application.programId
       WHERE r.id = ?`,
    [id],
  );
  res.status(201).json(created);
});

app.get("/api/student-requests", requireRole("student", "admin", "registrar"), async (req, res) => {
  let studentUuid = null;
  if (req.userContext.role === "student") {
    let student = await get(db, "SELECT * FROM students WHERE id = ?", [req.userContext.userId]);
    if (!student) {
      student = await get(db, "SELECT * FROM students WHERE userId = ?", [req.userContext.userId]);
    }
    if (!student) return res.status(403).json({ error: "Student account not found" });
    studentUuid = student.id;
  } else if (req.query.studentId) {
    studentUuid = await resolveStudentUuid(String(req.query.studentId));
    if (!studentUuid) return res.status(404).json({ error: "Student not found" });
  }

  const status = req.query.status ? String(req.query.status) : null;
  const requestTypeId = req.query.requestTypeId ? String(req.query.requestTypeId) : null;
  const academicYear = req.query.academicYear
    ? String(req.query.academicYear).trim().toLowerCase()
    : null;
  const search = req.query.search ? String(req.query.search).trim().toLowerCase() : null;
  let where = "1=1";
  const params = [];
  if (studentUuid) {
    where += " AND r.studentId = ?";
    params.push(studentUuid);
  }
  if (status) {
    where += " AND r.status = ?";
    params.push(status);
  }
  if (requestTypeId) {
    where += " AND r.requestTypeId = ?";
    params.push(requestTypeId);
  }
  if (academicYear) {
    where += " AND LOWER(COALESCE(r.academicYear, '')) = ?";
    params.push(academicYear);
  }
  if (search) {
    where +=
      " AND (LOWER(s.studentId) LIKE ? OR LOWER(s.firstName || ' ' || COALESCE(s.middleName, '') || ' ' || s.lastName) LIKE ?)";
    params.push(`%${search}%`, `%${search}%`);
  }

  const rows = await all(
    db,
    `SELECT r.*, rt.code AS requestTypeCode, rt.name AS requestTypeName,
              s.studentId AS studentNumber, s.firstName, s.middleName, s.lastName, s.suffix,
              p.name AS programName, application.yearLevel
       FROM studentRequests r
       JOIN studentRequestTypes rt ON rt.id = r.requestTypeId
       JOIN students s ON s.id = r.studentId
       LEFT JOIN studentRegistrationApplications application ON application.studentId = s.id
       LEFT JOIN programs p ON p.id = application.programId
       WHERE ${where}
       ORDER BY r.submittedAt DESC`,
    params,
  );
  res.json(rows);
});

app.get(
  "/api/student-requests/:id",
  requireRole("student", "admin", "registrar"),
  async (req, res) => {
    const request = await get(
      db,
      `SELECT r.*, rt.code AS requestTypeCode, rt.name AS requestTypeName,
              s.studentId AS studentNumber, s.firstName, s.middleName, s.lastName, s.suffix,
              p.name AS programName, application.yearLevel
       FROM studentRequests r
       JOIN studentRequestTypes rt ON rt.id = r.requestTypeId
       JOIN students s ON s.id = r.studentId
       LEFT JOIN studentRegistrationApplications application ON application.studentId = s.id
       LEFT JOIN programs p ON p.id = application.programId
       WHERE r.id = ?`,
      [req.params.id],
    );
    if (!request) return res.status(404).json({ error: "Request not found" });
    if (req.userContext.role === "student") {
      let student = await get(db, "SELECT * FROM students WHERE id = ?", [req.userContext.userId]);
      if (!student)
        student = await get(db, "SELECT * FROM students WHERE userId = ?", [
          req.userContext.userId,
        ]);
      if (!student || request.studentId !== student.id) {
        return res.status(403).json({ error: "Forbidden" });
      }
    }
    const history = await all(
      db,
      `SELECT h.*, u.firstName || ' ' || u.lastName AS changedByName
       FROM studentRequestHistory h
       LEFT JOIN users u ON u.id = h.changedBy
       WHERE h.requestId = ? ORDER BY h.changedAt ASC`,
      [req.params.id],
    );
    res.json({ ...request, history });
  },
);

app.get(
  "/api/student-requests/:id/export",
  requireRole("student", "admin", "registrar"),
  async (req, res) => {
    const request = await get(
      db,
      `SELECT r.*, rt.code AS requestTypeCode, rt.name AS requestTypeName,
              s.studentId AS studentNumber, s.firstName, s.middleName, s.lastName, s.suffix,
              p.name AS programName, application.yearLevel
       FROM studentRequests r
       JOIN studentRequestTypes rt ON rt.id = r.requestTypeId
       JOIN students s ON s.id = r.studentId
       LEFT JOIN studentRegistrationApplications application ON application.studentId = s.id
       LEFT JOIN programs p ON p.id = application.programId
       WHERE r.id = ?`,
      [req.params.id],
    );
    if (!request) return res.status(404).json({ error: "Request not found" });
    if (req.userContext.role === "student") {
      let student = await get(db, "SELECT * FROM students WHERE id = ?", [req.userContext.userId]);
      if (!student) {
        student = await get(db, "SELECT * FROM students WHERE userId = ?", [
          req.userContext.userId,
        ]);
      }
      if (!student || request.studentId !== student.id) {
        return res.status(403).json({ error: "Forbidden" });
      }
    }
    if (request.status !== "approved") {
      return res.status(409).json({ error: "Only approved requests can be exported" });
    }
    res.json(request);
  },
);

app.put("/api/student-requests/:id/status", requireRole("admin", "registrar"), async (req, res) => {
  const { status, remarks } = req.body || {};
  const allowedStatuses = ["pending", "under_review", "approved", "rejected", "completed"];
  if (!allowedStatuses.includes(status))
    return res.status(400).json({ error: "Invalid request status" });
  if ((status === "rejected" || status === "under_review") && !String(remarks || "").trim()) {
    return res.status(400).json({ error: "Remarks are required for this status" });
  }
  const request = await get(db, "SELECT * FROM studentRequests WHERE id = ?", [req.params.id]);
  if (!request) return res.status(404).json({ error: "Request not found" });
  if (request.status === "approved" || request.status === "rejected") {
    return res.status(409).json({ error: "A reviewed request cannot be changed" });
  }
  const now = Date.now();
  const savedRemarks = remarks ? String(remarks).trim() : null;
  let reviewConflict = false;
  await withTransaction(db, async () => {
    const updated = await run(
      db,
      `UPDATE studentRequests
         SET status = ?, remarks = ?, updatedAt = ?, reviewedAt = ?, reviewedBy = ?
         WHERE id = ? AND status = ? AND status NOT IN ('approved', 'rejected')`,
      [status, savedRemarks, now, now, req.userContext.userId, req.params.id, request.status],
    );
    if (updated.changes !== 1) {
      reviewConflict = true;
      return;
    }
    await run(
      db,
      `INSERT INTO studentRequestHistory
         (id, requestId, status, remarks, changedBy, changedAt)
         VALUES (?, ?, ?, ?, ?, ?)`,
      [crypto.randomUUID(), req.params.id, status, savedRemarks, req.userContext.userId, now],
    );
    if (status === "approved" || status === "rejected") {
      const student = await get(db, "SELECT userId, studentId FROM students WHERE id = ?", [
        request.studentId,
      ]);
      await createNotificationRecord(
        student?.userId || student?.studentId,
        "request",
        `Request ${status}`,
        `Your request ${request.referenceNumber || req.params.id} was ${status}.${savedRemarks ? ` Registrar remarks: ${savedRemarks}` : ""}`,
        request.id,
      );
    }
  });
  if (reviewConflict) {
    return res.status(409).json({ error: "The request was already updated by another reviewer" });
  }
  const updated = await get(db, "SELECT * FROM studentRequests WHERE id = ?", [req.params.id]);
  res.json(updated);
});

// ---------------------------------------------------------------------
// CURRICULUM (adapted to use subjectId)
// ---------------------------------------------------------------------
app.get("/api/curriculum", async (req, res) => {
  const programId = req.query.programId ? String(req.query.programId) : null;
  const programName = req.query.program ? String(req.query.program) : null;
  const yearLevel = req.query.yearLevel ? String(req.query.yearLevel) : null;
  const semester = req.query.semester ? String(req.query.semester) : null;
  const requestedClassification = req.query.classification
    ? String(req.query.classification)
    : null;
  if (
    requestedClassification &&
    !["All", "Major", "Minor", "Unclassified"].includes(requestedClassification)
  ) {
    return res.status(400).json({
      error: "Classification must be All, Major, Minor, or Unclassified",
    });
  }
  const classification = requestedClassification === "All" ? null : requestedClassification;
  const search = req.query.search ? String(req.query.search).trim().toLowerCase() : null;
  let where = "1=1";
  const params = [];
  if (programId) {
    where += " AND c.programId = ?";
    params.push(programId);
  } else if (programName) {
    where += " AND p.name = ?";
    params.push(programName);
  }
  if (yearLevel) {
    where += " AND c.yearLevel = ?";
    params.push(yearLevel);
  }
  if (semester) {
    where += " AND c.semester = ?";
    params.push(semester);
  }
  if (classification) {
    if (classification === "Unclassified") {
      where += " AND c.classification IS NULL";
    } else {
      where += " AND c.classification = ?";
      params.push(classification);
    }
  }
  if (search) {
    where += " AND (LOWER(s.code) LIKE ? OR LOWER(s.title) LIKE ?)";
    params.push(`%${search}%`, `%${search}%`);
  }
  const rows = await all(
    db,
    `SELECT c.id, c.programId, c.yearLevel, c.semester, c.subjectId, c.classification,
            s.code AS subjectCode, s.title AS subjectTitle, s.units,
            p.name AS programName
     FROM curriculum c
     JOIN programs p ON p.id = c.programId
     JOIN subjects s ON s.id = c.subjectId
     WHERE ${where}
     ORDER BY c.yearLevel, c.semester, s.code`,
    params,
  );
  res.json(rows);
});

app.post(
  "/api/curriculum",
  requireRole("admin", "registrar"),
  validateBody({
    programId: { required: true },
    yearLevel: { required: true },
    semester: { required: true },
    subjectId: { required: true },
    classification: { required: true },
  }),
  async (req, res) => {
    const { programId, yearLevel, semester, subjectId, classification } = req.body;
    if (!["Major", "Minor"].includes(classification)) {
      return res.status(400).json({ error: "Classification must be Major or Minor" });
    }
    const program = await get(db, "SELECT id, name FROM programs WHERE id = ?", [programId]);
    if (!program) return res.status(404).json({ error: "Program not found" });
    if (!isValidYearLevel(program.name, yearLevel)) {
      return res.status(400).json({
        error: `${program.name} accepts only: ${getValidYearLevels(program.name).join(", ")}`,
      });
    }
    const semesterRecord = await get(
      db,
      "SELECT id FROM semesters WHERE name = ? OR code = ? LIMIT 1",
      [semester, semester],
    );
    const validSemester =
      semesterRecord ||
      ["1st Semester", "2nd Semester", "Summer", "First Semester", "Second Semester"].includes(
        semester,
      );
    if (!validSemester) return res.status(400).json({ error: "Invalid semester value" });
    // Check that subject exists
    const subject = await get(db, "SELECT id FROM subjects WHERE id = ?", [subjectId]);
    if (!subject) return res.status(404).json({ error: "Subject not found" });

    const existing = await get(
      db,
      "SELECT id FROM curriculum WHERE programId = ? AND yearLevel = ? AND semester = ? AND subjectId = ?",
      [programId, yearLevel, semester, subjectId],
    );
    if (existing) return res.status(400).json({ error: "Subject already in curriculum" });

    const id = crypto.randomUUID();
    await run(
      db,
      `INSERT INTO curriculum (id, programId, yearLevel, semester, subjectId, classification)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [id, programId, yearLevel, semester, subjectId, classification],
    );
    const created = await get(
      db,
      `SELECT c.*, s.code, s.title, s.units, p.name AS programName
       FROM curriculum c
       JOIN subjects s ON s.id = c.subjectId
       JOIN programs p ON p.id = c.programId
       WHERE c.id = ?`,
      [id],
    );
    await createActivityLog(
      req.userContext?.userId || "system",
      req.userContext?.role || "system",
      "Created curriculum entry",
      `${programId} / ${subjectId}`,
      req.userContext?.role || "system",
    );
    res.status(201).json(created);
  },
);

app.post(
  "/api/curriculum/bulk",
  requireRole("admin", "registrar"),
  validateBody({
    programId: { required: true },
    yearLevel: { required: true },
    semester: { required: true },
    subjectIds: { required: true, type: "array" },
    classification: { required: true },
  }),
  async (req, res) => {
    const { programId, yearLevel, semester, subjectIds, classification } = req.body;
    if (!Array.isArray(subjectIds) || subjectIds.length === 0) {
      return res.status(400).json({ error: "Select at least one subject" });
    }
    if (subjectIds.some((subjectId) => typeof subjectId !== "string" || !subjectId.trim())) {
      return res.status(400).json({ error: "Every subject ID must be a non-empty string" });
    }
    if (new Set(subjectIds).size !== subjectIds.length) {
      return res.status(400).json({ error: "Duplicate subjects are not allowed in a batch" });
    }
    if (!["Major", "Minor"].includes(classification)) {
      return res.status(400).json({ error: "Classification must be Major or Minor" });
    }

    const result = await withTransaction(db, async () => {
      const program = await get(db, "SELECT id, name FROM programs WHERE id = ?", [programId]);
      if (!program) return { status: 404, error: "Program not found" };
      if (!isValidYearLevel(program.name, yearLevel)) {
        return {
          status: 400,
          error: `${program.name} accepts only: ${getValidYearLevels(program.name).join(", ")}`,
        };
      }

      const semesterRecord = await get(
        db,
        "SELECT id FROM semesters WHERE name = ? OR code = ? LIMIT 1",
        [semester, semester],
      );
      const validSemester =
        semesterRecord ||
        ["1st Semester", "2nd Semester", "Summer", "First Semester", "Second Semester"].includes(
          semester,
        );
      if (!validSemester) return { status: 400, error: "Invalid semester value" };

      for (const subjectId of subjectIds) {
        const subject = await get(db, "SELECT id FROM subjects WHERE id = ?", [subjectId]);
        if (!subject) return { status: 404, error: "Subject not found" };

        const existing = await get(
          db,
          `SELECT id FROM curriculum
           WHERE programId = ? AND yearLevel = ? AND semester = ? AND subjectId = ?`,
          [programId, yearLevel, semester, subjectId],
        );
        if (existing) return { status: 400, error: "Subject already in curriculum" };
      }

      const createdItems = [];
      for (const subjectId of subjectIds) {
        const id = crypto.randomUUID();
        await run(
          db,
          `INSERT INTO curriculum (id, programId, yearLevel, semester, subjectId, classification)
           VALUES (?, ?, ?, ?, ?, ?)`,
          [id, programId, yearLevel, semester, subjectId, classification],
        );
        createdItems.push(
          await get(
            db,
            `SELECT c.*, s.code AS subjectCode, s.title AS subjectTitle, s.units,
                    p.name AS programName
             FROM curriculum c
             JOIN subjects s ON s.id = c.subjectId
             JOIN programs p ON p.id = c.programId
             WHERE c.id = ?`,
            [id],
          ),
        );
      }

      await createActivityLog(
        req.userContext?.userId || "system",
        req.userContext?.role || "system",
        "Created curriculum entries",
        `${programId} / ${subjectIds.length} subjects`,
        req.userContext?.role || "system",
      );
      return { status: 201, data: createdItems };
    });

    if (result.error) return res.status(result.status).json({ error: result.error });
    res.status(201).json(result.data);
  },
);

app.put(
  "/api/curriculum/:id",
  requireRole("admin", "registrar"),
  validateBody({
    programId: { required: true },
    yearLevel: { required: true },
    semester: { required: true },
    subjectId: { required: true },
    classification: { required: true },
  }),
  async (req, res) => {
    const current = await get(db, "SELECT * FROM curriculum WHERE id = ?", [req.params.id]);
    if (!current) return res.status(404).json({ error: "Curriculum entry not found" });

    const { programId, yearLevel, semester, subjectId, classification } = req.body;
    if (!["Major", "Minor"].includes(classification)) {
      return res.status(400).json({ error: "Classification must be Major or Minor" });
    }
    const program = await get(db, "SELECT id, name FROM programs WHERE id = ?", [programId]);
    if (!program) return res.status(404).json({ error: "Program not found" });
    if (!isValidYearLevel(program.name, yearLevel)) {
      return res.status(400).json({
        error: `${program.name} accepts only: ${getValidYearLevels(program.name).join(", ")}`,
      });
    }
    const semesterRecord = await get(
      db,
      "SELECT id FROM semesters WHERE name = ? OR code = ? LIMIT 1",
      [semester, semester],
    );
    if (
      !semesterRecord &&
      !["1st Semester", "2nd Semester", "Summer", "First Semester", "Second Semester"].includes(
        semester,
      )
    ) {
      return res.status(400).json({ error: "Invalid semester value" });
    }
    const subject = await get(db, "SELECT id FROM subjects WHERE id = ?", [subjectId]);
    if (!subject) return res.status(404).json({ error: "Subject not found" });

    const duplicate = await get(
      db,
      `SELECT id FROM curriculum
       WHERE programId = ? AND yearLevel = ? AND semester = ? AND subjectId = ? AND id != ?`,
      [programId, yearLevel, semester, subjectId, req.params.id],
    );
    if (duplicate) return res.status(400).json({ error: "Subject already in curriculum" });

    await run(
      db,
      `UPDATE curriculum
       SET programId = ?, yearLevel = ?, semester = ?, subjectId = ?, classification = ?
       WHERE id = ?`,
      [programId, yearLevel, semester, subjectId, classification, req.params.id],
    );
    const updated = await get(
      db,
      `SELECT c.*, s.code AS subjectCode, s.title AS subjectTitle, s.units,
              p.name AS programName
       FROM curriculum c
       JOIN subjects s ON s.id = c.subjectId
       JOIN programs p ON p.id = c.programId
       WHERE c.id = ?`,
      [req.params.id],
    );
    await createActivityLog(
      req.userContext?.userId || "system",
      req.userContext?.role || "system",
      "Updated curriculum entry",
      `id=${req.params.id}`,
      req.userContext?.role || "system",
    );
    res.json(updated);
  },
);

app.delete("/api/curriculum/:id", requireRole("admin", "registrar"), async (req, res) => {
  const current = await get(db, "SELECT * FROM curriculum WHERE id = ?", [req.params.id]);
  if (!current) return res.status(404).json({ error: "Curriculum entry not found" });
  const academicRecords = await get(
    db,
    `SELECT e.id
     FROM enrollments e
     JOIN subjectOfferings o ON o.id = e.subjectOfferingId
     JOIN sections sec ON sec.id = o.sectionId
     WHERE sec.programId = ? AND sec.yearLevel = ? AND o.subjectId = ?
     LIMIT 1`,
    [current.programId, current.yearLevel, current.subjectId],
  );
  if (academicRecords) {
    return res.status(409).json({
      error: "This curriculum entry has enrollment history and cannot be removed.",
    });
  }
  await run(db, "DELETE FROM curriculum WHERE id = ?", [req.params.id]);
  await createActivityLog(
    req.userContext?.userId || "system",
    req.userContext?.role || "system",
    "Deleted curriculum entry",
    `id=${req.params.id}`,
    req.userContext?.role || "system",
  );
  res.status(204).end();
});

// ---------------------------------------------------------------------
// STUDENT ELIGIBILITY / RE-ENROLLMENT
// ---------------------------------------------------------------------
app.get(
  "/api/students/:studentId/reenrollment-offerings",
  requireSelfOrRole("studentId", "admin", "registrar"),
  async (req, res) => {
    const student = await get(db, "SELECT id, studentId FROM students WHERE studentId = ?", [
      req.params.studentId,
    ]);
    if (!student) return res.status(404).json({ error: "Student not found" });
    const reenrollmentState = await getReenrollmentState(student.id);
    if (!reenrollmentState.current) {
      return res.status(400).json({ error: "Student has no active enrollment context" });
    }
    if (!reenrollmentState.ready) {
      return res.status(409).json({
        error: "All current-term enrollments must have finalized grades before re-enrollment.",
      });
    }
    const current = reenrollmentState.current;
    const inferred = reenrollmentState.target;
    const ay = await get(
      db,
      "SELECT id FROM academicYears WHERE code = ? AND status = 'active'",
      inferred.academicYear,
    );
    const sequence = getSemesterSequence(inferred.semester);
    const semester = ay
      ? await get(
          db,
          "SELECT id FROM semesters WHERE academicYearId = ? AND sequence = ? AND status = 'active'",
          [ay.id, sequence],
        )
      : null;
    if (!ay || !semester) {
      return res.status(400).json({ error: "Target academic term is not configured" });
    }
    const programs = await all(db, "SELECT id, name FROM programs");
    const programId = resolveProgramIdForStudent(current.program, programs);
    if (!programId) return res.status(400).json({ error: "Student program is not configured" });
    const plan = await getEnrollmentPlan(
      student.id,
      programId,
      inferred.yearLevel,
      ay.id,
      semester.id,
      inferred.semester,
    );
    res.json({
      target: inferred,
      offerings: plan.eligibleOfferings,
      enrollmentStatus:
        plan.reviewSubjectIds.length === 0 && plan.unavailableSubjectIds.length === 0
          ? "complete"
          : "partial",
      reviewSubjectCount: plan.reviewSubjectIds.length,
      unavailableSubjectCount: plan.unavailableSubjectIds.length,
    });
  },
);

app.post("/api/students/reenroll/bulk", requireRole("admin", "registrar"), async (req, res) => {
  const studentIds = Array.isArray(req.body?.studentIds)
    ? [...new Set(req.body.studentIds.map((value) => String(value)).filter(Boolean))]
    : [];
  if (studentIds.length === 0) {
    return res.status(400).json({ error: "studentIds must contain at least one student" });
  }
  const successful = [];
  const partial = [];
  const skipped = [];
  const rejected = [];
  const failed = [];

  for (const studentId of studentIds) {
    try {
      const student = await get(db, "SELECT id, studentId FROM students WHERE studentId = ?", [
        studentId,
      ]);
      if (!student) {
        rejected.push({ studentId, message: "Student not found" });
        continue;
      }
      const reenrollmentState = await getReenrollmentState(student.id);
      if (!reenrollmentState.current) {
        rejected.push({ studentId, message: "No active enrollment context" });
        continue;
      }
      if (!reenrollmentState.ready) {
        rejected.push({
          studentId,
          message: "Missing or unfinalized current-term grades",
        });
        continue;
      }
      const current = reenrollmentState.current;
      const target = reenrollmentState.target;
      const programs = await all(db, "SELECT id, name FROM programs");
      const programId = resolveProgramIdForStudent(current.program, programs);
      const ay = await get(
        db,
        "SELECT id FROM academicYears WHERE code = ? AND status = 'active'",
        target.academicYear,
      );
      const semester = ay
        ? await get(
            db,
            "SELECT id FROM semesters WHERE academicYearId = ? AND sequence = ? AND status = 'active'",
            [ay.id, getSemesterSequence(target.semester)],
          )
        : null;
      if (!programId || !ay || !semester) {
        rejected.push({ studentId, message: "Target academic term or program is invalid" });
        continue;
      }
      const plan = await getEnrollmentPlan(
        student.id,
        programId,
        target.yearLevel,
        ay.id,
        semester.id,
        target.semester,
      );
      if (plan.curriculumSubjectIds.length === 0) {
        rejected.push({ studentId, message: "No curriculum exists for the target term" });
        continue;
      }
      let created = 0;
      await withTransaction(db, async () => {
        for (const offering of plan.autoOfferings) {
          const existing = await get(
            db,
            "SELECT id FROM enrollments WHERE studentId = ? AND subjectOfferingId = ?",
            [student.id, offering.id],
          );
          if (!existing) {
            const classification = await getOfferingCurriculumClassification(offering.id);
            await run(
              db,
              `INSERT INTO enrollments
               (id, studentId, subjectOfferingId, status, enrolledAt, classification)
               VALUES (?, ?, ?, 'enrolled', ?, ?)`,
              [crypto.randomUUID(), student.id, offering.id, Date.now(), classification],
            );
            created += 1;
          }
        }
        if (created > 0) {
          const isPartial =
            plan.reviewSubjectIds.length > 0 || plan.unavailableSubjectIds.length > 0;
          await createNotificationRecord(
            student.id,
            "schedule",
            isPartial ? "Partial Re-enrollment Approved" : "Re-enrollment Approved",
            isPartial
              ? `You have been enrolled in ${created} eligible offering(s) for ${target.academicYear} - ${target.semester}. Some subjects require academic review or have no active offering.`
              : `You have been re-enrolled for ${target.academicYear} - ${target.semester}.`,
            student.id,
          );
          await createActivityLog(
            req.userContext.userId,
            req.userContext.role,
            "Bulk approved student re-enrollment",
            `${studentId} -> ${target.academicYear} / ${target.semester}; enrollments=${created}`,
            req.userContext.role,
          );
        }
      });
      const enrollmentSummary = {
        studentId,
        target,
        enrollmentsCreated: created,
        eligibleOfferingCount: plan.expectedSubjectIds.size,
        reviewSubjectCount: plan.reviewSubjectIds.length,
        unavailableSubjectCount: plan.unavailableSubjectIds.length,
      };
      if (plan.reviewSubjectIds.length || plan.unavailableSubjectIds.length) {
        partial.push(enrollmentSummary);
      } else if (created === 0) {
        skipped.push({ studentId, message: "Already fully enrolled in eligible offerings" });
      } else {
        successful.push(enrollmentSummary);
      }
    } catch (error) {
      failed.push({
        studentId,
        message: error instanceof Error ? error.message : "Unexpected bulk approval failure",
      });
    }
  }
  res.json({
    successful,
    partial,
    rejected,
    skipped,
    failed,
    counts: {
      fullyEnrolled: successful.length,
      partiallyEnrolled: partial.length,
      skipped: skipped.length,
      failed: failed.length + rejected.length,
    },
  });
});

app.post(
  "/api/students/:studentId/reenroll",
  requireSelfOrRole("studentId", "admin", "registrar"),
  async (req, res) => {
    const { studentId } = req.params;
    const requestedOfferingIds = Array.isArray(req.body?.offeringIds)
      ? [...new Set(req.body.offeringIds.map((value) => String(value)).filter(Boolean))]
      : null;
    const student = await get(db, "SELECT id, studentId FROM students WHERE studentId = ?", [
      studentId,
    ]);
    if (!student) return res.status(404).json({ error: "Student not found" });

    // Get current context
    const reenrollmentState = await getReenrollmentState(student.id);
    if (!reenrollmentState.current)
      return res.status(400).json({ error: "Student has no active enrollment context" });
    if (!reenrollmentState.ready) {
      return res.status(409).json({
        error: "All current-term enrollments must have finalized grades before re-enrollment.",
      });
    }
    const current = reenrollmentState.current;

    const inferredTarget = reenrollmentState.target;

    const target = {
      academicYear: req.body?.nextAcademicYear || inferredTarget.academicYear,
      yearLevel: req.body?.nextYear || inferredTarget.yearLevel,
      semester: req.body?.nextSemester || inferredTarget.semester,
    };

    // Find or create a section for the target year/semester/program
    const programs = await all(db, "SELECT id, name FROM programs");
    const programId = resolveProgramIdForStudent(current.program, programs);
    if (!programId) return res.status(400).json({ error: "Program not found" });

    const ay = await get(db, "SELECT id FROM academicYears WHERE code = ? AND status = 'active'", [
      target.academicYear,
    ]);
    if (!ay) return res.status(400).json({ error: "Academic year not found" });

    const semesterSequence = getSemesterSequence(target.semester);
    if (!semesterSequence) {
      return res.status(400).json({ error: "Unsupported semester" });
    }
    const sem = await get(
      db,
      "SELECT id FROM semesters WHERE sequence = ? AND academicYearId = ? AND status = 'active'",
      [semesterSequence, ay.id],
    );
    if (!sem) return res.status(400).json({ error: "Semester not found" });
    const program = await get(db, "SELECT name FROM programs WHERE id = ?", [programId]);
    if (!isValidYearLevel(program?.name, target.yearLevel)) {
      return res.status(400).json({
        error: `${program?.name || "Program"} does not permit the target year level`,
      });
    }

    const plan = await getEnrollmentPlan(
      student.id,
      programId,
      target.yearLevel,
      ay.id,
      sem.id,
      target.semester,
    );
    if (plan.curriculumSubjectIds.length === 0) {
      return res.status(400).json({ error: "No curriculum found for this year/semester" });
    }
    let selectedOfferings;
    if (requestedOfferingIds) {
      if (requestedOfferingIds.length === 0) {
        return res.status(400).json({ error: "At least one subject offering must be selected" });
      }
      const selected = plan.offerings.filter((offering) =>
        requestedOfferingIds.includes(offering.id),
      );
      if (selected.length !== requestedOfferingIds.length) {
        return res.status(400).json({ error: "One or more subject offerings are invalid" });
      }
      const selectedSubjectIds = selected.map((offering) => offering.subjectId);
      if (new Set(selectedSubjectIds).size !== selectedSubjectIds.length) {
        return res.status(400).json({ error: "Select no more than one section for each subject" });
      }
      const targetSubjectIds = new Set(plan.targetEnrollments.map((row) => row.subjectId));
      const blockedSelection = selected.find(
        (offering) =>
          plan.reviewSubjectIds.includes(offering.subjectId) ||
          (plan.satisfiedSubjectIds.has(offering.subjectId) &&
            !targetSubjectIds.has(offering.subjectId)),
      );
      if (blockedSelection) {
        return res.status(409).json({
          error: "A selected subject has prior academic records and requires registrar review.",
        });
      }
      selectedOfferings = selected.filter((offering) => !targetSubjectIds.has(offering.subjectId));
    } else {
      selectedOfferings = plan.autoOfferings;
      if (selectedOfferings.length === 0) {
        return res.status(409).json({
          error: "No eligible active subject offerings are available for this term.",
        });
      }
    }

    let enrollmentsCreated = 0;
    await withTransaction(db, async () => {
      for (const offering of selectedOfferings) {
        const existing = await get(
          db,
          "SELECT id FROM enrollments WHERE studentId = ? AND subjectOfferingId = ?",
          [student.id, offering.id],
        );
        if (!existing) {
          const classification = await getOfferingCurriculumClassification(offering.id);
          await run(
            db,
            `INSERT INTO enrollments
             (id, studentId, subjectOfferingId, status, enrolledAt, classification)
             VALUES (?, ?, ?, 'enrolled', ?, ?)`,
            [crypto.randomUUID(), student.id, offering.id, Date.now(), classification],
          );
          enrollmentsCreated += 1;
        }
      }

      if (enrollmentsCreated > 0) {
        const selectedSubjectIds = new Set(selectedOfferings.map((offering) => offering.subjectId));
        const remainingEligible = plan.eligibleOfferings.some(
          (offering) => !selectedSubjectIds.has(offering.subjectId),
        );
        const isPartial =
          remainingEligible ||
          plan.reviewSubjectIds.length > 0 ||
          plan.unavailableSubjectIds.length > 0;
        await createNotificationRecord(
          student.id,
          "schedule",
          isPartial ? "Partial Re-enrollment Approved" : "Re-enrollment Approved",
          isPartial
            ? `You have been enrolled in ${enrollmentsCreated} selected offering(s) for ${target.academicYear} - ${target.semester}. Your selection is partial or some subjects require registrar review.`
            : `You have been re-enrolled for ${target.academicYear} - ${target.semester} (${target.yearLevel}).`,
          student.id,
        );
        await createActivityLog(
          req.userContext.userId,
          req.userContext.role,
          "Approved student re-enrollment",
          `${student.studentId} -> ${target.academicYear} / ${target.semester}; enrollments=${enrollmentsCreated}`,
          req.userContext.role,
        );
      }
    });

    const selectedSubjectIds = new Set(selectedOfferings.map((offering) => offering.subjectId));
    const remainingEligible = plan.eligibleOfferings.some(
      (offering) => !selectedSubjectIds.has(offering.subjectId),
    );
    const enrollmentStatus =
      remainingEligible || plan.reviewSubjectIds.length > 0 || plan.unavailableSubjectIds.length > 0
        ? "partial"
        : "complete";
    res.json({
      studentId: student.studentId,
      target,
      enrollmentsCreated,
      eligibleOfferingCount: plan.expectedSubjectIds.size,
      selectedOfferingCount: requestedOfferingIds
        ? requestedOfferingIds.length
        : selectedOfferings.length,
      enrollmentStatus,
      reviewSubjectCount: plan.reviewSubjectIds.length,
      unavailableSubjectCount: plan.unavailableSubjectIds.length,
    });
  },
);

// ---------------------------------------------------------------------
// PROGRAMS
// ---------------------------------------------------------------------
app.get("/api/programs", async (_req, res) => {
  const rows = await all(db, "SELECT name FROM programs WHERE status = 'active' ORDER BY name");
  res.json(rows.map((r) => r.name));
});

app.get("/api/programs/detailed", async (_req, res) => {
  const rows = await all(
    db,
    "SELECT id, name, description, durationYears, status, createdAt FROM programs ORDER BY name",
  );
  res.json(rows);
});

app.post(
  "/api/programs",
  requireRole("admin", "registrar"),
  validateRequiredFields(["name"]),
  async (req, res) => {
    const { name, description } = req.body;
    const existing = await get(db, "SELECT id FROM programs WHERE name = ?", [name]);
    if (existing) return res.status(400).json({ error: "Program already exists" });
    const id = crypto.randomUUID();
    const now = Date.now();
    const durationYears = getProgramDurationYears(name);
    await run(
      db,
      `INSERT INTO programs (id, name, description, durationYears, status, createdAt) VALUES (?, ?, ?, ?, ?, ?)`,
      [id, name, description || "", durationYears, "active", now],
    );
    const created = await get(
      db,
      "SELECT id, name, description, durationYears, status, createdAt FROM programs WHERE id = ?",
      [id],
    );
    res.status(201).json(created);
  },
);

app.put("/api/programs/:id", requireRole("admin", "registrar"), async (req, res) => {
  const { id } = req.params;
  const existing = await get(db, "SELECT * FROM programs WHERE id = ?", [id]);
  if (!existing) return res.status(404).json({ error: "Program not found" });
  const name = req.body.name ? String(req.body.name).trim() : existing.name;
  const description =
    req.body.description !== undefined ? String(req.body.description).trim() : existing.description;
  const durationYears = getProgramDurationYears(name);
  await run(db, "UPDATE programs SET name = ?, description = ?, durationYears = ? WHERE id = ?", [
    name,
    description,
    durationYears,
    id,
  ]);
  if (durationYears !== null) {
    await run(
      db,
      `DELETE FROM curriculum
       WHERE programId = ? AND yearLevel = '4th Year'`,
      [id],
    );
  }
  const updated = await get(
    db,
    "SELECT id, name, description, durationYears, status, createdAt FROM programs WHERE id = ?",
    [id],
  );
  res.json(updated);
});

app.delete("/api/programs/:id", requireRole("admin", "registrar"), async (req, res) => {
  const { id } = req.params;
  const existing = await get(db, "SELECT id, name, status FROM programs WHERE id = ?", [id]);
  if (!existing) return res.status(404).json({ error: "Program not found" });

  const dependencies = await get(
    db,
    `SELECT
       (SELECT COUNT(*) FROM curriculum WHERE programId = ?) AS curriculumCount,
       (SELECT COUNT(*) FROM sections WHERE programId = ?) AS sectionCount,
       (SELECT COUNT(*) FROM studentRegistrationApplications WHERE programId = ?) AS applicationCount
     `,
    [id, id, id],
  );
  const dependencyCount =
    Number(dependencies?.curriculumCount || 0) +
    Number(dependencies?.sectionCount || 0) +
    Number(dependencies?.applicationCount || 0);
  if (dependencyCount > 0) {
    return res.status(409).json({
      error: "Program cannot be deleted because it has academic dependencies.",
      dependencies: {
        curriculum: Number(dependencies.curriculumCount || 0),
        sections: Number(dependencies.sectionCount || 0),
        applications: Number(dependencies.applicationCount || 0),
      },
      action: "archive",
    });
  }

  await run(db, "DELETE FROM programs WHERE id = ?", [id]);
  res.json({ deleted: true, id });
});

app.patch("/api/programs/:id/archive", requireRole("admin", "registrar"), async (req, res) => {
  const { id } = req.params;
  const existing = await get(db, "SELECT id, name, status FROM programs WHERE id = ?", [id]);
  if (!existing) return res.status(404).json({ error: "Program not found" });
  await run(db, "UPDATE programs SET status = 'archived' WHERE id = ?", [id]);
  const archived = await get(
    db,
    "SELECT id, name, description, durationYears, status, createdAt FROM programs WHERE id = ?",
    [id],
  );
  res.json(archived);
});

// ---------------------------------------------------------------------
// USERS
// ---------------------------------------------------------------------
app.get("/api/users", requireRole("admin", "registrar"), async (req, res) => {
  const role = req.query.role ? String(req.query.role) : null;
  const currentContext = await getCurrentAcademicContext();
  const rows = await all(
    db,
    `WITH current_enrollment AS (
       SELECT
         e.studentId,
         p.name AS program,
         sec.yearLevel,
         ay.code AS academicYear,
         sem.name AS semester,
         sec.name AS section,
         ROW_NUMBER() OVER (
           PARTITION BY e.studentId
           ORDER BY e.enrolledAt DESC, o.id DESC
         ) AS rowNumber
       FROM enrollments e
       JOIN subjectOfferings o ON o.id = e.subjectOfferingId
       JOIN academicYears ay ON ay.id = o.academicYearId
       JOIN semesters sem ON sem.id = o.semesterId
       LEFT JOIN sections sec ON sec.id = o.sectionId
       LEFT JOIN programs p ON p.id = sec.programId
       WHERE e.status IN ('enrolled', 'completed')
         AND ay.id = ?
         AND sem.id = ?
     )
     SELECT
       u.id,
       f.id AS facultyId,
       u.userId,
       u.username,
       COALESCE(s.firstName, u.firstName) AS firstName,
       COALESCE(s.middleName, u.middleName) AS middleName,
       COALESCE(s.lastName, u.lastName) AS lastName,
       COALESCE(s.email, u.email) AS email,
       u.role,
       u.status,
       u.createdAt,
       u.temporaryPassword,
       s.studentId,
       CASE
         WHEN current.studentId IS NOT NULL THEN current.program
         WHEN s.status = 'approved' THEN applicationProgram.name
       END AS program,
       COALESCE(current.yearLevel,
         CASE WHEN s.status = 'approved' THEN application.yearLevel END
       ) AS yearLevel,
       COALESCE(current.semester,
         CASE WHEN s.status = 'approved' THEN applicationSemester.name END
       ) AS semester,
       COALESCE(current.academicYear,
         CASE WHEN s.status = 'approved' THEN applicationYear.code END
       ) AS academicYear,
       current.section
     FROM users u
     LEFT JOIN faculty f ON f.userId = u.id
     LEFT JOIN students s ON s.userId = u.id
     LEFT JOIN current_enrollment current
       ON current.studentId = s.id AND current.rowNumber = 1
     LEFT JOIN studentRegistrationApplications application
       ON application.studentId = s.id
       AND application.academicYearId = ?
       AND application.semesterId = ?
     LEFT JOIN programs applicationProgram ON applicationProgram.id = application.programId
     LEFT JOIN academicYears applicationYear ON applicationYear.id = application.academicYearId
     LEFT JOIN semesters applicationSemester ON applicationSemester.id = application.semesterId
     WHERE (CAST(? AS TEXT) IS NULL OR u.role = ?)
     ORDER BY LOWER(u.lastName), LOWER(u.firstName), u.id`,
    [
      currentContext?.academicYear.id ?? null,
      currentContext?.semester.id ?? null,
      currentContext?.academicYear.id ?? null,
      currentContext?.semester.id ?? null,
      role,
      role,
    ],
  );
  const sanitizedRows = rows.map(sanitizeUserRecord);
  const result =
    String(req.query.limit).toLowerCase() === "all"
      ? {
          data: sanitizedRows,
          total: sanitizedRows.length,
          page: 1,
          limit: sanitizedRows.length,
          totalPages: 1,
        }
      : paginateResults(sanitizedRows, req.query.page, req.query.limit);
  res.json(result);
});

app.post(
  "/api/users",
  requireRole("admin", "registrar"),
  validateRequiredFields(["firstName", "lastName", "role"]),
  async (req, res) => {
    const { role, firstName, lastName, email, password, program, yearLevel } = req.body;
    if (!["admin", "faculty", "registrar", "student"].includes(role)) {
      return res.status(400).json({ error: "Invalid role" });
    }
    if (role === "admin" && req.userContext.role !== "admin") {
      return res.status(403).json({ error: "Forbidden" });
    }
    const isStaff = role === "faculty" || role === "registrar";
    if (!isStaff && (!email || !String(email).trim())) {
      return res.status(400).json({ error: "Email is required for student accounts" });
    }
    const username = isStaff
      ? await generateUniqueStaffUsername(firstName, lastName)
      : await generateUniqueStudentUsername(firstName, lastName);
    const accountEmail = username;
    const existing = await get(db, "SELECT id FROM users WHERE LOWER(email) = LOWER(?)", [
      accountEmail,
    ]);
    if (existing) return res.status(400).json({ error: "Email already exists" });

    let nextId;
    if (isStaff) {
      nextId = await generateUniqueStaffId();
    } else {
      nextId = await generateUniqueStudentId();
    }
    const initialPassword = String(password || generateTemporaryPassword());

    const id = crypto.randomUUID();
    const now = Date.now();
    const passwordHash = hashPassword(initialPassword);
    await withTransaction(db, async () => {
      await run(
        db,
        `INSERT INTO users (id, userId, username, email, password, firstName, lastName, role, status, createdAt, temporaryPassword)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          id,
          nextId,
          username,
          accountEmail,
          passwordHash,
          firstName,
          lastName,
          role,
          "active",
          now,
          null,
        ],
      );
      if (role === "student") {
        await run(
          db,
          `INSERT INTO students (
            id, studentId, userId, firstName, lastName, email, password,
            educationLevel, status, submittedAt, reviewedAt, reviewNote
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            crypto.randomUUID(),
            nextId,
            id,
            firstName,
            lastName,
            String(email).trim().toLowerCase(),
            passwordHash,
            "College",
            "pending",
            now,
            null,
            "Created by admin; registration is incomplete until the student completes the registration form.",
          ],
        );
      } else if (role === "faculty") {
        await run(
          db,
          `INSERT INTO faculty (id, userId, employeeId, firstName, lastName, email, createdAt)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
          [crypto.randomUUID(), id, nextId, firstName, lastName, accountEmail, now],
        );
      }
    });

    const created = await get(
      db,
      `SELECT u.id, u.userId, u.username, u.firstName, u.middleName, u.lastName, u.email, u.role, u.status, u.createdAt, s.studentId
       FROM users u LEFT JOIN students s ON s.userId = u.id WHERE u.id = ?`,
      [id],
    );
    res.status(201).json({ ...created, temporaryPassword: initialPassword });
  },
);

app.patch("/api/users/:id/status", requireRole("admin"), async (req, res) => {
  const { id } = req.params;
  const { status } = req.body;
  const existing = await get(db, "SELECT * FROM users WHERE id = ?", [id]);
  if (!existing) return res.status(404).json({ error: "User not found" });
  await run(db, "UPDATE users SET status = ? WHERE id = ?", [status || "inactive", id]);
  const updated = await get(
    db,
    "SELECT id, userId, username, firstName, middleName, lastName, email, role, status, createdAt, temporaryPassword FROM users WHERE id = ?",
    [id],
  );
  res.json(updated);
});

app.put("/api/users/:id", requireRole("admin"), async (req, res) => {
  const { id } = req.params;
  const existing = await get(db, "SELECT * FROM users WHERE id = ?", [id]);
  if (!existing) return res.status(404).json({ error: "User not found" });
  const updates = {
    ...existing,
    firstName: req.body.firstName ?? existing.firstName,
    lastName: req.body.lastName ?? existing.lastName,
    middleName: req.body.middleName ?? existing.middleName,
    email: req.body.email ? String(req.body.email).trim().toLowerCase() : existing.email,
  };
  await run(
    db,
    `UPDATE users SET firstName = ?, lastName = ?, middleName = ?, email = ? WHERE id = ?`,
    [updates.firstName, updates.lastName, updates.middleName, updates.email, id],
  );
  const updated = await get(
    db,
    "SELECT id, userId, username, firstName, middleName, lastName, email, role, status, createdAt, temporaryPassword FROM users WHERE id = ?",
    [id],
  );
  res.json(updated);
});

app.patch("/api/users/:id/password", requireRole("admin"), async (req, res) => {
  const { id } = req.params;
  const { password } = req.body;
  if (!password) return res.status(400).json({ error: "Password is required" });
  const existing = await get(db, "SELECT * FROM users WHERE id = ?", [id]);
  if (!existing) return res.status(404).json({ error: "User not found" });
  const newPassword = hashPassword(String(password));
  await run(db, "UPDATE users SET password = ?, temporaryPassword = ? WHERE id = ?", [
    newPassword,
    newPassword,
    id,
  ]);
  const updated = await get(
    db,
    "SELECT id, userId, username, firstName, middleName, lastName, email, role, status, createdAt, temporaryPassword FROM users WHERE id = ?",
    [id],
  );
  res.json(updated);
});

app.post("/api/users/login", applyRateLimit, async (req, res) => {
  const { email, password } = req.body;
  if (!email || !password)
    return res.status(400).json({ error: "Email and password are required" });
  const user = await get(
    db,
    `SELECT u.id, f.id AS facultyId, u.userId, u.username, u.firstName, u.middleName, u.lastName, u.email,
            u.password, u.role, u.status, u.createdAt, u.temporaryPassword, s.studentId,
            s.status AS studentStatus
     FROM users u LEFT JOIN faculty f ON f.userId = u.id LEFT JOIN students s ON s.userId = u.id
     WHERE LOWER(u.email) = LOWER(?) OR LOWER(u.username) = LOWER(?)`,
    [email, email],
  );
  if (
    !user ||
    !verifyPassword(password, user.password) ||
    user.status !== "active" ||
    (user.role === "student" && user.studentStatus === "inactive")
  ) {
    return res.status(401).json({ error: "Invalid credentials" });
  }
  res.json({ ...sanitizeUserRecord(user), token: generateJwtToken(user) });
});

// ---------------------------------------------------------------------
// NOTIFICATIONS
// ---------------------------------------------------------------------
app.get(
  "/api/notifications",
  requireRole("admin", "faculty", "registrar", "student"),
  async (req, res) => {
    const userId = req.query.userId ? String(req.query.userId) : req.userContext.userId;
    if (!userId || userId !== req.userContext.userId) {
      return res.status(403).json({ error: "Forbidden" });
    }
    const rows = await all(
      db,
      "SELECT * FROM notifications WHERE userId = ? ORDER BY createdAt DESC",
      [userId],
    );
    res.json(rows);
  },
);

app.post(
  "/api/notifications",
  requireRole("admin", "faculty", "registrar", "student"),
  async (req, res) => {
    const { userId, type, title, message, relatedId } = req.body;
    if (!userId || !type || !title || !message) {
      return res.status(400).json({ error: "userId, type, title, and message are required" });
    }
    if (String(userId) !== String(req.userContext.userId)) {
      return res.status(403).json({ error: "Forbidden" });
    }
    const notification = await createNotificationRecord(userId, type, title, message, relatedId);
    res.status(201).json(notification);
  },
);

app.patch(
  "/api/notifications/:id/read",
  requireRole("admin", "faculty", "registrar", "student"),
  async (req, res) => {
    const notification = await get(db, "SELECT * FROM notifications WHERE id = ?", [req.params.id]);
    if (!notification) return res.status(404).json({ error: "Notification not found" });
    if (String(notification.userId) !== String(req.userContext.userId)) {
      return res.status(403).json({ error: "Forbidden" });
    }
    await run(db, "UPDATE notifications SET read = 1 WHERE id = ?", [req.params.id]);
    const updated = await get(db, "SELECT * FROM notifications WHERE id = ?", [req.params.id]);
    res.json(updated);
  },
);

app.delete(
  "/api/notifications",
  requireRole("admin", "faculty", "registrar", "student"),
  async (req, res) => {
    const userId = req.query.userId ? String(req.query.userId) : req.userContext.userId;
    if (!userId || userId !== req.userContext.userId) {
      return res.status(403).json({ error: "Forbidden" });
    }
    await run(db, "DELETE FROM notifications WHERE userId = ?", [userId]);
    res.status(204).end();
  },
);

// ---------------------------------------------------------------------
// ANNOUNCEMENTS
// ---------------------------------------------------------------------
app.get(
  "/api/announcements",
  optionalRole("admin", "registrar", "faculty", "student"),
  async (req, res) => {
    const role = req.userContext?.role;
    const audiences =
      role === "student"
        ? ["all", "student"]
        : role === "faculty"
          ? ["all", "faculty"]
          : role === "admin" || role === "registrar"
            ? ["all", "student", "faculty"]
            : ["all"];
    const placeholders = audiences.map(() => "?").join(", ");
    const rows = await all(
      db,
      `SELECT * FROM announcements
       WHERE audience IN (${placeholders})
         AND COALESCE(status, 'published') = 'published'
         AND archivedAt IS NULL
         AND (publishAt IS NULL OR publishAt <= ?)
       ORDER BY createdAt DESC`,
      [...audiences, Date.now()],
    );
    res.json(rows);
  },
);

app.post("/api/announcements", requireRole("admin"), async (req, res) => {
  const { title, body, category, audience, subjectId, authorName, authorRole, status, publishAt } =
    req.body;
  if (!title || !body) {
    return res.status(400).json({ error: "title and body are required" });
  }
  const supportedCategories = ["general", "academic", "event", "urgent"];
  if (!supportedCategories.includes(category)) {
    return res
      .status(400)
      .json({ error: "category must be one of: general, academic, event, urgent" });
  }
  if (!["all", "student", "faculty"].includes(audience || "all")) {
    return res.status(400).json({ error: "audience must be one of: all, student, faculty" });
  }
  const id = `a-${Date.now()}`;
  const announcement = {
    id,
    title,
    body,
    category,
    audience: audience || "all",
    subjectId: subjectId || null,
    pinned: false,
    authorName: authorName || "Admin",
    authorRole: authorRole || "admin",
    createdAt: Date.now(),
    datePosted: new Date().toISOString().split("T")[0],
    status: status === "draft" ? "draft" : "published",
    publishAt: publishAt ? Number(publishAt) : Date.now(),
  };
  await run(
    db,
    "INSERT INTO announcements (id, title, body, category, audience, subjectId, pinned, authorName, authorRole, createdAt, datePosted, status, publishAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    [
      announcement.id,
      announcement.title,
      announcement.body,
      announcement.category,
      announcement.audience,
      announcement.subjectId,
      announcement.pinned ? 1 : 0,
      announcement.authorName,
      announcement.authorRole,
      announcement.createdAt,
      announcement.datePosted,
      announcement.status,
      announcement.publishAt,
    ],
  );
  res.status(201).json(announcement);
});

app.put("/api/announcements/:id", requireRole("admin"), async (req, res) => {
  const existing = await get(db, "SELECT * FROM announcements WHERE id = ?", [req.params.id]);
  if (!existing) return res.status(404).json({ error: "Announcement not found" });
  const category = req.body.category ?? existing.category;
  const supportedCategories = ["general", "academic", "event", "urgent"];
  if (!supportedCategories.includes(category)) {
    return res
      .status(400)
      .json({ error: "category must be one of: general, academic, event, urgent" });
  }
  const audience = req.body.audience ?? existing.audience;
  if (!["all", "student", "faculty"].includes(audience)) {
    return res.status(400).json({ error: "audience must be one of: all, student, faculty" });
  }
  const title = req.body.title !== undefined ? String(req.body.title).trim() : existing.title;
  const body = req.body.body !== undefined ? String(req.body.body).trim() : existing.body;
  if (!title || !body) return res.status(400).json({ error: "title and body are required" });
  const status =
    req.body.status !== undefined
      ? ["draft", "published", "archived"].includes(String(req.body.status))
        ? String(req.body.status)
        : existing.status
      : existing.status;
  const publishAt =
    req.body.publishAt !== undefined ? Number(req.body.publishAt) : existing.publishAt;
  await run(
    db,
    "UPDATE announcements SET title = ?, body = ?, category = ?, audience = ?, status = ?, publishAt = ?, archivedAt = ? WHERE id = ?",
    [
      title,
      body,
      category,
      audience,
      status,
      publishAt,
      status === "archived" ? Date.now() : null,
      req.params.id,
    ],
  );
  const updated = await get(db, "SELECT * FROM announcements WHERE id = ?", [req.params.id]);
  res.json(updated);
});

app.delete("/api/announcements", requireRole("admin"), async (req, res) => {
  const id = req.query.id ? String(req.query.id) : null;
  if (!id) return res.status(400).json({ error: "Announcement id is required" });
  await run(db, "DELETE FROM announcements WHERE id = ?", [id]);
  res.status(204).end();
});

app.patch("/api/announcements/:id/pin", requireRole("admin"), async (req, res) => {
  const { id } = req.params;
  const existing = await get(db, "SELECT * FROM announcements WHERE id = ?", [id]);
  if (!existing) return res.status(404).json({ error: "Announcement not found" });
  const pinned = req.body.pinned ? 1 : 0;
  await run(db, "UPDATE announcements SET pinned = ? WHERE id = ?", [pinned, id]);
  const updated = await get(db, "SELECT * FROM announcements WHERE id = ?", [id]);
  res.json(updated);
});

// ---------------------------------------------------------------------
// SETTINGS
// ---------------------------------------------------------------------
app.get("/api/settings", requireRole("admin"), async (req, res) => {
  const rows = await all(db, "SELECT key, value, type FROM settings");
  const settings = {};
  for (const row of rows) {
    settings[row.key] = row.type === "boolean" ? row.value === "true" : row.value;
  }
  res.json(settings);
});

app.put("/api/settings", requireRole("admin"), async (req, res) => {
  const settings = req.body;
  if ("academicYear" in settings || "semester" in settings) {
    const academicYearCode = String(settings.academicYear || "").trim();
    const semesterName = String(settings.semester || "").trim();
    if (!academicYearCode || !semesterName) {
      return res
        .status(400)
        .json({ error: "Academic year and semester must be selected together" });
    }
    const academicYear = await get(
      db,
      "SELECT id FROM academicYears WHERE code = ? AND status = 'active'",
      [academicYearCode],
    );
    if (!academicYear) {
      return res.status(400).json({ error: "Academic year is not active or does not exist" });
    }
    const semester = await get(
      db,
      `SELECT id FROM semesters
       WHERE academicYearId = ? AND status = 'active'
         AND (name = ? OR code = ? OR code LIKE ?)`,
      [academicYear.id, semesterName, semesterName, `${semesterName}%`],
    );
    if (!semester) {
      return res
        .status(400)
        .json({ error: "Semester is not active for the selected academic year" });
    }
  }
  for (const [key, value] of Object.entries(settings)) {
    const existing = await get(db, "SELECT id FROM settings WHERE key = ?", [key]);
    const stringValue = typeof value === "boolean" ? String(value) : String(value);
    const type = typeof value === "boolean" ? "boolean" : "string";
    if (existing) {
      await run(db, "UPDATE settings SET value = ?, type = ?, updatedAt = ? WHERE key = ?", [
        stringValue,
        type,
        Date.now(),
        key,
      ]);
    } else {
      await run(
        db,
        "INSERT INTO settings (id, key, value, type, updatedAt) VALUES (?, ?, ?, ?, ?)",
        [crypto.randomUUID(), key, stringValue, type, Date.now()],
      );
    }
  }
  res.json({ success: true });
});

// ---------------------------------------------------------------------
// ACTIVITY LOGS
// ---------------------------------------------------------------------
app.get("/api/activity-logs", requireRole("admin"), async (req, res) => {
  const rows = await all(
    db,
    "SELECT id, actorId, actorName, action, details, role, createdAt FROM activityLogs ORDER BY createdAt DESC",
  );
  res.json(rows);
});

// ---------------------------------------------------------------------
// META / ACADEMIC STRUCTURE
// ---------------------------------------------------------------------
app.get("/api/meta/academic-structure", async (_req, res) => {
  const years = await all(
    db,
    "SELECT id, code, name, startDate, endDate, status FROM academicYears WHERE status = 'active' ORDER BY startDate, code",
  );
  const semesters = await all(
    db,
    `SELECT semesters.id, semesters.code, semesters.name, semesters.sequence,
            semesters.academicYearId, semesters.status
     FROM semesters
     JOIN academicYears ON academicYears.id = semesters.academicYearId
     WHERE semesters.status = 'active' AND academicYears.status = 'active'
     ORDER BY academicYears.startDate, semesters.sequence`,
  );
  const programs = await all(
    db,
    "SELECT id, name, description, durationYears, status FROM programs WHERE status = 'active' ORDER BY name",
  );
  const currentContext = await getCurrentAcademicContext();
  res.json({
    years: years.map((year) => ({
      ...year,
      name: sanitizeVisibleAcademicYearName(year.name),
    })),
    yearLevels: ["1st Year", "2nd Year", "3rd Year", "4th Year"],
    semesters,
    programs,
    currentContext: currentContext
      ? {
          academicYearId: currentContext.academicYear.id,
          academicYear: currentContext.academicYear.code,
          semesterId: currentContext.semester.id,
          semester: currentContext.semester.name,
        }
      : null,
  });
});

// ---------------------------------------------------------------------
// DASHBOARD
// ---------------------------------------------------------------------
const ELIGIBLE_STUDENT_WHERE =
  "s.status IN ('approved', 'active') AND u.role = 'student' AND u.status = 'active'";
const ANALYTICS_PROGRAM_NAMES = [
  "Diploma in Hospitality Services and Technology",
  "Diploma in Tourism and Travel Services",
  "Diploma in Multimedia Arts and Design",
  "Diploma in Industrial Education (Major in Hotel and Restaurant Services)",
  "Diploma in Industrial Education (Major in Multimedia Arts and Design)",
];
const CURRENT_TERM_ENROLLMENT_CTE = `current_enrollment AS (
  SELECT studentId, yearLevel
  FROM (
    SELECT
      e.studentId,
      sec.yearLevel,
      ROW_NUMBER() OVER (
        PARTITION BY e.studentId
        ORDER BY e.enrolledAt DESC, o.id DESC
      ) AS rowNumber
    FROM enrollments e
    JOIN subjectOfferings o ON o.id = e.subjectOfferingId
    LEFT JOIN sections sec ON sec.id = o.sectionId
    WHERE e.status IN ('enrolled', 'completed')
      AND o.academicYearId = ?
      AND o.semesterId = ?
  )
  WHERE rowNumber = 1
)`;

async function getCoreDashboardCounts(currentContext) {
  const context = currentContext || (await getCurrentAcademicContext());
  const counts = await get(
    db,
    `SELECT
       (SELECT COUNT(DISTINCT e.studentId)
        FROM enrollments e
        JOIN subjectOfferings o ON o.id = e.subjectOfferingId
        JOIN academicYears ay ON ay.id = o.academicYearId
        JOIN semesters sem ON sem.id = o.semesterId
        WHERE e.status IN ('enrolled', 'completed')
          AND ay.id = ?) AS totalStudents,
       (SELECT COUNT(DISTINCT u.id)
        FROM users u
        WHERE u.role = 'faculty' AND u.status = 'active') AS activeFaculty,
       (SELECT COUNT(DISTINCT u.id)
        FROM users u
        WHERE u.role = 'registrar' AND u.status = 'active') AS activeRegistrars,
       (SELECT COUNT(DISTINCT o.id)
        FROM subjectOfferings o
        JOIN academicYears ay ON ay.id = o.academicYearId
        WHERE o.status = 'active' AND ay.id = ?) AS activeOfferings`,
    [context?.academicYear.id, context?.academicYear.id],
  );

  return {
    totalStudents: Number(counts?.totalStudents || 0),
    activeFaculty: Number(counts?.activeFaculty || 0),
    activeRegistrars: Number(counts?.activeRegistrars || 0),
    activeOfferings: Number(counts?.activeOfferings || 0),
  };
}

async function getStudentsByProgram(currentContext) {
  return all(
    db,
    `WITH ranked_enrollment AS (
       SELECT e.studentId, sec.programId,
              ROW_NUMBER() OVER (
                PARTITION BY ay.code, e.studentId
                ORDER BY sem.sequence DESC, e.enrolledAt DESC, e.id DESC
              ) AS rankNumber
       FROM enrollments e
       JOIN subjectOfferings o ON o.id = e.subjectOfferingId
       JOIN academicYears ay ON ay.id = o.academicYearId
       JOIN semesters sem ON sem.id = o.semesterId
       JOIN sections sec ON sec.id = o.sectionId
       WHERE e.status IN ('enrolled', 'completed')
         AND ay.id = ?
     ),
     canonical_enrollment AS (
       SELECT studentId, programId
       FROM ranked_enrollment
       WHERE rankNumber = 1
     )
     SELECT p.name AS program, COUNT(DISTINCT canonical.studentId) AS count
     FROM programs p
     LEFT JOIN canonical_enrollment canonical ON canonical.programId = p.id
     WHERE p.status = 'active'
     GROUP BY p.id, p.name
     ORDER BY p.name`,
    [currentContext.academicYear.id],
  );
}

async function getStudentsByYearLevel(currentContext) {
  return all(
    db,
    `WITH ranked_enrollment AS (
       SELECT e.studentId, sec.yearLevel,
              ROW_NUMBER() OVER (
                PARTITION BY ay.code, e.studentId
                ORDER BY sem.sequence DESC, e.enrolledAt DESC, e.id DESC
              ) AS rankNumber
       FROM enrollments e
       JOIN subjectOfferings o ON o.id = e.subjectOfferingId
       JOIN academicYears ay ON ay.id = o.academicYearId
       JOIN semesters sem ON sem.id = o.semesterId
       JOIN sections sec ON sec.id = o.sectionId
       WHERE e.status IN ('enrolled', 'completed')
         AND ay.id = ?
     ),
     canonical_enrollment AS (
       SELECT studentId, yearLevel
       FROM ranked_enrollment
       WHERE rankNumber = 1
     ),
     year_level_groups(yearLevel, sortOrder) AS (
       VALUES ('1st Year', 1), ('2nd Year', 2), ('3rd Year', 3),
              ('4th Year', 4), ('Unassigned', 5)
     )
     SELECT groups.yearLevel, COUNT(DISTINCT canonical.studentId) AS count
     FROM year_level_groups groups
     LEFT JOIN canonical_enrollment canonical ON canonical.yearLevel = groups.yearLevel
     GROUP BY groups.yearLevel, groups.sortOrder
     ORDER BY groups.sortOrder`,
    [currentContext.academicYear.id],
  );
}

async function getApprovedStudentsNotEnrolledByYearLevel(currentContext) {
  return all(
    db,
    `WITH eligible_students AS (
       SELECT DISTINCT s.id, s.status
       FROM students s
       JOIN users u ON u.id = s.userId
       WHERE ${ELIGIBLE_STUDENT_WHERE}
     ),
     ${CURRENT_TERM_ENROLLMENT_CTE},
     approved_not_enrolled AS (
       SELECT
         es.id,
         CASE WHEN application.yearLevel IN ('1st Year', '2nd Year', '3rd Year', '4th Year')
           THEN application.yearLevel ELSE 'Unassigned' END AS yearLevel
       FROM eligible_students es
       LEFT JOIN current_enrollment enrollment ON enrollment.studentId = es.id
       LEFT JOIN studentRegistrationApplications application
         ON application.studentId = es.id
         AND application.academicYearId = ?
         AND application.semesterId = ?
       WHERE es.status = 'approved' AND enrollment.studentId IS NULL
     ),
     year_level_groups(yearLevel, sortOrder) AS (
       VALUES ('1st Year', 1), ('2nd Year', 2), ('3rd Year', 3),
              ('4th Year', 4), ('Unassigned', 5)
     )
     SELECT groups.yearLevel, COUNT(DISTINCT student.id) AS count
     FROM year_level_groups groups
     LEFT JOIN approved_not_enrolled student ON student.yearLevel = groups.yearLevel
     GROUP BY groups.yearLevel, groups.sortOrder
     ORDER BY groups.sortOrder`,
    [
      currentContext.academicYear.id,
      currentContext.semester.id,
      currentContext.academicYear.id,
      currentContext.semester.id,
    ],
  );
}

async function getStudentEnrollmentSummary(currentContext) {
  const counts = await get(
    db,
    `WITH eligible_students AS (
       SELECT DISTINCT s.id, s.status
       FROM students s
       JOIN users u ON u.id = s.userId
       WHERE ${ELIGIBLE_STUDENT_WHERE}
     ),
     ${CURRENT_TERM_ENROLLMENT_CTE}
     SELECT
       COUNT(DISTINCT CASE WHEN enrollment.studentId IS NOT NULL THEN es.id END) AS enrolled,
       COUNT(DISTINCT CASE
         WHEN es.status = 'approved' AND enrollment.studentId IS NULL THEN es.id
       END) AS approvedNotEnrolled,
       COUNT(DISTINCT CASE
         WHEN es.status = 'active' AND enrollment.studentId IS NULL THEN es.id
       END) AS activeNotEnrolled,
       (SELECT COUNT(DISTINCT s.id)
        FROM students s
        JOIN users u ON u.id = s.userId
        WHERE s.status = 'pending' AND u.role = 'student') AS pendingRegistrations
     FROM eligible_students es
     LEFT JOIN current_enrollment enrollment ON enrollment.studentId = es.id`,
    [currentContext.academicYear.id, currentContext.semester.id],
  );
  return Object.fromEntries(
    Object.entries(counts || {}).map(([key, value]) => [key, Number(value || 0)]),
  );
}

app.get(
  "/api/registrar/academic-performance",
  requireRole("admin", "registrar"),
  async (req, res) => {
    let academicYearId = req.query.academicYearId ? String(req.query.academicYearId) : null;
    let semesterId = req.query.semesterId ? String(req.query.semesterId) : null;
    const programId = req.query.programId ? String(req.query.programId) : null;
    const yearLevel = req.query.yearLevel ? String(req.query.yearLevel) : null;
    const subjectId = req.query.subjectId ? String(req.query.subjectId) : null;
    const studentId = req.query.studentId ? String(req.query.studentId) : null;
    const gradeStatus = req.query.status ? String(req.query.status).toLowerCase() : null;
    const search = req.query.search ? String(req.query.search).trim().toLowerCase() : "";
    const includeAllPeriods = req.query.academicYearId === "all" || req.query.semesterId === "all";
    if (academicYearId === "all") academicYearId = null;
    if (semesterId === "all") semesterId = null;
    if (!includeAllPeriods && !academicYearId && !semesterId) {
      const currentContext = await getCurrentAcademicContext();
      if (currentContext) {
        academicYearId = currentContext.academicYear.id;
        semesterId = currentContext.semester.id;
      }
    }

    const validateId = async (table, id, label) => {
      if (!id) return null;
      const row = await get(db, `SELECT id FROM ${table} WHERE id = ?`, [id]);
      if (!row) {
        throw { status: 400, message: `Invalid ${label} ID` };
      }
    };
    try {
      await validateId("academicYears", academicYearId, "academic year");
      await validateId("semesters", semesterId, "semester");
      await validateId("programs", programId, "program");
      await validateId("subjects", subjectId, "subject");
      if (studentId) {
        const student = await get(
          db,
          "SELECT id FROM students WHERE id = ? OR studentId = ? LIMIT 1",
          [studentId, studentId],
        );
        if (!student) return res.status(404).json({ error: "Student not found" });
      }
    } catch (error) {
      if (error?.status === 400) return res.status(400).json({ error: error.message });
      throw error;
    }

    const params = [];
    const filters = ["1 = 1"];
    if (academicYearId) {
      filters.push("ay.id = ?");
      params.push(academicYearId);
    }
    if (semesterId) {
      filters.push("sem.id = ?");
      params.push(semesterId);
    }
    if (programId) {
      filters.push("p.id = ?");
      params.push(programId);
    }
    if (yearLevel) {
      filters.push("sec.yearLevel = ?");
      params.push(yearLevel);
    }
    if (subjectId) {
      filters.push("sub.id = ?");
      params.push(subjectId);
    }
    if (studentId) {
      filters.push("(s.id = ? OR s.studentId = ?)");
      params.push(studentId, studentId);
    }
    if (search) {
      filters.push(
        "(LOWER(s.studentId) LIKE ? OR LOWER(s.firstName) LIKE ? OR LOWER(s.lastName) LIKE ? OR LOWER(sub.code) LIKE ? OR LOWER(sub.title) LIKE ?)",
      );
      const term = `%${search}%`;
      params.push(term, term, term, term, term);
    }

    const records = await all(
      db,
      `SELECT e.id AS enrollmentId, s.id AS studentUuid, s.studentId, s.firstName, s.lastName,
              p.id AS programId, p.name AS program, sec.yearLevel,
              ay.id AS academicYearId, ay.code AS academicYear, sem.id AS semesterId, sem.name AS semester,
              sub.id AS subjectId, sub.code AS subjectCode, sub.title AS subjectName, sub.units,
              u.firstName || ' ' || u.lastName AS facultyName,
              g.id AS gradeId, g.grade, g.remarks, g.status AS gradeStatus, g.period,
              g.submittedAt,
              (SELECT pg.grade FROM grades pg
               WHERE pg.studentId = e.studentId AND pg.subjectOfferingId = e.subjectOfferingId
                 AND pg.period = 'prelim' AND pg.type = 'overall' LIMIT 1) AS prelimGrade,
              (SELECT mg.grade FROM grades mg
               WHERE mg.studentId = e.studentId AND mg.subjectOfferingId = e.subjectOfferingId
                 AND mg.period = 'midterm' AND mg.type = 'overall' LIMIT 1) AS midtermGrade,
              (SELECT fg.grade FROM grades fg
               WHERE fg.studentId = e.studentId AND fg.subjectOfferingId = e.subjectOfferingId
                 AND fg.period = 'final' AND fg.type = 'overall' LIMIT 1) AS finalGrade
       FROM enrollments e
       JOIN students s ON s.id = e.studentId
       JOIN subjectOfferings o ON o.id = e.subjectOfferingId
       JOIN subjects sub ON sub.id = o.subjectId
       JOIN academicYears ay ON ay.id = o.academicYearId
       JOIN semesters sem ON sem.id = o.semesterId
       JOIN sections sec ON sec.id = o.sectionId
       JOIN programs p ON p.id = sec.programId
       LEFT JOIN faculty f ON f.id = o.facultyId
       LEFT JOIN users u ON u.id = f.userId
       LEFT JOIN grades g ON g.studentId = e.studentId
         AND g.subjectOfferingId = e.subjectOfferingId
         AND g.type = 'overall'
         AND g.period = 'overall'
       WHERE e.status IN ('enrolled', 'completed')
         AND ${filters.join(" AND ")}
       ORDER BY ay.code DESC, sem.sequence, s.lastName, s.firstName, sub.code`,
      params,
    );

    const normalized = records.map((record) => {
      const numeric =
        record.grade === null || record.grade === undefined ? null : Number(record.grade);
      const prelimGrade = record.prelimGrade == null ? null : Number(record.prelimGrade);
      const midtermGrade = record.midtermGrade == null ? null : Number(record.midtermGrade);
      const finalGrade = record.finalGrade == null ? null : Number(record.finalGrade);
      let status = "no_grade";
      if (numeric !== null && Number.isFinite(numeric)) {
        if (record.gradeStatus === "finalized") status = numeric >= 75 ? "passed" : "failed";
        else if (record.gradeStatus === "draft") status = "incomplete";
        else status = "pending";
      } else if (record.gradeStatus === "draft") {
        status = "incomplete";
      } else if (record.gradeStatus === "submitted") {
        status = "pending";
      }
      return {
        ...record,
        grade: numeric,
        prelimGrade,
        midtermGrade,
        finalGrade,
        gradeStatus: record.gradeStatus,
        status,
        remark:
          status === "passed"
            ? "Passed"
            : status === "failed"
              ? "Failed"
              : status === "incomplete"
                ? "Incomplete"
                : status === "pending"
                  ? "Pending"
                  : "No Grade Recorded",
      };
    });
    const filtered = gradeStatus
      ? normalized.filter((record) => record.status === gradeStatus)
      : normalized;
    const failingRecords = normalized.filter((record) => record.status === "failed");
    const summary = {
      failingStudents: new Set(failingRecords.map((record) => record.studentUuid)).size,
      failingSubjectRecords: failingRecords.length,
      incompleteStudents: new Set(
        normalized
          .filter((record) => record.status === "incomplete")
          .map((record) => record.studentUuid),
      ).size,
      pendingStudents: new Set(
        normalized
          .filter((record) => record.status === "pending")
          .map((record) => record.studentUuid),
      ).size,
      noGradeStudents: new Set(
        normalized
          .filter((record) => record.status === "no_grade")
          .map((record) => record.studentUuid),
      ).size,
    };

    res.json({ summary, records: filtered });
  },
);

app.get("/api/dashboard/registrar", requireRole("admin", "registrar"), async (req, res) => {
  const pendingApplications = await get(
    db,
    `SELECT COUNT(*) AS cnt
     FROM studentRegistrationApplications application
     JOIN students student ON student.id = application.studentId
     WHERE LOWER(student.status) = 'pending'`,
  );
  const approvedStudents = await get(
    db,
    "SELECT COUNT(*) as cnt FROM students WHERE status = 'approved'",
  );
  const coreCounts = await getCoreDashboardCounts();
  const assignedFaculty = await get(db, "SELECT COUNT(*) as cnt FROM faculty");
  const programsOffered = await get(
    db,
    "SELECT COUNT(*) as cnt FROM programs WHERE status = 'active'",
  );
  const eligibleReenrollment = await get(
    db,
    "SELECT COUNT(*) as cnt FROM students WHERE status = 'approved' AND EXISTS (SELECT 1 FROM enrollments e WHERE e.studentId = students.id AND e.status = 'enrolled')",
  );
  const dashboardAcademicContext = await getCurrentAcademicContext();
  const academicPerformance = await all(
    db,
    `SELECT s.id AS studentUuid, g.grade, g.status AS gradeStatus
     FROM enrollments e
     JOIN students s ON s.id = e.studentId
     JOIN subjectOfferings o ON o.id = e.subjectOfferingId
     LEFT JOIN grades g ON g.studentId = e.studentId
       AND g.subjectOfferingId = e.subjectOfferingId
       AND g.type = 'overall'
       AND g.period = 'overall'
     WHERE e.status IN ('enrolled', 'completed')
       AND o.academicYearId = ?
       AND o.semesterId = ?`,
    [dashboardAcademicContext?.academicYear?.id, dashboardAcademicContext?.semester?.id],
  );
  const failingRecords = academicPerformance.filter(
    (record) =>
      record.gradeStatus === "finalized" && record.grade !== null && Number(record.grade) < 75,
  );
  const failingStudents = new Set(failingRecords.map((record) => record.studentUuid)).size;
  const failingSubjectRecords = failingRecords.length;
  const incompleteStudents = new Set(
    academicPerformance
      .filter((record) => record.gradeStatus === "draft")
      .map((record) => record.studentUuid),
  ).size;
  const pendingStudents = new Set(
    academicPerformance
      .filter((record) => record.gradeStatus === "submitted")
      .map((record) => record.studentUuid),
  ).size;
  const noGradeStudents = new Set(
    academicPerformance
      .filter((record) => record.gradeStatus == null)
      .map((record) => record.studentUuid),
  ).size;

  const activityRows = await all(
    db,
    `SELECT log.action, log.details, log.createdAt, log.actorName,
            actor.firstName AS actorFirstName, actor.lastName AS actorLastName
     FROM activityLogs log
     LEFT JOIN users actor ON actor.id = log.actorId
     ORDER BY log.createdAt DESC, log.id DESC
     LIMIT 10`,
  );
  const recentActivities = await Promise.all(
    activityRows.map(async (activity) => {
      const description = async () => {
        const enrollmentMatch = String(activity.details || "").match(
          /^(.+?)\s*->\s*(\d+)\s+records$/i,
        );
        if (activity.action === "Created enrollments" && enrollmentMatch) {
          const student = await get(
            db,
            "SELECT id, studentId, firstName, lastName FROM students WHERE studentId = ? OR id = ? LIMIT 1",
            [enrollmentMatch[1].trim(), enrollmentMatch[1].trim()],
          );
          if (student) {
            return `${student.firstName} ${student.lastName} (${student.studentId}) was enrolled in ${enrollmentMatch[2]} subject offering${enrollmentMatch[2] === "1" ? "" : "s"}.`;
          }
        }

        const recordMatch = String(activity.details || "").match(
          /^([^/]+?)\s*\/\s*([^/=]+?)(?:\s*\/\s*([^=]+?))?\s*(?:=\s*(.+)|->\s*(.+))?$/,
        );
        if (recordMatch && /grade|attendance/i.test(activity.action)) {
          const studentKey = recordMatch[1].trim();
          const offeringKey = recordMatch[2].trim();
          const [student, offering] = await Promise.all([
            get(
              db,
              "SELECT id, studentId, firstName, lastName FROM students WHERE studentId = ? OR id = ? LIMIT 1",
              [studentKey, studentKey],
            ),
            get(
              db,
              `SELECT subject.code AS subjectCode
               FROM subjectOfferings offering
               JOIN subjects subject ON subject.id = offering.subjectId
               WHERE offering.id = ?`,
              [offeringKey],
            ),
          ]);
          if (student && offering) {
            const attendanceStatus = String(recordMatch[5] || "").trim();
            if (/attendance/i.test(activity.action) && attendanceStatus) {
              const status = attendanceStatus.charAt(0).toUpperCase() + attendanceStatus.slice(1);
              return `${student.firstName} ${student.lastName} (${student.studentId}) was marked ${status} for ${offering.subjectCode}.`;
            }
            return `A grade was recorded for ${student.firstName} ${student.lastName} (${student.studentId}) in ${offering.subjectCode}.`;
          }
        }

        const registrationMatch = String(activity.details || "").match(
          /^(.+?)\s*->\s*(approve|reject)$/i,
        );
        if (registrationMatch && /student registration/i.test(activity.action)) {
          const student = await get(
            db,
            "SELECT studentId, firstName, lastName FROM students WHERE studentId = ? OR id = ? LIMIT 1",
            [registrationMatch[1].trim(), registrationMatch[1].trim()],
          );
          if (student) {
            const result =
              registrationMatch[2].toLowerCase() === "approve" ? "approved" : "rejected";
            return `${student.firstName} ${student.lastName} (${student.studentId}) had their registration ${result}.`;
          }
        }

        const descriptions = {
          "Created student registration": "A student registration was submitted.",
          "Approved student registration": "A student registration was approved.",
          "Rejected student registration": "A student registration was rejected.",
          "Updated student": "Student information was updated.",
          "Created grade": "A grade record was created.",
          "Updated grade": "A grade record was updated.",
          "Deleted grade": "A grade record was deleted.",
          "Created attendance": "An attendance record was created.",
          "Updated attendance": "An attendance record was updated.",
          "Bulk modified attendance": "Attendance records were updated.",
          "Finalized student grades": "Student grades were finalized.",
          "Failed student login": "A failed student sign-in was recorded.",
          "Successful student login": "A student signed in.",
          "Created curriculum entry": "A curriculum subject was added.",
          "Deleted curriculum entry": "A curriculum subject was removed.",
        };
        return descriptions[activity.action] || `${activity.action} was recorded.`;
      };
      const date = new Date(activity.createdAt);
      return {
        type: activity.action,
        message: await description(),
        actor:
          [activity.actorFirstName, activity.actorLastName].filter(Boolean).join(" ") || undefined,
        date: Number.isNaN(date.getTime()) ? null : date.toISOString(),
      };
    }),
  );

  res.json({
    pendingApplications: pendingApplications?.cnt || 0,
    approvedStudents: approvedStudents?.cnt || 0,
    pendingEnrollments: 0,
    activeStudents: coreCounts.totalStudents,
    totalSubjects: coreCounts.activeOfferings,
    assignedFaculty: assignedFaculty?.cnt || 0,
    programsOffered: programsOffered?.cnt || 0,
    eligibleReenrollment: eligibleReenrollment?.cnt || 0,
    failingStudents,
    failingSubjectRecords,
    incompleteStudents,
    pendingStudents,
    noGradeStudents,
    recentActivities,
  });
});

app.get("/api/dashboard/admin", requireJwtRole("admin"), async (_req, res) => {
  const coreCounts = await getCoreDashboardCounts();
  const pendingApplications = await get(
    db,
    `SELECT COUNT(*) AS cnt
     FROM studentRegistrationApplications application
     JOIN students student ON student.id = application.studentId
     WHERE LOWER(student.status) = 'pending'`,
  );

  res.json({
    totalStudents: coreCounts.totalStudents,
    activeFaculty: coreCounts.activeFaculty,
    activeOfferings: coreCounts.activeOfferings,
    pendingApplications: Number(pendingApplications?.cnt || 0),
  });
});

app.get("/api/dashboard/analytics", requireJwtRole("admin"), async (_req, res) => {
  const currentContext = await getCurrentAcademicContext();
  if (!currentContext) {
    throw new Error("Current academic year and semester settings are not configured.");
  }
  const [
    coreCounts,
    studentsByProgram,
    studentsByYearLevel,
    approvedNotEnrolledByYearLevel,
    studentEnrollmentSummary,
  ] = await Promise.all([
    getCoreDashboardCounts(),
    getStudentsByProgram(currentContext),
    getStudentsByYearLevel(currentContext),
    getApprovedStudentsNotEnrolledByYearLevel(currentContext),
    getStudentEnrollmentSummary(currentContext),
  ]);

  res.json({
    totalStudents: coreCounts.totalStudents,
    activeFaculty: coreCounts.activeFaculty,
    registrars: coreCounts.activeRegistrars,
    subjectOfferings: coreCounts.activeOfferings,
    studentsByProgram: studentsByProgram.map((row) => ({
      program: row.program,
      count: Number(row.count || 0),
    })),
    studentsByYearLevel: studentsByYearLevel.map((row) => ({
      yearLevel: row.yearLevel,
      count: Number(row.count || 0),
    })),
    approvedNotEnrolledByYearLevel: approvedNotEnrolledByYearLevel.map((row) => ({
      yearLevel: row.yearLevel,
      count: Number(row.count || 0),
    })),
    studentEnrollmentSummary,
    academicYear: currentContext.academicYear.code,
    semester: currentContext.semester.name,
  });
});

app.get("/api/analytics", requireJwtRole("admin", "registrar"), async (req, res) => {
  try {
    res.json(await buildAnalytics(db, req.query));
  } catch (error) {
    if (error instanceof AnalyticsFilterError) {
      return res.status(400).json({ error: error.message });
    }
    console.error("Could not build analytics response.", error);
    return res.status(500).json({ error: "Unable to load analytics." });
  }
});

// ---------------------------------------------------------------------
// REPORTS
// ---------------------------------------------------------------------
app.get("/api/reports/enrollment", requireJwtRole("admin", "registrar"), async (req, res) => {
  const readFilter = (key) => {
    const value = req.query[key];
    if (value === undefined) return { value: undefined, valid: true };
    if (typeof value !== "string" || !value.trim()) return { value: undefined, valid: false };
    return { value: value.trim(), valid: true };
  };
  const academicYearFilter = readFilter("academicYearId");
  const semesterFilter = readFilter("semesterId");
  const programFilter = readFilter("programId");
  const statusFilter = readFilter("status");
  if (
    !academicYearFilter.valid ||
    !semesterFilter.valid ||
    !programFilter.valid ||
    !statusFilter.valid
  ) {
    return res.status(400).json({ error: "Report filters must be single, non-empty values." });
  }

  const validStatuses = ["enrolled", "dropped", "completed"];
  const status = statusFilter.value ?? "enrolled";
  if (status !== "all" && !validStatuses.includes(status)) {
    return res.status(400).json({ error: "Invalid enrollment status filter." });
  }

  let academicYear;
  let semester;
  const hasAcademicFilters =
    academicYearFilter.value !== undefined || semesterFilter.value !== undefined;
  if (!hasAcademicFilters) {
    const currentContext = await getCurrentAcademicContext();
    if (!currentContext) {
      return res.status(400).json({
        error: "Select an academic year and semester; no current academic context is configured.",
      });
    }
    academicYear = currentContext.academicYear;
    semester = currentContext.semester;
  } else {
    if (academicYearFilter.value && academicYearFilter.value !== "all") {
      academicYear = await get(db, "SELECT id, code FROM academicYears WHERE id = ?", [
        academicYearFilter.value,
      ]);
      if (!academicYear) return res.status(400).json({ error: "Academic year not found." });
    }

    if (semesterFilter.value && semesterFilter.value !== "all") {
      semester = await get(db, "SELECT id, name, academicYearId FROM semesters WHERE id = ?", [
        semesterFilter.value,
      ]);
      if (!semester) return res.status(400).json({ error: "Semester not found." });
      if (academicYear && semester.academicYearId !== academicYear.id) {
        return res.status(400).json({
          error: "The selected semester does not belong to the selected academic year.",
        });
      }
    }
  }

  let program;
  if (programFilter.value && programFilter.value !== "all") {
    program = await get(db, "SELECT id, name FROM programs WHERE id = ? AND status = 'active'", [
      programFilter.value,
    ]);
    if (!program) return res.status(400).json({ error: "Program not found." });
  }

  const conditions = [status === "all" ? "e.status IN ('enrolled', 'completed')" : "e.status = ?"];
  const params = [];
  if (status !== "all") params.push(status);
  if (academicYear) {
    conditions.push("o.academicYearId = ?");
    params.push(academicYear.id);
  }
  if (semester) {
    conditions.push("o.semesterId = ?");
    params.push(semester.id);
  }
  if (program) {
    conditions.push("sec.programId = ?");
    params.push(program.id);
  }

  const filteredEnrollmentFrom = `FROM enrollments e
    JOIN subjectOfferings o ON o.id = e.subjectOfferingId
    JOIN academicYears ay ON ay.id = o.academicYearId
    JOIN semesters sem ON sem.id = o.semesterId
    LEFT JOIN sections sec ON sec.id = o.sectionId
    LEFT JOIN programs p ON p.id = sec.programId
    WHERE ${conditions.join(" AND ")}`;
  const [totals, byProgram, byYear, bySemester] = await Promise.all([
    get(
      db,
      `SELECT COUNT(DISTINCT e.studentId) AS totalEnrolled,
              COUNT(DISTINCT e.id) AS subjectEnrollments
       ${filteredEnrollmentFrom}`,
      params,
    ),
    all(
      db,
      `WITH ranked_enrollment AS (
         SELECT e.studentId, sec.programId,
                ROW_NUMBER() OVER (
                  PARTITION BY ay.code, e.studentId
                  ORDER BY sem.sequence DESC, e.enrolledAt DESC, e.id DESC
                ) AS rankNumber
         ${filteredEnrollmentFrom}
       ),
       canonical_enrollment AS (
         SELECT studentId, programId
         FROM ranked_enrollment
         WHERE rankNumber = 1
       )
       SELECT p.name AS label, COUNT(DISTINCT canonical.studentId) AS count
       FROM programs p
       LEFT JOIN canonical_enrollment canonical ON canonical.programId = p.id
       WHERE p.status = 'active'${program ? " AND p.id = ?" : ""}
       GROUP BY p.id, p.name
       ORDER BY p.name`,
      program ? [...params, program.id] : params,
    ),
    all(
      db,
      `WITH ranked_enrollment AS (
         SELECT e.studentId, sec.yearLevel,
                ROW_NUMBER() OVER (
                  PARTITION BY ay.code, e.studentId
                  ORDER BY sem.sequence DESC, e.enrolledAt DESC, e.id DESC
                ) AS rankNumber
         ${filteredEnrollmentFrom}
       ),
       canonical_enrollment AS (
         SELECT studentId, yearLevel
         FROM ranked_enrollment
         WHERE rankNumber = 1
       )
       SELECT COALESCE(yearLevel, 'Unknown') AS label,
              COUNT(DISTINCT studentId) AS count
       FROM canonical_enrollment
       GROUP BY yearLevel
       ORDER BY label`,
      params,
    ),
    all(
      db,
      `SELECT ay.code || ' / ' || sem.name AS label,
              COUNT(DISTINCT e.studentId) AS count
       ${filteredEnrollmentFrom}
       GROUP BY ay.code, sem.name
       ORDER BY ay.code, sem.name`,
      params,
    ),
  ]);
  const countMap = (rows) =>
    Object.fromEntries(rows.map(({ label, count }) => [label, Number(count || 0)]));

  res.json({
    totalEnrolled: Number(totals?.totalEnrolled || 0),
    subjectEnrollments: Number(totals?.subjectEnrollments || 0),
    byProgram: countMap(byProgram),
    byYear: countMap(byYear),
    bySemester: countMap(bySemester),
    filters: {
      academicYearId: academicYear?.id ?? "all",
      academicYear: academicYear?.code ?? "All academic years",
      semesterId: semester?.id ?? "all",
      semester: semester?.name ?? "All semesters",
      programId: program?.id ?? "all",
      program: program?.name ?? "All programs",
      status,
    },
  });
});

app.get("/api/reports/faculty-load", requireJwtRole("admin", "registrar"), async (req, res) => {
  const readFilter = (key) => {
    const value = req.query[key];
    if (value === undefined) return { value: undefined, valid: true };
    if (typeof value !== "string" || !value.trim()) return { value: undefined, valid: false };
    return { value: value.trim(), valid: true };
  };
  const academicYearFilter = readFilter("academicYearId");
  const semesterFilter = readFilter("semesterId");
  if (!academicYearFilter.valid || !semesterFilter.valid) {
    return res.status(400).json({ error: "Report filters must be single, non-empty values." });
  }

  let academicYear;
  let semester;
  if (academicYearFilter.value === undefined && semesterFilter.value === undefined) {
    const currentContext = await getCurrentAcademicContext();
    if (!currentContext) {
      return res.status(400).json({
        error: "Select an academic year and semester; no current academic context is configured.",
      });
    }
    academicYear = currentContext.academicYear;
    semester = currentContext.semester;
  } else {
    if (academicYearFilter.value && academicYearFilter.value !== "all") {
      academicYear = await get(db, "SELECT id, code FROM academicYears WHERE id = ?", [
        academicYearFilter.value,
      ]);
      if (!academicYear) return res.status(400).json({ error: "Academic year not found." });
    }
    if (semesterFilter.value && semesterFilter.value !== "all") {
      semester = await get(db, "SELECT id, name, academicYearId FROM semesters WHERE id = ?", [
        semesterFilter.value,
      ]);
      if (!semester) return res.status(400).json({ error: "Semester not found." });
      if (academicYear && semester.academicYearId !== academicYear.id) {
        return res.status(400).json({
          error: "The selected semester does not belong to the selected academic year.",
        });
      }
    }
  }

  const offeringConditions = ["o.status = 'active'"];
  const offeringParams = [];
  if (academicYear) {
    offeringConditions.push("o.academicYearId = ?");
    offeringParams.push(academicYear.id);
  }
  if (semester) {
    offeringConditions.push("o.semesterId = ?");
    offeringParams.push(semester.id);
  }
  const report = await all(
    db,
    `SELECT f.userId AS facultyId,
            f.firstName || ' ' || f.lastName AS name,
            COUNT(DISTINCT o.id) AS subjectCount,
            COALESCE(SUM(CASE WHEN o.id IS NOT NULL THEN s.units ELSE 0 END), 0) AS totalUnits
     FROM faculty f
     JOIN users u ON u.id = f.userId AND u.status = 'active'
     LEFT JOIN subjectOfferings o
       ON o.facultyId = f.id AND ${offeringConditions.join(" AND ")}
     LEFT JOIN subjects s ON s.id = o.subjectId
     WHERE f.status = 'active'
     GROUP BY f.id, f.userId, f.firstName, f.lastName
     ORDER BY f.lastName, f.firstName`,
    offeringParams,
  );
  res.json(
    report.map((row) => ({
      ...row,
      subjectCount: Number(row.subjectCount || 0),
      totalUnits: Number(row.totalUnits || 0),
    })),
  );
});

app.get("/api/reports/students", requireJwtRole("admin", "registrar"), async (_req, res) => {
  const rows = await all(
    db,
    `WITH latest_enrollment_context AS (
       SELECT
         e.studentId,
         p.name AS program,
         sec.yearLevel,
         sem.name AS semester,
         ROW_NUMBER() OVER (
           PARTITION BY e.studentId
           ORDER BY ay.code DESC, sem.sequence DESC, e.enrolledAt DESC, o.id DESC
         ) AS rowNumber
       FROM enrollments e
       JOIN subjectOfferings o ON o.id = e.subjectOfferingId
       JOIN academicYears ay ON ay.id = o.academicYearId
       JOIN semesters sem ON sem.id = o.semesterId
       LEFT JOIN sections sec ON sec.id = o.sectionId
       LEFT JOIN programs p ON p.id = sec.programId
       WHERE e.status = 'enrolled'
     )
     SELECT
       s.studentId,
       s.firstName,
       s.lastName,
       COALESCE(current.program, applicationProgram.name) AS program,
       COALESCE(current.yearLevel, application.yearLevel) AS yearLevel,
       COALESCE(current.semester, applicationSemester.name) AS semester
     FROM students s
     JOIN users u ON u.id = s.userId
     LEFT JOIN latest_enrollment_context current
       ON current.studentId = s.id AND current.rowNumber = 1
     LEFT JOIN studentRegistrationApplications application ON application.studentId = s.id
     LEFT JOIN programs applicationProgram ON applicationProgram.id = application.programId
     LEFT JOIN semesters applicationSemester ON applicationSemester.id = application.semesterId
     WHERE ${ELIGIBLE_STUDENT_WHERE}
     ORDER BY s.lastName, s.firstName`,
  );
  res.json(rows);
});

app.get("/api/reports/curriculum", requireJwtRole("admin", "registrar"), async (_req, res) => {
  const rows = await all(
    db,
    `SELECT c.id, p.name AS programName, c.yearLevel, c.semester, c.classification,
            s.code AS subjectCode, s.title AS subjectTitle, s.units
     FROM curriculum c
     JOIN programs p ON p.id = c.programId
     JOIN subjects s ON s.id = c.subjectId
     ORDER BY p.name, c.yearLevel, c.semester, s.code`,
  );
  res.json(rows);
});

// ---------------------------------------------------------------------
// FINANCE / CLEARANCES (stubs)
// ---------------------------------------------------------------------
app.get("/api/finance/accounts", requireRole("admin", "registrar"), async (_req, res) => {
  const rows = await all(
    db,
    "SELECT id, studentId, firstName, lastName, status FROM students WHERE status IN ('approved', 'active') ORDER BY lastName, firstName",
  );
  res.json(rows);
});

app.get("/api/clearances", requireRole("admin", "registrar"), async (_req, res) => {
  res.json([]);
});

app.post("/api/clearances/issue", requireRole("admin", "registrar"), async (req, res) => {
  const { accountId, issuedBy, semester } = req.body;
  res.status(201).json({
    id: crypto.randomUUID(),
    accountId,
    issuedBy,
    semester,
    status: "issued",
    createdAt: Date.now(),
  });
});

app.post(
  "/api/finance/accounts/:id/mark-paid",
  requireRole("admin", "registrar"),
  async (req, res) => {
    res.json({ success: true });
  },
);

app.post("/api/clearances/:id/revoke", requireRole("admin", "registrar"), async (req, res) => {
  res.json({ success: true });
});

// ---------------------------------------------------------------------
// STUDENT FINALIZE RECORDS
// ---------------------------------------------------------------------
app.post(
  "/api/students/:studentId/finalize-records",
  requireRole("admin", "registrar"),
  async (req, res) => {
    const { studentId } = req.params;
    const { period, subjectOfferingId, academicYear, semester } = req.body || {};
    const allowedPeriods = ["prelim", "midterm", "final", "overall"];
    if (period !== undefined && !allowedPeriods.includes(period)) {
      return res.status(400).json({ error: "Invalid period" });
    }
    for (const [field, value] of Object.entries({ subjectOfferingId, academicYear, semester })) {
      if (value !== undefined && (typeof value !== "string" || !value.trim())) {
        return res.status(400).json({ error: `Invalid ${field}` });
      }
    }
    if (academicYear) {
      const activeYear = await get(
        db,
        "SELECT id FROM academicYears WHERE code = ? AND status = 'active'",
        [academicYear],
      );
      if (!activeYear) {
        return res.status(400).json({ error: "Academic year is not active or does not exist" });
      }
    }
    if (subjectOfferingId) {
      const activeOffering = await get(
        db,
        `SELECT o.id
         FROM subjectOfferings o
         JOIN academicYears ay ON ay.id = o.academicYearId
         JOIN semesters sem ON sem.id = o.semesterId
         WHERE o.id = ? AND ay.status = 'active' AND sem.status = 'active'`,
        [subjectOfferingId],
      );
      if (!activeOffering) {
        return res.status(400).json({ error: "Offering belongs to an inactive academic period" });
      }
    }

    const student = await get(db, "SELECT id FROM students WHERE studentId = ?", [studentId]);
    if (!student) return res.status(404).json({ error: "Student not found" });

    const query = buildGradeFinalizationQuery(student, {
      period,
      subjectOfferingId,
      academicYear,
      semester,
    });
    const eligibleGrades = await all(db, query.sql, query.params);
    const invalidGrade = eligibleGrades.find(
      (grade) =>
        grade.grade === null ||
        grade.grade === undefined ||
        !Number.isFinite(Number(grade.grade)) ||
        Number(grade.grade) < 0 ||
        Number(grade.grade) > 100,
    );
    if (invalidGrade) {
      return res.status(400).json({
        error: "Grades must contain valid scores from 0 to 100 before finalization.",
      });
    }
    let finalizedCount = 0;
    await withTransaction(db, async () => {
      for (const grade of eligibleGrades) {
        const result = await run(
          db,
          "UPDATE grades SET status = 'finalized' WHERE id = ? AND status != 'finalized'",
          [grade.id],
        );
        finalizedCount += result.changes;
      }
    });

    if (finalizedCount > 0) {
      const recordIds = eligibleGrades
        .filter((grade) => eligibleGrades.find((candidate) => candidate.id === grade.id))
        .map((grade) => grade.id)
        .slice(0, 100)
        .join(",");
      await createActivityLog(
        req.userContext.userId,
        req.userContext.role,
        "Finalized student grades",
        `${studentId}: ${finalizedCount} records finalized; previousStatus=${eligibleGrades.map((grade) => grade.status).join("|")}; resultingStatus=finalized; recordIds=${recordIds || "none"}`,
        req.userContext.role,
      );
    }
    return res.json({
      success: true,
      finalizedCount,
      message: `${finalizedCount} records finalized`,
    });
  },
);

// ---------------------------------------------------------------------
// OTHER ROUTES (unchanged or minimally adapted)
// ---------------------------------------------------------------------
// Notifications, activity logs, users, announcements, settings, programs, etc.
// Most of these are schema-agnostic and remain the same as your original.
// I'll include them with minor adjustments (e.g., references to studentId are kept as-is
// because they don't directly touch the core academic tables).

// ... (copy the remaining endpoints from your original index.js that don't
//      conflict with the new schema: notifications, users, announcements, settings, etc.)

// For brevity, I'm omitting them here but they should be included unchanged
// as they don't reference the changed tables.

// ---------------------------------------------------------------------
// START SERVER
// ---------------------------------------------------------------------
let server;

function startServer(port) {
  const host = READ_ONLY_MODE ? "127.0.0.1" : process.env.HOST || undefined;
  server = app.listen(port, host, () => {
    console.log(`PIAT backend listening on http://${host || "localhost"}:${port}`);
  });

  server.on("error", (err) => {
    if (err.code === "EADDRINUSE") {
      const nextPort = port + 1;
      console.warn(`Port ${port} is in use, trying ${nextPort}...`);
      startServer(nextPort);
    } else {
      console.error("Failed to start the PIAT backend server.", err.code || "unknown");
      process.exitCode = 1;
      void closeDb(db).catch(() => {
        console.error("Failed to close the database pool after a server startup error.");
      });
    }
  });
  return server;
}

startServer(PORT);

let shutdownPromise;
async function shutdown(signal) {
  if (!shutdownPromise) {
    shutdownPromise = (async () => {
      console.log(`Received ${signal}; shutting down PIAT backend.`);
      if (server?.listening) {
        await new Promise((resolve, reject) => {
          server.close((error) => (error ? reject(error) : resolve()));
        });
      }
      await closeDb(db);
    })();
  }
  try {
    await shutdownPromise;
  } catch (error) {
    console.error("PIAT backend shutdown was incomplete.", error?.code || "unknown");
    process.exitCode = 1;
  }
}

process.once("SIGINT", () => void shutdown("SIGINT"));
process.once("SIGTERM", () => void shutdown("SIGTERM"));
