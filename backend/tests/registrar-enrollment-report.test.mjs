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
const jwtSecret = "piat_enrollment_report_test_secret_for_isolated_database";
let tempDir;
let databasePath;
let baseUrl;
let serverProcess;
let adminToken;
let registrarToken;
let studentToken;
let fixture;
let baselineReport;
let backendOutput = "";

function openTestDatabase() {
  return new sqlite3.Database(databasePath);
}

function dbGet(db, sql, params = []) {
  return new Promise((resolve, reject) => {
    db.get(sql, params, (error, row) => (error ? reject(error) : resolve(row)));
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

async function request(route, token, method = "GET", body) {
  try {
    const headers = token ? { Authorization: `Bearer ${token}` } : {};
    if (body !== undefined) headers["Content-Type"] = "application/json";
    const response = await fetch(`${baseUrl}${route}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await response.text();
    let data;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = text;
    }
    return { status: response.status, data };
  } catch (error) {
    throw new Error(`${error.message}\nIsolated backend output:\n${backendOutput}`);
  }
}

function enrollmentReport(filters = {}, token = adminToken) {
  const params = new URLSearchParams(filters);
  return request(`/api/reports/enrollment${params.size ? `?${params.toString()}` : ""}`, token);
}

function facultyLoadReport(filters = {}, token = adminToken) {
  const params = new URLSearchParams(filters);
  return request(`/api/reports/faculty-load${params.size ? `?${params.toString()}` : ""}`, token);
}

async function waitForBackend() {
  const deadline = Date.now() + 30000;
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
  throw new Error("Isolated report backend did not become ready");
}

async function getBaselineReport(db) {
  const currentYear = await dbGet(
    db,
    "SELECT id FROM academicYears WHERE code = '2025-2026' AND status = 'active'",
  );
  const currentSemester = await dbGet(
    db,
    "SELECT id FROM semesters WHERE academicYearId = ? AND sequence = 1 AND status = 'active'",
    [currentYear.id],
  );
  const total = await dbGet(
    db,
    `SELECT COUNT(DISTINCT e.studentId) AS students, COUNT(DISTINCT e.id) AS records
     FROM enrollments e
     JOIN subjectOfferings o ON o.id = e.subjectOfferingId
     WHERE o.academicYearId = ? AND o.semesterId = ?
       AND e.status = 'enrolled'`,
    [currentYear.id, currentSemester.id],
  );
  const byStatus = await dbGet(
    db,
    `SELECT
       COUNT(DISTINCT CASE WHEN e.status = 'enrolled' THEN e.studentId END) AS enrolledStudents,
       COUNT(DISTINCT CASE WHEN e.status = 'enrolled' THEN e.id END) AS enrolledRecords,
       COUNT(DISTINCT CASE WHEN e.status = 'completed' THEN e.studentId END) AS completedStudents,
       COUNT(DISTINCT CASE WHEN e.status = 'completed' THEN e.id END) AS completedRecords,
       COUNT(DISTINCT CASE WHEN e.status = 'dropped' THEN e.studentId END) AS droppedStudents,
       COUNT(DISTINCT CASE WHEN e.status = 'dropped' THEN e.id END) AS droppedRecords,
       COUNT(DISTINCT CASE WHEN e.status IN ('enrolled', 'completed') THEN e.studentId END) AS allStudents,
       COUNT(DISTINCT CASE WHEN e.status IN ('enrolled', 'completed') THEN e.id END) AS allRecords
     FROM enrollments e
     JOIN subjectOfferings o ON o.id = e.subjectOfferingId
     WHERE o.academicYearId = ? AND o.semesterId = ?`,
    [currentYear.id, currentSemester.id],
  );
  const annual = await dbGet(
    db,
    `SELECT COUNT(DISTINCT e.studentId) AS students
     FROM enrollments e
     JOIN subjectOfferings o ON o.id = e.subjectOfferingId
     WHERE o.academicYearId = ?
       AND e.status IN ('enrolled', 'completed')`,
    [currentYear.id],
  );
  const annualRecords = await dbGet(
    db,
    `SELECT COUNT(DISTINCT e.id) AS records
     FROM enrollments e
     JOIN subjectOfferings o ON o.id = e.subjectOfferingId
     WHERE o.academicYearId = ?
       AND e.status = 'enrolled'`,
    [currentYear.id],
  );
  const reportAnnualStudents = await dbGet(
    db,
    `SELECT COUNT(DISTINCT e.studentId) AS students
     FROM enrollments e
     JOIN subjectOfferings o ON o.id = e.subjectOfferingId
     WHERE o.academicYearId = ?
       AND e.status = 'enrolled'`,
    [currentYear.id],
  );
  const currentEnrollment = await dbGet(
    db,
    `SELECT COUNT(DISTINCT e.studentId) AS students
     FROM enrollments e
     JOIN subjectOfferings o ON o.id = e.subjectOfferingId
     WHERE o.academicYearId = ? AND o.semesterId = ?
       AND e.status IN ('enrolled', 'completed')`,
    [currentYear.id, currentSemester.id],
  );
  return {
    current: {
      students: Number(total.students),
      records: Number(total.records),
    },
    annualStudents: Number(annual.students),
    reportAnnualStudents: Number(reportAnnualStudents.students),
    annualRecords: Number(annualRecords.records),
    currentEnrollmentStudents: Number(currentEnrollment.students),
    status: Object.fromEntries(
      Object.entries(byStatus).map(([key, value]) => [key, Number(value)]),
    ),
  };
}

async function insertAcademicFixtures(db) {
  const prefix = `report-${crypto.randomUUID()}`;
  const timestamp = Date.now();
  const currentYear = await dbGet(
    db,
    "SELECT id, code FROM academicYears WHERE code = '2025-2026' AND status = 'active'",
  );
  assert.ok(currentYear, "configured academic year must exist");
  const yearId = currentYear.id;
  const historicalYearId = `${prefix}-year-historical`;
  const semesterOneId = (
    await dbGet(db, "SELECT id FROM semesters WHERE academicYearId = ? AND sequence = 1", [yearId])
  ).id;
  const semesterTwoId = (
    await dbGet(db, "SELECT id FROM semesters WHERE academicYearId = ? AND sequence = 2", [yearId])
  ).id;
  const historicalSemesterId = `${prefix}-semester-historical`;
  const programAId = `${prefix}-program-a`;
  const programBId = `${prefix}-program-b`;
  const programAName = `${prefix} Program A`;
  const programBName = `${prefix} Program B`;
  const programZeroId = `${prefix}-program-zero`;
  const inactiveProgramId = `${prefix}-program-inactive`;
  const programZeroName = `${prefix} Program Zero`;
  const inactiveProgramName = `${prefix} Program Inactive`;
  const userIds = Array.from({ length: 7 }, (_, index) => `${prefix}-user-${index + 1}`);
  const studentIds = Array.from({ length: 7 }, (_, index) => `${prefix}-student-${index + 1}`);
  const studentNumbers = Array.from({ length: 7 }, (_, index) => `${prefix}-number-${index + 1}`);
  const adminId = `${prefix}-admin`;
  const registrarId = `${prefix}-registrar`;

  await dbRun(
    db,
    `INSERT INTO academicYears (id, code, name, status, createdAt)
     VALUES (?, ?, ?, 'inactive', ?)`,
    [historicalYearId, `${prefix}-HIST`, `${prefix} Archived Academic Year`, timestamp],
  );
  await dbRun(
    db,
    `INSERT INTO semesters (id, code, name, sequence, academicYearId, status, createdAt)
     VALUES (?, ?, 'Archived First Semester', 1, ?, 'inactive', ?)`,
    [historicalSemesterId, `${prefix}-HS1`, historicalYearId, timestamp],
  );

  await dbRun(
    db,
    `INSERT INTO programs (id, name, status, createdAt)
     VALUES (?, ?, 'active', ?), (?, ?, 'active', ?),
            (?, ?, 'active', ?), (?, ?, 'archived', ?)`,
    [
      programAId,
      programAName,
      timestamp,
      programBId,
      programBName,
      timestamp,
      programZeroId,
      programZeroName,
      timestamp,
      inactiveProgramId,
      inactiveProgramName,
      timestamp,
    ],
  );

  const subject = await dbGet(db, "SELECT id FROM subjects ORDER BY id LIMIT 1");
  assert.ok(subject, "isolated database copy must contain a subject for offering fixtures");

  const accounts = [
    { id: adminId, role: "admin", status: "active" },
    { id: registrarId, role: "registrar", status: "active" },
    ...userIds.map((id) => ({ id, role: "student", status: "active" })),
  ];
  for (const [index, account] of accounts.entries()) {
    await dbRun(
      db,
      `INSERT INTO users
        (id, userId, username, email, password, firstName, lastName, role, status, createdAt)
       VALUES (?, ?, ?, ?, 'fixture-password-hash', ?, 'Report Test', ?, ?, ?)`,
      [
        account.id,
        `${prefix}-login-${index}`,
        `${prefix}-user-${index}`,
        `${prefix}-${index}@example.test`,
        `Fixture${index}`,
        account.role,
        account.status,
        timestamp + index,
      ],
    );
  }

  for (let index = 0; index < studentIds.length; index += 1) {
    await dbRun(
      db,
      `INSERT INTO students
        (id, studentId, userId, firstName, lastName, email, password,
         educationLevel, status, submittedAt)
       VALUES (?, ?, ?, ?, 'Report Test', ?, 'fixture-password-hash',
               'College', 'approved', ?)`,
      [
        studentIds[index],
        studentNumbers[index],
        userIds[index],
        `FixtureStudent${index + 1}`,
        `${prefix}-student-${index + 1}@example.test`,
        timestamp + index,
      ],
    );
  }

  const enrollmentFixtures = [
    { student: 0, semester: semesterOneId, year: yearId, program: programAId, status: "enrolled" },
    { student: 0, semester: semesterOneId, year: yearId, program: programAId, status: "enrolled" },
    { student: 1, semester: semesterOneId, year: yearId, program: programAId, status: "enrolled" },
    { student: 2, semester: semesterOneId, year: yearId, program: programBId, status: "enrolled" },
    { student: 0, semester: semesterTwoId, year: yearId, program: programBId, status: "enrolled" },
    {
      student: 5,
      semester: historicalSemesterId,
      year: historicalYearId,
      program: programAId,
      status: "enrolled",
    },
    { student: 3, semester: semesterOneId, year: yearId, program: programAId, status: "dropped" },
    {
      student: 4,
      semester: semesterOneId,
      year: yearId,
      program: programAId,
      status: "completed",
    },
  ];
  for (const [index, enrollment] of enrollmentFixtures.entries()) {
    const sectionId = `${prefix}-section-${index}`;
    const offeringId = `${prefix}-offering-${index}`;
    await dbRun(
      db,
      `INSERT INTO sections
        (id, code, name, programId, yearLevel, semesterId, academicYearId, status, createdAt)
       VALUES (?, ?, ?, ?, '1st Year', ?, ?, 'active', ?)`,
      [
        sectionId,
        `${prefix}-SECTION-${index}`,
        `${prefix} Section ${index}`,
        enrollment.program,
        enrollment.semester,
        enrollment.year,
        timestamp + index,
      ],
    );
    await dbRun(
      db,
      `INSERT INTO subjectOfferings
        (id, subjectId, academicYearId, semesterId, sectionId, status, createdAt)
       VALUES (?, ?, ?, ?, ?, 'active', ?)`,
      [offeringId, subject.id, enrollment.year, enrollment.semester, sectionId, timestamp + index],
    );
    await dbRun(
      db,
      `INSERT INTO enrollments (id, studentId, subjectOfferingId, status, enrolledAt)
       VALUES (?, ?, ?, ?, ?)`,
      [
        `${prefix}-enrollment-${index}`,
        studentIds[enrollment.student],
        offeringId,
        enrollment.status,
        timestamp + index,
      ],
    );
  }

  await dbRun(db, "UPDATE settings SET value = ? WHERE key = 'academicYear'", [currentYear.code]);
  await dbRun(db, "UPDATE settings SET value = ? WHERE key = 'semester'", ["First Semester"]);
  fixture = {
    yearId,
    historicalYearId,
    semesterOneId,
    semesterTwoId,
    historicalSemesterId,
    programAId,
    programBId,
    programAName,
    programBName,
    programZeroId,
    inactiveProgramId,
    programZeroName,
    inactiveProgramName,
    studentNumber: studentNumbers[0],
    newStudentNumber: studentNumbers[6],
    subjectId: subject.id,
    currentOfferingId: `${prefix}-offering-0`,
    studentUserId: userIds[0],
    currentYearCode: currentYear.code,
  };
  adminToken = jwt.sign({ id: adminId, role: "admin" }, jwtSecret, { expiresIn: "1h" });
  registrarToken = jwt.sign({ id: registrarId, role: "registrar" }, jwtSecret, { expiresIn: "1h" });
  studentToken = jwt.sign({ id: userIds[0], role: "student" }, jwtSecret, { expiresIn: "1h" });
}

before(async () => {
  tempDir = await mkdtemp(path.join(os.tmpdir(), "piat-enrollment-report-"));
  databasePath = path.join(tempDir, "piat-report-test.db");
  await copyFile(sourceDatabase, databasePath);
  const db = openTestDatabase();
  try {
    baselineReport = await getBaselineReport(db);
    await insertAcademicFixtures(db);
  } finally {
    await closeDatabase(db);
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
    stdio: ["ignore", "pipe", "pipe"],
  });
  serverProcess.stdout.setEncoding("utf8").on("data", (chunk) => {
    backendOutput += chunk;
  });
  serverProcess.stderr.setEncoding("utf8").on("data", (chunk) => {
    backendOutput += chunk;
  });
  await waitForBackend();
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

test("default report counts distinct students and separate subject records in the current term", async () => {
  const response = await enrollmentReport();
  assert.equal(response.status, 200, JSON.stringify(response.data));
  assert.equal(response.data.totalEnrolled, baselineReport.current.students + 3);
  assert.equal(response.data.subjectEnrollments, baselineReport.current.records + 4);
  assert.equal(response.data.filters.academicYearId, fixture.yearId);
  assert.equal(response.data.filters.semesterId, fixture.semesterOneId);
  assert.equal(response.data.byProgram[fixture.programZeroName], 0);
  assert.equal(fixture.inactiveProgramName in response.data.byProgram, false);
});

test("program distribution includes every active program exactly once in the selected term", async () => {
  const response = await enrollmentReport({
    academicYearId: fixture.yearId,
    semesterId: fixture.semesterOneId,
    status: "enrolled",
  });
  assert.equal(response.status, 200);

  const db = openTestDatabase();
  let activeProgramNames;
  try {
    activeProgramNames = await new Promise((resolve, reject) => {
      db.all(
        "SELECT name FROM programs WHERE status = 'active' ORDER BY name",
        [],
        (error, rows) => (error ? reject(error) : resolve(rows.map((row) => row.name))),
      );
    });
  } finally {
    await closeDatabase(db);
  }

  assert.deepEqual(Object.keys(response.data.byProgram), activeProgramNames);
  assert.equal(new Set(Object.keys(response.data.byProgram)).size, activeProgramNames.length);
  assert.equal(response.data.byProgram[fixture.programZeroName], 0);
  assert.equal(
    Object.values(response.data.byProgram).reduce((total, count) => total + count, 0),
    response.data.totalEnrolled,
  );
});

test("academic-year and semester filters include only their matching offerings", async () => {
  const byYear = await enrollmentReport({
    academicYearId: fixture.yearId,
    status: "enrolled",
  });
  assert.equal(byYear.status, 200);
  assert.equal(byYear.data.totalEnrolled, baselineReport.reportAnnualStudents + 3);
  assert.equal(byYear.data.subjectEnrollments, baselineReport.annualRecords + 5);

  const bySemester = await enrollmentReport({
    semesterId: fixture.semesterOneId,
    status: "enrolled",
  });
  assert.equal(bySemester.status, 200);
  assert.equal(bySemester.data.totalEnrolled, baselineReport.current.students + 3);
  assert.equal(bySemester.data.subjectEnrollments, baselineReport.current.records + 4);
  assert.equal(bySemester.data.byProgram[fixture.programZeroName], 0);
  assert.equal(fixture.inactiveProgramName in bySemester.data.byProgram, false);

  const mismatchedTerm = await enrollmentReport({
    academicYearId: fixture.yearId,
    semesterId: fixture.historicalSemesterId,
  });
  assert.equal(mismatchedTerm.status, 400);
});

test("program and combined filters use the same filtered enrollment set", async () => {
  const byProgram = await enrollmentReport({ programId: fixture.programAId });
  assert.equal(byProgram.status, 200);
  assert.equal(byProgram.data.totalEnrolled, 2);
  assert.equal(byProgram.data.subjectEnrollments, 3);
  assert.deepEqual(byProgram.data.byProgram, { [byProgram.data.filters.program]: 2 });

  const combined = await enrollmentReport({
    academicYearId: fixture.yearId,
    semesterId: fixture.semesterOneId,
    programId: fixture.programAId,
    status: "enrolled",
  });
  assert.equal(combined.status, 200);
  assert.equal(combined.data.totalEnrolled, 2);
  assert.equal(combined.data.subjectEnrollments, 3);
  assert.equal(combined.data.byProgram[byProgram.data.filters.program], 2);

  const zeroProgram = await enrollmentReport({ programId: fixture.programZeroId });
  assert.equal(zeroProgram.status, 200);
  assert.equal(zeroProgram.data.totalEnrolled, 0);
  assert.equal(zeroProgram.data.subjectEnrollments, 0);
  assert.deepEqual(zeroProgram.data.byProgram, { [fixture.programZeroName]: 0 });

  const inactiveProgram = await enrollmentReport({ programId: fixture.inactiveProgramId });
  assert.equal(inactiveProgram.status, 400);
});

test("status filters include only the selected valid status or all valid statuses", async () => {
  const dropped = await enrollmentReport({ status: "dropped" });
  assert.equal(dropped.status, 200);
  assert.equal(dropped.data.totalEnrolled, baselineReport.status.droppedStudents + 1);
  assert.equal(dropped.data.subjectEnrollments, baselineReport.status.droppedRecords + 1);

  const completed = await enrollmentReport({ status: "completed" });
  assert.equal(completed.status, 200);
  assert.equal(completed.data.totalEnrolled, baselineReport.status.completedStudents + 1);
  assert.equal(completed.data.subjectEnrollments, baselineReport.status.completedRecords + 1);

  const allStatuses = await enrollmentReport({ status: "all" });
  assert.equal(allStatuses.status, 200);
  assert.equal(allStatuses.data.totalEnrolled, baselineReport.status.allStudents + 4);
  assert.equal(allStatuses.data.subjectEnrollments, baselineReport.status.allRecords + 5);

  const invalid = await enrollmentReport({ status: "cancelled" });
  assert.equal(invalid.status, 400);
});

test("current-term default excludes historical enrolled records and empty filters return zero", async () => {
  const currentTerm = await enrollmentReport();
  assert.equal(currentTerm.data.totalEnrolled, baselineReport.current.students + 3);
  assert.equal(currentTerm.data.subjectEnrollments, baselineReport.current.records + 4);

  const historical = await enrollmentReport({
    academicYearId: fixture.historicalYearId,
    semesterId: fixture.historicalSemesterId,
  });
  assert.equal(historical.status, 200);
  assert.equal(historical.data.totalEnrolled, 1);
  assert.equal(historical.data.subjectEnrollments, 1);

  const empty = await enrollmentReport({
    academicYearId: fixture.yearId,
    semesterId: fixture.semesterTwoId,
    programId: fixture.programAId,
  });
  assert.equal(empty.status, 200);
  assert.equal(empty.data.totalEnrolled, 0);
  assert.equal(empty.data.subjectEnrollments, 0);
  assert.deepEqual(empty.data.byProgram, { [fixture.programAName]: 0 });
  assert.deepEqual(empty.data.byYear, {});
  assert.deepEqual(empty.data.bySemester, {});
});

test("faculty load counts distinct active offerings and their actual units within selected terms", async () => {
  const db = openTestDatabase();
  const prefix = `faculty-load-${crypto.randomUUID()}`;
  const timestamp = Date.now();
  const userId = `${prefix}-user`;
  const facultyId = `${prefix}-faculty`;
  const subject = await dbGet(db, "SELECT id, units FROM subjects ORDER BY id LIMIT 1");
  try {
    await dbRun(
      db,
      `INSERT INTO users
        (id, userId, username, email, password, firstName, lastName, role, status, createdAt)
       VALUES (?, ?, ?, ?, 'fixture-password-hash', 'Fixture', 'Faculty', 'faculty', 'active', ?)`,
      [userId, `${prefix}-login`, `${prefix}-username`, `${prefix}@example.test`, timestamp],
    );
    await dbRun(
      db,
      `INSERT INTO faculty
        (id, userId, employeeId, firstName, lastName, email, status, createdAt)
       VALUES (?, ?, ?, 'Fixture', 'Faculty', ?, 'active', ?)`,
      [facultyId, userId, `${prefix}-employee`, `${prefix}@example.test`, timestamp],
    );

    const offerings = [
      { year: fixture.yearId, semester: fixture.semesterOneId, status: "active" },
      { year: fixture.yearId, semester: fixture.semesterOneId, status: "active" },
      { year: fixture.historicalYearId, semester: fixture.historicalSemesterId, status: "active" },
      { year: fixture.yearId, semester: fixture.semesterOneId, status: "inactive" },
    ];
    for (const [index, offering] of offerings.entries()) {
      const sectionId = `${prefix}-section-${index}`;
      await dbRun(
        db,
        `INSERT INTO sections
          (id, code, name, programId, yearLevel, semesterId, academicYearId, status, createdAt)
         VALUES (?, ?, ?, ?, '1st Year', ?, ?, 'active', ?)`,
        [
          sectionId,
          `${prefix}-section-code-${index}`,
          `${prefix} Section ${index}`,
          fixture.programAId,
          offering.semester,
          offering.year,
          timestamp + index,
        ],
      );
      await dbRun(
        db,
        `INSERT INTO subjectOfferings
          (id, subjectId, academicYearId, semesterId, sectionId, facultyId, status, createdAt)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          `${prefix}-offering-${index}`,
          subject.id,
          offering.year,
          offering.semester,
          sectionId,
          facultyId,
          offering.status,
          timestamp + index,
        ],
      );
    }
  } finally {
    await closeDatabase(db);
  }

  const currentTerm = await facultyLoadReport();
  assert.equal(currentTerm.status, 200, JSON.stringify(currentTerm.data));
  const currentFaculty = currentTerm.data.find((row) => row.facultyId === userId);
  assert.deepEqual(
    { subjectCount: currentFaculty.subjectCount, totalUnits: currentFaculty.totalUnits },
    { subjectCount: 2, totalUnits: Number(subject.units) * 2 },
  );

  const allTerms = await facultyLoadReport({ academicYearId: "all", semesterId: "all" });
  assert.equal(allTerms.status, 200, JSON.stringify(allTerms.data));
  const allTermFaculty = allTerms.data.find((row) => row.facultyId === userId);
  assert.equal(allTermFaculty.subjectCount, 3);
  assert.equal(allTermFaculty.totalUnits, Number(subject.units) * 3);

  const historical = await facultyLoadReport({
    academicYearId: fixture.historicalYearId,
    semesterId: fixture.historicalSemesterId,
  });
  assert.equal(historical.status, 200);
  const historicalFaculty = historical.data.find((row) => row.facultyId === userId);
  assert.equal(historicalFaculty.subjectCount, 1);
  assert.equal(historicalFaculty.totalUnits, Number(subject.units));
});

test("report authorization remains limited to administrators and registrars", async () => {
  assert.equal((await request("/api/reports/enrollment")).status, 401);
  assert.equal((await enrollmentReport({}, studentToken)).status, 403);
  assert.equal((await enrollmentReport({}, registrarToken)).status, 200);
  assert.equal((await facultyLoadReport({}, studentToken)).status, 403);
  assert.equal((await facultyLoadReport({}, registrarToken)).status, 200);

  for (const route of [
    "/api/reports/students",
    "/api/reports/curriculum",
    "/api/reports/faculty-load",
  ]) {
    const response = await request(route, registrarToken);
    assert.equal(response.status, 200, `${route}: ${JSON.stringify(response.data)}`);
    assert.ok(Array.isArray(response.data));
  }
});

test("registrars can delete and archive programs while students cannot", async () => {
  const createProgram = (name) => request("/api/programs", registrarToken, "POST", { name });
  const deletable = await createProgram(`Delete Program ${crypto.randomUUID()}`);
  const archivable = await createProgram(`Archive Program ${crypto.randomUUID()}`);
  const protectedProgram = await createProgram(`Protected Program ${crypto.randomUUID()}`);

  assert.equal(deletable.status, 201, JSON.stringify(deletable.data));
  assert.equal(archivable.status, 201, JSON.stringify(archivable.data));
  assert.equal(protectedProgram.status, 201, JSON.stringify(protectedProgram.data));

  const deleted = await request(`/api/programs/${deletable.data.id}`, registrarToken, "DELETE");
  assert.equal(deleted.status, 200, JSON.stringify(deleted.data));
  assert.equal(deleted.data.deleted, true);

  const archived = await request(
    `/api/programs/${archivable.data.id}/archive`,
    registrarToken,
    "PATCH",
  );
  assert.equal(archived.status, 200, JSON.stringify(archived.data));
  assert.equal(archived.data.status, "archived");

  assert.equal(
    (await request(`/api/programs/${protectedProgram.data.id}`, studentToken, "DELETE")).status,
    403,
  );
  assert.equal(
    (await request(`/api/programs/${protectedProgram.data.id}/archive`, studentToken, "PATCH"))
      .status,
    403,
  );
});

test("curriculum classifications are required, program-specific, filterable, and editable", async () => {
  const db = openTestDatabase();
  const id = crypto.randomUUID();
  const subjectId = crypto.randomUUID();
  const code = `CLASS-${id.slice(0, 8)}`;
  await dbRun(db, "INSERT INTO subjects (id, code, title, units) VALUES (?, ?, ?, ?)", [
    subjectId,
    code,
    "Classification test subject",
    3,
  ]);
  await closeDatabase(db);

  const payload = {
    yearLevel: "1st Year",
    semester: "1st Semester",
    subjectId,
  };
  const missing = await request("/api/curriculum", registrarToken, "POST", {
    ...payload,
    programId: fixture.programAId,
  });
  assert.equal(missing.status, 400);

  const invalid = await request("/api/curriculum", registrarToken, "POST", {
    ...payload,
    programId: fixture.programAId,
    classification: "Core",
  });
  assert.equal(invalid.status, 400);

  const createdProgram = await request("/api/programs", registrarToken, "POST", {
    name: `Classification Program ${id}`,
  });
  assert.equal(createdProgram.status, 201, JSON.stringify(createdProgram.data));
  const minorSubjectId = crypto.randomUUID();
  const minorSubjectDb = openTestDatabase();
  await dbRun(minorSubjectDb, "INSERT INTO subjects (id, code, title, units) VALUES (?, ?, ?, ?)", [
    minorSubjectId,
    `CLASS-MINOR-${id.slice(0, 8)}`,
    "Minor classification test subject",
    3,
  ]);
  await closeDatabase(minorSubjectDb);
  const createdProgramMajor = await request("/api/curriculum", registrarToken, "POST", {
    ...payload,
    programId: createdProgram.data.id,
    classification: "Major",
  });
  const createdProgramMinor = await request("/api/curriculum", registrarToken, "POST", {
    ...payload,
    subjectId: minorSubjectId,
    programId: createdProgram.data.id,
    classification: "Minor",
  });
  assert.equal(createdProgramMajor.status, 201);
  assert.equal(createdProgramMinor.status, 201);
  assert.equal(createdProgramMajor.data.classification, "Major");
  assert.equal(createdProgramMinor.data.classification, "Minor");

  const major = await request("/api/curriculum", registrarToken, "POST", {
    ...payload,
    programId: fixture.programAId,
    classification: "Major",
  });
  const minor = await request("/api/curriculum", registrarToken, "POST", {
    ...payload,
    programId: fixture.programBId,
    classification: "Minor",
  });
  assert.equal(major.status, 201, JSON.stringify(major.data));
  assert.equal(minor.status, 201, JSON.stringify(minor.data));
  assert.equal(major.data.classification, "Major");
  assert.equal(minor.data.classification, "Minor");

  const majorFilter = await request(
    `/api/curriculum?programId=${fixture.programAId}&classification=Major`,
    registrarToken,
  );
  const minorFilter = await request(
    `/api/curriculum?programId=${fixture.programBId}&classification=Minor`,
    registrarToken,
  );
  assert.equal(majorFilter.status, 200);
  assert.deepEqual(
    majorFilter.data.map((item) => item.id),
    [major.data.id],
  );
  assert.equal(minorFilter.status, 200);
  assert.deepEqual(
    minorFilter.data.map((item) => item.id),
    [minor.data.id],
  );

  const edited = await request(`/api/curriculum/${major.data.id}`, registrarToken, "PUT", {
    ...payload,
    programId: fixture.programAId,
    classification: "Minor",
  });
  assert.equal(edited.status, 200, JSON.stringify(edited.data));
  assert.equal(edited.data.classification, "Minor");

  const report = await request("/api/reports/curriculum", registrarToken);
  assert.equal(report.status, 200);
  assert.equal(report.data.find((item) => item.id === major.data.id)?.classification, "Minor");

  const legacySubjectId = crypto.randomUUID();
  const legacyCurriculumId = crypto.randomUUID();
  const legacyDb = openTestDatabase();
  await dbRun(legacyDb, "INSERT INTO subjects (id, code, title, units) VALUES (?, ?, ?, ?)", [
    legacySubjectId,
    `LEGACY-${id.slice(0, 8)}`,
    "Unclassified test subject",
    3,
  ]);
  await dbRun(
    legacyDb,
    `INSERT INTO curriculum (id, programId, yearLevel, semester, subjectId)
     VALUES (?, ?, ?, ?, ?)`,
    [legacyCurriculumId, fixture.programBId, "1st Year", "1st Semester", legacySubjectId],
  );
  await closeDatabase(legacyDb);
  const legacy = await request(`/api/curriculum?programId=${fixture.programBId}`, registrarToken);
  assert.equal(legacy.data.find((item) => item.id === legacyCurriculumId)?.classification, null);
  const unclassifiedFilter = await request(
    `/api/curriculum?programId=${fixture.programBId}&classification=Unclassified`,
    registrarToken,
  );
  assert.ok(unclassifiedFilter.data.some((item) => item.id === legacyCurriculumId));
  const allFilter = await request(
    `/api/curriculum?programId=${fixture.programAId}&classification=All`,
    registrarToken,
  );
  assert.equal(allFilter.status, 200);

  const historyAssignment = await request("/api/curriculum", registrarToken, "POST", {
    programId: fixture.programAId,
    yearLevel: "1st Year",
    semester: "1st Semester",
    subjectId: fixture.subjectId,
    classification: "Major",
  });
  assert.equal(historyAssignment.status, 201, JSON.stringify(historyAssignment.data));

  const history = await request(`/api/academic-history/${fixture.studentNumber}`, registrarToken);
  assert.equal(history.status, 200, JSON.stringify(history.data));
  const programAHistory = history.data.enrollments.filter(
    (entry) => entry.subjectId === fixture.subjectId && entry.programName === fixture.programAName,
  );
  assert.ok(
    programAHistory.length > 0 && programAHistory.every((entry) => entry.classification === null),
  );
  const enrollments = await request(
    `/api/enrollments?studentId=${fixture.studentNumber}`,
    registrarToken,
  );
  assert.equal(enrollments.status, 200);
  const programAEnrollments = enrollments.data.data.filter(
    (entry) => entry.subjectId === fixture.subjectId && entry.programName === fixture.programAName,
  );
  assert.ok(
    programAEnrollments.length > 0 &&
      programAEnrollments.every((entry) => entry.classification === null),
  );
  const cor = await request(
    `/api/cor/${fixture.studentNumber}?academicYearId=${fixture.yearId}&semesterId=${fixture.semesterOneId}`,
    registrarToken,
  );
  assert.equal(cor.status, 200, JSON.stringify(cor.data));
  assert.ok(
    cor.data.subjects
      .filter((entry) => entry.subjectId === fixture.subjectId)
      .every((entry) => entry.classification === null),
  );

  const editedHistoryAssignment = await request(
    `/api/curriculum/${historyAssignment.data.id}`,
    registrarToken,
    "PUT",
    {
      programId: fixture.programAId,
      yearLevel: "1st Year",
      semester: "1st Semester",
      subjectId: fixture.subjectId,
      classification: "Minor",
    },
  );
  assert.equal(editedHistoryAssignment.status, 200);
  assert.equal(editedHistoryAssignment.data.classification, "Minor");

  const newEnrollment = await request("/api/enrollments", registrarToken, "POST", {
    studentId: fixture.newStudentNumber,
    offeringIds: [fixture.currentOfferingId],
  });
  assert.equal(newEnrollment.status, 201, JSON.stringify(newEnrollment.data));
  assert.equal(newEnrollment.data[0]?.classification, "Minor");
  const newStudentCor = await request(`/api/cor/${fixture.newStudentNumber}`, registrarToken);
  assert.equal(newStudentCor.status, 200, JSON.stringify(newStudentCor.data));
  assert.equal(newStudentCor.data.subjects[0]?.classification, "Minor");
});

test("bulk curriculum creation applies one classification atomically", async () => {
  const id = crypto.randomUUID();
  const subjectIds = [crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID()];
  const db = openTestDatabase();
  for (const [index, subjectId] of subjectIds.entries()) {
    await dbRun(db, "INSERT INTO subjects (id, code, title, units) VALUES (?, ?, ?, ?)", [
      subjectId,
      `BULK-${index}-${id.slice(0, 8)}`,
      `Bulk curriculum subject ${index + 1}`,
      3,
    ]);
  }
  await closeDatabase(db);

  const payload = {
    programId: fixture.programAId,
    yearLevel: "1st Year",
    semester: "1st Semester",
    classification: "Minor",
  };
  const missingSubject = await request("/api/curriculum/bulk", registrarToken, "POST", {
    ...payload,
    subjectIds: [subjectIds[0], crypto.randomUUID()],
  });
  assert.equal(missingSubject.status, 404);
  const invalidClassification = await request("/api/curriculum/bulk", registrarToken, "POST", {
    ...payload,
    subjectIds: [subjectIds[2]],
    classification: "Core",
  });
  assert.equal(invalidClassification.status, 400);
  const afterMissingSubject = await request(
    `/api/curriculum?programId=${fixture.programAId}`,
    registrarToken,
  );
  assert.ok(!afterMissingSubject.data.some((item) => item.subjectId === subjectIds[0]));

  const created = await request("/api/curriculum/bulk", registrarToken, "POST", {
    ...payload,
    subjectIds: subjectIds.slice(0, 2),
  });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  assert.equal(created.data.length, 2);
  assert.ok(created.data.every((item) => item.classification === "Minor"));

  const duplicate = await request("/api/curriculum/bulk", registrarToken, "POST", {
    ...payload,
    subjectIds: [subjectIds[1], subjectIds[2]],
  });
  assert.equal(duplicate.status, 400);
  const afterDuplicate = await request(
    `/api/curriculum?programId=${fixture.programAId}`,
    registrarToken,
  );
  assert.ok(!afterDuplicate.data.some((item) => item.subjectId === subjectIds[2]));

  const repeatedSubject = await request("/api/curriculum/bulk", registrarToken, "POST", {
    ...payload,
    subjectIds: [subjectIds[2], subjectIds[2]],
  });
  assert.equal(repeatedSubject.status, 400);
});

test("academic metadata and dashboard counts remain consistent with distinct current-term students", async () => {
  const metadata = await request("/api/meta/academic-structure", adminToken);
  assert.equal(metadata.status, 200);
  assert.deepEqual(
    metadata.data.years.map((year) => year.code),
    ["2024-2025", "2025-2026"],
  );
  for (const year of metadata.data.years) {
    const yearSemesters = metadata.data.semesters.filter(
      (semester) => semester.academicYearId === year.id,
    );
    assert.ok(yearSemesters.some((semester) => semester.name === "First Semester"));
    assert.ok(yearSemesters.some((semester) => semester.name === "Second Semester"));
  }
  assert.equal(metadata.data.currentContext.academicYearId, fixture.yearId);
  assert.equal(metadata.data.currentContext.semesterId, fixture.semesterOneId);

  const rejectedInactiveYear = await request("/api/settings", adminToken, "PUT", {
    academicYear: "2027-2028",
    semester: "First Semester",
  });
  assert.equal(rejectedInactiveYear.status, 400);

  const analytics = await request("/api/dashboard/analytics", adminToken);
  assert.equal(analytics.status, 200);
  const db = openTestDatabase();
  let expectedSummaryEnrolled;
  try {
    const result = await dbGet(
      db,
      `WITH eligible_students AS (
         SELECT DISTINCT s.id
         FROM students s JOIN users u ON u.id = s.userId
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
                  ) AS rowNumber
           FROM enrollments e
           JOIN subjectOfferings o ON o.id = e.subjectOfferingId
           WHERE e.status IN ('enrolled', 'completed')
             AND o.academicYearId = ? AND o.semesterId = ?
         )
         WHERE rowNumber = 1
       )
       SELECT COUNT(DISTINCT CASE WHEN enrollment.studentId IS NOT NULL THEN es.id END) AS count
       FROM eligible_students es
       LEFT JOIN current_enrollment enrollment ON enrollment.studentId = es.id`,
      [fixture.yearId, fixture.semesterOneId],
    );
    expectedSummaryEnrolled = Number(result.count);
  } finally {
    await closeDatabase(db);
  }
  assert.equal(
    analytics.data.studentEnrollmentSummary.enrolled,
    expectedSummaryEnrolled,
    JSON.stringify(analytics.data.studentEnrollmentSummary),
  );
  const expectedAnnualStudents = baselineReport.annualStudents + 5;
  const adminDashboard = await request("/api/dashboard/admin", adminToken);
  assert.equal(adminDashboard.status, 200);
  assert.equal(adminDashboard.data.totalStudents, expectedAnnualStudents);
  const registrarDashboard = await request("/api/dashboard/registrar", registrarToken);
  assert.equal(registrarDashboard.status, 200);
  assert.equal(registrarDashboard.data.activeStudents, expectedAnnualStudents);
});

test("registrar activity descriptions resolve records without exposing raw details", async () => {
  const db = openTestDatabase();
  const actor = await dbGet(db, "SELECT id FROM users WHERE role = 'admin' LIMIT 1");
  const student = await dbGet(db, "SELECT firstName, lastName FROM students WHERE studentId = ?", [
    fixture.studentNumber,
  ]);
  const subject = await dbGet(
    db,
    `SELECT sub.code
     FROM subjectOfferings offering
     JOIN subjects sub ON sub.id = offering.subjectId
     WHERE offering.id = ?`,
    [fixture.currentOfferingId],
  );
  const rawDetails = `${fixture.studentNumber} / ${fixture.currentOfferingId} / 2026-12-07 -> present`;
  const activityTimestamp = new Date(Date.now() + 60000).toISOString();
  await dbRun(
    db,
    `INSERT INTO activityLogs (id, actorId, actorName, action, details, role, createdAt)
     VALUES (?, ?, 'registrar', 'Created attendance', ?, 'registrar', ?)`,
    [crypto.randomUUID(), actor.id, rawDetails, activityTimestamp],
  );
  await closeDatabase(db);

  const dashboard = await request("/api/dashboard/registrar", registrarToken);
  assert.equal(dashboard.status, 200);
  const activity = dashboard.data.recentActivities.find((item) =>
    item.message.includes(fixture.studentNumber),
  );
  assert.ok(activity, JSON.stringify(dashboard.data.recentActivities));
  assert.equal(
    activity.message,
    `${student.firstName} ${student.lastName} (${fixture.studentNumber}) was marked Present for ${subject.code}.`,
  );
  assert.ok(activity.actor);
  assert.equal(activity.date, activityTimestamp);
  assert.equal(JSON.stringify(dashboard.data).includes(rawDetails), false);
  assert.equal(JSON.stringify(dashboard.data).includes(fixture.currentOfferingId), false);
});
