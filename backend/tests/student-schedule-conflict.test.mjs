import assert from "node:assert/strict";
import { copyFile, mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { after, before, test } from "node:test";

const backendDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const sourceDatabase = path.resolve(backendDir, "..", "database", "piat.db");
let tempDir;
let databasePath;
let db;
let dbHelpers;
let scheduleHelpers;

before(async () => {
  tempDir = await mkdtemp(path.join(os.tmpdir(), "piat-student-schedule-"));
  databasePath = path.join(tempDir, "piat-schedule-test.db");
  await copyFile(sourceDatabase, databasePath);
  process.env.PIAT_DB_PATH = databasePath;
  process.env.DATABASE_URL = "";
  dbHelpers = await import("../db.js");
  scheduleHelpers = await import("../schedule/mock-schedule.js");
  db = await dbHelpers.openDb();
});

after(async () => {
  if (db) db.close();
  if (tempDir) await rm(tempDir, { recursive: true, force: true });
});

test("varied mock schedules remove active enrolled student conflicts", async () => {
  const mockMarker = "[MOCK-DATA:PIAT-SYSTEM-TEST]";
  const fixture = await dbHelpers.get(
    db,
    `SELECT ay.id AS academicYearId, sem.id AS semesterId,
            p.id AS programId, sub.id AS subjectId
     FROM academicYears ay
     JOIN semesters sem ON sem.academicYearId = ay.id
     JOIN programs p ON p.status = 'active'
     JOIN subjects sub ON 1 = 1
     WHERE ay.code = '2025-2026' AND ay.status = 'active'
       AND sem.sequence = 1 AND sem.status = 'active'
     ORDER BY p.name, sub.code LIMIT 1`,
  );
  assert.ok(fixture);
  const fixtureStudentId = "schedule-conflict-fixture-student";
  const fixtureUserId = "schedule-conflict-fixture-user";
  await dbHelpers.run(
    db,
    `INSERT INTO users
       (id, userId, username, email, password, firstName, lastName, role, status, createdAt)
     VALUES (?, ?, ?, ?, 'fixture-password-hash', 'Schedule', 'Fixture', 'student', 'active', ?)`,
    [
      fixtureUserId,
      "SCHEDULE-CONFLICT-FIXTURE",
      "schedule-conflict-fixture@example.test",
      "schedule-conflict-fixture@example.test",
      Date.now(),
    ],
  );
  await dbHelpers.run(
    db,
    `INSERT INTO students
       (id, studentId, userId, firstName, lastName, email, password,
        educationLevel, status, reviewNote, submittedAt)
     VALUES (?, ?, ?, 'Schedule', 'Fixture', ?, 'fixture-password-hash',
             'College', 'approved', ?, ?)`,
    [
      fixtureStudentId,
      "SCHEDULE-CONFLICT-FIXTURE",
      fixtureUserId,
      "schedule-conflict-fixture@example.test",
      mockMarker,
      Date.now(),
    ],
  );
  for (let index = 1; index <= 3; index += 1) {
    const sectionId = `schedule-conflict-fixture-section-${index}`;
    const offeringId = `schedule-conflict-fixture-offering-${index}`;
    await dbHelpers.run(
      db,
      `INSERT INTO sections
         (id, code, name, programId, yearLevel, semesterId, academicYearId, status, createdAt)
       VALUES (?, ?, ?, ?, '1st Year', ?, ?, 'active', ?)`,
      [
        sectionId,
        `MOCK-CONFLICT-${index}`,
        `Schedule Conflict Fixture ${index}`,
        fixture.programId,
        fixture.semesterId,
        fixture.academicYearId,
        Date.now(),
      ],
    );
    await dbHelpers.run(
      db,
      `INSERT INTO subjectOfferings
         (id, subjectId, academicYearId, semesterId, sectionId, schedule, room, status, createdAt)
       VALUES (?, ?, ?, ?, ?, 'MWF 08:00-09:00', 'TEST-ROOM', 'active', ?)`,
      [
        offeringId,
        fixture.subjectId,
        fixture.academicYearId,
        fixture.semesterId,
        sectionId,
        Date.now(),
      ],
    );
    await dbHelpers.run(
      db,
      `INSERT INTO enrollments (id, studentId, subjectOfferingId, status, enrolledAt)
       VALUES (?, ?, ?, 'enrolled', ?)`,
      [`schedule-conflict-fixture-enrollment-${index}`, fixtureStudentId, offeringId, Date.now()],
    );
  }
  const beforeCounts = await Promise.all([
    dbHelpers.get(
      db,
      "SELECT COUNT(*) AS count FROM enrollments WHERE studentId IN (SELECT id FROM students WHERE reviewNote LIKE ?)",
      [`%${mockMarker}%`],
    ),
    dbHelpers.get(
      db,
      "SELECT COUNT(*) AS count FROM grades WHERE studentId IN (SELECT id FROM students WHERE reviewNote LIKE ?)",
      [`%${mockMarker}%`],
    ),
    dbHelpers.get(
      db,
      "SELECT COUNT(*) AS count FROM attendance WHERE studentId IN (SELECT id FROM students WHERE reviewNote LIKE ?)",
      [`%${mockMarker}%`],
    ),
  ]);

  const result = await scheduleHelpers.assignVariedMockSchedules(db);
  assert.ok(result.inspected >= 3);
  assert.ok(result.updated >= 0);

  const schedules = await dbHelpers.all(
    db,
    `SELECT o.schedule, o.room, COUNT(*) AS count
     FROM subjectOfferings o
     JOIN sections sec ON sec.id = o.sectionId
     WHERE sec.code LIKE 'MOCK-%'
     GROUP BY o.schedule, o.room
     ORDER BY o.schedule, o.room`,
  );
  assert.ok(schedules.length >= 3);
  assert.equal(
    schedules.filter((row) => row.schedule === "MWF 08:00-09:00" && row.room === "TEST-ROOM")
      .length,
    0,
  );

  const rows = await dbHelpers.all(
    db,
    `SELECT s.id AS studentUuid, s.studentId, o.id AS offeringId, o.schedule
     FROM students s
     JOIN enrollments e ON e.studentId = s.id AND e.status = 'enrolled'
     JOIN subjectOfferings o ON o.id = e.subjectOfferingId
     JOIN sections sec ON sec.id = o.sectionId
     WHERE s.reviewNote LIKE ? AND o.status = 'active' AND sec.code LIKE 'MOCK-%'
     ORDER BY s.id, o.schedule`,
    [`%${mockMarker}%`],
  );

  const byStudent = new Map();
  for (const row of rows) {
    if (!byStudent.has(row.studentUuid)) byStudent.set(row.studentUuid, []);
    byStudent.get(row.studentUuid).push(row);
  }

  const parsedMeetings = (schedule) => {
    const match = String(schedule).match(/^([A-Z]+)\s+(\d{2}:\d{2})-(\d{2}:\d{2})$/);
    if (!match) return null;
    const toMinutes = (value) => {
      const [hours, minutes] = value.split(":").map(Number);
      return hours * 60 + minutes;
    };
    let days;
    if (match[1] === "MWF") days = ["M", "W", "F"];
    else if (match[1] === "TTH") days = ["T", "TH"];
    else if (match[1] === "MW") days = ["M", "W"];
    else if (match[1] === "TF") days = ["T", "F"];
    else days = [match[1]];
    return { days: new Set(days), start: toMinutes(match[2]), end: toMinutes(match[3]) };
  };

  let conflictPairs = 0;
  for (const meetings of byStudent.values()) {
    const parsed = meetings
      .map((meeting) => ({ ...meeting, meeting: parsedMeetings(meeting.schedule) }))
      .filter((meeting) => meeting.meeting);
    for (let left = 0; left < parsed.length; left += 1) {
      for (let right = left + 1; right < parsed.length; right += 1) {
        const a = parsed[left].meeting;
        const b = parsed[right].meeting;
        const sharedDay = [...a.days].some((day) => b.days.has(day));
        if (sharedDay && Math.max(a.start, b.start) < Math.min(a.end, b.end)) {
          conflictPairs += 1;
        }
      }
    }
  }

  assert.equal(conflictPairs, 0);
  assert.ok(byStudent.size > 0);

  const afterCounts = await Promise.all([
    dbHelpers.get(
      db,
      "SELECT COUNT(*) AS count FROM enrollments WHERE studentId IN (SELECT id FROM students WHERE reviewNote LIKE ?)",
      [`%${mockMarker}%`],
    ),
    dbHelpers.get(
      db,
      "SELECT COUNT(*) AS count FROM grades WHERE studentId IN (SELECT id FROM students WHERE reviewNote LIKE ?)",
      [`%${mockMarker}%`],
    ),
    dbHelpers.get(
      db,
      "SELECT COUNT(*) AS count FROM attendance WHERE studentId IN (SELECT id FROM students WHERE reviewNote LIKE ?)",
      [`%${mockMarker}%`],
    ),
  ]);
  assert.deepEqual(
    afterCounts.map((row) => row.count),
    beforeCounts.map((row) => row.count),
  );
});
