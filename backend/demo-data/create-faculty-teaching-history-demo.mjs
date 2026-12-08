import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { hashPassword } from "../password-auth.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..", "..");
const sourceDb = path.join(root, "database", "piat.db");
const demoDb = path.join(root, "database", "piat-faculty-teaching-history-demo.sqlite");
const reset = process.argv.includes("--reset");
const marker = "[MOCK-DATA:FACULTY-TEACHING-HISTORY]";

if (await fs.stat(demoDb).catch(() => null)) {
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  await fs.copyFile(
    demoDb,
    path.join(root, "database", `piat-faculty-teaching-history-demo.backup-${stamp}.sqlite`),
  );
}

if (reset || !(await fs.stat(demoDb).catch(() => null))) {
  await fs.copyFile(sourceDb, demoDb);
}

process.env.PIAT_DB_PATH = demoDb;
const { openDb, initDb, run, all, get, closeDb } = await import("../db.js");
const db = await openDb();
await initDb(db);

try {
  if (!reset) {
    console.log("Cleaning synthetic teaching-history records...");
    await run(db, "DELETE FROM attendance WHERE id LIKE 'demo-history-%'");
    await run(db, "DELETE FROM grades WHERE id LIKE 'demo-history-%'");
    await run(db, "DELETE FROM enrollments WHERE id LIKE 'demo-history-%'");
    await run(db, "DELETE FROM subjectOfferings WHERE id LIKE 'demo-history-%'");
    await run(db, "DELETE FROM sections WHERE id LIKE 'demo-history-%'");
    await run(db, "DELETE FROM students WHERE id LIKE 'demo-history-%'");
    await run(db, "DELETE FROM faculty WHERE id LIKE 'demo-history-%'");
    await run(db, "DELETE FROM users WHERE id LIKE 'demo-history-%'");
  }
  const now = Date.now();
  const password = "PiatHistory2026!";
  const academicYears = [
    ["2024-2025", "2024-2025", "2024-08-01", "2025-05-31", "inactive"],
    ["2025-2026", "2025-2026", "2025-08-01", "2026-05-31", "inactive"],
    ["2026-2027", "2026-2027", "2026-08-01", "2027-05-31", "inactive"],
    ["2027-2028", "2027-2028", "2027-08-01", "2028-05-31", "active"],
  ];
  for (const [code, name, startDate, endDate, status] of academicYears) {
    await run(
      db,
      "INSERT OR IGNORE INTO academicYears (id, code, name, startDate, endDate, status, createdAt) VALUES (?, ?, ?, ?, ?, ?, ?)",
      [`demo-history-ay-${code}`, code, `${name} ${marker}`, startDate, endDate, status, now],
    );
  }
  for (const [yearCode] of academicYears) {
    const yearRow = await get(db, "SELECT id FROM academicYears WHERE code = ?", [yearCode]);
    if (!yearRow) throw new Error(`Could not resolve academic year ${yearCode}.`);
    for (const [sequence, code, name] of [
      [1, "1st", "First Semester"],
      [2, "2nd", "Second Semester"],
    ]) {
      await run(
        db,
        "INSERT OR IGNORE INTO semesters (id, code, name, sequence, academicYearId, status, createdAt) VALUES (?, ?, ?, ?, ?, 'inactive', ?)",
        [
          `demo-history-sem-${yearCode}-${sequence}`,
          `${code} Semester ${yearCode} ${marker}`,
          name,
          sequence,
          yearRow.id,
          now,
        ],
      );
    }
  }
  const resolvedYears = [];
  for (const [code] of academicYears) {
    const year = await get(db, "SELECT id, code FROM academicYears WHERE code = ?", [code]);
    if (!year) throw new Error(`The source database does not contain academic year ${code}.`);
    const semesters = [];
    for (const sequence of [1, 2]) {
      const semester = await get(
        db,
        "SELECT id FROM semesters WHERE academicYearId = ? AND sequence = ? ORDER BY sequence LIMIT 1",
        [year.id, sequence],
      );
      if (semester) semesters.push(semester.id);
    }
    if (semesters.length !== 2) {
      throw new Error(`Academic year ${code} does not contain both supported semesters.`);
    }
    resolvedYears.push({ code, yearId: year.id, semesterIds: semesters });
  }

  const programs = await all(
    db,
    "SELECT id, name FROM programs WHERE status = 'active' ORDER BY name",
  );
  if (programs.length < 2)
    throw new Error("The source database needs at least two active programs.");
  const subjects = await all(
    db,
    "SELECT id, code, title, units FROM subjects ORDER BY code LIMIT 8",
  );
  if (subjects.length < 3) throw new Error("The source database needs at least three subjects.");

  const facultySeed = [
    ["Maria", "Lourdes", "Santos"],
    ["Jose", "Mariano", "Reyes"],
    ["Ana", "Therese", "Bautista"],
    ["Ramon", "Dela Cruz", "Garcia"],
    ["Katrina", "Nicole", "Mendoza"],
  ];
  const facultyRows = [];
  for (let i = 0; i < facultySeed.length; i++) {
    const [firstName, middleName, lastName] = facultySeed[i];
    const userId = `demo-history-user-f${i + 1}`;
    const facultyId = `demo-history-f${i + 1}`;
    const email = `faculty.history.${i + 1}@example.test`;
    await run(
      db,
      "INSERT INTO users (id, userId, username, email, password, firstName, middleName, lastName, role, status, createdAt, temporaryPassword) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'faculty', 'active', ?, ?)",
      [
        userId,
        `HIST-F-${i + 1}`,
        email,
        email,
        hashPassword(password),
        firstName,
        middleName,
        lastName,
        now,
        password,
      ],
    );
    await run(
      db,
      "INSERT INTO faculty (id, userId, employeeId, firstName, middleName, lastName, email, department, designation, status, createdAt) VALUES (?, ?, ?, ?, ?, ?, ?, 'Academic Affairs', 'Synthetic Faculty', 'active', ?)",
      [facultyId, userId, `HIST-F-${i + 1}`, firstName, middleName, lastName, email, now],
    );
    facultyRows.push(facultyId);
  }

  const studentNames = [
    ["Althea", "Cruz"],
    ["Beatriz", "Santos"],
    ["Carlo", "Reyes"],
    ["Danica", "Garcia"],
    ["Elias", "Mendoza"],
    ["Francesca", "Navarro"],
    ["Gabriel", "Bautista"],
    ["Hannah", "Aquino"],
    ["Iñigo", "Castillo"],
    ["Jasmine", "Flores"],
    ["Kenji", "Lim"],
    ["Lourdes", "Ramos"],
    ["Miguel", "Torres"],
    ["Nadine", "Mercado"],
    ["Paolo", "Pascual"],
    ["Rafael", "Rivera"],
    ["Sofia", "Villanueva"],
    ["Tristan", "Domingo"],
    ["Valerie", "Salazar"],
    ["Xavier", "Tan"],
    ["Andrea", "Dela Cruz"],
    ["Benedict", "Santiago"],
    ["Camille", "Manalo"],
    ["Darius", "Villanueva"],
    ["Erika", "Soriano"],
    ["Felix", "Mercado"],
    ["Giselle", "Pascual"],
    ["Harold", "Aguilar"],
    ["Iris", "Rivera"],
    ["Jonas", "Torres"],
    ["Kristina", "Ramos"],
    ["Leo", "Lim"],
    ["Marianne", "Tan"],
    ["Nathan", "Salazar"],
    ["Olivia", "Ocampo"],
    ["Patrick", "Valdez"],
    ["Queen", "Macapagal"],
    ["Rico", "Del Rosario"],
    ["Serena", "Estrada"],
    ["Theo", "Bautista"],
    ["Ursula", "Garcia"],
    ["Vince", "Reyes"],
    ["Winona", "Santos"],
    ["Yuri", "Cruz"],
    ["Zoe", "Navarro"],
    ["Aaron", "Aquino"],
    ["Bianca", "Castillo"],
    ["Cesar", "Flores"],
    ["Diana", "Mercado"],
    ["Emmanuel", "Pascual"],
    ["Faith", "Aguilar"],
    ["Gino", "Rivera"],
    ["Helena", "Torres"],
    ["Ivan", "Ramos"],
    ["Jana", "Lim"],
    ["Kyle", "Tan"],
    ["Leila", "Salazar"],
    ["Marco", "Ocampo"],
    ["Nelia", "Valdez"],
    ["Oscar", "Macapagal"],
  ];
  const students = [];
  for (let i = 0; i < studentNames.length; i++) {
    const [firstName, lastName] = studentNames[i];
    const id = `demo-history-s${i + 1}`;
    const studentId = `HIST-${String(i + 1).padStart(4, "0")}`;
    await run(
      db,
      `INSERT INTO students (
        id, studentId, firstName, lastName, email, password, gender, nationality,
        educationLevel, status, submittedAt
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 'Filipino', 'College', 'active', ?)`,
      [
        id,
        studentId,
        firstName,
        lastName,
        `${studentId.toLowerCase()}@example.test`,
        hashPassword(password),
        i % 2 ? "Male" : "Female",
        now,
      ],
    );
    students.push({ id, studentId });
  }

  let offeringCount = 0;
  let enrollmentCount = 0;
  let gradeCount = 0;
  let attendanceCount = 0;

  for (let yearIndex = 0; yearIndex < academicYears.length; yearIndex++) {
    const yearCode = academicYears[yearIndex][0];
    const resolvedYear = resolvedYears[yearIndex];
    for (let semesterIndex = 1; semesterIndex <= 2; semesterIndex++) {
      const semesterId = resolvedYear.semesterIds[semesterIndex - 1];
      const assignments = [
        {
          facultyIndex: yearIndex % 5,
          subjectIndex: yearIndex % subjects.length,
          programIndex: yearIndex % programs.length,
        },
        {
          facultyIndex: (yearIndex + 1) % 5,
          subjectIndex: (yearIndex + 2) % subjects.length,
          programIndex: (yearIndex + 1) % programs.length,
        },
        {
          facultyIndex: (yearIndex + 3) % 5,
          subjectIndex: (yearIndex + 4) % subjects.length,
          programIndex: (yearIndex + 2) % programs.length,
        },
        {
          facultyIndex: (yearIndex + 2) % 5,
          subjectIndex: (yearIndex + 5) % subjects.length,
          programIndex: (yearIndex + 3) % programs.length,
        },
      ];
      for (let assignmentIndex = 0; assignmentIndex < assignments.length; assignmentIndex++) {
        const assignment = assignments[assignmentIndex];
        const program = programs[assignment.programIndex];
        const sectionId = `demo-history-sec-${yearCode}-${semesterIndex}-${assignmentIndex}`;
        const sectionCode = `HIST-${yearCode}-${semesterIndex}-${assignmentIndex + 1}`;
        await run(
          db,
          "INSERT INTO sections (id, code, name, programId, yearLevel, semesterId, academicYearId, capacity, status, createdAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'active', ?)",
          [
            sectionId,
            sectionCode,
            `H${assignmentIndex + 1}`,
            program.id,
            `${((yearIndex + assignmentIndex) % 4) + 1} Year`,
            semesterId,
            resolvedYear.yearId,
            30,
            now,
          ],
        );
        const offeringId = `demo-history-off-${yearCode}-${semesterIndex}-${assignmentIndex}`;
        const subject = subjects[assignment.subjectIndex];
        await run(
          db,
          "INSERT INTO subjectOfferings (id, subjectId, academicYearId, semesterId, sectionId, facultyId, schedule, room, capacity, status, createdAt) VALUES (?, ?, ?, ?, ?, ?, ?, 'Demo Room', 30, 'active', ?)",
          [
            offeringId,
            subject.id,
            resolvedYear.yearId,
            semesterId,
            sectionId,
            facultyRows[assignment.facultyIndex],
            ["MWF 8:00-9:30 AM", "TTH 10:00-11:30 AM", "MW 1:00-2:30 PM"][assignmentIndex],
            now,
          ],
        );
        offeringCount++;

        const rosterSizes = [15, 20, 25, 30];
        const rosterSize =
          rosterSizes[(yearIndex + semesterIndex + assignmentIndex) % rosterSizes.length];
        for (let studentIndex = 0; studentIndex < rosterSize; studentIndex++) {
          const student =
            students[(studentIndex + yearIndex * 5 + assignmentIndex * 3) % students.length];
          const enrollmentId = `demo-history-enr-${offeringId}-${student.id}`;
          const enrollmentStatus =
            yearIndex === 3 && semesterIndex === 2 ? "enrolled" : "completed";
          await run(
            db,
            "INSERT OR IGNORE INTO enrollments (id, studentId, subjectOfferingId, status, enrolledAt) VALUES (?, ?, ?, ?, ?)",
            [enrollmentId, student.id, offeringId, enrollmentStatus, now],
          );
          enrollmentCount++;

          const finalGrade = 78 + ((studentIndex * 7 + yearIndex * 3 + assignmentIndex * 5) % 21);
          for (const [periodIndex, period] of ["prelim", "midterm", "final", "overall"].entries()) {
            if (studentIndex % 13 === 0 && periodIndex === 0) continue;
            const grade =
              period === "overall"
                ? finalGrade
                : Math.max(70, finalGrade - ((periodIndex + studentIndex) % 4));
            const status =
              yearIndex === 3 && semesterIndex === 2 && period !== "overall"
                ? "submitted"
                : "finalized";
            await run(
              db,
              "INSERT OR REPLACE INTO grades (id, studentId, subjectOfferingId, grade, remarks, period, type, component, maxPoints, status, submittedAt) VALUES (?, ?, ?, ?, ?, ?, 'overall', 'Synthetic grade', 100, ?, ?)",
              [
                `demo-history-grade-${offeringId}-${student.id}-${period}`,
                student.id,
                offeringId,
                grade,
                grade >= 75 ? "Passed" : "Failed",
                period,
                status,
                now,
              ],
            );
            gradeCount++;
          }

          for (let day = 1; day <= 3; day++) {
            await run(
              db,
              "INSERT OR REPLACE INTO attendance (id, studentId, subjectOfferingId, date, time, status, updatedAt) VALUES (?, ?, ?, ?, '08:00', ?, ?)",
              [
                `demo-history-att-${offeringId}-${student.id}-${day}`,
                student.id,
                offeringId,
                `${2024 + yearIndex}-${semesterIndex === 1 ? "09" : "02"}-${String(day + 10).padStart(2, "0")}`,
                (studentIndex + day) % 8 === 0
                  ? "absent"
                  : (studentIndex + day) % 11 === 0
                    ? "late"
                    : "present",
                now,
              ],
            );
            attendanceCount++;
          }
        }
      }
    }
  }

  const counts = await all(
    db,
    "SELECT 'faculty' AS kind, COUNT(*) AS count FROM faculty WHERE id LIKE 'demo-history-%' UNION ALL SELECT 'students', COUNT(*) FROM students WHERE id LIKE 'demo-history-%' UNION ALL SELECT 'offerings', COUNT(*) FROM subjectOfferings WHERE id LIKE 'demo-history-%' UNION ALL SELECT 'enrollments', COUNT(*) FROM enrollments WHERE id LIKE 'demo-history-%' UNION ALL SELECT 'grades', COUNT(*) FROM grades WHERE id LIKE 'demo-history-%' UNION ALL SELECT 'attendance', COUNT(*) FROM attendance WHERE id LIKE 'demo-history-%'",
  );
  const summary = Object.fromEntries(counts.map((row) => [row.kind, row.count]));
  summary.subjects = subjects.length;
  console.log(
    `${marker}\nDemo database: ${demoDb}\n${JSON.stringify(summary, null, 2)}\nFaculty login: faculty.history.1@example.test\nPassword: ${password}`,
  );
} finally {
  await closeDb(db);
}
