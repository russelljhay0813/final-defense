import assert from "node:assert/strict";
import crypto from "node:crypto";
import { execFileSync, spawn } from "node:child_process";
import { createServer } from "node:net";
import { copyFile, mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import jwt from "jsonwebtoken";
import sqlite3 from "sqlite3";
import { after, before, test } from "node:test";

const here = path.dirname(fileURLToPath(import.meta.url));
const backendDir = path.resolve(here, "..");
const sourceDatabase = path.resolve(backendDir, "..", "database", "piat.db");
const jwtSecret = "enrollment_workflow_test_secret_1234567890";
let tempDir;
let databasePath;
let baseUrl;
let serverProcess;
let adminToken;
let termFixture;
let studentSequence = 0;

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

async function request(method, route, body, token = adminToken) {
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
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`${baseUrl}/api/users`);
      if (response.status === 401) return;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
  throw new Error("Isolated enrollment backend did not become ready");
}

async function seedStudent(db) {
  studentSequence += 1;
  const id = crypto.randomUUID();
  const studentId = `WF-${String(studentSequence).padStart(5, "0")}`;
  await dbRun(
    db,
    `INSERT INTO students
       (id, studentId, firstName, lastName, password, educationLevel, status, submittedAt)
     VALUES (?, ?, ?, ?, ?, 'College', 'approved', ?)`,
    [id, studentId, `Workflow${studentSequence}`, "Student", "isolated-test-hash", Date.now()],
  );
  await dbRun(
    db,
    `INSERT INTO enrollments (id, studentId, subjectOfferingId, status, enrolledAt)
     VALUES (?, ?, ?, 'enrolled', ?)`,
    [crypto.randomUUID(), id, termFixture.currentOfferingId, Date.now()],
  );
  await dbRun(
    db,
    `INSERT INTO grades
       (id, studentId, subjectOfferingId, grade, remarks, period, type, component,
        maxPoints, status, submittedAt)
     VALUES (?, ?, ?, 85, 'Passed', 'overall', 'overall', 'overall', 100, 'finalized', ?)`,
    [crypto.randomUUID(), id, termFixture.currentOfferingId, Date.now()],
  );
  return { id, studentId };
}

async function countTargetEnrollments(db, studentId) {
  const result = await dbGet(
    db,
    `SELECT COUNT(DISTINCT offering.subjectId) AS count
     FROM enrollments enrollment
     JOIN subjectOfferings offering ON offering.id = enrollment.subjectOfferingId
     JOIN sections section ON section.id = offering.sectionId
     WHERE enrollment.studentId = ?
       AND offering.academicYearId = ? AND offering.semesterId = ?
       AND section.programId = ? AND section.yearLevel = ?`,
    [
      studentId,
      termFixture.academicYearId,
      termFixture.targetSemesterId,
      termFixture.programId,
      termFixture.yearLevel,
    ],
  );
  return Number(result.count);
}

before(async () => {
  tempDir = await mkdtemp(path.join(os.tmpdir(), "piat-enrollment-workflow-"));
  databasePath = path.join(tempDir, "piat-test.db");
  await copyFile(sourceDatabase, databasePath);

  const db = openTestDatabase();
  const admin = await dbGet(db, "SELECT id FROM users WHERE role = 'admin' LIMIT 1");
  assert.ok(admin, "the isolated database copy must contain an administrator account");
  adminToken = jwt.sign({ id: admin.id, role: "admin" }, jwtSecret, { expiresIn: "1h" });

  const contexts = await dbAll(
    db,
    `SELECT DISTINCT academicYear.id AS academicYearId, academicYear.code AS academicYear,
            currentSemester.id AS currentSemesterId, currentSemester.name AS currentSemester,
            targetSemester.id AS targetSemesterId, targetSemester.name AS targetSemester,
            program.id AS programId, program.name AS program, section.yearLevel,
            currentOffering.id AS currentOfferingId, currentOffering.subjectId AS currentSubjectId
     FROM subjectOfferings currentOffering
     JOIN sections section ON section.id = currentOffering.sectionId
     JOIN programs program ON program.id = section.programId
     JOIN academicYears academicYear ON academicYear.id = currentOffering.academicYearId
     JOIN semesters currentSemester ON currentSemester.id = currentOffering.semesterId
     JOIN semesters targetSemester
       ON targetSemester.academicYearId = currentSemester.academicYearId
      AND targetSemester.sequence = 2
     WHERE currentOffering.status = 'active' AND section.status = 'active'
       AND currentSemester.sequence = 1
       AND academicYear.status = 'active'
       AND currentSemester.status = 'active'
       AND targetSemester.status = 'active'
     ORDER BY academicYear.code DESC, program.name, section.yearLevel`,
  );

  for (const context of contexts) {
    const targetOfferings = await dbAll(
      db,
      `SELECT DISTINCT offering.id, offering.subjectId, subject.code AS subjectCode
       FROM subjectOfferings offering
       JOIN sections section ON section.id = offering.sectionId
       JOIN subjects subject ON subject.id = offering.subjectId
       WHERE offering.academicYearId = ? AND offering.semesterId = ?
         AND section.programId = ? AND section.yearLevel = ?
         AND section.status = 'active' AND offering.status = 'active'
         AND EXISTS (
           SELECT 1 FROM curriculum curriculum
           WHERE curriculum.programId = section.programId
             AND curriculum.yearLevel = section.yearLevel
             AND curriculum.subjectId = offering.subjectId
             AND curriculum.semester IN ('2nd Semester', 'Second Semester')
         )
       ORDER BY subject.code, offering.id`,
      [context.academicYearId, context.targetSemesterId, context.programId, context.yearLevel],
    );
    const availableSubjectIds = new Set(
      targetOfferings
        .filter((offering) => offering.subjectId !== context.currentSubjectId)
        .map((offering) => offering.subjectId),
    );
    if (availableSubjectIds.size >= 2) {
      termFixture = {
        ...context,
        targetOfferings: targetOfferings.filter(
          (offering) => offering.subjectId !== context.currentSubjectId,
        ),
      };
      break;
    }
  }
  assert.ok(termFixture, "the isolated DB needs a term pair with multiple eligible offerings");
  const historicalSubject = termFixture.targetOfferings[1]?.subjectId;
  if (historicalSubject) {
    const historicalYear = await dbGet(db, "SELECT id FROM academicYears WHERE code = '2024-2025'");
    const historicalSemester = historicalYear
      ? await dbGet(db, "SELECT id FROM semesters WHERE academicYearId = ? AND sequence = 1", [
          historicalYear.id,
        ])
      : null;
    let historicalSection =
      historicalYear && historicalSemester
        ? await dbGet(
            db,
            `SELECT id FROM sections
             WHERE programId = ? AND yearLevel = ? AND academicYearId = ? AND semesterId = ?
             LIMIT 1`,
            [
              termFixture.programId,
              termFixture.yearLevel,
              historicalYear.id,
              historicalSemester.id,
            ],
          )
        : null;
    if (historicalYear && historicalSemester && !historicalSection) {
      historicalSection = { id: crypto.randomUUID() };
      await dbRun(
        db,
        `INSERT INTO sections
           (id, code, name, programId, yearLevel, semesterId, academicYearId, status, createdAt)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'active', ?)`,
        [
          historicalSection.id,
          `WF-HIST-${crypto.randomUUID().slice(0, 8)}`,
          `${termFixture.yearLevel} Workflow History`,
          termFixture.programId,
          termFixture.yearLevel,
          historicalSemester.id,
          historicalYear.id,
          Date.now(),
        ],
      );
    }
    if (historicalYear && historicalSemester && historicalSection) {
      const existingHistoricalOffering = await dbGet(
        db,
        `SELECT id FROM subjectOfferings
         WHERE subjectId = ? AND academicYearId = ? AND semesterId = ? AND sectionId = ?`,
        [historicalSubject, historicalYear.id, historicalSemester.id, historicalSection.id],
      );
      if (!existingHistoricalOffering) {
        await dbRun(
          db,
          `INSERT INTO subjectOfferings
             (id, subjectId, academicYearId, semesterId, sectionId, schedule, room, status, createdAt)
           VALUES (?, ?, ?, ?, ?, 'TBA', 'TBA', 'active', ?)`,
          [
            crypto.randomUUID(),
            historicalSubject,
            historicalYear.id,
            historicalSemester.id,
            historicalSection.id,
            Date.now(),
          ],
        );
      }
    }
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
  if (serverProcess && serverProcess.exitCode === null) {
    serverProcess.kill();
    await Promise.race([
      new Promise((resolve) => serverProcess.once("exit", resolve)),
      new Promise((resolve) => setTimeout(resolve, 5000)),
    ]);
  }
  if (tempDir) await rm(tempDir, { recursive: true, force: true });
});

test("student re-enrollment validates selections and explicitly reports partial enrollment", async () => {
  const setupDb = openTestDatabase();
  const student = await seedStudent(setupDb);
  await closeDatabase(setupDb);
  const offeringsResponse = await request(
    "GET",
    `/api/students/${student.studentId}/reenrollment-offerings`,
  );
  assert.equal(offeringsResponse.status, 200, JSON.stringify(offeringsResponse.data));
  assert.ok(offeringsResponse.data.offerings.length >= 2);

  const selected = offeringsResponse.data.offerings[0];
  const invalid = await request("POST", `/api/students/${student.studentId}/reenroll`, {
    offeringIds: [termFixture.currentOfferingId],
  });
  assert.equal(invalid.status, 400);

  const reenrolled = await request("POST", `/api/students/${student.studentId}/reenroll`, {
    offeringIds: [selected.id],
  });
  assert.equal(reenrolled.status, 200, JSON.stringify(reenrolled.data));
  assert.equal(reenrolled.data.enrollmentsCreated, 1);
  assert.equal(reenrolled.data.enrollmentStatus, "partial");

  const repeated = await request("POST", `/api/students/${student.studentId}/reenroll`, {
    offeringIds: [selected.id],
  });
  assert.equal(repeated.status, 200, JSON.stringify(repeated.data));
  assert.equal(repeated.data.enrollmentsCreated, 0);
  assert.equal(repeated.data.enrollmentStatus, "partial");

  const db = openTestDatabase();
  assert.equal(await countTargetEnrollments(db, student.id), 1);
  await closeDatabase(db);
});

test("bulk re-enrollment reconciles partial sets idempotently and preserves dropped rows", async () => {
  const seedDb = openTestDatabase();
  const student = await seedStudent(seedDb);
  await closeDatabase(seedDb);
  const db = openTestDatabase();
  const offeringToKeep = termFixture.targetOfferings[0];
  const offeringToDrop = termFixture.targetOfferings.find(
    (offering) => offering.subjectId !== offeringToKeep.subjectId,
  );
  assert.ok(offeringToDrop);
  const missingSubject = termFixture.targetOfferings.find(
    (offering) =>
      offering.subjectId !== offeringToKeep.subjectId &&
      offering.subjectId !== offeringToDrop.subjectId,
  );
  const missingSubjectId = missingSubject?.subjectId;
  await dbRun(
    db,
    `INSERT INTO enrollments (id, studentId, subjectOfferingId, status, enrolledAt)
     VALUES (?, ?, ?, 'enrolled', ?)`,
    [crypto.randomUUID(), student.id, offeringToKeep.id, Date.now()],
  );
  await dbRun(
    db,
    `INSERT INTO enrollments (id, studentId, subjectOfferingId, status, enrolledAt)
     VALUES (?, ?, ?, 'dropped', ?)`,
    [crypto.randomUUID(), student.id, offeringToDrop.id, Date.now()],
  );
  if (missingSubject) {
    await dbRun(
      db,
      `UPDATE subjectOfferings SET status = 'inactive'
       WHERE subjectId = ? AND academicYearId = ? AND semesterId = ?`,
      [missingSubject.subjectId, termFixture.academicYearId, termFixture.targetSemesterId],
    );
  }
  await closeDatabase(db);

  const first = await request("POST", "/api/students/reenroll/bulk", {
    studentIds: [student.studentId],
  });
  assert.equal(first.status, 200, JSON.stringify(first.data));
  assert.equal(first.data.partial.length, 1);
  assert.equal(first.data.counts.partiallyEnrolled, 1);
  assert.ok(first.data.partial[0].enrollmentsCreated > 0);

  const afterFirst = openTestDatabase();
  const targetCount = await countTargetEnrollments(afterFirst, student.id);
  const dropped = await dbGet(
    afterFirst,
    "SELECT status FROM enrollments WHERE studentId = ? AND subjectOfferingId = ?",
    [student.id, offeringToDrop.id],
  );
  assert.equal(dropped.status, "dropped");
  assert.ok(targetCount >= 1);
  await closeDatabase(afterFirst);

  const second = await request("POST", "/api/students/reenroll/bulk", {
    studentIds: [student.studentId],
  });
  assert.equal(second.status, 200, JSON.stringify(second.data));
  const afterSecond = openTestDatabase();
  assert.equal(await countTargetEnrollments(afterSecond, student.id), targetCount);
  await dbRun(
    afterSecond,
    `UPDATE subjectOfferings SET status = 'active'
     WHERE subjectId = ? AND academicYearId = ? AND semesterId = ?`,
    [missingSubjectId || "", termFixture.academicYearId, termFixture.targetSemesterId],
  );
  await closeDatabase(afterSecond);
});

test("completed and failed academic records are preserved and excluded from automatic assignment", async () => {
  const seedDb = openTestDatabase();
  const student = await seedStudent(seedDb);
  const completedTargetOffering = termFixture.targetOfferings[0];
  const failedTarget = termFixture.targetOfferings.find(
    (offering) => offering.subjectId !== completedTargetOffering.subjectId,
  );
  assert.ok(failedTarget);
  const failedHistoryOffering = await dbGet(
    seedDb,
    `SELECT offering.id
     FROM subjectOfferings offering
     JOIN sections section ON section.id = offering.sectionId
     JOIN academicYears priorYear ON priorYear.id = offering.academicYearId
     WHERE offering.subjectId = ? AND priorYear.code < ?
       AND section.programId = ? AND section.yearLevel = ?
     ORDER BY priorYear.code DESC
     LIMIT 1`,
    [
      failedTarget.subjectId,
      termFixture.academicYear,
      termFixture.programId,
      termFixture.yearLevel,
    ],
  );
  assert.ok(failedHistoryOffering, "the fixture should include historical offerings for retakes");
  await dbRun(
    seedDb,
    `INSERT INTO enrollments (id, studentId, subjectOfferingId, status, enrolledAt)
     VALUES (?, ?, ?, 'completed', ?)`,
    [crypto.randomUUID(), student.id, completedTargetOffering.id, Date.now()],
  );
  await dbRun(
    seedDb,
    `INSERT INTO grades
       (id, studentId, subjectOfferingId, grade, remarks, period, type, component,
        maxPoints, status, submittedAt)
     VALUES (?, ?, ?, 92, 'Passed', 'overall', 'overall', 'overall', 100, 'finalized', ?)`,
    [crypto.randomUUID(), student.id, completedTargetOffering.id, Date.now()],
  );
  await dbRun(
    seedDb,
    `INSERT INTO enrollments (id, studentId, subjectOfferingId, status, enrolledAt)
     VALUES (?, ?, ?, 'completed', ?)`,
    [crypto.randomUUID(), student.id, failedHistoryOffering.id, Date.now()],
  );
  await dbRun(
    seedDb,
    `INSERT INTO grades
       (id, studentId, subjectOfferingId, grade, remarks, period, type, component,
        maxPoints, status, submittedAt)
     VALUES (?, ?, ?, 65, 'Failed', 'overall', 'overall', 'overall', 100, 'finalized', ?)`,
    [crypto.randomUUID(), student.id, failedHistoryOffering.id, Date.now()],
  );
  const insertedHistory = await dbGet(
    seedDb,
    `SELECT enrollment.status, offering.subjectId, academicYear.code AS academicYear,
            grade.grade, grade.status AS gradeStatus
     FROM enrollments enrollment
     JOIN subjectOfferings offering ON offering.id = enrollment.subjectOfferingId
     JOIN academicYears academicYear ON academicYear.id = offering.academicYearId
     JOIN grades grade ON grade.studentId = enrollment.studentId
       AND grade.subjectOfferingId = enrollment.subjectOfferingId
     WHERE enrollment.studentId = ? AND enrollment.subjectOfferingId = ?`,
    [student.id, failedHistoryOffering.id],
  );
  await closeDatabase(seedDb);
  assert.equal(insertedHistory.subjectId, failedTarget.subjectId);
  assert.equal(insertedHistory.grade, 65);
  assert.ok(
    insertedHistory.academicYear < termFixture.academicYear,
    `${insertedHistory.academicYear} is not earlier than ${termFixture.academicYear}`,
  );

  const response = await request("POST", "/api/students/reenroll/bulk", {
    studentIds: [student.studentId],
  });
  assert.equal(response.status, 200, JSON.stringify(response.data));
  assert.equal(response.data.partial.length, 1, JSON.stringify(response.data));
  assert.ok(response.data.partial[0].reviewSubjectCount > 0);

  const verifyDb = openTestDatabase();
  const completed = await dbGet(
    verifyDb,
    "SELECT status FROM enrollments WHERE studentId = ? AND subjectOfferingId = ?",
    [student.id, completedTargetOffering.id],
  );
  const passedGrade = await dbGet(
    verifyDb,
    `SELECT grade, status FROM grades
     WHERE studentId = ? AND subjectOfferingId = ?`,
    [student.id, completedTargetOffering.id],
  );
  const failedGrade = await dbGet(
    verifyDb,
    `SELECT grade, status FROM grades
     WHERE studentId = ? AND subjectOfferingId = ?`,
    [student.id, failedHistoryOffering.id],
  );
  const failedSubjectTargetEnrollment = await dbGet(
    verifyDb,
    `SELECT COUNT(*) AS count
     FROM enrollments enrollment
     JOIN subjectOfferings offering ON offering.id = enrollment.subjectOfferingId
     WHERE enrollment.studentId = ? AND offering.subjectId = ?
       AND offering.academicYearId = ? AND offering.semesterId = ?`,
    [student.id, failedTarget.subjectId, termFixture.academicYearId, termFixture.targetSemesterId],
  );
  assert.equal(completed.status, "completed");
  assert.deepEqual(passedGrade, { grade: 92, status: "finalized" });
  assert.deepEqual(failedGrade, { grade: 65, status: "finalized" });
  assert.equal(failedSubjectTargetEnrollment.count, 0);
  await closeDatabase(verifyDb);
});

test("registrar offering filters scope results and direct enrollment rejects stale context", async () => {
  const filtered = await request(
    "GET",
    `/api/subject-offerings?academicYear=${encodeURIComponent(termFixture.academicYear)}&semester=${encodeURIComponent(termFixture.targetSemester)}&programName=${encodeURIComponent(termFixture.program)}&yearLevel=${encodeURIComponent(termFixture.yearLevel)}`,
  );
  assert.equal(filtered.status, 200, JSON.stringify(filtered.data));
  assert.ok(filtered.data.data.length > 0);
  assert.ok(
    filtered.data.data.every(
      (offering) =>
        offering.academicYearCode === termFixture.academicYear &&
        offering.semesterName === termFixture.targetSemester &&
        offering.programName === termFixture.program &&
        offering.yearLevel === termFixture.yearLevel,
    ),
  );

  const setupDb = openTestDatabase();
  const student = await seedStudent(setupDb);
  await closeDatabase(setupDb);
  const stale = await request("POST", "/api/enrollments", {
    studentId: student.studentId,
    offeringIds: [termFixture.currentOfferingId],
    academicYear: termFixture.academicYear,
    semester: termFixture.targetSemester,
    programName: termFixture.program,
    yearLevel: termFixture.yearLevel,
  });
  assert.equal(stale.status, 400);

  const valid = await request("POST", "/api/enrollments", {
    studentId: student.studentId,
    offeringIds: [termFixture.targetOfferings[0].id],
    academicYear: termFixture.academicYear,
    semester: termFixture.targetSemester,
    programName: termFixture.program,
    yearLevel: termFixture.yearLevel,
  });
  assert.equal(valid.status, 201, JSON.stringify(valid.data));
  assert.equal(valid.data.length, 1);
  const enrollmentListing = await request(
    "GET",
    `/api/enrollments?studentId=${encodeURIComponent(student.studentId)}`,
  );
  assert.equal(enrollmentListing.status, 200, JSON.stringify(enrollmentListing.data));
  const restoredEnrollment = enrollmentListing.data.data.find(
    (enrollment) => enrollment.subjectOfferingId === termFixture.targetOfferings[0].id,
  );
  assert.ok(restoredEnrollment);
  assert.equal(restoredEnrollment.academicYearId, termFixture.academicYearId);
  assert.equal(restoredEnrollment.semesterId, termFixture.targetSemesterId);
  const historicalCor = await request(
    "GET",
    `/api/cor/${student.studentId}?academicYearId=${termFixture.academicYearId}&semesterId=${termFixture.targetSemesterId}`,
  );
  assert.equal(historicalCor.status, 200, JSON.stringify(historicalCor.data));
  assert.deepEqual(
    historicalCor.data.subjects.map((subject) => subject.subjectCode),
    [termFixture.targetOfferings[0].subjectCode],
  );
  const duplicate = await request("POST", "/api/enrollments", {
    studentId: student.studentId,
    offeringIds: [termFixture.targetOfferings[0].id],
    academicYear: termFixture.academicYear,
    semester: termFixture.targetSemester,
    programName: termFixture.program,
    yearLevel: termFixture.yearLevel,
  });
  assert.equal(duplicate.status, 201);
  assert.equal(duplicate.data.length, 0);
});

test("academic alignment utility audits population without changing its isolated database", async () => {
  const before = crypto
    .createHash("sha256")
    .update(await readFile(databasePath))
    .digest("hex");
  const output = execFileSync(
    process.execPath,
    [
      path.join(backendDir, "migration", "correct-panel-academic-data.mjs"),
      "--database",
      databasePath,
    ],
    { encoding: "utf8" },
  );
  const report = JSON.parse(output);
  const after = crypto
    .createHash("sha256")
    .update(await readFile(databasePath))
    .digest("hex");
  assert.equal(report.mode, "read-only-audit");
  assert.ok(Array.isArray(report.studentPopulation));
  assert.ok(Array.isArray(report.registrationPopulation));
  assert.ok(Array.isArray(report.enrollmentCoverage));
  assert.equal(after, before);
});
