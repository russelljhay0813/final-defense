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
  const expectedAnnualStudents = baselineReport.annualStudents + 4;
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
