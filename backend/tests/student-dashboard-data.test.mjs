import assert from "node:assert/strict";
import crypto from "node:crypto";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sqlite3 from "sqlite3";
import jwt from "jsonwebtoken";
import { after, before, test } from "node:test";

const here = path.dirname(fileURLToPath(import.meta.url));
const backendDir = path.resolve(here, "..");
const root = path.resolve(backendDir, "..");
const sourcePath = path.join(root, "database", "piat.db");
const testSecret = "piat_student_dashboard_isolated_test_secret";
const targetStudents = [
  {
    studentId: "STD2026-3548",
    email: "althea.mercado@piat.edu.ph",
    profileAcademicYear: "2024-2025",
    profileSemester: "First Semester",
    yearLevel: "1st Year",
    apiYearLevel: "1st Year",
    completed: 8,
    units: 23,
  },
  {
    studentId: "STD2026-0159",
    email: "francesca.rivera@piat.edu.ph",
    profileAcademicYear: "2025-2026",
    profileSemester: "Second Semester",
    yearLevel: "2nd Year",
    apiYearLevel: "2nd Year",
    completed: 16,
    units: 46,
  },
  {
    studentId: "STD2026-0203",
    email: "kenji.macapagal@piat.edu.ph",
    profileAcademicYear: "2025-2026",
    profileSemester: "Second Semester",
    yearLevel: "3rd Year",
    apiYearLevel: "3rd Year",
    completed: 30,
    units: 88,
  },
  {
    studentId: "STD2026-1988",
    email: "rafael.dela.cruz@piat.edu.ph",
    profileAcademicYear: "2024-2025",
    profileSemester: "First Semester",
    yearLevel: "4th Year",
    apiYearLevel: null,
    completed: 42,
    units: 124,
  },
];

let tempDir;
let isolatedDatabasePath;
let server;
let serverOutput = "";
let baseUrl;
let students;
let currentContext;
let sourceSnapshotHash;

function openDatabase(filePath, readOnly = true) {
  return new Promise((resolve, reject) => {
    const flags = readOnly ? sqlite3.OPEN_READONLY : sqlite3.OPEN_READWRITE;
    const db = new sqlite3.Database(filePath, flags, (error) =>
      error ? reject(error) : resolve(db),
    );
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

function createSnapshot(sourcePath, destinationPath) {
  return new Promise((resolve, reject) => {
    const source = new sqlite3.Database(sourcePath, sqlite3.OPEN_READONLY, (openError) => {
      if (openError) return reject(openError);
      let completed = false;
      const finish = (error) => {
        if (completed) return;
        completed = true;
        source.close((closeError) => {
          const failure = error || closeError;
          if (failure) reject(failure);
          else resolve();
        });
      };
      const backup = source.backup(destinationPath, (initializeError) => {
        if (initializeError) return finish(initializeError);
        const step = () =>
          backup.step(-1, (stepError, done) => {
            if (stepError) return backup.finish(() => finish(stepError));
            if (done) backup.finish(finish);
            else setImmediate(step);
          });
        step();
      });
      backup.once("error", finish);
    });
  });
}

function hashFile(filePath) {
  return readFile(filePath).then((content) =>
    crypto.createHash("sha256").update(content).digest("hex"),
  );
}

async function freePort() {
  const listener = createServer();
  await new Promise((resolve, reject) => {
    listener.once("error", reject);
    listener.listen(0, "127.0.0.1", resolve);
  });
  const { port } = listener.address();
  await new Promise((resolve, reject) =>
    listener.close((error) => (error ? reject(error) : resolve())),
  );
  return port;
}

async function waitForBackend() {
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    if (server.exitCode !== null) {
      throw new Error(`Isolated backend exited: ${server.exitCode}\n${serverOutput}`);
    }
    try {
      const response = await fetch(`${baseUrl}/health`);
      if (response.ok) return;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
  throw new Error(`Isolated backend did not become ready.\n${serverOutput}`);
}

async function request(route, token) {
  const response = await fetch(`${baseUrl}${route}`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  const body = await response.json();
  return { status: response.status, body };
}

function tokenFor(student) {
  return jwt.sign(
    { id: student.userId, role: "student", studentId: student.studentId },
    testSecret,
    { expiresIn: "10m" },
  );
}

before(async () => {
  tempDir = await mkdtemp(path.join(os.tmpdir(), "piat-student-dashboard-"));
  isolatedDatabasePath = path.join(tempDir, "student-dashboard.sqlite");
  await createSnapshot(sourcePath, isolatedDatabasePath);
  sourceSnapshotHash = await hashFile(isolatedDatabasePath);

  const db = await openDatabase(isolatedDatabasePath);
  try {
    students = await Promise.all(
      targetStudents.map(async (target) => {
        const rows = await all(
          db,
          `SELECT s.id, s.studentId, s.userId, s.email AS profileEmail,
                  u.email AS accountEmail, u.role AS accountRole, u.status AS accountStatus
           FROM students s JOIN users u ON u.id=s.userId WHERE s.studentId=?`,
          [target.studentId],
        );
        assert.equal(rows.length, 1, `${target.studentId} should map to one student account.`);
        assert.equal(rows[0].profileEmail, target.email);
        assert.equal(rows[0].accountEmail, target.email);
        assert.equal(rows[0].accountRole, "student");
        assert.equal(rows[0].accountStatus, "active");
        return { ...target, ...rows[0] };
      }),
    );
    const settings = await all(
      db,
      "SELECT key,value FROM settings WHERE key IN ('academicYear','semester')",
    );
    const currentSettings = Object.fromEntries(settings.map(({ key, value }) => [key, value]));
    const years = await all(db, "SELECT id,code FROM academicYears WHERE code=?", [
      currentSettings.academicYear,
    ]);
    assert.equal(years.length, 1);
    const semesters = await all(
      db,
      "SELECT id,name FROM semesters WHERE academicYearId=? AND status='active' AND (code=? OR name=? OR code LIKE ?) ORDER BY sequence LIMIT 1",
      [
        years[0].id,
        currentSettings.semester,
        currentSettings.semester,
        `${currentSettings.semester}%`,
      ],
    );
    assert.equal(semesters.length, 1);
    currentContext = {
      academicYearId: years[0].id,
      academicYear: years[0].code,
      semesterId: semesters[0].id,
      semester: semesters[0].name,
    };
  } finally {
    await close(db);
  }

  const port = await freePort();
  baseUrl = `http://127.0.0.1:${port}`;
  server = spawn(process.execPath, ["index.js"], {
    cwd: backendDir,
    env: {
      ...process.env,
      DATABASE_URL: "",
      PIAT_DB_PATH: isolatedDatabasePath,
      JWT_SECRET: testSecret,
      PORT: String(port),
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  server.stdout.setEncoding("utf8").on("data", (chunk) => (serverOutput += chunk));
  server.stderr.setEncoding("utf8").on("data", (chunk) => (serverOutput += chunk));
  await waitForBackend();
});

after(async () => {
  try {
    if (server && server.exitCode === null) {
      server.kill();
      await new Promise((resolve) => server.once("exit", resolve));
    }
    if (sourceSnapshotHash) {
      const afterPath = path.join(tempDir, "source-after.sqlite");
      await createSnapshot(sourcePath, afterPath);
      assert.equal(await hashFile(afterPath), sourceSnapshotHash);
    }
  } finally {
    if (tempDir) await rm(tempDir, { recursive: true, force: true });
  }
});

test("authenticated dashboard APIs agree with the four student records", async () => {
  const metadata = await request("/api/meta/academic-structure");
  assert.equal(metadata.status, 200);
  assert.deepEqual(metadata.body.currentContext, currentContext);

  const expectedCurrentPeriodCompleted = new Map([
    ["STD2026-3548", { subjects: 0, units: 0 }],
    ["STD2026-0159", { subjects: 0, units: 0 }],
    ["STD2026-0203", { subjects: 0, units: 0 }],
    ["STD2026-1988", { subjects: 0, units: 0 }],
  ]);

  for (const student of students) {
    const token = tokenFor(student);
    const profile = await request(`/api/students/${student.studentId}`, token);
    assert.equal(profile.status, 200);
    assert.equal(profile.body.id, student.id);
    assert.equal(profile.body.studentId, student.studentId);
    assert.equal(profile.body.email, student.email);
    assert.equal(profile.body.status, "approved");
    assert.equal(profile.body.academicYear, student.profileAcademicYear);
    assert.equal(profile.body.semester, student.profileSemester);
    assert.equal(profile.body.yearLevel, student.apiYearLevel);
    assert.equal(profile.body.studentYearLevel, student.apiYearLevel);
    assert.ok(profile.body.program);
    assert.ok(
      profile.body.academicYear !== currentContext.academicYear ||
        profile.body.semester !== currentContext.semester,
    );

    const enrollments = await request(
      `/api/enrollments?studentId=${student.studentId}&page=1&limit=100`,
      token,
    );
    assert.equal(enrollments.status, 200);
    assert.ok(enrollments.body.data.every((entry) => entry.subjectId));
    const completed = enrollments.body.data.filter((entry) => entry.status === "completed");
    const currentPeriodCompleted = completed.filter(
      (entry) =>
        entry.academicYearId === currentContext.academicYearId &&
        entry.semesterId === currentContext.semesterId,
    );
    const currentPeriodEnrolled = enrollments.body.data.filter(
      (entry) =>
        entry.status === "enrolled" &&
        entry.academicYearId === currentContext.academicYearId &&
        entry.semesterId === currentContext.semesterId,
    );
    const currentSubjects = new Set(currentPeriodEnrolled.map((entry) => entry.subjectId));
    const currentUnits = [...currentSubjects].reduce((sum, subjectId) => {
      const subject = currentPeriodEnrolled.find((entry) => entry.subjectId === subjectId);
      return sum + Number(subject?.units || 0);
    }, 0);
    const expectedCurrent = expectedCurrentPeriodCompleted.get(student.studentId);

    assert.equal(completed.length, student.completed);
    assert.equal(
      completed.reduce((sum, entry) => sum + Number(entry.units || 0), 0),
      student.units,
    );
    assert.equal(currentPeriodCompleted.length, expectedCurrent.subjects);
    assert.equal(
      currentPeriodCompleted.reduce((sum, entry) => sum + Number(entry.units || 0), 0),
      expectedCurrent.units,
    );
    assert.equal(currentSubjects.size, 0);
    assert.equal(currentUnits, 0);
    assert.equal(
      new Set(enrollments.body.data.map((entry) => entry.subjectOfferingId)).size,
      enrollments.body.data.length,
    );
    assert.equal(
      new Set(completed.map((entry) => entry.subjectId)).size,
      completed.length,
      `${student.studentId} has repeated completed subject records`,
    );
    const grades = await request(
      `/api/grades?studentId=${student.studentId}&page=1&limit=100`,
      token,
    );
    assert.equal(grades.status, 200);
    assert.equal(grades.body.data.length, student.completed);
    assert.ok(
      grades.body.data.every(
        (grade) =>
          grade.studentId === student.id &&
          grade.status === "finalized" &&
          grade.period === "overall" &&
          grade.type === "overall",
      ),
    );

    const attendance = await request(`/api/attendance?studentId=${student.studentId}`, token);
    assert.equal(attendance.status, 200);
    assert.deepEqual(attendance.body, []);

    const cor = await request(
      `/api/cor/${student.studentId}?academicYearId=${currentContext.academicYearId}&semesterId=${currentContext.semesterId}`,
      token,
    );
    if (expectedCurrent.subjects > 0) {
      assert.equal(cor.status, 200);
      assert.equal(cor.body.subjects.length, expectedCurrent.subjects);
      assert.equal(cor.body.totalUnits, expectedCurrent.units);
      assert.ok(
        cor.body.subjects.every(
          (subject) => subject.sectionName === cor.body.academicContext.section,
        ),
      );
      assert.equal(cor.body.academicContext.yearLevel, currentPeriodCompleted[0].yearLevel);
      assert.deepEqual(
        cor.body.subjects.map((subject) => subject.subjectId).sort(),
        [...new Set(currentPeriodCompleted.map((entry) => entry.subjectId))].sort(),
      );
      assert.equal(
        new Set(cor.body.subjects.map((subject) => subject.subjectId)).size,
        cor.body.subjects.length,
      );
    } else {
      assert.equal(cor.status, 404);
      assert.equal(
        cor.body.error,
        "No eligible enrollment record found for this student and period",
      );
    }

    const currentPeriodOrder = {
      year: Number(currentContext.academicYear.slice(0, 4)),
      semester: metadata.body.semesters.find(
        (semester) => semester.id === currentContext.semesterId,
      ).sequence,
    };
    const futureCompleted = enrollments.body.data.find((entry) => {
      if (entry.status !== "completed") return false;
      const year = Number(String(entry.academicYear).slice(0, 4));
      const semester = metadata.body.semesters.find(
        (period) => period.id === entry.semesterId,
      )?.sequence;
      return (
        year > currentPeriodOrder.year ||
        (year === currentPeriodOrder.year && (semester ?? 0) > currentPeriodOrder.semester)
      );
    });
    if (futureCompleted) {
      const samePeriodRows = enrollments.body.data.filter(
        (entry) =>
          entry.academicYearId === futureCompleted.academicYearId &&
          entry.semesterId === futureCompleted.semesterId,
      );
      const futureCor = await request(
        `/api/cor/${student.studentId}?academicYearId=${futureCompleted.academicYearId}&semesterId=${futureCompleted.semesterId}`,
        token,
      );
      const futureEnrolledCodes = [
        ...new Set(
          samePeriodRows
            .filter((entry) => entry.status === "enrolled")
            .map((entry) => entry.subjectCode),
        ),
      ];
      if (futureEnrolledCodes.length > 0) {
        assert.equal(futureCor.status, 200);
        assert.deepEqual(
          futureCor.body.subjects.map((subject) => subject.subjectCode).sort(),
          futureEnrolledCodes.sort(),
        );
      } else {
        assert.equal(futureCor.status, 200);
        const completedCodes = [
          ...new Set(
            samePeriodRows
              .filter((entry) => entry.status === "completed")
              .map((entry) => entry.subjectCode),
          ),
        ];
        assert.deepEqual(
          futureCor.body.subjects.map((subject) => subject.subjectCode).sort(),
          completedCodes.sort(),
        );
      }
    }

    if (["STD2026-0159", "STD2026-0203"].includes(student.studentId)) {
      const secondSemester = metadata.body.semesters.find(
        (semester) =>
          semester.academicYearId === currentContext.academicYearId &&
          semester.name === "Second Semester",
      );
      assert.ok(secondSemester);
      const secondSemesterCor = await request(
        `/api/cor/${student.studentId}?academicYearId=${currentContext.academicYearId}&semesterId=${secondSemester.id}`,
        token,
      );
      const secondSemesterRows = enrollments.body.data.filter(
        (entry) =>
          entry.status === "enrolled" &&
          entry.academicYearId === currentContext.academicYearId &&
          entry.semesterId === secondSemester.id,
      );
      if (secondSemesterRows.length) {
        assert.equal(secondSemesterCor.status, 200);
        assert.deepEqual(
          secondSemesterCor.body.subjects.map((subject) => subject.subjectId).sort(),
          [...new Set(secondSemesterRows.map((entry) => entry.subjectId))].sort(),
        );
      } else {
        assert.equal(secondSemesterCor.status, 404);
        assert.equal(
          secondSemesterCor.body.error,
          "No eligible enrollment record found for this student and period",
        );
      }
    }
  }
});
