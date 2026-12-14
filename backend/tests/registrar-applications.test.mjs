import assert from "node:assert/strict";
import crypto from "node:crypto";
import jwt from "jsonwebtoken";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { copyFile, mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sqlite3 from "sqlite3";
import { after, before, test } from "node:test";

const here = path.dirname(fileURLToPath(import.meta.url));
const backendDir = path.resolve(here, "..");
const sourceDatabase = path.resolve(backendDir, "..", "database", "piat.db");
const jwtSecret = "registrar_applications_test_secret_1234567890";
let tempDir;
let databasePath;
let baseUrl;
let serverProcess;
let adminToken;
let studentToken;
let fixture;
const applicationIds = [];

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

async function getFixtureOfferings(db) {
  return dbAll(
    db,
    `SELECT MIN(o.id) AS id, o.subjectId
     FROM subjectOfferings o
     JOIN sections section ON section.id = o.sectionId
     WHERE section.programId = ? AND section.yearLevel = ?
       AND section.academicYearId = ? AND section.semesterId = ?
       AND section.status = 'active' AND o.status = 'active'
     GROUP BY o.subjectId
     ORDER BY o.subjectId`,
    [fixture.programId, fixture.yearLevel, fixture.academicYearId, fixture.semesterId],
  );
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
  return { status: response.status, data, text };
}

async function waitForBackend() {
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`${baseUrl}/api/users`);
      if (response.status === 401) return;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
  throw new Error("Isolated applications backend did not become ready");
}

async function seedApplication(
  db,
  index,
  submittedAt,
  { incomplete = false, formulaName = false } = {},
) {
  const id = crypto.randomUUID();
  const studentId = `APP-${String(index).padStart(5, "0")}`;
  const firstName = formulaName ? '=HYPERLINK("https://example.test")' : `UniqueApplicant${index}`;
  const values = {
    id,
    studentId,
    firstName,
    lastName: `Candidate${String(index).padStart(5, "0")}`,
    email: `applicant${index}@example.test`,
    password: "isolated-test-password-hash",
    gender: "Female",
    dob: "2005-04-03",
    civilStatus: "Single",
    nationality: "Filipino",
    educationLevel: "College",
    contactNumber: incomplete ? null : "09123456789",
    address: "Isolated test address",
    region: "Region I",
    province: "Test Province",
    city: "Test City",
    barangay: "Test Barangay",
    zip: "1000",
    parentName: "Test Parent",
    parentRelationship: "Parent",
    parentContact: "09123456789",
    status: "pending",
    submittedAt,
  };
  await dbRun(
    db,
    `INSERT INTO students
      (id, studentId, firstName, lastName, email, password, gender, dob, civilStatus,
       nationality, educationLevel, contactNumber, address, region, province, city,
       barangay, zip, parentName, parentRelationship, parentContact, status, submittedAt)
     VALUES
      (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      values.id,
      values.studentId,
      values.firstName,
      values.lastName,
      values.email,
      values.password,
      values.gender,
      values.dob,
      values.civilStatus,
      values.nationality,
      values.educationLevel,
      values.contactNumber,
      values.address,
      values.region,
      values.province,
      values.city,
      values.barangay,
      values.zip,
      values.parentName,
      values.parentRelationship,
      values.parentContact,
      values.status,
      values.submittedAt,
    ],
  );
  await dbRun(
    db,
    `INSERT INTO studentRegistrationApplications
      (studentId, programId, yearLevel, semesterId, academicYearId, submittedAt)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [
      id,
      fixture.programId,
      fixture.yearLevel,
      fixture.semesterId,
      fixture.academicYearId,
      submittedAt,
    ],
  );
  applicationIds[index] = { id, studentId };
  return applicationIds[index];
}

before(async () => {
  tempDir = await mkdtemp(path.join(os.tmpdir(), "piat-registrar-applications-"));
  databasePath = path.join(tempDir, "piat-test.db");
  await copyFile(sourceDatabase, databasePath);

  const db = openTestDatabase();
  await dbRun(db, "DELETE FROM studentRegistrationApplications");
  assert.equal(
    (await dbGet(db, "SELECT COUNT(*) AS count FROM studentRegistrationApplications")).count,
    0,
    "application fixture must start without copied application records",
  );
  const admin = await dbGet(db, "SELECT id FROM users WHERE role = 'admin' LIMIT 1");
  assert.ok(admin, "the isolated database copy must contain an administrator account");
  adminToken = jwt.sign({ id: admin.id, role: "admin" }, jwtSecret, { expiresIn: "1h" });

  const studentUserId = crypto.randomUUID();
  await dbRun(
    db,
    `INSERT INTO users (id, userId, username, email, password, firstName, lastName, role, status, createdAt)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'student', 'active', ?)`,
    [
      studentUserId,
      `TEST-${studentUserId.slice(0, 8)}`,
      `test-${studentUserId.slice(0, 8)}`,
      `${studentUserId}@example.test`,
      "isolated-test-hash",
      "Unauthorized",
      "Student",
      Date.now(),
    ],
  );
  studentToken = jwt.sign({ id: studentUserId, role: "student" }, jwtSecret, { expiresIn: "1h" });

  fixture = await dbGet(
    db,
    `SELECT program.id AS programId, program.name AS program, curriculum.yearLevel,
            academicYear.id AS academicYearId, academicYear.code AS academicYear,
            semester.id AS semesterId, semester.name AS semester
     FROM curriculum
     JOIN programs program ON program.id = curriculum.programId AND program.status = 'active'
     JOIN academicYears academicYear ON academicYear.status = 'active'
     JOIN semesters semester ON semester.academicYearId = academicYear.id
       AND (semester.code = curriculum.semester OR semester.code LIKE curriculum.semester || ' (%')
     LIMIT 1`,
  );
  assert.ok(fixture, "the isolated database copy must contain a usable curriculum term");

  const baseTimestamp = Date.UTC(2026, 0, 1);
  for (let index = 1; index <= 105; index += 1) {
    await seedApplication(db, index, baseTimestamp + index * 24 * 60 * 60 * 1000, {
      incomplete: index === 3,
      formulaName: index === 6,
    });
  }
  await closeDatabase(db);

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
});

after(async () => {
  if (serverProcess && !serverProcess.killed) {
    serverProcess.kill();
    await new Promise((resolve) => serverProcess.once("exit", resolve));
  }
  if (tempDir) await rm(tempDir, { recursive: true, force: true });
});

test("application endpoints require authorized registrar or admin roles", async () => {
  assert.equal((await request("GET", "/api/registrar/applications")).status, 401);
  assert.equal(
    (await request("GET", "/api/registrar/applications", null, studentToken)).status,
    403,
  );
  assert.equal(
    (await request("GET", "/api/registrar/applications/export", null, studentToken)).status,
    403,
  );
});

test("lists joined application fields and paginates beyond 100 records", async () => {
  const first = await request(
    "GET",
    "/api/registrar/applications?page=1&pageSize=100",
    null,
    adminToken,
  );
  assert.equal(first.status, 200);
  assert.equal(first.data.total, 105);
  assert.equal(first.data.data.length, 100);
  assert.equal(first.data.statusCounts.pending, 105);
  assert.equal(first.data.data[0].program, fixture.program);
  assert.equal(first.data.data[0].yearLevel, fixture.yearLevel);
  assert.equal(first.data.data[0].academicYear, fixture.academicYear);
  assert.equal(first.data.data[0].semester, fixture.semester);
  assert.equal(
    first.data.data[0].id,
    applicationIds[1].id,
    "default ordering must start with the oldest pending application",
  );

  const second = await request(
    "GET",
    "/api/registrar/applications?page=2&pageSize=100",
    null,
    adminToken,
  );
  assert.equal(second.status, 200);
  assert.equal(second.data.data.length, 5);
  assert.equal(second.data.data[0].id, applicationIds[101].id);
  for (const pageSize of [10, 25, 50, 100]) {
    const result = await request(
      "GET",
      `/api/registrar/applications?page=1&pageSize=${pageSize}`,
      null,
      adminToken,
    );
    assert.equal(result.data.data.length, pageSize);
  }
  const allRows = await request(
    "GET",
    "/api/registrar/applications?pageSize=all",
    null,
    adminToken,
  );
  assert.equal(allRows.data.data.length, 105);
});

test("searches by name, email, program, and student ID", async () => {
  for (const [search, expectedId] of [
    ["UniqueApplicant50", applicationIds[50].id],
    ["applicant50@example.test", applicationIds[50].id],
    [fixture.program, null],
    [applicationIds[50].studentId, applicationIds[50].id],
  ]) {
    const result = await request(
      "GET",
      `/api/registrar/applications?search=${encodeURIComponent(search)}&pageSize=10`,
      null,
      adminToken,
    );
    assert.equal(result.status, 200);
    if (expectedId)
      assert.ok(
        result.data.data.some((row) => row.id === expectedId),
        search,
      );
    else assert.ok(result.data.total > 0, search);
  }
});

test("sorts the complete result set and applies combined filters", async () => {
  const firstPage = await request(
    "GET",
    "/api/registrar/applications?page=1&pageSize=10&sortBy=submittedAt&sortDirection=desc",
    null,
    adminToken,
  );
  const secondPage = await request(
    "GET",
    "/api/registrar/applications?page=2&pageSize=10&sortBy=submittedAt&sortDirection=desc",
    null,
    adminToken,
  );
  assert.equal(firstPage.data.data[0].id, applicationIds[105].id);
  assert.ok(firstPage.data.data[9].submittedAt > secondPage.data.data[0].submittedAt);

  for (const column of ["studentName", "submittedAt", "program", "yearLevel", "status"]) {
    const first = await request(
      "GET",
      `/api/registrar/applications?page=1&pageSize=10&sortBy=${column}&sortDirection=asc`,
      null,
      adminToken,
    );
    const second = await request(
      "GET",
      `/api/registrar/applications?page=2&pageSize=10&sortBy=${column}&sortDirection=asc`,
      null,
      adminToken,
    );
    assert.equal(first.status, 200, column);
    assert.equal(second.status, 200, column);
    assert.notEqual(first.data.data[9].id, second.data.data[0].id, column);
  }

  const target = applicationIds[50];
  const filtered = await request(
    "GET",
    `/api/registrar/applications?status=pending&programId=${fixture.programId}&yearLevel=${encodeURIComponent(fixture.yearLevel)}&academicYearId=${fixture.academicYearId}&semesterId=${fixture.semesterId}&submittedFrom=2026-02-20&submittedTo=2026-02-21&search=${target.studentId}`,
    null,
    adminToken,
  );
  assert.equal(filtered.status, 200);
  assert.equal(filtered.data.total, 1);
  assert.equal(filtered.data.data[0].id, target.id);
});

test("approves valid applications through enrollment and blocks incomplete or duplicate approval", async () => {
  const valid = applicationIds[1];
  const approved = await request(
    "POST",
    `/api/registrar/applications/${valid.id}/action`,
    { action: "approve" },
    adminToken,
  );
  assert.equal(approved.status, 200, JSON.stringify(approved.data));
  assert.equal(approved.data.application.status, "approved");

  const db = openTestDatabase();
  const student = await dbGet(db, "SELECT status FROM students WHERE id = ?", [valid.id]);
  const enrollments = await dbGet(
    db,
    "SELECT COUNT(*) AS count FROM enrollments WHERE studentId = ?",
    [valid.id],
  );
  const expectedOfferings = await getFixtureOfferings(db);
  assert.equal(student.status, "approved");
  assert.equal(
    enrollments.count,
    new Set(expectedOfferings.map((offering) => offering.subjectId)).size,
  );
  assert.equal(approved.data.application.enrollment.enrollmentStatus, "complete");
  await closeDatabase(db);

  const duplicate = await request(
    "POST",
    `/api/registrar/applications/${valid.id}/action`,
    { action: "approve" },
    adminToken,
  );
  assert.equal(duplicate.status, 409);

  const incomplete = applicationIds[3];
  const blocked = await request(
    "POST",
    `/api/registrar/applications/${incomplete.id}/action`,
    { action: "approve" },
    adminToken,
  );
  assert.equal(blocked.status, 400);
  assert.match(blocked.data.error, /incomplete/i);

  const afterFailure = openTestDatabase();
  const unchanged = await dbGet(afterFailure, "SELECT status FROM students WHERE id = ?", [
    incomplete.id,
  ]);
  const noEnrollment = await dbGet(
    afterFailure,
    "SELECT COUNT(*) AS count FROM enrollments WHERE studentId = ?",
    [incomplete.id],
  );
  assert.equal(unchanged.status, "pending");
  assert.equal(noEnrollment.count, 0);
  await closeDatabase(afterFailure);
});

test("registration approval reconciles a single existing enrollment", async () => {
  const application = applicationIds[7];
  const db = openTestDatabase();
  const offerings = await getFixtureOfferings(db);
  assert.ok(offerings.length > 1, "the fixture term should have multiple active offerings");
  await dbRun(
    db,
    `INSERT INTO enrollments (id, studentId, subjectOfferingId, status, enrolledAt)
     VALUES (?, ?, ?, 'enrolled', ?)`,
    [crypto.randomUUID(), application.id, offerings[0].id, Date.now()],
  );
  await closeDatabase(db);

  const response = await request(
    "POST",
    `/api/registrar/applications/${application.id}/action`,
    { action: "approve" },
    adminToken,
  );
  assert.equal(response.status, 200, JSON.stringify(response.data));
  assert.equal(response.data.application.enrollment.enrollmentStatus, "complete");

  const verifyDb = openTestDatabase();
  const enrollmentCount = await dbGet(
    verifyDb,
    "SELECT COUNT(*) AS count FROM enrollments WHERE studentId = ?",
    [application.id],
  );
  assert.equal(
    enrollmentCount.count,
    new Set(offerings.map((offering) => offering.subjectId)).size,
  );
  await closeDatabase(verifyDb);
});

test("requires rejection reason and stores rejection status and note", async () => {
  const application = applicationIds[2];
  const missingReason = await request(
    "POST",
    `/api/registrar/applications/${application.id}/action`,
    { action: "reject" },
    adminToken,
  );
  assert.equal(missingReason.status, 400);
  const rejected = await request(
    "POST",
    `/api/registrar/applications/${application.id}/action`,
    { action: "reject", reason: "Documents could not be verified." },
    adminToken,
  );
  assert.equal(rejected.status, 200);
  const db = openTestDatabase();
  const row = await dbGet(db, "SELECT status, reviewNote FROM students WHERE id = ?", [
    application.id,
  ]);
  assert.equal(row.status, "rejected");
  assert.equal(row.reviewNote, "Documents could not be verified.");
  await closeDatabase(db);
});

test("bulk actions isolate records, report failures, and reject eligible records", async () => {
  const partiallySeeded = applicationIds[4];
  const setupDb = openTestDatabase();
  const offerings = await getFixtureOfferings(setupDb);
  assert.ok(offerings.length > 2, "the fixture term should have enough offerings for this case");
  const missingSubjectId = offerings[offerings.length - 1].subjectId;
  await dbRun(
    setupDb,
    `INSERT INTO enrollments (id, studentId, subjectOfferingId, status, enrolledAt)
     VALUES (?, ?, ?, 'enrolled', ?)`,
    [crypto.randomUUID(), partiallySeeded.id, offerings[0].id, Date.now()],
  );
  await dbRun(
    setupDb,
    `INSERT INTO enrollments (id, studentId, subjectOfferingId, status, enrolledAt)
     VALUES (?, ?, ?, 'enrolled', ?)`,
    [crypto.randomUUID(), partiallySeeded.id, offerings[1].id, Date.now()],
  );
  await dbRun(
    setupDb,
    `UPDATE subjectOfferings SET status = 'inactive'
     WHERE subjectId = ? AND academicYearId = ? AND semesterId = ?`,
    [missingSubjectId, fixture.academicYearId, fixture.semesterId],
  );
  await closeDatabase(setupDb);

  const bulkApprove = await request(
    "POST",
    "/api/registrar/applications/bulk",
    { action: "approve", applicationIds: [applicationIds[4].id, applicationIds[3].id] },
    adminToken,
  );
  assert.equal(bulkApprove.status, 200);
  assert.equal(bulkApprove.data.successful.length, 1);
  assert.equal(
    bulkApprove.data.successful[0].enrollment.enrollmentStatus,
    "partial",
    "approval should identify curriculum subjects without active offerings",
  );
  assert.equal(bulkApprove.data.failed.length, 1);
  assert.equal(bulkApprove.data.failed[0].id, applicationIds[3].id);

  const restoreDb = openTestDatabase();
  await dbRun(
    restoreDb,
    `UPDATE subjectOfferings SET status = 'active'
     WHERE subjectId = ? AND academicYearId = ? AND semesterId = ?`,
    [missingSubjectId, fixture.academicYearId, fixture.semesterId],
  );
  const reconciledCount = await dbGet(
    restoreDb,
    "SELECT COUNT(*) AS count FROM enrollments WHERE studentId = ?",
    [partiallySeeded.id],
  );
  assert.equal(
    reconciledCount.count,
    new Set(offerings.map((offering) => offering.subjectId)).size - 1,
  );
  await closeDatabase(restoreDb);

  const bulkReject = await request(
    "POST",
    "/api/registrar/applications/bulk",
    { action: "reject", reason: "Bulk test reason", applicationIds: [applicationIds[5].id] },
    adminToken,
  );
  assert.equal(bulkReject.status, 200);
  assert.equal(bulkReject.data.successful.length, 1);
  assert.equal(bulkReject.data.failed.length, 0);
});

test("exports filtered CSV safely and keeps counts synchronized", async () => {
  const application = applicationIds[6];
  const exportResult = await request(
    "GET",
    `/api/registrar/applications/export?search=${encodeURIComponent(application.studentId)}`,
    null,
    adminToken,
  );
  assert.equal(exportResult.status, 200);
  for (const heading of [
    "Student Name",
    "Student ID",
    "Email",
    "Program",
    "Year Level",
    "Academic Year",
    "Semester",
    "Submission Date",
    "Application Status",
  ]) {
    assert.ok(exportResult.text.includes(heading), heading);
  }
  assert.ok(exportResult.text.includes("'=HYPERLINK("), JSON.stringify(exportResult.text));
  assert.ok(!exportResult.text.includes("password"));
  assert.ok(!exportResult.text.includes("09123456789"));

  const counts = await request("GET", "/api/registrar/applications/counts", null, adminToken);
  assert.equal(counts.status, 200);
  assert.equal(counts.data.total, 105);
  assert.equal(counts.data.pending, 100);
  assert.equal(counts.data.approved, 3);
  assert.equal(counts.data.rejected, 2);
  const db = openTestDatabase();
  const sqlCounts = await dbAll(
    db,
    `SELECT LOWER(COALESCE(student.status, 'unknown')) AS status, COUNT(*) AS count
     FROM studentRegistrationApplications application
     JOIN students student ON student.id = application.studentId
     GROUP BY LOWER(COALESCE(student.status, 'unknown'))`,
  );
  const sqlCountsByStatus = Object.fromEntries(sqlCounts.map((row) => [row.status, row.count]));
  assert.equal(sqlCountsByStatus.pending, counts.data.pending);
  assert.equal(sqlCountsByStatus.approved, counts.data.approved);
  assert.equal(sqlCountsByStatus.rejected, counts.data.rejected);
  await closeDatabase(db);

  const dashboard = await request("GET", "/api/dashboard/registrar", null, adminToken);
  assert.equal(dashboard.status, 200);
  assert.equal(dashboard.data.pendingApplications, counts.data.pending);
});
