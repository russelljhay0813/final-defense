import crypto from "node:crypto";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { closeDb, get, initDb, openDb, run, withTransaction } from "../db.js";

const backendDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const databasePath = path.join(backendDir, "test-data", "piat-mobile-attendance-test.db");
const password = process.env.PIAT_TEST_FACULTY_PASSWORD;

if (path.resolve(process.env.PIAT_DB_PATH || "").toLowerCase() !== databasePath.toLowerCase()) {
  throw new Error("PIAT_DB_PATH must point to the dedicated mobile attendance test database.");
}
if (String(process.env.DATABASE_URL || "").trim()) {
  throw new Error("DATABASE_URL must be empty; this fixture only supports local SQLite.");
}
if (process.env.PIAT_ALLOW_DEMO_ACCOUNTS !== "false") {
  throw new Error("PIAT_ALLOW_DEMO_ACCOUNTS must be false for this synthetic fixture.");
}
if (!password || password.length < 12) {
  throw new Error("Set PIAT_TEST_FACULTY_PASSWORD to a test-only password of at least 12 characters.");
}
if (existsSync(databasePath)) {
  throw new Error("The disposable database already exists; refusing to overwrite it.");
}

function hashPassword(value) {
  const salt = crypto.randomBytes(16).toString("hex");
  return `scrypt$${salt}$${crypto.scryptSync(value, salt, 64).toString("hex")}`;
}

const db = await openDb();
try {
  await initDb(db);
  const academic = await get(
    db,
    `SELECT id, code FROM academicYears WHERE status = 'active' ORDER BY code DESC LIMIT 1`,
  );
  if (!academic) throw new Error("The disposable database has no active academic year.");
  const semester = await get(
    db,
    `SELECT id, code, name FROM semesters
     WHERE academicYearId = ? AND status = 'active'
     ORDER BY sequence LIMIT 1`,
    [academic.id],
  );
  if (!semester) throw new Error("The selected academic year has no active semester.");

  const programId = crypto.randomUUID();
  const sectionId = crypto.randomUUID();
  const now = Date.now();
  const yearLevel = "1st Year";
  const subjects = [
    { code: "MOBTEST-101", title: "Synthetic Mobile Test Subject One" },
    { code: "MOBTEST-102", title: "Synthetic Mobile Test Subject Two" },
  ].map((subject) => ({ ...subject, id: crypto.randomUUID() }));
  const facultyRows = [
    {
      userId: crypto.randomUUID(),
      facultyId: crypto.randomUUID(),
      offeringId: crypto.randomUUID(),
      userCode: "MOB-TEST-FAC-001",
      employeeId: "SYN-FAC-MOB-001",
      username: "piat.mobile.test.faculty",
      email: "faculty.mobiletest@piat.test",
      firstName: "Synthetic",
      lastName: "Faculty One",
    },
    {
      userId: crypto.randomUUID(),
      facultyId: crypto.randomUUID(),
      offeringId: crypto.randomUUID(),
      userCode: "MOB-TEST-FAC-002",
      employeeId: "SYN-FAC-MOB-002",
      username: "piat.mobile.test.faculty2",
      email: "faculty.mobiletest2@piat.test",
      firstName: "Synthetic",
      lastName: "Faculty Two",
    },
  ];
  const students = [];

  await withTransaction(db, async () => {
    await run(
      db,
      `INSERT INTO programs (id, name, description, status, createdAt)
       VALUES (?, ?, ?, 'active', ?)`,
      [programId, "Synthetic Mobile Attendance Test Program", "Disposable test fixture only", now],
    );
    for (const subject of subjects) {
      await run(
        db,
        `INSERT INTO subjects (id, code, title, units, description) VALUES (?, ?, ?, 3, ?)`,
        [subject.id, subject.code, subject.title, "Synthetic test data"],
      );
      await run(
        db,
        `INSERT INTO curriculum (id, programId, yearLevel, semester, subjectId)
         VALUES (?, ?, ?, ?, ?)`,
        [crypto.randomUUID(), programId, yearLevel, semester.code, subject.id],
      );
    }
    await run(
      db,
      `INSERT INTO sections
       (id, code, name, programId, yearLevel, semesterId, academicYearId, capacity, status, createdAt)
       VALUES (?, ?, ?, ?, ?, ?, ?, 40, 'active', ?)`,
      [
        sectionId,
        "SYN-MOB-SECTION-001",
        "Synthetic Mobile Test Section",
        programId,
        yearLevel,
        semester.id,
        academic.id,
        now,
      ],
    );

    for (let index = 0; index < facultyRows.length; index += 1) {
      const faculty = facultyRows[index];
      await run(
        db,
        `INSERT INTO users
         (id, userId, username, email, password, firstName, lastName, role, status, createdAt, temporaryPassword)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'faculty', 'active', ?, NULL)`,
        [
          faculty.userId,
          faculty.userCode,
          faculty.username,
          faculty.email,
          hashPassword(password),
          faculty.firstName,
          faculty.lastName,
          now,
        ],
      );
      await run(
        db,
        `INSERT INTO faculty
         (id, userId, employeeId, firstName, lastName, email, department, designation, status, createdAt)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'active', ?)`,
        [
          faculty.facultyId,
          faculty.userId,
          faculty.employeeId,
          faculty.firstName,
          faculty.lastName,
          faculty.email,
          "Synthetic Mobile Testing",
          "Test Faculty",
          now,
        ],
      );
      await run(
        db,
        `INSERT INTO subjectOfferings
         (id, subjectId, academicYearId, semesterId, sectionId, facultyId, schedule, room, capacity, status, createdAt)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 40, 'active', ?)`,
        [
          faculty.offeringId,
          subjects[index].id,
          academic.id,
          semester.id,
          sectionId,
          faculty.facultyId,
          "Synthetic test schedule",
          "Synthetic test room",
          now,
        ],
      );
    }

    for (let index = 1; index <= 5; index += 1) {
      const sequence = String(index).padStart(3, "0");
      const userId = crypto.randomUUID();
      const studentUuid = crypto.randomUUID();
      const studentId = `SYN-MOB-${sequence}`;
      const firstName = "Synthetic";
      const lastName = `Student ${sequence}`;
      const email = `student.${sequence}@piat.test`;
      const hashedPassword = hashPassword(crypto.randomBytes(18).toString("hex"));
      await run(
        db,
        `INSERT INTO users
         (id, userId, username, email, password, firstName, lastName, role, status, createdAt, temporaryPassword)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'student', 'active', ?, NULL)`,
        [
          userId,
          `MOB-TEST-STU-${sequence}`,
          `piat.mobile.test.student${sequence}`,
          email,
          hashedPassword,
          firstName,
          lastName,
          now,
        ],
      );
      await run(
        db,
        `INSERT INTO students
         (id, studentId, userId, firstName, lastName, email, password, educationLevel, status, submittedAt)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'Synthetic testing', 'active', ?)`,
        [studentUuid, studentId, userId, firstName, lastName, email, hashedPassword, now],
      );
      await run(
        db,
        `INSERT INTO enrollments (id, studentId, subjectOfferingId, status, enrolledAt)
         VALUES (?, ?, ?, 'enrolled', ?)`,
        [crypto.randomUUID(), studentUuid, facultyRows[0].offeringId, now],
      );
      if (index === 1) {
        await run(
          db,
          `INSERT INTO enrollments (id, studentId, subjectOfferingId, status, enrolledAt)
           VALUES (?, ?, ?, 'enrolled', ?)`,
          [crypto.randomUUID(), studentUuid, facultyRows[1].offeringId, now],
        );
      }
      students.push({ studentId, email, firstName, lastName });
    }
  });

  const result = {
    databasePath,
    program: "Synthetic Mobile Attendance Test Program",
    academicYear: academic.code,
    semester: semester.name,
    section: "SYN-MOB-SECTION-001",
    faculty: facultyRows.map(({ username, email, employeeId, offeringId }) => ({
      username,
      email,
      employeeId,
      offeringId,
    })),
    subjects: subjects.map(({ code, title }) => ({ code, title })),
    students,
    counts: {
      facultyUsers: 2,
      facultyProfiles: 2,
      studentUsers: 5,
      studentProfiles: 5,
      assignedOfferings: 2,
      activeEnrollments: 6,
      attendanceRecordsBeforeApiTests: 0,
    },
  };
  console.log(JSON.stringify(result, null, 2));
} finally {
  await closeDb(db);
}
