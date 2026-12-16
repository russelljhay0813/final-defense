import assert from "node:assert/strict";
import crypto from "node:crypto";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { copyFile, mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sqlite3 from "sqlite3";
import jwt from "jsonwebtoken";
import { after, before, test } from "node:test";

const here = path.dirname(fileURLToPath(import.meta.url));
const backendDir = path.resolve(here, "..");
const sourceDatabase = path.resolve(backendDir, "..", "database", "piat.db");
const jwtSecret = "piat_admin_analytics_test_secret_for_isolated_database";
const testPassword = "Admin-Analytics-Test-Password-123!";
let tempDir;
let databasePath;
let baseUrl;
let serverProcess;
let adminToken;
let syntheticUsers;
let academicContext;
let programs;

function openTestDatabase() {
  return new sqlite3.Database(databasePath);
}

function dbGet(db, sql, params = []) {
  return new Promise((resolve, reject) => {
    db.get(sql, params, (error, row) => (error ? reject(error) : resolve(row)));
  });
}

function dbAll(db, sql, params = []) {
  return new Promise((resolve, reject) => {
    db.all(sql, params, (error, rows) => (error ? reject(error) : resolve(rows)));
  });
}

function dbRun(db, sql, params = []) {
  return new Promise((resolve, reject) => {
    db.run(sql, params, function onRun(error) {
      if (error) reject(error);
      else resolve(this);
    });
  });
}

function closeDatabase(db) {
  return new Promise((resolve, reject) => {
    db.close((error) => (error ? reject(error) : resolve()));
  });
}

async function findFreePort() {
  const server = createServer();
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const { port } = server.address();
  await new Promise((resolve, reject) =>
    server.close((error) => (error ? reject(error) : resolve())),
  );
  return port;
}

async function request(method, route, body, token) {
  const response = await fetch(`${baseUrl}${route}`, {
    method,
    headers: {
      ...(body ? { "Content-Type": "application/json" } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  let data;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  return { status: response.status, data };
}

async function waitForBackend() {
  const deadline = Date.now() + 60000;
  while (Date.now() < deadline) {
    if (serverProcess.exitCode !== null) {
      throw new Error(`Isolated backend exited before readiness (code ${serverProcess.exitCode})`);
    }
    try {
      const response = await fetch(`${baseUrl}/api/users`);
      if (response.status === 401) return;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
  throw new Error("Isolated backend did not become ready");
}

async function createSyntheticRecords() {
  const db = openTestDatabase();
  syntheticUsers = Array.from({ length: 123 }, (_, index) => {
    const number = index + 1;
    return {
      id: `synthetic-user-${number}`,
      profileId: `synthetic-profile-${number}`,
      studentId: `SYNTHETIC-${String(number).padStart(4, "0")}`,
      firstName: `Synthetic${String(number).padStart(3, "0")}`,
      email: `synthetic${number}@example.test`,
    };
  });

  try {
    await dbRun(db, "BEGIN");
    for (const [index, account] of syntheticUsers.entries()) {
      const isEligibleTestStudent = index < 7;
      const userStatus =
        index < 7 || index === 7 ? "active" : index % 2 === 0 ? "inactive" : "active";
      const studentStatus =
        index < 4 ? "approved" : index === 5 ? "active" : index < 8 ? "pending" : "pending";
      await dbRun(
        db,
        `INSERT INTO users
          (id, userId, username, email, password, firstName, lastName, role, status, createdAt)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'student', ?, ?)`,
        [
          account.id,
          account.studentId,
          account.email,
          account.email,
          "synthetic-password-hash",
          account.firstName,
          "Test",
          userStatus,
          Date.now() + index,
        ],
      );
      await dbRun(
        db,
        `INSERT INTO students
          (id, studentId, userId, firstName, lastName, email, password,
           educationLevel, status, submittedAt)
         VALUES (?, ?, ?, ?, 'Test', ?, 'synthetic-password-hash', 'College', ?, ?)`,
        [
          account.profileId,
          account.studentId,
          account.id,
          account.firstName,
          account.email,
          studentStatus,
          Date.now() + index,
        ],
      );
      if (!isEligibleTestStudent) continue;

      const yearLevel = ["1st Year", "2nd Year", "3rd Year", "4th Year"][index];
      if (index < 4) {
        await dbRun(
          db,
          `INSERT INTO sections
            (id, code, name, programId, yearLevel, semesterId, academicYearId, status, createdAt)
           VALUES (?, ?, ?, ?, ?, ?, ?, 'active', ?)`,
          [
            `synthetic-section-${index}`,
            `SYNTH-SECTION-${index}`,
            `Synthetic Section ${index + 1}`,
            programs[0].id,
            yearLevel,
            academicContext.semesterId,
            academicContext.academicYearId,
            Date.now(),
          ],
        );
        await dbRun(
          db,
          `INSERT INTO subjectOfferings
            (id, subjectId, academicYearId, semesterId, sectionId, facultyId, status, createdAt)
           VALUES (?, ?, ?, ?, ?, ?, 'active', ?)`,
          [
            `synthetic-offering-${index}`,
            academicContext.subjectId,
            academicContext.academicYearId,
            academicContext.semesterId,
            `synthetic-section-${index}`,
            academicContext.facultyId,
            Date.now(),
          ],
        );
        await dbRun(
          db,
          `INSERT INTO enrollments (id, studentId, subjectOfferingId, status, enrolledAt)
           VALUES (?, ?, ?, 'enrolled', ?)`,
          [
            `synthetic-enrollment-${index}`,
            account.profileId,
            `synthetic-offering-${index}`,
            Date.now(),
          ],
        );
      }

      if (index === 0) {
        const historicalYear = await dbGet(
          db,
          "SELECT id, code FROM academicYears WHERE id != ? ORDER BY code LIMIT 1",
          [academicContext.academicYearId],
        );
        const historicalSemester = await dbGet(
          db,
          "SELECT id FROM semesters WHERE academicYearId = ? ORDER BY sequence LIMIT 1",
          [historicalYear.id],
        );
        await dbRun(
          db,
          `INSERT INTO sections
            (id, code, name, programId, yearLevel, semesterId, academicYearId, status, createdAt)
           VALUES (?, ?, ?, ?, '3rd Year', ?, ?, 'active', ?)`,
          [
            "synthetic-historical-section",
            "SYNTH-HISTORICAL-SECTION",
            "Historical Section",
            programs[1].id,
            historicalSemester.id,
            historicalYear.id,
            Date.now() - 1000,
          ],
        );
        await dbRun(
          db,
          `INSERT INTO subjectOfferings
            (id, subjectId, academicYearId, semesterId, sectionId, status, createdAt)
           VALUES (?, ?, ?, ?, ?, 'active', ?)`,
          [
            "synthetic-historical-offering",
            academicContext.subjectId,
            historicalYear.id,
            historicalSemester.id,
            "synthetic-historical-section",
            Date.now() - 1000,
          ],
        );
        await dbRun(
          db,
          `INSERT INTO enrollments (id, studentId, subjectOfferingId, status, enrolledAt)
           VALUES (?, ?, ?, 'enrolled', ?)`,
          [
            "synthetic-historical-enrollment",
            account.profileId,
            "synthetic-historical-offering",
            Date.now() - 1000,
          ],
        );
      }
    }

    const syntheticGrades = [
      { period: "prelim", type: "activity", component: "Activity 1", grade: 90 },
      { period: "prelim", type: "quiz", component: "Quiz 1", grade: 80 },
      { period: "prelim", type: "exam", component: "Exam 1", grade: 70 },
      { period: "midterm", type: "overall", component: "Overall", grade: 80 },
    ];
    for (const [index, grade] of syntheticGrades.entries()) {
      await dbRun(
        db,
        `INSERT INTO grades
          (id, studentId, subjectOfferingId, grade, period, type, component, maxPoints, status, submittedAt)
         VALUES (?, ?, 'synthetic-offering-0', ?, ?, ?, ?, 100, 'finalized', ?)`,
        [
          `synthetic-grade-${index}`,
          syntheticUsers[0].profileId,
          grade.grade,
          grade.period,
          grade.type,
          grade.component,
          Date.now(),
        ],
      );
    }
    const additionalGrades = [
      {
        userIndex: 1,
        offeringIndex: 1,
        period: "overall",
        type: "overall",
        grade: 60,
        status: "finalized",
      },
      {
        userIndex: 2,
        offeringIndex: 2,
        period: "overall",
        type: "overall",
        grade: 95,
        status: "submitted",
      },
      {
        userIndex: 3,
        offeringIndex: 3,
        period: "prelim",
        type: "overall",
        grade: 74,
        status: "finalized",
      },
    ];
    for (const [index, grade] of additionalGrades.entries()) {
      await dbRun(
        db,
        `INSERT INTO grades
          (id, studentId, subjectOfferingId, grade, period, type, component, maxPoints, status, submittedAt)
         VALUES (?, ?, ?, ?, ?, ?, 'Overall', 100, ?, ?)`,
        [
          `synthetic-additional-grade-${index}`,
          syntheticUsers[grade.userIndex].profileId,
          `synthetic-offering-${grade.offeringIndex}`,
          grade.grade,
          grade.period,
          grade.type,
          grade.status,
          Date.now(),
        ],
      );
    }
    for (const [index, status] of ["present", "late", "absent", "excused"].entries()) {
      await dbRun(
        db,
        `INSERT INTO attendance
          (id, studentId, subjectOfferingId, date, time, status, updatedAt)
         VALUES (?, ?, 'synthetic-offering-0', ?, NULL, ?, ?)`,
        [
          `synthetic-attendance-${index}`,
          syntheticUsers[0].profileId,
          `2026-03-0${index + 1}`,
          status,
          Date.now(),
        ],
      );
    }

    const approvedApplication = syntheticUsers[6];
    await dbRun(
      db,
      `INSERT INTO studentRegistrationApplications
        (studentId, programId, yearLevel, semesterId, academicYearId, submittedAt)
       VALUES (?, ?, '2nd Year', ?, ?, ?)`,
      [
        approvedApplication.profileId,
        programs[1].id,
        academicContext.semesterId,
        academicContext.academicYearId,
        Date.now(),
      ],
    );
    await dbRun(db, "UPDATE students SET status = 'approved' WHERE id = ?", [
      approvedApplication.profileId,
    ]);

    const pendingApplication = syntheticUsers[7];
    await dbRun(
      db,
      `INSERT INTO studentRegistrationApplications
        (studentId, programId, yearLevel, semesterId, academicYearId, submittedAt)
       VALUES (?, ?, '4th Year', ?, ?, ?)`,
      [
        pendingApplication.profileId,
        programs[2].id,
        academicContext.semesterId,
        academicContext.academicYearId,
        Date.now(),
      ],
    );
    await dbRun(db, "COMMIT");
  } finally {
    await closeDatabase(db);
  }
}

before(async () => {
  tempDir = await mkdtemp(path.join(os.tmpdir(), "piat-admin-analytics-"));
  databasePath = path.join(tempDir, "piat-admin-test.db");
  await copyFile(sourceDatabase, databasePath);

  const db = openTestDatabase();
  try {
    const admin = await dbGet(db, "SELECT id, email FROM users WHERE role = 'admin' LIMIT 1");
    assert.ok(admin, "isolated test database must contain an administrator");
    const salt = crypto.randomBytes(16).toString("hex");
    const passwordHash = `scrypt$${salt}$${crypto.scryptSync(testPassword, salt, 64).toString("hex")}`;
    await dbRun(db, "UPDATE users SET password = ?, status = 'active' WHERE id = ?", [
      passwordHash,
      admin.id,
    ]);

    const settings = await dbAll(
      db,
      "SELECT key, value FROM settings WHERE key IN ('academicYear', 'semester')",
    );
    const values = Object.fromEntries(settings.map(({ key, value }) => [key, value]));
    const year = await dbGet(
      db,
      "SELECT id FROM academicYears WHERE code = ? OR name = ? LIMIT 1",
      [values.academicYear, values.academicYear],
    );
    const semester = await dbGet(
      db,
      `SELECT id FROM semesters
       WHERE academicYearId = ? AND (code = ? OR name = ? OR code LIKE ?)
       ORDER BY sequence LIMIT 1`,
      [year.id, values.semester, values.semester, `${values.semester}%`],
    );
    const subject = await dbGet(db, "SELECT id, units FROM subjects ORDER BY code LIMIT 1");
    const faculty = await dbGet(
      db,
      `SELECT f.id FROM faculty f
       JOIN users u ON u.id = f.userId
       WHERE f.status = 'active' AND u.status = 'active'
       ORDER BY f.id LIMIT 1`,
    );
    const availablePrograms = await dbAll(
      db,
      "SELECT id, name FROM programs WHERE status = 'active' ORDER BY name LIMIT 3",
    );
    assert.ok(semester && subject && faculty && availablePrograms.length >= 3);
    academicContext = {
      academicYearId: year.id,
      academicYear: values.academicYear,
      semesterId: semester.id,
      semester: values.semester,
      subjectId: subject.id,
      subjectUnits: Number(subject.units),
      facultyId: faculty.id,
    };
    programs = availablePrograms;
    await closeDatabase(db);
  } catch (error) {
    await closeDatabase(db);
    throw error;
  }

  const port = await findFreePort();
  baseUrl = `http://127.0.0.1:${port}`;
  serverProcess = spawn(process.execPath, ["index.js"], {
    cwd: backendDir,
    env: {
      ...process.env,
      JWT_SECRET: jwtSecret,
      PIAT_DB_PATH: databasePath,
      PORT: String(port),
    },
    stdio: "ignore",
  });
  await waitForBackend();

  const loginResponse = await request("POST", "/api/users/login", {
    email: "admin@piat.edu.ph",
    password: testPassword,
  });
  if (loginResponse.status !== 200) {
    const db = openTestDatabase();
    try {
      const admin = await dbGet(db, "SELECT email FROM users WHERE role = 'admin' LIMIT 1");
      const retry = await request("POST", "/api/users/login", {
        email: admin.email,
        password: testPassword,
      });
      assert.equal(retry.status, 200, JSON.stringify(retry.data));
      adminToken = retry.data.token;
    } finally {
      await closeDatabase(db);
    }
  } else {
    adminToken = loginResponse.data.token;
  }
  await createSyntheticRecords();
});

after(async () => {
  if (serverProcess && serverProcess.exitCode === null) {
    serverProcess.kill();
    await Promise.race([
      new Promise((resolve) => serverProcess.once("exit", resolve)),
      new Promise((resolve) => setTimeout(resolve, 5000)),
    ]);
  }
  if (tempDir) await rm(tempDir, { recursive: true, force: true });
});

test("admin can retrieve every student across deterministic pages and the all option", async () => {
  const database = openTestDatabase();
  let expectedTotal;
  try {
    const count = await dbGet(
      database,
      "SELECT COUNT(*) AS count FROM users WHERE role = 'student'",
    );
    expectedTotal = count.count;
  } finally {
    await closeDatabase(database);
  }

  const allAccounts = await request(
    "GET",
    "/api/users?role=student&limit=all",
    undefined,
    adminToken,
  );
  assert.equal(allAccounts.status, 200, JSON.stringify(allAccounts.data));
  assert.equal(allAccounts.data.total, expectedTotal);
  assert.equal(allAccounts.data.data.length, expectedTotal);

  const seenIds = new Set();
  for (let page = 1; page <= Math.ceil(expectedTotal / 25); page += 1) {
    const result = await request(
      "GET",
      `/api/users?role=student&page=${page}&limit=25`,
      undefined,
      adminToken,
    );
    assert.equal(result.status, 200, JSON.stringify(result.data));
    assert.equal(result.data.total, expectedTotal);
    for (const account of result.data.data) {
      assert.equal(seenIds.has(account.id), false, `duplicate account on page ${page}`);
      seenIds.add(account.id);
    }
  }
  assert.equal(seenIds.size, expectedTotal);
  assert.ok(
    allAccounts.data.data.some((account) => account.studentId === syntheticUsers[122].studentId),
  );
});

test("student detail uses the configured term, verified program links, and approved application fallback", async () => {
  const currentStudent = await request(
    "GET",
    `/api/users?role=student&limit=all`,
    undefined,
    adminToken,
  );
  const enrolled = currentStudent.data.data.find(
    (account) => account.studentId === syntheticUsers[0].studentId,
  );
  assert.equal(enrolled.program, programs[0].name);
  assert.equal(enrolled.yearLevel, "1st Year");
  assert.equal(enrolled.academicYear, academicContext.academicYear);
  assert.equal(enrolled.section, "Synthetic Section 1");
  assert.notEqual(
    enrolled.program,
    programs[1].name,
    "historical program must not replace current one",
  );

  const approvedApplication = currentStudent.data.data.find(
    (account) => account.studentId === syntheticUsers[6].studentId,
  );
  assert.equal(approvedApplication.program, programs[1].name);
  assert.equal(approvedApplication.yearLevel, "2nd Year");

  const pendingApplication = currentStudent.data.data.find(
    (account) => account.studentId === syntheticUsers[7].studentId,
  );
  assert.equal(pendingApplication.program, null);
  assert.equal(pendingApplication.yearLevel, null);

  const unassigned = currentStudent.data.data.find(
    (account) => account.studentId === syntheticUsers[8].studentId,
  );
  assert.equal(unassigned.program, null);
});

test("year-level analytics use canonical academic-year populations and current-term gaps", async () => {
  const analytics = await request("GET", "/api/dashboard/analytics", undefined, adminToken);
  assert.equal(analytics.status, 200, JSON.stringify(analytics.data));
  assert.equal(analytics.data.academicYear, academicContext.academicYear);
  assert.ok(analytics.data.semester);
  const yearLevels = ["1st Year", "2nd Year", "3rd Year", "4th Year", "Unassigned"];
  assert.deepEqual(
    analytics.data.studentsByYearLevel.map(({ yearLevel }) => yearLevel),
    yearLevels,
  );
  assert.deepEqual(
    analytics.data.approvedNotEnrolledByYearLevel.map(({ yearLevel }) => yearLevel),
    yearLevels,
  );
  assert.ok(analytics.data.studentsByYearLevel.every((item) => Number.isInteger(item.count)));
  assert.ok(
    analytics.data.approvedNotEnrolledByYearLevel.every((item) => Number.isInteger(item.count)),
  );

  const database = openTestDatabase();
  try {
    const academicYearPopulation = await dbGet(
      database,
      `SELECT COUNT(DISTINCT e.studentId) AS totalStudents
       FROM enrollments e
       JOIN subjectOfferings o ON o.id = e.subjectOfferingId
       WHERE e.status IN ('enrolled', 'completed')
         AND o.academicYearId = ?`,
      [academicContext.academicYearId],
    );
    const sqlSummary = await dbGet(
      database,
      `WITH eligible_students AS (
         SELECT DISTINCT s.id, s.status
         FROM students s
         JOIN users u ON u.id = s.userId
         WHERE s.status IN ('approved', 'active')
           AND u.role = 'student' AND u.status = 'active'
       ),
       current_enrollment AS (
         SELECT studentId
         FROM (
           SELECT
             e.studentId,
             ROW_NUMBER() OVER (
               PARTITION BY e.studentId
               ORDER BY e.enrolledAt DESC, o.id DESC
             ) AS rowNumber
           FROM enrollments e
           JOIN subjectOfferings o ON o.id = e.subjectOfferingId
           WHERE e.status IN ('enrolled', 'completed')
             AND o.academicYearId = ?
             AND o.semesterId = ?
         )
         WHERE rowNumber = 1
       )
       SELECT
         COUNT(DISTINCT es.id) AS totalStudents,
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
      [academicContext.academicYearId, academicContext.semesterId],
    );
    const sqlYearLevelCounts = await dbAll(
      database,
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
           AND o.academicYearId = ?
       ),
       canonical_enrollment AS (
         SELECT studentId, yearLevel
         FROM ranked_enrollment
         WHERE rankNumber = 1
       )
       SELECT
         'enrolled' AS cohort,
         CASE WHEN yearLevel IN ('1st Year', '2nd Year', '3rd Year', '4th Year')
           THEN yearLevel ELSE 'Unassigned' END AS yearLevel,
         COUNT(DISTINCT studentId) AS count
       FROM canonical_enrollment
       GROUP BY cohort, CASE
         WHEN yearLevel IN ('1st Year', '2nd Year', '3rd Year', '4th Year')
           THEN yearLevel ELSE 'Unassigned' END`,
      [academicContext.academicYearId],
    );
    const sqlApprovedNotEnrolledCounts = await dbAll(
      database,
      `WITH eligible_students AS (
         SELECT DISTINCT s.id, s.status
         FROM students s
         JOIN users u ON u.id = s.userId
         WHERE s.status IN ('approved', 'active')
           AND u.role = 'student' AND u.status = 'active'
       ),
       current_enrollment AS (
         SELECT studentId
         FROM (
           SELECT e.studentId,
                  ROW_NUMBER() OVER (
                    PARTITION BY e.studentId
                    ORDER BY e.enrolledAt DESC, o.id DESC
                  ) AS rankNumber
           FROM enrollments e
           JOIN subjectOfferings o ON o.id = e.subjectOfferingId
           WHERE e.status IN ('enrolled', 'completed')
             AND o.academicYearId = ?
             AND o.semesterId = ?
         )
         WHERE rankNumber = 1
       )
       SELECT 'approvedNotEnrolled' AS cohort,
              CASE WHEN application.yearLevel IN ('1st Year', '2nd Year', '3rd Year', '4th Year')
                THEN application.yearLevel ELSE 'Unassigned' END AS yearLevel,
              COUNT(DISTINCT es.id) AS count
       FROM eligible_students es
       LEFT JOIN current_enrollment enrollment ON enrollment.studentId = es.id
       LEFT JOIN studentRegistrationApplications application
         ON application.studentId = es.id
        AND application.academicYearId = ?
        AND application.semesterId = ?
       WHERE es.status = 'approved' AND enrollment.studentId IS NULL
       GROUP BY CASE
         WHEN application.yearLevel IN ('1st Year', '2nd Year', '3rd Year', '4th Year')
           THEN application.yearLevel ELSE 'Unassigned' END`,
      [
        academicContext.academicYearId,
        academicContext.semesterId,
        academicContext.academicYearId,
        academicContext.semesterId,
      ],
    );
    sqlYearLevelCounts.push(...sqlApprovedNotEnrolledCounts);
    const expectedCountsFor = (cohort) =>
      yearLevels.map((yearLevel) => ({
        yearLevel,
        count:
          sqlYearLevelCounts.find(
            (entry) => entry.cohort === cohort && entry.yearLevel === yearLevel,
          )?.count ?? 0,
      }));

    assert.equal(analytics.data.totalStudents, academicYearPopulation.totalStudents);
    assert.deepEqual(analytics.data.studentEnrollmentSummary, {
      enrolled: sqlSummary.enrolled,
      approvedNotEnrolled: sqlSummary.approvedNotEnrolled,
      activeNotEnrolled: sqlSummary.activeNotEnrolled,
      pendingRegistrations: sqlSummary.pendingRegistrations,
    });
    assert.equal(
      analytics.data.studentsByYearLevel.reduce((sum, item) => sum + item.count, 0),
      academicYearPopulation.totalStudents,
    );
    assert.equal(
      analytics.data.approvedNotEnrolledByYearLevel.reduce((sum, item) => sum + item.count, 0),
      sqlSummary.approvedNotEnrolled,
    );
    assert.deepEqual(analytics.data.studentsByYearLevel, expectedCountsFor("enrolled"));
    assert.deepEqual(
      analytics.data.approvedNotEnrolledByYearLevel,
      expectedCountsFor("approvedNotEnrolled"),
    );
  } finally {
    await closeDatabase(database);
  }

  const unauthenticated = await request("GET", "/api/dashboard/analytics");
  assert.equal(unauthenticated.status, 401);
  const filterDatabase = openTestDatabase();
  let scopedSection;
  let zeroProgram;
  let sqlEnrollmentTotals;
  let sqlScopedEnrollmentTotals;
  let sqlStudentStatusCounts;
  let sqlApplicationStatuses;
  let sqlAttendanceStatuses;
  let sqlSyntheticUngradedCount;
  let historicalContext;
  let sqlHistoricalEnrollmentTotals;
  try {
    scopedSection = await dbGet(
      filterDatabase,
      `SELECT o.sectionId, sec.name AS sectionName, sec.programId, sec.yearLevel,
              program.name AS programName
       FROM subjectOfferings o
       JOIN sections sec ON sec.id = o.sectionId
       JOIN programs program ON program.id = sec.programId
       WHERE o.status = 'active' AND o.academicYearId = ? AND o.semesterId = ?
       LIMIT 1`,
      [academicContext.academicYearId, academicContext.semesterId],
    );
    assert.ok(scopedSection);
    zeroProgram = {
      id: crypto.randomUUID(),
      name: "Analytics Zero Enrollment Test Program",
    };
    await dbRun(
      filterDatabase,
      "INSERT INTO programs (id, name, status, createdAt) VALUES (?, ?, 'active', ?)",
      [zeroProgram.id, zeroProgram.name, Date.now()],
    );
    sqlEnrollmentTotals = await dbGet(
      filterDatabase,
      `SELECT COUNT(DISTINCT e.studentId) AS distinctStudents,
              COUNT(DISTINCT e.id) AS subjectEnrollmentRecords
       FROM enrollments e
       JOIN subjectOfferings o ON o.id = e.subjectOfferingId
       JOIN sections sec ON sec.id = o.sectionId
       WHERE e.status IN ('enrolled', 'completed')
         AND o.academicYearId = ? AND o.semesterId = ?`,
      [academicContext.academicYearId, academicContext.semesterId],
    );
    historicalContext = await dbGet(
      filterDatabase,
      `SELECT o.academicYearId, o.semesterId
       FROM subjectOfferings o
       JOIN enrollments e ON e.subjectOfferingId = o.id
       WHERE e.status IN ('enrolled', 'completed')
         AND o.academicYearId != ?
       ORDER BY o.academicYearId, o.semesterId
       LIMIT 1`,
      [academicContext.academicYearId],
    );
    assert.ok(historicalContext);
    sqlHistoricalEnrollmentTotals = await dbGet(
      filterDatabase,
      `SELECT COUNT(DISTINCT e.studentId) AS distinctStudents,
              COUNT(DISTINCT e.id) AS subjectEnrollmentRecords
       FROM enrollments e
       JOIN subjectOfferings o ON o.id = e.subjectOfferingId
       JOIN sections sec ON sec.id = o.sectionId
       WHERE e.status IN ('enrolled', 'completed')
         AND o.academicYearId = ? AND o.semesterId = ?`,
      [historicalContext.academicYearId, historicalContext.semesterId],
    );
    sqlStudentStatusCounts = await dbGet(
      filterDatabase,
      `SELECT COUNT(DISTINCT s.id) AS total,
              COUNT(DISTINCT CASE
                WHEN s.status IN ('active', 'approved') AND u.status = 'active' THEN s.id
              END) AS active,
              COUNT(DISTINCT CASE
                WHEN s.status = 'pending' AND u.status = 'active' THEN s.id
              END) AS pending,
              COUNT(DISTINCT CASE
                WHEN u.status = 'inactive' OR s.status = 'inactive' THEN s.id
              END) AS inactive,
              COUNT(DISTINCT CASE
                WHEN s.status IS NULL
                  OR NOT (s.status IN ('active', 'approved') AND u.status = 'active')
                  AND NOT (s.status = 'pending' AND u.status = 'active')
                  AND NOT (u.status = 'inactive' OR s.status = 'inactive')
                THEN s.id
              END) AS other
       FROM students s
       JOIN users u ON u.id = s.userId AND u.role = 'student'`,
    );
    sqlScopedEnrollmentTotals = await dbGet(
      filterDatabase,
      `SELECT COUNT(DISTINCT e.studentId) AS distinctStudents,
              COUNT(DISTINCT e.id) AS subjectEnrollmentRecords
       FROM enrollments e
       JOIN subjectOfferings o ON o.id = e.subjectOfferingId
       JOIN sections sec ON sec.id = o.sectionId
       WHERE e.status IN ('enrolled', 'completed')
         AND o.academicYearId = ? AND o.semesterId = ?
         AND sec.programId = ? AND sec.yearLevel = ? AND o.sectionId = ?`,
      [
        academicContext.academicYearId,
        academicContext.semesterId,
        scopedSection.programId,
        scopedSection.yearLevel,
        scopedSection.sectionId,
      ],
    );
    sqlApplicationStatuses = await dbAll(
      filterDatabase,
      `SELECT LOWER(s.status) AS status, COUNT(*) AS count
       FROM studentRegistrationApplications application
       JOIN students s ON s.id = application.studentId
       WHERE application.academicYearId = ? AND application.semesterId = ?
       GROUP BY LOWER(s.status)`,
      [academicContext.academicYearId, academicContext.semesterId],
    );
    sqlAttendanceStatuses = await dbAll(
      filterDatabase,
      `SELECT LOWER(a.status) AS status, COUNT(DISTINCT a.id) AS count
       FROM attendance a
       JOIN enrollments e ON e.studentId = a.studentId
         AND e.subjectOfferingId = a.subjectOfferingId
         AND e.status IN ('enrolled', 'completed')
       JOIN subjectOfferings o ON o.id = a.subjectOfferingId
       JOIN sections sec ON sec.id = o.sectionId
       WHERE o.status = 'active' AND o.academicYearId = ? AND o.semesterId = ?
         AND a.status IN ('present', 'late', 'absent', 'excused')
       GROUP BY LOWER(a.status)`,
      [academicContext.academicYearId, academicContext.semesterId],
    );
    sqlSyntheticUngradedCount = await dbGet(
      filterDatabase,
      `SELECT COUNT(*) AS count
       FROM (
         SELECT DISTINCT e.studentId, e.subjectOfferingId
         FROM enrollments e
         JOIN subjectOfferings o ON o.id = e.subjectOfferingId
         JOIN sections sec ON sec.id = o.sectionId
         WHERE e.status = 'enrolled' AND o.status = 'active'
           AND o.academicYearId = ? AND o.semesterId = ?
           AND o.sectionId = 'synthetic-section-0'
       ) population
       WHERE NOT EXISTS (
         SELECT 1 FROM grades g
         WHERE g.studentId = population.studentId
           AND g.subjectOfferingId = population.subjectOfferingId
           AND g.status = 'finalized'
           AND g.grade BETWEEN 0 AND 100
       )`,
      [academicContext.academicYearId, academicContext.semesterId],
    );
  } finally {
    await closeDatabase(filterDatabase);
  }
  const afterAddingZeroProgram = await request("GET", "/api/analytics", undefined, adminToken);
  assert.equal(afterAddingZeroProgram.status, 200, JSON.stringify(afterAddingZeroProgram.data));
  assert.equal(afterAddingZeroProgram.data.filters.academicYearId, academicContext.academicYearId);
  assert.equal(afterAddingZeroProgram.data.filters.semesterId, academicContext.semesterId);
  const annualComparisonDatabase = openTestDatabase();
  let expectedAnnualComparison;
  try {
    const annualRows = await dbAll(
      annualComparisonDatabase,
      `SELECT ay.code AS label,
              COUNT(DISTINCT e.studentId) AS distinctStudents,
              COUNT(DISTINCT e.id) AS subjectEnrollmentRecords
       FROM academicYears ay
       LEFT JOIN subjectOfferings o ON o.academicYearId = ay.id
       LEFT JOIN enrollments e ON e.subjectOfferingId = o.id
         AND e.status IN ('enrolled', 'completed')
         WHERE ay.status = 'active'
       GROUP BY ay.id, ay.code
       ORDER BY ay.code`,
    );
    expectedAnnualComparison = annualRows.map((row, index, rows) => {
      const previous = rows[index - 1];
      return {
        label: row.label,
        distinctStudents: row.distinctStudents,
        subjectEnrollmentRecords: row.subjectEnrollmentRecords,
        studentChange: previous ? row.distinctStudents - previous.distinctStudents : null,
        studentChangePercent:
          previous?.distinctStudents > 0
            ? ((row.distinctStudents - previous.distinctStudents) / previous.distinctStudents) * 100
            : null,
        subjectEnrollmentRecordChange: previous
          ? row.subjectEnrollmentRecords - previous.subjectEnrollmentRecords
          : null,
        subjectEnrollmentRecordChangePercent:
          previous?.subjectEnrollmentRecords > 0
            ? ((row.subjectEnrollmentRecords - previous.subjectEnrollmentRecords) /
                previous.subjectEnrollmentRecords) *
              100
            : null,
      };
    });
  } finally {
    await closeDatabase(annualComparisonDatabase);
  }
  assert.deepEqual(
    afterAddingZeroProgram.data.annualComparison.byAcademicYear,
    expectedAnnualComparison,
  );
  assert.match(afterAddingZeroProgram.data.annualComparison.scope, /all semesters/i);
  assert.ok(
    afterAddingZeroProgram.data.enrollment.byAcademicYear.every(
      ({ label }) => label === afterAddingZeroProgram.data.filters.academicYear,
    ),
  );
  assert.equal(
    afterAddingZeroProgram.data.enrollment.distinctStudents,
    sqlEnrollmentTotals.distinctStudents,
    JSON.stringify({
      filters: afterAddingZeroProgram.data.filters,
      actual: afterAddingZeroProgram.data.enrollment,
      sqlEnrollmentTotals,
    }),
  );
  assert.equal(
    afterAddingZeroProgram.data.enrollment.subjectEnrollmentRecords,
    sqlEnrollmentTotals.subjectEnrollmentRecords,
  );
  assert.equal(
    afterAddingZeroProgram.data.overview.totalEnrolledStudents,
    sqlEnrollmentTotals.distinctStudents,
  );
  assert.equal(
    afterAddingZeroProgram.data.overview.subjectEnrollmentRecords,
    sqlEnrollmentTotals.subjectEnrollmentRecords,
  );
  assert.equal(afterAddingZeroProgram.data.performance.incompleteStudentCount, null);
  assert.deepEqual(
    {
      total: afterAddingZeroProgram.data.overview.totalStudents,
      active: afterAddingZeroProgram.data.overview.activeStudents,
      pending: afterAddingZeroProgram.data.overview.pendingStudents,
      inactive: afterAddingZeroProgram.data.overview.inactiveStudents,
      other: afterAddingZeroProgram.data.overview.otherStudentStatuses,
    },
    sqlStudentStatusCounts,
  );
  assert.ok(
    afterAddingZeroProgram.data.enrollment.subjectEnrollmentRecords >=
      afterAddingZeroProgram.data.enrollment.distinctStudents,
  );
  assert.equal(
    afterAddingZeroProgram.data.enrollment.byProgram.find(({ label }) => label === zeroProgram.name)
      ?.count,
    0,
  );
  assert.equal(
    afterAddingZeroProgram.data.students.byProgram.find(({ label }) => label === zeroProgram.name)
      ?.count,
    0,
  );
  assert.equal(
    afterAddingZeroProgram.data.applications.total,
    Object.values(afterAddingZeroProgram.data.applications.byStatus).reduce(
      (sum, count) => sum + count,
      0,
    ),
  );
  const expectedApplicationStatuses = {
    pending: 0,
    approved: 0,
    rejected: 0,
    archived: 0,
    other: 0,
  };
  for (const { status, count } of sqlApplicationStatuses) {
    const applicationStatus = String(status || "").toLowerCase();
    if (applicationStatus === "active" || applicationStatus === "approved") {
      expectedApplicationStatuses.approved += count;
    } else if (applicationStatus in expectedApplicationStatuses) {
      expectedApplicationStatuses[applicationStatus] += count;
    } else {
      expectedApplicationStatuses.other += count;
    }
  }
  assert.deepEqual(afterAddingZeroProgram.data.applications.byStatus, expectedApplicationStatuses);
  const expectedAttendance = { present: 0, late: 0, absent: 0, excused: 0 };
  for (const { status, count } of sqlAttendanceStatuses) expectedAttendance[status] = count;
  assert.deepEqual(
    {
      present: afterAddingZeroProgram.data.attendance.present,
      late: afterAddingZeroProgram.data.attendance.late,
      absent: afterAddingZeroProgram.data.attendance.absent,
      excused: afterAddingZeroProgram.data.attendance.excused,
    },
    expectedAttendance,
  );
  const attendanceDenominator =
    expectedAttendance.present + expectedAttendance.late + expectedAttendance.absent;
  assert.equal(afterAddingZeroProgram.data.attendance.denominator, attendanceDenominator);
  assert.equal(
    afterAddingZeroProgram.data.attendance.rate,
    attendanceDenominator ? (expectedAttendance.present / attendanceDenominator) * 100 : null,
  );
  assert.ok(
    afterAddingZeroProgram.data.performance.classAverage === null ||
      Number.isFinite(afterAddingZeroProgram.data.performance.classAverage),
  );
  const historicalAnalytics = await request(
    "GET",
    `/api/analytics?academicYearId=${historicalContext.academicYearId}&semesterId=${historicalContext.semesterId}`,
    undefined,
    adminToken,
  );
  assert.equal(historicalAnalytics.status, 200, JSON.stringify(historicalAnalytics.data));
  assert.equal(historicalAnalytics.data.filters.academicYearId, historicalContext.academicYearId);
  assert.equal(historicalAnalytics.data.filters.semesterId, historicalContext.semesterId);
  assert.deepEqual(
    historicalAnalytics.data.annualComparison.byAcademicYear,
    afterAddingZeroProgram.data.annualComparison.byAcademicYear,
  );
  assert.equal(
    historicalAnalytics.data.enrollment.distinctStudents,
    sqlHistoricalEnrollmentTotals.distinctStudents,
  );
  assert.equal(
    historicalAnalytics.data.enrollment.subjectEnrollmentRecords,
    sqlHistoricalEnrollmentTotals.subjectEnrollmentRecords,
  );
  assert.equal(historicalAnalytics.data.enrollment.byAcademicPeriod.length, 1);
  const invalidFilter = await request(
    "GET",
    "/api/analytics?academicYearId=not-a-real-year",
    undefined,
    adminToken,
  );
  assert.equal(invalidFilter.status, 400);
  const filteredAnalytics = await request(
    "GET",
    `/api/analytics?academicYearId=${academicContext.academicYearId}&semesterId=${academicContext.semesterId}&programId=${scopedSection.programId}&yearLevel=${encodeURIComponent(scopedSection.yearLevel)}&sectionId=${scopedSection.sectionId}`,
    undefined,
    adminToken,
  );
  assert.equal(filteredAnalytics.status, 200, JSON.stringify(filteredAnalytics.data));
  assert.equal(
    filteredAnalytics.data.enrollment.distinctStudents,
    sqlScopedEnrollmentTotals.distinctStudents,
  );
  assert.equal(
    filteredAnalytics.data.enrollment.subjectEnrollmentRecords,
    sqlScopedEnrollmentTotals.subjectEnrollmentRecords,
  );
  assert.deepEqual(
    filteredAnalytics.data.annualComparison.byAcademicYear.map(({ label, distinctStudents }) => ({
      label,
      distinctStudents,
    })),
    await (async () => {
      const database = openTestDatabase();
      try {
        return await dbAll(
          database,
          `SELECT ay.code AS label, COUNT(DISTINCT e.studentId) AS distinctStudents
           FROM academicYears ay
           LEFT JOIN subjectOfferings o ON o.academicYearId = ay.id
           LEFT JOIN sections sec ON sec.id = o.sectionId
             AND sec.programId = ? AND sec.yearLevel = ?
           LEFT JOIN enrollments e ON e.subjectOfferingId = o.id
             AND e.status IN ('enrolled', 'completed')
             AND sec.id IS NOT NULL
           WHERE ay.status = 'active'
           GROUP BY ay.id, ay.code
           ORDER BY ay.code`,
          [scopedSection.programId, scopedSection.yearLevel],
        );
      } finally {
        await closeDatabase(database);
      }
    })(),
  );
  assert.equal(
    filteredAnalytics.data.enrollment.byProgram.find(
      ({ label }) => label === scopedSection.programName,
    )?.count,
    sqlScopedEnrollmentTotals.distinctStudents,
  );
  assert.equal(
    filteredAnalytics.data.enrollment.byYearLevel.find(
      ({ label }) => label === scopedSection.yearLevel,
    )?.count ?? 0,
    sqlScopedEnrollmentTotals.distinctStudents,
  );
  assert.equal(
    filteredAnalytics.data.enrollment.bySection.find(
      ({ label }) => label === scopedSection.sectionName,
    )?.count ?? 0,
    sqlScopedEnrollmentTotals.distinctStudents,
    JSON.stringify({ scopedSection, bySection: filteredAnalytics.data.enrollment.bySection }),
  );
  const gradeAnalytics = await request(
    "GET",
    `/api/analytics?academicYearId=${academicContext.academicYearId}&semesterId=${academicContext.semesterId}&programId=${programs[0].id}&sectionId=synthetic-section-0`,
    undefined,
    adminToken,
  );
  assert.equal(gradeAnalytics.status, 200, JSON.stringify(gradeAnalytics.data));
  assert.equal(gradeAnalytics.data.performance.gradedRecords, 1);
  assert.equal(gradeAnalytics.data.performance.classAverage, 79.5);
  assert.equal(gradeAnalytics.data.performance.prelimAverage, 79);
  assert.equal(gradeAnalytics.data.performance.midtermAverage, 80);
  assert.equal(gradeAnalytics.data.performance.finalAverage, null);
  assert.equal(gradeAnalytics.data.performance.passingRate, 100);
  assert.equal(gradeAnalytics.data.performance.failingRate, 0);
  assert.equal(gradeAnalytics.data.performance.finalizedStudents, 1);
  assert.equal(gradeAnalytics.data.performance.passingRecords, 1);
  assert.equal(gradeAnalytics.data.performance.failingRecords, 0);
  assert.equal(gradeAnalytics.data.performance.passingStudents, 1);
  assert.equal(gradeAnalytics.data.performance.failingStudents, 0);
  const assignedFacultyLoads = gradeAnalytics.data.faculty.workload.filter(
    (faculty) => faculty.offerings > 0,
  );
  assert.equal(assignedFacultyLoads.length, 1);
  assert.equal(assignedFacultyLoads[0].offerings, 1);
  assert.equal(assignedFacultyLoads[0].units, academicContext.subjectUnits);
  assert.equal(gradeAnalytics.data.performance.incompleteStudentCount, null);
  assert.equal(
    gradeAnalytics.data.performance.ungradedEnrollmentCount,
    sqlSyntheticUngradedCount.count,
    JSON.stringify({
      filters: gradeAnalytics.data.filters,
      enrollment: gradeAnalytics.data.enrollment,
      performance: gradeAnalytics.data.performance,
      sqlSyntheticUngradedCount,
    }),
  );
  assert.equal(
    gradeAnalytics.data.performance.gradeDistribution.find(({ label }) => label === "75–79")?.count,
    1,
  );
  const analyticsForSection = async (sectionIndex) =>
    request(
      "GET",
      `/api/analytics?academicYearId=${academicContext.academicYearId}&semesterId=${academicContext.semesterId}&programId=${programs[0].id}&sectionId=synthetic-section-${sectionIndex}`,
      undefined,
      adminToken,
    );
  const failingGradeAnalytics = await analyticsForSection(1);
  assert.equal(failingGradeAnalytics.status, 200, JSON.stringify(failingGradeAnalytics.data));
  assert.equal(failingGradeAnalytics.data.performance.classAverage, 60);
  assert.equal(failingGradeAnalytics.data.performance.passingRate, 0);
  assert.equal(failingGradeAnalytics.data.performance.failingRate, 100);
  assert.equal(failingGradeAnalytics.data.performance.passingRecords, 0);
  assert.equal(failingGradeAnalytics.data.performance.failingRecords, 1);
  assert.equal(failingGradeAnalytics.data.performance.passingStudents, 0);
  assert.equal(failingGradeAnalytics.data.performance.failingStudents, 1);

  const submittedGradeAnalytics = await analyticsForSection(2);
  assert.equal(submittedGradeAnalytics.status, 200, JSON.stringify(submittedGradeAnalytics.data));
  assert.equal(submittedGradeAnalytics.data.performance.gradedRecords, 0);
  assert.equal(submittedGradeAnalytics.data.performance.finalizedStudents, 0);
  assert.equal(submittedGradeAnalytics.data.performance.classAverage, null);
  assert.equal(submittedGradeAnalytics.data.performance.passingRate, null);
  assert.equal(submittedGradeAnalytics.data.performance.ungradedEnrollmentCount, 1);

  const partialGradeAnalytics = await analyticsForSection(3);
  assert.equal(partialGradeAnalytics.status, 200, JSON.stringify(partialGradeAnalytics.data));
  assert.equal(partialGradeAnalytics.data.performance.classAverage, 74);
  assert.equal(partialGradeAnalytics.data.performance.prelimAverage, 74);
  assert.equal(partialGradeAnalytics.data.performance.midtermAverage, null);
  assert.equal(partialGradeAnalytics.data.performance.finalAverage, null);
  assert.equal(partialGradeAnalytics.data.performance.failingRate, 100);
  const attendanceForRange = (startDate, endDate) =>
    request(
      "GET",
      `/api/analytics?academicYearId=${academicContext.academicYearId}&semesterId=${academicContext.semesterId}&programId=${programs[0].id}&sectionId=synthetic-section-0&startDate=${startDate}&endDate=${endDate}`,
      undefined,
      adminToken,
    );
  const presentAttendance = await attendanceForRange("2026-03-01", "2026-03-01");
  assert.equal(presentAttendance.data.attendance.present, 1);
  assert.equal(presentAttendance.data.attendance.denominator, 1);
  assert.equal(presentAttendance.data.attendance.rate, 100);

  const presentAndLateAttendance = await attendanceForRange("2026-03-01", "2026-03-02");
  assert.equal(presentAndLateAttendance.data.attendance.denominator, 2);
  assert.equal(presentAndLateAttendance.data.attendance.rate, 50);

  const attendanceWithAbsence = await attendanceForRange("2026-03-01", "2026-03-04");
  assert.equal(attendanceWithAbsence.data.attendance.present, 1);
  assert.equal(attendanceWithAbsence.data.attendance.late, 1);
  assert.equal(attendanceWithAbsence.data.attendance.absent, 1);
  assert.equal(attendanceWithAbsence.data.attendance.excused, 1);
  assert.equal(attendanceWithAbsence.data.attendance.denominator, 3);
  assert.equal(attendanceWithAbsence.data.attendance.rate, (1 / 3) * 100);

  const excusedOnlyAttendance = await attendanceForRange("2026-03-04", "2026-03-04");
  assert.equal(excusedOnlyAttendance.data.attendance.excused, 1);
  assert.equal(excusedOnlyAttendance.data.attendance.denominator, 0);
  assert.equal(excusedOnlyAttendance.data.attendance.rate, null);

  const noAttendance = await attendanceForRange("2099-01-01", "2099-01-01");
  assert.equal(noAttendance.data.attendance.denominator, 0);
  assert.equal(noAttendance.data.attendance.rate, null);

  const emptyRangeAnalytics = await request(
    "GET",
    `/api/analytics?academicYearId=${academicContext.academicYearId}&semesterId=${academicContext.semesterId}&startDate=2099-01-01&endDate=2099-01-31`,
    undefined,
    adminToken,
  );
  assert.equal(emptyRangeAnalytics.status, 200, JSON.stringify(emptyRangeAnalytics.data));
  assert.equal(emptyRangeAnalytics.data.attendance.rate, null);
  assert.equal(emptyRangeAnalytics.data.applications.total, 0);
  const studentToken = jwt.sign(
    { id: syntheticUsers[0].id, role: "student", studentId: syntheticUsers[0].studentId },
    jwtSecret,
  );
  const studentAnalyticsDenied = await request("GET", "/api/analytics", undefined, studentToken);
  assert.equal(studentAnalyticsDenied.status, 403);

  const databaseForRegistrar = openTestDatabase();
  let registrar;
  try {
    registrar = await dbGet(
      databaseForRegistrar,
      "SELECT id FROM users WHERE role = 'registrar' AND status = 'active' LIMIT 1",
    );
  } finally {
    await closeDatabase(databaseForRegistrar);
  }
  assert.ok(registrar, "analytics fixture must contain an active registrar");
  const registrarToken = jwt.sign({ id: registrar.id, role: "registrar" }, jwtSecret);
  const registrarAnalytics = await request("GET", "/api/analytics", undefined, registrarToken);
  assert.equal(registrarAnalytics.status, 200, JSON.stringify(registrarAnalytics.data));

  const databaseForFaculty = openTestDatabase();
  let faculty;
  try {
    faculty = await dbGet(
      databaseForFaculty,
      "SELECT id FROM users WHERE role = 'faculty' AND status = 'active' LIMIT 1",
    );
  } finally {
    await closeDatabase(databaseForFaculty);
  }
  if (faculty) {
    const facultyToken = jwt.sign({ id: faculty.id, role: "faculty" }, jwtSecret);
    const deniedUsers = await request("GET", "/api/users?limit=all", undefined, facultyToken);
    const deniedAnalytics = await request(
      "GET",
      "/api/dashboard/analytics",
      undefined,
      facultyToken,
    );
    const deniedComprehensiveAnalytics = await request(
      "GET",
      "/api/analytics",
      undefined,
      facultyToken,
    );
    assert.equal(deniedUsers.status, 403);
    assert.equal(deniedAnalytics.status, 403);
    assert.equal(deniedComprehensiveAnalytics.status, 403);
  }
});
