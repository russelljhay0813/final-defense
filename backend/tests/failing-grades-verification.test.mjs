import assert from "node:assert/strict";
import crypto from "node:crypto";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { mkdtemp, rm, access, readFile, writeFile } from "node:fs/promises";
import { execFile } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sqlite3 from "sqlite3";
import { after, before, test } from "node:test";
import * as XLSX from "xlsx";
import {
  createFailingGradePdf,
  createFailingGradeWorkbook,
  buildFailingGradeExportRows,
} from "../../frontend/src/lib/failing-grade-exports.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const backendDir = path.resolve(here, "..");
const sourceDatabase = path.resolve(backendDir, "..", "database", "piat.db");
const jwtSecret = "piat_failing_grades_verification_secret";
const password = "Failing-Grades-Test-Password-123!";

let tempDir;
let databasePath;
let baseUrl;
let serverProcess;
let adminToken;
let registrarToken;
let studentAToken;
let facultyAToken;
let facultyBToken;
let fixture;

function openDatabase() {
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

async function login(email, loginPassword = password) {
  return request("POST", "/api/users/login", { email, password: loginPassword }, undefined);
}

function runPython(argumentsList) {
  return new Promise((resolve, reject) => {
    execFile(
      "C:\\capstone2-main\\.venv\\Scripts\\python.exe",
      argumentsList,
      { windowsHide: true },
      (error, stdout, stderr) => {
        if (error) reject(new Error(`${error.message}${stderr ? `: ${stderr}` : ""}`));
        else resolve(stdout);
      },
    );
  });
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
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("Isolated backend did not become ready");
}

async function createAccount(role, firstName, lastName) {
  const response = await request(
    "POST",
    "/api/users",
    {
      role,
      firstName,
      lastName,
      password,
      email: `${role}.${firstName}.${lastName}@example.test`.toLowerCase(),
    },
    adminToken,
  );
  assert.equal(response.status, 201, JSON.stringify(response.data));
  return response.data;
}

before(async () => {
  tempDir = await mkdtemp(path.join(os.tmpdir(), "piat-failing-grades-"));
  databasePath = path.join(tempDir, "failing-grades-fixture.sqlite");
  const port = await findFreePort();
  baseUrl = `http://127.0.0.1:${port}`;
  serverProcess = spawn(process.execPath, ["index.js"], {
    cwd: backendDir,
    env: {
      ...process.env,
      JWT_SECRET: jwtSecret,
      PIAT_DB_PATH: databasePath,
      PIAT_ALLOW_DEMO_ACCOUNTS: "true",
      PORT: String(port),
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  serverProcess.stderr.on("data", (chunk) => process.stderr.write(chunk));
  await waitForBackend();

  const adminLogin = await login("admin@piat.edu.ph", "admin123");
  assert.equal(adminLogin.status, 200, JSON.stringify(adminLogin.data));
  adminToken = adminLogin.data.token;

  const registrar = await createAccount("registrar", "Synthetic", "Registrar");
  const facultyA = await createAccount("faculty", "Synthetic", "FacultyA");
  const facultyB = await createAccount("faculty", "Synthetic", "FacultyB");
  const studentA = await createAccount("student", "Synthetic", "StudentA");
  const studentB = await createAccount("student", "Synthetic", "StudentB");
  const studentC = await createAccount("student", "Synthetic", "StudentC");
  const studentD = await createAccount("student", "Synthetic", "StudentD");
  const studentE = await createAccount("student", "Synthetic", "StudentE");
  const studentF = await createAccount("student", "Synthetic", "StudentF");

  const registrarLogin = await login(registrar.email);
  const facultyALogin = await login(facultyA.email);
  const facultyBLogin = await login(facultyB.email);
  const studentALogin = await login(studentA.email);
  assert.equal(registrarLogin.status, 200);
  assert.equal(facultyALogin.status, 200);
  assert.equal(facultyBLogin.status, 200);
  assert.equal(studentALogin.status, 200);
  registrarToken = registrarLogin.data.token;
  facultyAToken = facultyALogin.data.token;
  facultyBToken = facultyBLogin.data.token;
  studentAToken = studentALogin.data.token;

  const db = openDatabase();
  await dbRun(db, "UPDATE students SET status = 'approved' WHERE studentId IN (?, ?, ?, ?, ?, ?)", [
    studentA.studentId,
    studentB.studentId,
    studentC.studentId,
    studentD.studentId,
    studentE.studentId,
    studentF.studentId,
  ]);

  const program = await dbGet(db, "SELECT id, name FROM programs WHERE status = 'active' LIMIT 1");
  const currentYear = await dbGet(
    db,
    "SELECT id, code FROM academicYears WHERE status = 'active' ORDER BY startDate DESC LIMIT 1",
  );
  const currentSemester = await dbGet(
    db,
    "SELECT id, name, sequence FROM semesters WHERE academicYearId = ? LIMIT 1",
    [currentYear.id],
  );
  let section = await dbGet(db, "SELECT id FROM sections WHERE programId = ? LIMIT 1", [
    program.id,
  ]);
  if (!section) {
    section = { id: "section-synthetic-verification" };
    await dbRun(
      db,
      "INSERT INTO sections (id, code, name, programId, yearLevel, semesterId, academicYearId, createdAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
      [
        section.id,
        "SYNTH-1",
        "Synthetic Section 1",
        program.id,
        "2nd Year",
        currentSemester.id,
        currentYear.id,
        Date.now(),
      ],
    );
  }

  const historicalYearId = "ay-synthetic-historical";
  await dbRun(
    db,
    "INSERT OR IGNORE INTO academicYears (id, code, name, status, createdAt) VALUES (?, ?, ?, 'inactive', ?)",
    [historicalYearId, "SY-2024-2025", "Synthetic 2024-2025", Date.now()],
  );
  const historicalSemesterId = "sem-synthetic-first";
  await dbRun(
    db,
    "INSERT OR IGNORE INTO semesters (id, code, name, sequence, academicYearId, status, createdAt) VALUES (?, ?, ?, 1, ?, 'inactive', ?)",
    [historicalSemesterId, "SY-HIST-1", "1st Semester", historicalYearId, Date.now()],
  );

  const subjects = [
    ["subject-synth-fail1", "SYN-FAIL-1", "Synthetic Programming Failure", 3],
    ["subject-synth-fail2", "SYN-FAIL-2", "Synthetic Database Failure", 3],
    ["subject-synth-fail3", "SYN-FAIL-3", "Synthetic Networking Failure", 3],
    ["subject-synth-pass", "SYN-PASS", "Synthetic Passing Subject", 3],
    ["subject-synth-incomplete", "SYN-INC", "Synthetic Incomplete Subject", 3],
    ["subject-synth-pending", "SYN-PEND", "Synthetic Pending Subject", 3],
    ["subject-synth-missing", "SYN-MISSING", "Synthetic Missing Subject", 3],
  ];
  for (const subject of subjects) {
    await dbRun(
      db,
      "INSERT OR IGNORE INTO subjects (id, code, title, units) VALUES (?, ?, ?, ?)",
      subject,
    );
  }

  const facultyARecord = await dbGet(db, "SELECT id FROM faculty WHERE userId = ?", [facultyA.id]);
  const facultyBRecord = await dbGet(db, "SELECT id FROM faculty WHERE userId = ?", [facultyB.id]);

  const offerings = [];
  for (let index = 0; index < subjects.length; index++) {
    const subject = subjects[index];
    const offeringId = `offering-synthetic-${index + 1}`;
    await dbRun(
      db,
      `INSERT OR IGNORE INTO subjectOfferings
       (id, subjectId, academicYearId, semesterId, sectionId, facultyId, capacity, status, createdAt)
       VALUES (?, ?, ?, ?, ?, ?, 40, 'active', ?)`,
      [
        offeringId,
        subject[0],
        currentYear.id,
        currentSemester.id,
        section.id,
        index % 2 === 0 ? facultyARecord.id : facultyBRecord.id,
        Date.now(),
      ],
    );
    offerings.push({ id: offeringId, subjectId: subject[0] });
  }

  const historicalOfferingId = "offering-synthetic-historical";
  await dbRun(
    db,
    `INSERT OR IGNORE INTO subjectOfferings
     (id, subjectId, academicYearId, semesterId, sectionId, facultyId, capacity, status, createdAt)
     VALUES (?, ?, ?, ?, ?, ?, 40, 'closed', ?)`,
    [
      historicalOfferingId,
      "subject-synth-fail3",
      historicalYearId,
      historicalSemesterId,
      section.id,
      facultyBRecord.id,
      Date.now(),
    ],
  );

  const studentRows = {};
  for (const student of [studentA, studentB, studentC, studentD, studentE, studentF]) {
    const row = await dbGet(db, "SELECT id, studentId FROM students WHERE studentId = ?", [
      student.studentId,
    ]);
    studentRows[student.studentId] = row;
  }

  const addEnrollment = async (student, offeringId, status = "enrolled") => {
    await dbRun(
      db,
      "INSERT OR IGNORE INTO enrollments (id, studentId, subjectOfferingId, status, enrolledAt) VALUES (?, ?, ?, ?, ?)",
      [
        `enrollment-${student.studentId}-${offeringId}`,
        studentRows[student.studentId].id,
        offeringId,
        status,
        Date.now(),
      ],
    );
  };
  const addGrade = async (student, offeringId, grade, status, period = "overall") => {
    await dbRun(
      db,
      `INSERT INTO grades
       (id, studentId, subjectOfferingId, grade, remarks, period, type, component, maxPoints, status, submittedAt, syntheticMarker)
       VALUES (?, ?, ?, ?, ?, ?, 'overall', NULL, 100, ?, ?, 'SYNTHETIC_TEST_RECORD')`,
      [
        crypto.randomUUID(),
        studentRows[student.studentId].id,
        offeringId,
        grade,
        null,
        period,
        status,
        Date.now(),
      ],
    );
  };

  await addEnrollment(studentA, offerings[0].id);
  await addEnrollment(studentA, offerings[1].id);
  await addGrade(studentA, offerings[0].id, 72, "finalized");
  await addGrade(studentA, offerings[1].id, 70, "finalized");
  await addEnrollment(studentB, offerings[2].id);
  await addGrade(studentB, offerings[2].id, 74, "finalized");
  await addEnrollment(studentC, offerings[4].id);
  await addGrade(studentC, offerings[4].id, 68, "draft");
  await addEnrollment(studentD, offerings[3].id);
  await addGrade(studentD, offerings[3].id, 85, "finalized");
  await addEnrollment(studentA, historicalOfferingId, "completed");
  await addGrade(studentA, historicalOfferingId, 69, "finalized");

  await addEnrollment(studentE, offerings[5].id, "dropped");
  await addGrade(studentE, offerings[5].id, 65, "submitted");
  await addEnrollment(studentF, offerings[6].id, "dropped");

  fixture = {
    students: { studentA, studentB, studentC, studentD, studentE, studentF },
    offerings,
    historicalOfferingId,
    facultyARecord,
    facultyBRecord,
  };
  await closeDatabase(db);
});

after(async () => {
  if (serverProcess && serverProcess.exitCode === null) {
    serverProcess.kill();
    await Promise.race([
      new Promise((resolve) => serverProcess.once("exit", resolve)),
      new Promise((resolve) => setTimeout(resolve, 5000)),
    ]);
  }
  if (tempDir) {
    await rm(tempDir, { recursive: true, force: true });
    await assert.rejects(access(tempDir), { code: "ENOENT" });
  }
});

test("dashboard counts match the synthetic SQL scenario", async () => {
  const registrarResult = await request(
    "GET",
    "/api/registrar/academic-performance",
    undefined,
    registrarToken,
  );
  assert.equal(registrarResult.status, 200, JSON.stringify(registrarResult.data));
  assert.deepEqual(registrarResult.data.summary, {
    failingStudents: 2,
    failingSubjectRecords: 3,
    incompleteStudents: 1,
    pendingStudents: 0,
    noGradeStudents: 0,
  });
  assert.equal(
    new Set(
      registrarResult.data.records
        .filter((row) => row.status === "failed")
        .map((row) => row.studentUuid),
    ).size,
    2,
  );

  const dashboard = await request("GET", "/api/dashboard/registrar", undefined, registrarToken);
  assert.equal(dashboard.status, 200);
  assert.equal(dashboard.data.failingStudents, 2);
  assert.equal(dashboard.data.failingSubjectRecords, 3);
  assert.equal(dashboard.data.incompleteStudents, 1);
  assert.equal(dashboard.data.pendingStudents, 0);
});

test("failed subjects, historical periods, and categories use exact records", async () => {
  const result = await request(
    "GET",
    `/api/registrar/academic-performance?studentId=${encodeURIComponent(fixture.students.studentA.studentId)}`,
    undefined,
    registrarToken,
  );
  assert.equal(result.status, 200);
  const failed = result.data.records.filter((row) => row.status === "failed");
  assert.equal(failed.length, 2);
  assert.ok(failed.some((row) => row.subjectCode === "SYN-FAIL-1"));
  assert.ok(failed.some((row) => row.subjectCode === "SYN-FAIL-2"));
  assert.ok(failed.every((row) => row.gradeStatus === "finalized"));
  assert.ok(failed.every((row) => row.academicYear || row.semester));

  const historical = await request(
    "GET",
    `/api/registrar/academic-performance?academicYearId=ay-synthetic-historical&semesterId=sem-synthetic-first&studentId=${encodeURIComponent(fixture.students.studentA.studentId)}`,
    undefined,
    registrarToken,
  );
  assert.equal(historical.status, 200);
  const historicalFailed = historical.data.records.filter((row) => row.status === "failed");
  assert.equal(historicalFailed.length, 1);
  assert.equal(historicalFailed[0].subjectCode, "SYN-FAIL-3");
  assert.equal(historicalFailed[0].academicYear, "SY-2024-2025");
});

test("PDF and XLSX exports match the Registrar fixture API response", async () => {
  const apiResult = await request(
    "GET",
    "/api/registrar/academic-performance",
    undefined,
    registrarToken,
  );
  assert.equal(apiResult.status, 200);
  const failed = apiResult.data.records.filter((record) => record.status === "failed");
  assert.equal(failed.length, 3);

  const exportRows = buildFailingGradeExportRows(apiResult.data.records);
  assert.equal(exportRows.length, failed.length);
  for (const record of failed) {
    assert.equal(
      exportRows.some(
        (row) =>
          row["Student ID"] === record.studentId &&
          row["Subject Code"] === record.subjectCode &&
          row["Academic Year"] === record.academicYear &&
          row["Semester"] === record.semester &&
          row["Overall Grade"] === record.grade &&
          row.Remark === record.remark,
      ),
      true,
    );
  }

  const workbook = createFailingGradeWorkbook(apiResult.data.records);
  const workbookPath = path.join(tempDir, "PIAT_Failing_Grades_Verification.xlsx");
  await writeFile(workbookPath, XLSX.write(workbook, { bookType: "xlsx", type: "buffer" }));
  const workbookBytes = await readFile(workbookPath);
  assert.ok(workbookBytes.length > 0);
  const workbookCheck = XLSX.read(workbookBytes, { type: "buffer" });
  assert.deepEqual(workbookCheck.SheetNames, ["Failing Grades"]);
  const sheetRows = XLSX.utils.sheet_to_json(workbookCheck.Sheets["Failing Grades"]);
  assert.equal(sheetRows.length, failed.length);
  assert.deepEqual(
    sheetRows.map((row) => row["Subject Code"]).sort(),
    failed.map((row) => row.subjectCode).sort(),
  );
  assert.ok(sheetRows.every((row) => row.Remark === "Failed"));

  const pdf = createFailingGradePdf(apiResult.data.records);
  const pdfPath = path.join(tempDir, "PIAT_Failing_Grades_Verification.pdf");
  await writeFile(pdfPath, Buffer.from(pdf.output("arraybuffer")));
  const pdfBytes = await readFile(pdfPath);
  assert.ok(pdfBytes.length > 0);
  assert.equal(pdfBytes.subarray(0, 4).toString("ascii"), "%PDF");

  const extractedText = await runPython([
    "-c",
    `from pypdf import PdfReader\nr=PdfReader(r"${pdfPath}")\nprint("\\n".join(p.extract_text() or "" for p in r.pages))`,
  ]);
  assert.match(extractedText, /PIAT Failing Grades Report/);
  for (const record of failed) {
    assert.ok(extractedText.includes(record.studentId), `PDF missing ${record.studentId}`);
    assert.ok(extractedText.includes(record.subjectCode), `PDF missing ${record.subjectCode}`);
    const normalizedPdfText = extractedText.replace(/\s+/g, " ");
    assert.ok(normalizedPdfText.includes(record.subjectName), `PDF missing ${record.subjectName}`);
    assert.match(extractedText, /Remark|Remark/);
  }

  const stressRecords = Array.from({ length: 25 }, (_, index) => ({
    ...failed[0],
    enrollmentId: `stress-${index + 1}`,
    studentId: `SYN-STRESS-${String(index + 1).padStart(2, "0")}`,
    subjectCode: `SYN-STRESS-${String(index + 1).padStart(2, "0")}`,
    subjectName: `Synthetic Stress Subject ${index + 1}`,
  }));
  const stressPdf = createFailingGradePdf(stressRecords);
  const stressPdfPath = path.join(tempDir, "PIAT_Failing_Grades_Multipage_Verification.pdf");
  await writeFile(stressPdfPath, Buffer.from(stressPdf.output("arraybuffer")));
  const pageCountText = await runPython([
    "-c",
    `from pypdf import PdfReader\nprint(len(PdfReader(r"${stressPdfPath}").pages))`,
  ]);
  assert.ok(Number(pageCountText.trim()) >= 2);
  console.log(`Generated PDF: ${pdfPath}`);
  console.log(`Generated XLSX: ${workbookPath}`);
  console.log(`Generated multipage PDF: ${stressPdfPath}`);
});

test("authorization rejects registrar reports and cross-student/faculty access", async () => {
  const studentRequest = await request(
    "GET",
    `/api/registrar/academic-performance?studentId=${encodeURIComponent(fixture.students.studentB.studentId)}`,
    undefined,
    studentAToken,
  );
  assert.equal(studentRequest.status, 403);

  const facultyRequest = await request(
    "GET",
    "/api/registrar/academic-performance",
    undefined,
    facultyAToken,
  );
  assert.equal(facultyRequest.status, 403);

  const facultyAExport = await request(
    "GET",
    `/api/gradebook/${fixture.offerings[0].id}/export`,
    undefined,
    facultyAToken,
  );
  assert.equal(facultyAExport.status, 200);

  const facultyBOwnedExport = await request(
    "GET",
    `/api/gradebook/${fixture.offerings[0].id}/export`,
    undefined,
    facultyBToken,
  );
  assert.equal(facultyBOwnedExport.status, 403);

  const studentOwnGrades = await request(
    "GET",
    `/api/grades?studentId=${encodeURIComponent(fixture.students.studentA.studentId)}`,
    undefined,
    studentAToken,
  );
  assert.equal(studentOwnGrades.status, 200);

  const studentCrossGrades = await request(
    "GET",
    `/api/grades?studentId=${encodeURIComponent(fixture.students.studentB.studentId)}`,
    undefined,
    studentAToken,
  );
  assert.equal(studentCrossGrades.status, 403);
});

test("invalid academic IDs and student IDs fail safely", async () => {
  const invalidYear = await request(
    "GET",
    "/api/registrar/academic-performance?academicYearId=not-a-synthetic-year",
    undefined,
    registrarToken,
  );
  assert.equal(invalidYear.status, 400);

  const invalidStudent = await request(
    "GET",
    "/api/registrar/academic-performance?studentId=not-a-synthetic-student",
    undefined,
    registrarToken,
  );
  assert.equal(invalidStudent.status, 404);
});
