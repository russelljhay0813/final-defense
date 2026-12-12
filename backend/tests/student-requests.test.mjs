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
const jwtSecret = "student_requests_test_secret_123456789012345";
let tempDir;
let databasePath;
let baseUrl;
let serverProcess;
let studentToken;
let otherStudentToken;
let registrarToken;
let requestTypeId;
let fixture;

function openDatabase() {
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

function tokenFor(id, role, studentId = null) {
  return jwt.sign({ id, role, studentId }, jwtSecret, { expiresIn: "5m" });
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
  throw new Error("Student requests backend did not become ready");
}

before(async () => {
  tempDir = await mkdtemp(path.join(os.tmpdir(), "piat-student-requests-"));
  databasePath = path.join(tempDir, "requests.db");
  await copyFile(sourceDatabase, databasePath);
  const port = await findFreePort();
  baseUrl = `http://127.0.0.1:${port}`;
  serverProcess = spawn(process.execPath, ["index.js"], {
    cwd: backendDir,
    env: {
      ...process.env,
      DATABASE_URL: "",
      JWT_SECRET: jwtSecret,
      PIAT_DB_PATH: databasePath,
      PORT: String(port),
    },
    stdio: "ignore",
  });
  await waitForBackend();

  const db = openDatabase();
  try {
    const now = Date.now();
    const ids = {
      studentUser: crypto.randomUUID(),
      otherUser: crypto.randomUUID(),
      registrar: crypto.randomUUID(),
      student: crypto.randomUUID(),
      otherStudent: crypto.randomUUID(),
    };
    const insertUser = async (id, name, role, userId) =>
      dbRun(
        db,
        `INSERT INTO users (id, userId, username, email, password, firstName, lastName, role, status, createdAt)
         VALUES (?, ?, ?, ?, 'test-password-hash', ?, ?, ?, 'active', ?)`,
        [id, userId, userId, `${userId}@example.test`, name, "Tester", role, now],
      );
    await insertUser(ids.studentUser, "RequestStudent", "student", "REQ-STUDENT-01");
    await insertUser(ids.otherUser, "OtherStudent", "student", "REQ-STUDENT-02");
    await insertUser(ids.registrar, "RequestRegistrar", "registrar", "REQ-REG-01");
    const insertStudent = async (id, studentId, userId, firstName) =>
      dbRun(
        db,
        `INSERT INTO students (id, studentId, userId, firstName, lastName, email, password, educationLevel, status)
         VALUES (?, ?, ?, ?, 'Tester', ?, 'test-password-hash', 'College', 'active')`,
        [id, studentId, userId, firstName, `${studentId}@example.test`],
      );
    await insertStudent(ids.student, "REQ-STUDENT-01", ids.studentUser, "RequestStudent");
    await insertStudent(ids.otherStudent, "REQ-STUDENT-02", ids.otherUser, "OtherStudent");

    const program = await dbGet(db, "SELECT id FROM programs WHERE status = 'active' LIMIT 1");
    const academicYear = await dbGet(
      db,
      "SELECT id, code FROM academicYears WHERE status = 'active' ORDER BY code DESC LIMIT 1",
    );
    const semester = await dbGet(db, "SELECT id FROM semesters WHERE academicYearId = ? LIMIT 1", [
      academicYear.id,
    ]);
    for (const studentId of [ids.student, ids.otherStudent]) {
      await dbRun(
        db,
        `INSERT INTO studentRegistrationApplications
         (studentId, programId, yearLevel, semesterId, academicYearId, submittedAt)
         VALUES (?, ?, '1st Year', ?, ?, ?)`,
        [studentId, program.id, semester.id, academicYear.id, now],
      );
    }
    requestTypeId = (
      await dbGet(db, "SELECT id FROM studentRequestTypes WHERE status = 'active' LIMIT 1")
    ).id;
    fixture = { ...ids, academicYear: academicYear.code };
    studentToken = tokenFor(ids.studentUser, "student", "REQ-STUDENT-01");
    otherStudentToken = tokenFor(ids.otherUser, "student", "REQ-STUDENT-02");
    registrarToken = tokenFor(ids.registrar, "registrar");
  } finally {
    await closeDatabase(db);
  }
});

after(async () => {
  if (serverProcess?.pid && serverProcess.exitCode === null) {
    const exited = new Promise((resolve) => serverProcess.once("exit", resolve));
    serverProcess.kill();
    await exited;
  }
  if (tempDir) await rm(tempDir, { recursive: true, force: true });
});

test("student request review, ownership, notification, and approved export data", async () => {
  const invalid = await request(
    "POST",
    "/api/student-requests",
    { requestTypeId, purpose: " " },
    studentToken,
  );
  assert.equal(invalid.status, 400);

  const createdResponse = await request(
    "POST",
    "/api/student-requests",
    {
      requestTypeId,
      purpose: "I need an official enrollment record for a scholarship.",
      details: "Please include my current enrollment information.",
      subject: "Scholarship application",
      academicYear: fixture.academicYear,
    },
    studentToken,
  );
  assert.equal(createdResponse.status, 201);
  const created = createdResponse.data;
  assert.match(created.referenceNumber, /^PIAT-REQ-\d{4}-[A-F0-9-]+$/);
  assert.equal(created.status, "pending");
  assert.equal(created.studentNumber, "REQ-STUDENT-01");
  assert.equal(created.yearLevel, "1st Year");

  const registrarList = await request("GET", "/api/student-requests", undefined, registrarToken);
  assert.equal(registrarList.status, 200);
  assert.ok(
    registrarList.data.some((item) => item.id === created.id && item.purpose === created.purpose),
  );
  assert.equal(
    (await request("GET", `/api/student-requests/${created.id}/export`, undefined, studentToken))
      .status,
    409,
  );
  assert.equal(
    (await request("GET", `/api/student-requests/${created.id}`, undefined, otherStudentToken))
      .status,
    403,
  );
  assert.equal(
    (
      await request(
        "GET",
        `/api/student-requests/${created.id}/export`,
        undefined,
        otherStudentToken,
      )
    ).status,
    403,
  );
  assert.equal(
    (
      await request(
        "PUT",
        `/api/student-requests/${created.id}/status`,
        { status: "approved" },
        studentToken,
      )
    ).status,
    403,
  );

  const approvedResponse = await request(
    "PUT",
    `/api/student-requests/${created.id}/status`,
    { status: "approved", remarks: "Verified against the academic record." },
    registrarToken,
  );
  assert.equal(approvedResponse.status, 200);
  assert.equal(approvedResponse.data.status, "approved");
  assert.ok(approvedResponse.data.reviewedAt);

  const exportResponse = await request(
    "GET",
    `/api/student-requests/${created.id}/export`,
    undefined,
    studentToken,
  );
  assert.equal(exportResponse.status, 200);
  assert.equal(exportResponse.data.referenceNumber, created.referenceNumber);
  assert.equal(exportResponse.data.purpose, created.purpose);
  assert.equal(exportResponse.data.details, created.details);
  assert.equal(exportResponse.data.remarks, "Verified against the academic record.");
  assert.equal(exportResponse.data.status, "approved");
  assert.equal(
    (
      await request(
        "GET",
        `/api/student-requests/${created.id}/export`,
        undefined,
        otherStudentToken,
      )
    ).status,
    403,
  );
  assert.equal(
    (
      await request(
        "PUT",
        `/api/student-requests/${created.id}/status`,
        { status: "rejected", remarks: "Changed decision" },
        registrarToken,
      )
    ).status,
    409,
  );

  const notifications = await request("GET", "/api/notifications", undefined, studentToken);
  assert.equal(notifications.status, 200);
  assert.ok(
    notifications.data.some((item) => item.relatedId === created.id && item.type === "request"),
  );
});

test("rejected requests retain remarks and cannot be exported", async () => {
  const createdResponse = await request(
    "POST",
    "/api/student-requests",
    {
      requestTypeId,
      purpose: "Please correct my student record.",
      details: "My middle name is incorrect.",
    },
    otherStudentToken,
  );
  assert.equal(createdResponse.status, 201);
  const created = createdResponse.data;
  const rejected = await request(
    "PUT",
    `/api/student-requests/${created.id}/status`,
    { status: "rejected", remarks: "Please attach the required supporting record." },
    registrarToken,
  );
  assert.equal(rejected.status, 200);
  assert.equal(rejected.data.status, "rejected");
  assert.equal(rejected.data.remarks, "Please attach the required supporting record.");
  const exportResponse = await request(
    "GET",
    `/api/student-requests/${created.id}/export`,
    undefined,
    otherStudentToken,
  );
  assert.equal(exportResponse.status, 409);
});
