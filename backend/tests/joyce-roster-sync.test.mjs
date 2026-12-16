import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { copyFile, mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import jwt from "jsonwebtoken";
import sqlite3 from "sqlite3";
import { after, before, test } from "node:test";
import { hashPassword } from "../password-auth.js";

const backendDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const sourceDatabase = path.resolve(backendDir, "..", "database", "piat.db");
const jwtSecret = "piat_joyce_roster_sync_isolated_test_secret";
const disposablePassword = "Joyce-Roster-Test-Only-2026!";
let tempDir;
let databasePath;
let baseUrl;
let serverProcess;
let joyce;
let joyceToken;
let otherFacultyToken;
let otherFacultyOfferingId;
let offerings;
let rosterOfferings;
let studentsByOffering;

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
  return { status: response.status, data: text ? JSON.parse(text) : null };
}

async function waitForBackend() {
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    if (serverProcess.exitCode !== null) {
      throw new Error(`Isolated roster backend exited with code ${serverProcess.exitCode}`);
    }
    try {
      const response = await fetch(`${baseUrl}/api/faculty/offerings`);
      if (response.status === 401) return;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
  throw new Error("Isolated roster backend did not become ready");
}

before(async () => {
  tempDir = await mkdtemp(path.join(os.tmpdir(), "piat-joyce-roster-"));
  databasePath = path.join(tempDir, "piat-roster-test.db");
  await copyFile(sourceDatabase, databasePath);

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

  const db = openTestDatabase();
  joyce = await dbGet(
    db,
    `SELECT u.id AS userId, u.email, f.id AS facultyId
     FROM faculty f JOIN users u ON u.id = f.userId
     WHERE f.employeeId = ?`,
    ["2026-0803"],
  );
  assert.ok(joyce, "Joyce's existing faculty account must be present in the copied database");
  await dbRun(db, "UPDATE users SET password = ? WHERE id = ?", [
    hashPassword(disposablePassword),
    joyce.userId,
  ]);
  const otherFaculty = await dbGet(
    db,
    `SELECT u.id AS userId, f.id AS facultyId, o.id AS offeringId
     FROM faculty f
     JOIN users u ON u.id = f.userId
     JOIN subjectOfferings o ON o.facultyId = f.id
     WHERE u.status = 'active' AND f.id != ?
     ORDER BY f.id, o.id LIMIT 1`,
    [joyce.facultyId],
  );
  assert.ok(otherFaculty, "the copied database must contain another faculty account");
  otherFacultyOfferingId = otherFaculty.offeringId;
  offerings = await dbAll(
    db,
    `SELECT o.id, o.status, s.code AS subjectCode, ay.code AS academicYear,
            sem.name AS semester
     FROM subjectOfferings o
     JOIN subjects s ON s.id = o.subjectId
     JOIN academicYears ay ON ay.id = o.academicYearId
     JOIN semesters sem ON sem.id = o.semesterId
     WHERE o.facultyId = ? AND o.id NOT LIKE 'demo-joyce-offering-%'
     ORDER BY s.code`,
    [joyce.facultyId],
  );
  studentsByOffering = new Map();
  for (const offering of offerings) {
    const enrolled = await dbAll(
      db,
      `SELECT s.id, s.studentId
       FROM enrollments e JOIN students s ON s.id = e.studentId
       WHERE e.subjectOfferingId = ? AND e.status = 'enrolled'
       ORDER BY s.studentId`,
      [offering.id],
    );
    const allStatuses = await dbAll(
      db,
      `SELECT s.studentId, e.status
       FROM enrollments e JOIN students s ON s.id = e.studentId
       WHERE e.subjectOfferingId = ?
       ORDER BY s.studentId`,
      [offering.id],
    );
    studentsByOffering.set(offering.id, { enrolled, allStatuses });
  }
  rosterOfferings = offerings.filter(
    (offering) =>
      studentsByOffering.get(offering.id).enrolled.length === 5 &&
      studentsByOffering.get(offering.id).allStatuses.length === 6 &&
      studentsByOffering
        .get(offering.id)
        .allStatuses.some((student) => student.status === "completed"),
  );
  assert.equal(rosterOfferings.length, 8);
  await closeDatabase(db);

  const login = await request(
    "POST",
    "/api/users/login",
    { email: joyce.email, password: disposablePassword },
  );
  assert.equal(login.status, 200, JSON.stringify(login.data));
  assert.equal(login.data.id, joyce.userId);
  joyceToken = login.data.token;
  otherFacultyToken = jwt.sign({ id: otherFaculty.userId, role: "faculty" }, jwtSecret, {
    expiresIn: "5m",
  });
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

test("Joyce's web and mobile faculty APIs share offerings and exact enrolled rosters", async () => {
  assert.equal(offerings.length, 26);
  assert.ok(offerings.every((offering) => offering.status === "active"));
  assert.ok(
    offerings.every((offering) =>
      ["2024-2025", "2025-2026"].includes(offering.academicYear),
    ),
  );
  assert.ok(
    offerings.every((offering) =>
      ["First Semester", "Second Semester"].includes(offering.semester),
    ),
  );
  const periodOfferings = offerings.filter(
    (offering) =>
      offering.academicYear === "2025-2026" && offering.semester === "First Semester",
  );

  const assigned = await request(
    "GET",
    "/api/faculty/offerings?academicYear=2025-2026&semester=First%20Semester",
    undefined,
    joyceToken,
  );
  assert.equal(assigned.status, 200, JSON.stringify(assigned.data));
  assert.deepEqual(
    assigned.data.map((offering) => offering.id).sort(),
    periodOfferings.map((offering) => offering.id).sort(),
  );
  const restrictedStudentList = await request("GET", "/api/students", undefined, joyceToken);
  assert.equal(restrictedStudentList.status, 403);

  for (const offering of rosterOfferings) {
    const expected = studentsByOffering.get(offering.id);
    const roster = await request(
      "GET",
      `/api/faculty/subjects/${encodeURIComponent(offering.id)}/students`,
      undefined,
      joyceToken,
    );
    assert.equal(roster.status, 200, `${offering.subjectCode}: ${JSON.stringify(roster.data)}`);
    const actualIds = roster.data.map((student) => student.studentId).sort();
    assert.deepEqual(actualIds, expected.enrolled.map((student) => student.studentId).sort());
    assert.equal(new Set(actualIds).size, actualIds.length, `${offering.subjectCode} has no duplicates`);
    assert.equal(actualIds.length, 5, `${offering.subjectCode} roster size`);
    assert.equal(expected.allStatuses.length, 6, `${offering.subjectCode} includes one completed record`);
    assert.equal(assigned.data.find((item) => item.id === offering.id).enrolledStudentCount, 5);
    const legacyEnrollments = await request(
      "GET",
      `/api/enrollments?offeringId=${encodeURIComponent(offering.id)}`,
      undefined,
      joyceToken,
    );
    assert.equal(legacyEnrollments.status, 200);
    assert.equal(
      legacyEnrollments.data.data.length,
      6,
      JSON.stringify(legacyEnrollments.data),
    );
  }
});

test("roster refresh reflects backend enrollment changes without changing the source database", async () => {
  const offering = rosterOfferings[0];
  const student = studentsByOffering.get(offering.id).enrolled[0];
  const db = openTestDatabase();
  await dbRun(
    db,
    "UPDATE enrollments SET status = 'dropped' WHERE subjectOfferingId = ? AND studentId = ?",
    [offering.id, student.id],
  );
  await closeDatabase(db);

  try {
    const refreshed = await request(
      "GET",
      `/api/faculty/subjects/${encodeURIComponent(offering.id)}/students`,
      undefined,
      joyceToken,
    );
    assert.equal(refreshed.status, 200, JSON.stringify(refreshed.data));
    assert.ok(!refreshed.data.some((item) => item.studentId === student.studentId));
    assert.equal(refreshed.data.length, 4);
  } finally {
    const restoreDb = openTestDatabase();
    await dbRun(
      restoreDb,
      "UPDATE enrollments SET status = 'enrolled' WHERE subjectOfferingId = ? AND studentId = ?",
      [offering.id, student.id],
    );
    await closeDatabase(restoreDb);
  }
});

test("attendance accepts enrolled students, rejects completed students, and syncs idempotently", async () => {
  const offering = rosterOfferings[0];
  const eligible = studentsByOffering.get(offering.id).enrolled[0];
  const completed = studentsByOffering
    .get(offering.id)
    .allStatuses.find((student) => student.status === "completed");
  assert.ok(completed);

  const attendance = {
    studentId: eligible.studentId,
    subjectOfferingId: offering.id,
    date: "2099-12-29",
    status: "present",
    time: "09:00",
  };
  const first = await request("POST", "/api/attendance", attendance, joyceToken);
  assert.equal(first.status, 201, JSON.stringify(first.data));
  const duplicate = await request("POST", "/api/attendance", attendance, joyceToken);
  assert.equal(duplicate.status, 200, JSON.stringify(duplicate.data));
  assert.equal(duplicate.data.id, first.data.id);

  const completedAttempt = await request(
    "POST",
    "/api/attendance",
    { ...attendance, studentId: completed.studentId, date: "2099-12-30" },
    joyceToken,
  );
  assert.equal(completedAttempt.status, 403, JSON.stringify(completedAttempt.data));

  const bulk = await request(
    "POST",
    "/api/attendance/bulk",
    { records: [{ ...attendance, localId: "offline-duplicate" }] },
    joyceToken,
  );
  assert.equal(bulk.status, 200, JSON.stringify(bulk.data));
  assert.equal(bulk.data[0].status, "updated");
  const duplicateBulkSync = await request(
    "POST",
    "/api/attendance/bulk",
    { records: [{ ...attendance, localId: "offline-duplicate" }] },
    joyceToken,
  );
  assert.equal(duplicateBulkSync.status, 200, JSON.stringify(duplicateBulkSync.data));
  assert.equal(duplicateBulkSync.data[0].status, "updated");
  assert.equal(duplicateBulkSync.data[0].id, first.data.id);
  const db = openTestDatabase();
  const matchingRows = await dbGet(
    db,
    `SELECT COUNT(*) AS count FROM attendance
     WHERE studentId = ? AND subjectOfferingId = ? AND date = ?`,
    [eligible.id, offering.id, attendance.date],
  );
  await closeDatabase(db);
  assert.equal(matchingRows.count, 1);
});

test("faculty ownership prevents reading another faculty's offering roster", async () => {
  const forbidden = await request(
    "GET",
    `/api/faculty/subjects/${encodeURIComponent(otherFacultyOfferingId)}/students`,
    undefined,
    joyceToken,
  );
  assert.equal(forbidden.status, 403, JSON.stringify(forbidden.data));

  const reverseForbidden = await request(
    "GET",
    `/api/faculty/subjects/${encodeURIComponent(offerings[0].id)}/students`,
    undefined,
    otherFacultyToken,
  );
  assert.equal(reverseForbidden.status, 403, JSON.stringify(reverseForbidden.data));
});
