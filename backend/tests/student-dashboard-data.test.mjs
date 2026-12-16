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
    profileAcademicYear: "2025-2026",
    profileSemester: "First Semester",
    yearLevel: "1st Year",
    apiYearLevel: "1st Year",
    completed: 24,
    units: 69,
  },
  {
    studentId: "STD2026-0159",
    email: "francesca.rivera@piat.edu.ph",
    profileAcademicYear: "2025-2026",
    profileSemester: "First Semester",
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
    profileAcademicYear: "2025-2026",
    profileSemester: "Second Semester",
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
let historicalSampleStudent;
let archivedSampleStudents;
let differentProgramSampleStudent;
let currentContext;
let sourceSnapshotHash;
const verifiedPrograms = new Set();
const verifiedYearLevels = new Set();
const historyProvenanceRemark =
  "Completed mock record [SYNTHETIC-DEMO:ACADEMIC-HISTORY-REGRESSION]";
const historyProvenanceMarker = "[SYNTHETIC-DEMO:ACADEMIC-HISTORY-REGRESSION]";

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

function run(db, sql, params = []) {
  return new Promise((resolve, reject) => {
    db.run(sql, params, function (error) {
      if (error) reject(error);
      else resolve(this);
    });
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

  const db = await openDatabase(isolatedDatabasePath, false);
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
    const historicalSamples = await all(
      db,
      `SELECT id, studentId, userId, firstName, middleName, lastName, suffix
       FROM students
       WHERE id = (
         SELECT studentId FROM enrollments
         WHERE status IN ('enrolled', 'completed')
           AND subjectOfferingId IN (
             SELECT id FROM subjectOfferings
             WHERE academicYearId = (
               SELECT id FROM academicYears
               WHERE code = '2024-2025' AND status = 'active'
             )
           )
         LIMIT 1
       )`,
    );
    assert.equal(historicalSamples.length, 1, "A real 2024-2025 student record should exist.");
    historicalSampleStudent = historicalSamples[0];
    archivedSampleStudents = await all(
      db,
      `SELECT archivedYear, id, studentId, userId, firstName, middleName, lastName, suffix
       FROM (
         SELECT a.code AS archivedYear, s.id, s.studentId, s.userId,
                s.firstName, s.middleName, s.lastName, s.suffix,
                ROW_NUMBER() OVER (PARTITION BY a.code ORDER BY s.studentId) AS rowNumber
         FROM enrollments e
         JOIN subjectOfferings o ON o.id = e.subjectOfferingId
         JOIN academicYears a ON a.id = o.academicYearId
         JOIN students s ON s.id = e.studentId
         JOIN users u ON u.id = s.userId
         WHERE a.code IN ('2027-2028', '2028-2029') AND a.status <> 'active'
           AND e.status <> 'dropped'
           AND u.role = 'student' AND u.status = 'active'
       )
       WHERE rowNumber = 1
       ORDER BY archivedYear`,
    );
    assert.deepEqual(
      archivedSampleStudents.map((student) => student.archivedYear),
      ["2027-2028", "2028-2029"],
    );
    const provenanceGrades = await all(
      db,
      `SELECT g.id
       FROM grades g
       JOIN subjectOfferings o ON o.id = g.subjectOfferingId
       JOIN academicYears a ON a.id = o.academicYearId
       WHERE g.studentId = ? AND a.status = 'active'
         AND (g.period = 'final' OR g.type = 'overall') AND g.status <> 'draft'
       LIMIT 1`,
      [historicalSampleStudent.id],
    );
    assert.equal(provenanceGrades.length, 1, "An active historical grade should exist.");
    await run(db, "UPDATE grades SET remarks = ?, syntheticMarker = ? WHERE id = ?", [
      historyProvenanceRemark,
      historyProvenanceMarker,
      provenanceGrades[0].id,
    ]);
    const sampleUser = await all(db, "SELECT role, status FROM users WHERE id = ?", [
      historicalSampleStudent.userId,
    ]);
    assert.deepEqual(sampleUser, [{ role: "student", status: "active" }]);
    const differentProgram = await all(
      db,
      `SELECT id, name FROM programs
       WHERE name = ? AND status = 'active'`,
      ["Diploma in Industrial Education (Major in Hotel and Restaurant Services)"],
    );
    assert.equal(differentProgram.length, 1);
    const differentProgramStudents = await all(
      db,
      `SELECT id, studentId, userId, firstName, middleName, lastName, suffix
       FROM students
       WHERE id = (
         SELECT studentId FROM enrollments
         WHERE status IN ('enrolled', 'completed')
           AND subjectOfferingId IN (
             SELECT id FROM subjectOfferings
             WHERE academicYearId = (
               SELECT id FROM academicYears
               WHERE code = '2024-2025' AND status = 'active'
             )
               AND sectionId IN (SELECT id FROM sections WHERE programId = ?)
           )
         LIMIT 1
       )`,
      [differentProgram[0].id],
    );
    assert.equal(differentProgramStudents.length, 1);
    differentProgramSampleStudent = differentProgramStudents[0];
    const differentProgramUser = await all(db, "SELECT role, status FROM users WHERE id = ?", [
      differentProgramSampleStudent.userId,
    ]);
    assert.deepEqual(differentProgramUser, [{ role: "student", status: "active" }]);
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
  assert.deepEqual(metadata.body.years.map((year) => year.code).sort(), ["2024-2025", "2025-2026"]);
  const crossStudentCor = await request(`/api/cor/${students[1].studentId}`, tokenFor(students[0]));
  assert.equal(crossStudentCor.status, 403);
  assert.deepEqual(crossStudentCor.body, { error: "Forbidden" });
  const crossStudentHistory = await request(
    `/api/academic-history/${historicalSampleStudent.studentId}`,
    tokenFor(students[0]),
  );
  assert.equal(crossStudentHistory.status, 403);
  assert.deepEqual(crossStudentHistory.body, { error: "Forbidden" });
  const unauthenticatedHistory = await request(
    `/api/academic-history/${historicalSampleStudent.studentId}`,
  );
  assert.equal(unauthenticatedHistory.status, 401);

  const expectedCurrentPeriodCompleted = new Map([
    ["STD2026-3548", { subjects: 8, units: 23 }],
    ["STD2026-0159", { subjects: 0, units: 0 }],
    ["STD2026-0203", { subjects: 0, units: 0 }],
    ["STD2026-1988", { subjects: 6, units: 18 }],
  ]);

  for (const student of students) {
    const token = tokenFor(student);
    const profile = await request(`/api/students/${student.studentId}`, token);
    assert.equal(profile.status, 200);
    assert.equal(profile.body.id, student.id);
    assert.equal(profile.body.studentId, student.studentId);
    assert.equal(profile.body.email, student.email);
    assert.equal(profile.body.status, "approved");
    assert.equal(profile.body.yearLevel, student.apiYearLevel);
    assert.equal(profile.body.studentYearLevel, student.apiYearLevel);
    assert.ok(profile.body.program);
    verifiedPrograms.add(profile.body.program);
    if (profile.body.yearLevel) verifiedYearLevels.add(profile.body.yearLevel);

    const enrollments = await request(
      `/api/enrollments?studentId=${student.studentId}&page=1&limit=100`,
      token,
    );
    assert.equal(enrollments.status, 200);
    assert.ok(enrollments.body.data.every((entry) => entry.subjectId));
    const latestEnrollment = [...enrollments.body.data]
      .filter((entry) => ["enrolled", "completed"].includes(entry.status))
      .sort((left, right) => {
        const leftYear = Number(String(left.academicYear).slice(0, 4));
        const rightYear = Number(String(right.academicYear).slice(0, 4));
        const leftSemester =
          metadata.body.semesters.find((semester) => semester.id === left.semesterId)?.sequence ??
          0;
        const rightSemester =
          metadata.body.semesters.find((semester) => semester.id === right.semesterId)?.sequence ??
          0;
        return rightYear - leftYear || rightSemester - leftSemester;
      })[0];
    assert.ok(latestEnrollment);
    assert.equal(profile.body.academicYear, latestEnrollment.academicYear);
    assert.equal(profile.body.semester, latestEnrollment.semester);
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
          ["draft", "finalized"].includes(grade.status) &&
          grade.period === "overall" &&
          grade.type === "overall",
      ),
    );
    assert.ok(
      enrollments.body.data.every(
        (entry) => !/synthetic|mock|demo|generated/i.test(entry.facultyName || ""),
      ),
    );

    if (student.studentId === "STD2026-1988") {
      const expectedPeriods = [
        ["2025-2026", "First Semester"],
        ["2025-2026", "Second Semester"],
      ];
      for (const [academicYear, semester] of expectedPeriods) {
        const periodRows = enrollments.body.data.filter(
          (entry) =>
            entry.academicYear === academicYear &&
            entry.semester === semester &&
            entry.status !== "dropped",
        );
        assert.ok(periodRows.length > 0, `${academicYear} ${semester} records should exist.`);
        const period = periodRows[0];
        const historicalCor = await request(
          `/api/cor/${student.studentId}?academicYearId=${period.academicYearId}&semesterId=${period.semesterId}`,
          token,
        );
        assert.equal(historicalCor.status, 200);
        assert.equal(historicalCor.body.student.studentId, student.studentId);
        assert.equal(historicalCor.body.academicContext.academicYear, academicYear);
        assert.equal(historicalCor.body.academicContext.semester, semester);
        assert.equal(historicalCor.body.academicContext.program, period.programName);
        assert.equal(historicalCor.body.academicContext.yearLevel, period.yearLevel);
        assert.equal(historicalCor.body.subjects.length, periodRows.length);
        assert.equal(
          new Set(historicalCor.body.subjects.map((subject) => subject.enrollmentId)).size,
          periodRows.length,
        );
        assert.deepEqual(
          historicalCor.body.subjects.map((subject) => subject.subjectCode).sort(),
          periodRows.map((entry) => entry.subjectCode).sort(),
        );
        assert.equal(
          historicalCor.body.totalUnits,
          periodRows.reduce((total, entry) => total + Number(entry.units || 0), 0),
        );
        for (const subject of historicalCor.body.subjects) {
          const enrollment = periodRows.find((entry) => entry.id === subject.enrollmentId);
          assert.ok(enrollment);
          assert.equal(subject.subjectTitle, enrollment.subjectTitle);
          assert.equal(subject.units, enrollment.units);
          assert.equal(subject.sectionName, enrollment.sectionName);
          assert.equal(subject.facultyName, enrollment.facultyName);
          const grade = grades.body.data.find(
            (entry) => entry.subjectOfferingId === enrollment.subjectOfferingId,
          );
          assert.equal(subject.grade, grade?.grade ?? null);
          assert.ok(!/synthetic|mock|demo|generated/i.test(subject.facultyName || ""));
        }
      }
    }

    const attendance = await request(`/api/attendance?studentId=${student.studentId}`, token);
    assert.equal(attendance.status, 200);
    assert.ok(
      attendance.body.every(
        (record) =>
          record.studentId === student.id &&
          ["present", "absent", "late", "excused"].includes(record.status),
      ),
    );

    const cor = await request(
      `/api/cor/${student.studentId}?academicYearId=${currentContext.academicYearId}&semesterId=${currentContext.semesterId}`,
      token,
    );
    if (expectedCurrent.subjects > 0) {
      assert.equal(cor.status, 200);
      assert.equal(cor.body.subjects.length, expectedCurrent.subjects);
      assert.equal(cor.body.totalUnits, expectedCurrent.units);
      assert.equal(cor.body.academicContext.yearLevel, currentPeriodCompleted[0].yearLevel);
      const currentPeriodRows = enrollments.body.data.filter(
        (entry) =>
          entry.academicYearId === currentContext.academicYearId &&
          entry.semesterId === currentContext.semesterId &&
          ["enrolled", "completed"].includes(entry.status),
      );
      assert.deepEqual(
        cor.body.subjects.map((subject) => subject.enrollmentId).sort(),
        currentPeriodRows.map((entry) => entry.id).sort(),
      );
      assert.equal(
        new Set(cor.body.subjects.map((subject) => subject.enrollmentId)).size,
        cor.body.subjects.length,
      );
      for (const subject of cor.body.subjects) {
        const enrollment = currentPeriodRows.find((entry) => entry.id === subject.enrollmentId);
        assert.ok(enrollment);
        assert.equal(subject.sectionName, enrollment.sectionName);
        assert.equal(subject.facultyName, enrollment.facultyName);
      }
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

test("Academic History filters archived periods and preserves grade provenance", async () => {
  const history = await request(
    `/api/academic-history/${historicalSampleStudent.studentId}`,
    tokenFor(historicalSampleStudent),
  );
  assert.equal(history.status, 200);
  assert.equal(history.body.student.studentId, historicalSampleStudent.studentId);
  assert.ok(history.body.student.name.trim());
  assert.ok(!/synthetic|mock|demo|generated/i.test(history.body.student.name));
  assert.ok(history.body.enrollments.some((entry) => entry.academicYear === "2024-2025"));

  const metadata = await request("/api/meta/academic-structure");
  assert.equal(metadata.status, 200);
  const activeYearIds = new Set(metadata.body.years.map((year) => year.id));
  const activeSemesterIds = new Set(metadata.body.semesters.map((semester) => semester.id));
  assert.ok(
    history.body.enrollments.every(
      (entry) => activeYearIds.has(entry.academicYearId) && activeSemesterIds.has(entry.semesterId),
    ),
  );
  const provenance = history.body.enrollments.find(
    (entry) => entry.remarks === historyProvenanceRemark,
  );
  assert.ok(provenance);
  assert.equal(provenance.provenanceMarker, historyProvenanceMarker);
  assert.ok(!/synthetic|mock|demo|generated/i.test(provenance.facultyName || ""));
  assert.ok(!/synthetic|mock|demo|generated/i.test(provenance.sectionName || ""));

  for (const archivedStudent of archivedSampleStudents) {
    const sourceEnrollments = await request(
      `/api/enrollments?studentId=${archivedStudent.studentId}&page=1&limit=1000`,
      tokenFor(archivedStudent),
    );
    assert.equal(sourceEnrollments.status, 200);
    assert.ok(
      sourceEnrollments.body.data.some(
        (entry) =>
          entry.academicYear === archivedStudent.archivedYear &&
          (!activeYearIds.has(entry.academicYearId) || !activeSemesterIds.has(entry.semesterId)),
      ),
      "The source enrollment API should still expose preserved archived records.",
    );
    const archivedHistory = await request(
      `/api/academic-history/${archivedStudent.studentId}`,
      tokenFor(archivedStudent),
    );
    assert.equal(archivedHistory.status, 200);
    assert.ok(
      archivedHistory.body.enrollments.every(
        (entry) =>
          activeYearIds.has(entry.academicYearId) && activeSemesterIds.has(entry.semesterId),
      ),
    );
    assert.ok(
      archivedHistory.body.enrollments.every(
        (entry) => entry.academicYear !== archivedStudent.archivedYear,
      ),
    );
  }
});

test("2024-2025 COR uses actual student enrollment and section context", async () => {
  const token = tokenFor(historicalSampleStudent);
  const enrollments = await request(
    `/api/enrollments?studentId=${historicalSampleStudent.studentId}&page=1&limit=100`,
    token,
  );
  assert.equal(enrollments.status, 200);
  const periodRows = enrollments.body.data.filter(
    (entry) => entry.academicYear === "2024-2025" && entry.status !== "dropped",
  );
  assert.ok(periodRows.length > 0);
  assert.equal(new Set(periodRows.map((entry) => entry.programName)).size, 1);
  assert.equal(new Set(periodRows.map((entry) => entry.yearLevel)).size, 1);
  const periods = [
    ...new Map(
      periodRows.map((entry) => [`${entry.academicYearId}|${entry.semesterId}`, entry]),
    ).values(),
  ];
  assert.ok(periods.some((entry) => /first/i.test(entry.semester)));
  assert.ok(periods.some((entry) => /second/i.test(entry.semester)));
  const grades = await request(
    `/api/grades?studentId=${historicalSampleStudent.studentId}&page=1&limit=100`,
    token,
  );
  assert.equal(grades.status, 200);
  for (const period of periods) {
    const selectedRows = periodRows.filter(
      (entry) =>
        entry.academicYearId === period.academicYearId && entry.semesterId === period.semesterId,
    );
    const cor = await request(
      `/api/cor/${historicalSampleStudent.studentId}?academicYearId=${period.academicYearId}&semesterId=${period.semesterId}`,
      token,
    );
    assert.equal(cor.status, 200);
    assert.equal(cor.body.student.studentId, historicalSampleStudent.studentId);
    assert.equal(
      cor.body.student.name,
      [
        historicalSampleStudent.firstName,
        historicalSampleStudent.middleName,
        historicalSampleStudent.lastName,
        historicalSampleStudent.suffix,
      ]
        .filter(Boolean)
        .join(" "),
    );
    assert.equal(cor.body.academicContext.academicYear, "2024-2025");
    assert.equal(cor.body.academicContext.semester, period.semester);
    assert.equal(cor.body.academicContext.program, period.programName);
    assert.equal(cor.body.academicContext.yearLevel, period.yearLevel);
    verifiedPrograms.add(cor.body.academicContext.program);
    verifiedYearLevels.add(cor.body.academicContext.yearLevel);
    assert.equal(cor.body.subjects.length, selectedRows.length);
    assert.equal(
      new Set(cor.body.subjects.map((subject) => subject.enrollmentId)).size,
      selectedRows.length,
    );
    assert.equal(
      new Set(cor.body.subjects.map((subject) => subject.subjectCode)).size,
      selectedRows.length,
    );
    assert.deepEqual(
      cor.body.subjects.map((subject) => subject.subjectCode).sort(),
      selectedRows.map((entry) => entry.subjectCode).sort(),
    );
    assert.equal(
      cor.body.totalUnits,
      selectedRows.reduce((total, entry) => total + Number(entry.units || 0), 0),
    );
    for (const subject of cor.body.subjects) {
      const enrollment = selectedRows.find((entry) => entry.id === subject.enrollmentId);
      assert.ok(enrollment);
      assert.equal(subject.subjectTitle, enrollment.subjectTitle);
      assert.equal(subject.units, enrollment.units);
      assert.equal(subject.sectionName, enrollment.sectionName);
      assert.equal(subject.facultyName, enrollment.facultyName);
      const grade = grades.body.data.find(
        (entry) => entry.subjectOfferingId === enrollment.subjectOfferingId,
      );
      assert.equal(subject.grade, grade?.grade ?? null);
      assert.ok(!/synthetic|mock|demo|generated/i.test(subject.remarks || ""));
      assert.ok(!/synthetic|mock|demo|generated/i.test(subject.facultyName || ""));
    }
  }
});

test("2024-2025 COR supports a different program's actual student records", async () => {
  const token = tokenFor(differentProgramSampleStudent);
  const enrollments = await request(
    `/api/enrollments?studentId=${differentProgramSampleStudent.studentId}&page=1&limit=100`,
    token,
  );
  assert.equal(enrollments.status, 200);
  const period = enrollments.body.data.find(
    (entry) => entry.academicYear === "2024-2025" && entry.status !== "dropped",
  );
  assert.ok(period);
  const periodRows = enrollments.body.data.filter(
    (entry) =>
      entry.academicYearId === period.academicYearId &&
      entry.semesterId === period.semesterId &&
      entry.status !== "dropped",
  );
  const cor = await request(
    `/api/cor/${differentProgramSampleStudent.studentId}?academicYearId=${period.academicYearId}&semesterId=${period.semesterId}`,
    token,
  );
  assert.equal(cor.status, 200);
  assert.equal(cor.body.student.studentId, differentProgramSampleStudent.studentId);
  assert.equal(cor.body.academicContext.academicYear, "2024-2025");
  assert.equal(cor.body.academicContext.program, period.programName);
  assert.equal(cor.body.academicContext.yearLevel, period.yearLevel);
  assert.equal(cor.body.subjects.length, periodRows.length);
  assert.deepEqual(
    cor.body.subjects.map((subject) => subject.enrollmentId).sort(),
    periodRows.map((entry) => entry.id).sort(),
  );
  assert.equal(
    cor.body.totalUnits,
    periodRows.reduce((total, entry) => total + Number(entry.units || 0), 0),
  );
  verifiedPrograms.add(cor.body.academicContext.program);
  verifiedYearLevels.add(cor.body.academicContext.yearLevel);
  assert.ok(verifiedPrograms.size > 1, "The verified records should cover different programs.");
  assert.ok(
    verifiedYearLevels.size > 1,
    "The verified records should cover different year levels.",
  );
});
