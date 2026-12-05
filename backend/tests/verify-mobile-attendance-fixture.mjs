import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { closeDb, get, openDb } from "../db.js";

const backendDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const databasePath = path.join(backendDir, "test-data", "piat-mobile-attendance-test.db");
const apiBase = new URL(process.env.PIAT_TEST_API_BASE || "");
const password = process.env.PIAT_TEST_FACULTY_PASSWORD;

if (path.resolve(process.env.PIAT_DB_PATH || "").toLowerCase() !== databasePath.toLowerCase()) {
  throw new Error("PIAT_DB_PATH must point to the dedicated mobile attendance test database.");
}
if (String(process.env.DATABASE_URL || "").trim()) {
  throw new Error("DATABASE_URL must be empty; this verification only supports local SQLite.");
}
if (!["localhost", "127.0.0.1", "::1"].includes(apiBase.hostname)) {
  throw new Error("PIAT_TEST_API_BASE must use a loopback host; hosted APIs are not allowed.");
}
if (!password) throw new Error("Set PIAT_TEST_FACULTY_PASSWORD for the synthetic faculty login.");

const primaryEmail = "faculty.mobiletest@piat.test";
const secondEmail = "faculty.mobiletest2@piat.test";
const expectedStudents = Array.from({ length: 5 }, (_, index) =>
  `SYN-MOB-${String(index + 1).padStart(3, "0")}`,
);

const fixtureDb = await openDb();
let primaryOfferingId;
let secondOfferingId;
try {
  const primaryOffering = await get(
    fixtureDb,
    `SELECT o.id FROM subjectOfferings o
     JOIN faculty f ON f.id = o.facultyId
     WHERE f.employeeId = 'SYN-FAC-MOB-001'`,
  );
  const secondOffering = await get(
    fixtureDb,
    `SELECT o.id FROM subjectOfferings o
     JOIN faculty f ON f.id = o.facultyId
     WHERE f.employeeId = 'SYN-FAC-MOB-002'`,
  );
  assert.ok(primaryOffering && secondOffering, "Synthetic assigned offerings are missing.");
  primaryOfferingId = primaryOffering.id;
  secondOfferingId = secondOffering.id;
} finally {
  await closeDb(fixtureDb);
}

async function request(method, route, { token, body } = {}) {
  const response = await fetch(new URL(route, apiBase), {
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

async function login(email) {
  const result = await request("POST", "/api/users/login", {
    body: { email, password },
  });
  assert.equal(result.status, 200, `Synthetic faculty login failed for ${email}.`);
  assert.equal(typeof result.data?.token, "string", "Login did not return an auth token.");
  return result.data.token;
}

const primaryToken = await login(primaryEmail);
const secondToken = await login(secondEmail);
const primaryOfferings = await request("GET", "/api/faculty/offerings", { token: primaryToken });
const secondOfferings = await request("GET", "/api/faculty/offerings", { token: secondToken });
assert.equal(primaryOfferings.status, 200);
assert.equal(secondOfferings.status, 200);
assert.equal(primaryOfferings.data.length, 1);
assert.equal(secondOfferings.data.length, 1);
assert.equal(primaryOfferings.data[0].id, primaryOfferingId);
assert.equal(secondOfferings.data[0].id, secondOfferingId);
assert.equal(primaryOfferings.data[0].enrolledStudentCount, 5);
assert.equal(secondOfferings.data[0].enrolledStudentCount, 1);

const primaryRoster = await request(
  "GET",
  `/api/faculty/subjects/${primaryOfferingId}/students`,
  { token: primaryToken },
);
const primaryRosterRefresh = await request(
  "GET",
  `/api/faculty/subjects/${primaryOfferingId}/students`,
  { token: primaryToken },
);
const secondRoster = await request(
  "GET",
  `/api/faculty/subjects/${secondOfferingId}/students`,
  { token: secondToken },
);
assert.equal(primaryRoster.status, 200);
assert.equal(primaryRosterRefresh.status, 200);
assert.equal(secondRoster.status, 200);
assert.deepEqual(primaryRoster.data.map((student) => student.studentId).sort(), expectedStudents);
assert.deepEqual(primaryRosterRefresh.data, primaryRoster.data);
assert.deepEqual(secondRoster.data.map((student) => student.studentId), ["SYN-MOB-001"]);

const attendanceDate = new Date().toISOString().slice(0, 10);
const validPayload = {
  records: [
    {
      localId: "synthetic-mobile-attendance-001",
      studentId: "SYN-MOB-001",
      subjectOfferingId: primaryOfferingId,
      date: attendanceDate,
      status: "present",
      time: "09:00",
    },
  ],
};
const firstSync = await request("POST", "/api/attendance/bulk", {
  token: primaryToken,
  body: validPayload,
});
assert.equal(firstSync.status, 200);
assert.equal(firstSync.data[0]?.status, "created");

const repeatedSync = await request("POST", "/api/attendance/bulk", {
  token: primaryToken,
  body: validPayload,
});
assert.equal(repeatedSync.status, 200);
assert.equal(repeatedSync.data[0]?.status, "updated");

const storedAttendance = await request(
  "GET",
  `/api/attendance?subjectOfferingId=${primaryOfferingId}&date=${attendanceDate}`,
  { token: primaryToken },
);
assert.equal(storedAttendance.status, 200);
assert.equal(storedAttendance.data.length, 1);
assert.equal(storedAttendance.data[0].studentIdHuman, "SYN-MOB-001");

const invalidSync = await request("POST", "/api/attendance/bulk", {
  token: secondToken,
  body: {
    records: [
      {
        localId: "synthetic-nonenrolled-001",
        studentId: "SYN-MOB-002",
        subjectOfferingId: secondOfferingId,
        date: attendanceDate,
        status: "late",
        time: "09:05",
      },
    ],
  },
});
assert.equal(invalidSync.status, 200);
assert.equal(invalidSync.data[0]?.status, "failed");
assert.match(invalidSync.data[0]?.error ?? "", /not enrolled/i);

const db = await openDb();
let beforeUnauthorized;
try {
  beforeUnauthorized = {
    users: Number((await get(db, "SELECT COUNT(*) AS count FROM users")).count),
    students: Number((await get(db, "SELECT COUNT(*) AS count FROM students")).count),
    faculty: Number((await get(db, "SELECT COUNT(*) AS count FROM faculty")).count),
    sections: Number((await get(db, "SELECT COUNT(*) AS count FROM sections")).count),
    offerings: Number((await get(db, "SELECT COUNT(*) AS count FROM subjectOfferings")).count),
    enrollments: Number((await get(db, "SELECT COUNT(*) AS count FROM enrollments")).count),
    attendance: Number((await get(db, "SELECT COUNT(*) AS count FROM attendance")).count),
  };
} finally {
  await closeDb(db);
}

const facultyOneToOtherRoster = await request(
  "GET",
  `/api/faculty/subjects/${secondOfferingId}/students`,
  { token: primaryToken },
);
const facultyTwoToOtherRoster = await request(
  "GET",
  `/api/faculty/subjects/${primaryOfferingId}/students`,
  { token: secondToken },
);
for (const denied of [facultyOneToOtherRoster, facultyTwoToOtherRoster]) {
  assert.equal(denied.status, 403);
  assert.deepEqual(denied.data, { error: "Forbidden" });
  assert.equal(JSON.stringify(denied.data).includes("SYN-MOB-"), false);
  assert.equal(JSON.stringify(denied.data).includes("Synthetic Student"), false);
}

const finalDb = await openDb();
let afterUnauthorized;
let finalAttendanceCount;
let foreignKeyErrors;
try {
  afterUnauthorized = {
    users: Number((await get(finalDb, "SELECT COUNT(*) AS count FROM users")).count),
    students: Number((await get(finalDb, "SELECT COUNT(*) AS count FROM students")).count),
    faculty: Number((await get(finalDb, "SELECT COUNT(*) AS count FROM faculty")).count),
    sections: Number((await get(finalDb, "SELECT COUNT(*) AS count FROM sections")).count),
    offerings: Number((await get(finalDb, "SELECT COUNT(*) AS count FROM subjectOfferings")).count),
    enrollments: Number((await get(finalDb, "SELECT COUNT(*) AS count FROM enrollments")).count),
    attendance: Number((await get(finalDb, "SELECT COUNT(*) AS count FROM attendance")).count),
  };
  finalAttendanceCount = Number(
    (await get(finalDb, "SELECT COUNT(*) AS count FROM attendance")).count,
  );
  foreignKeyErrors = await new Promise((resolve, reject) => {
    finalDb.all("PRAGMA foreign_key_check", (error, rows) =>
      error ? reject(error) : resolve(rows),
    );
  });
  const invalidAttendance = await get(
    finalDb,
    `SELECT COUNT(*) AS count FROM attendance a
     JOIN students s ON s.id = a.studentId
     WHERE s.studentId = 'SYN-MOB-002' AND a.subjectOfferingId = ? AND a.date = ?`,
    [secondOfferingId, attendanceDate],
  );
  assert.equal(Number(invalidAttendance.count), 0);
} finally {
  await closeDb(finalDb);
}

assert.deepEqual(afterUnauthorized, beforeUnauthorized);
assert.equal(finalAttendanceCount, 1);
assert.equal(foreignKeyErrors.length, 0);

console.log(
  JSON.stringify(
    {
      apiBase: apiBase.origin,
      statuses: {
        loginPrimary: 200,
        loginSecondary: 200,
        offeringsPrimary: primaryOfferings.status,
        offeringsSecondary: secondOfferings.status,
        rosterPrimary: primaryRoster.status,
        rosterRefresh: primaryRosterRefresh.status,
        rosterSecondary: secondRoster.status,
        firstAttendanceSync: firstSync.status,
        repeatedAttendanceSync: repeatedSync.status,
        attendanceHistory: storedAttendance.status,
        nonEnrolledBulkResponse: invalidSync.status,
        unauthorizedFacultyAToB: facultyOneToOtherRoster.status,
        unauthorizedFacultyBToA: facultyTwoToOtherRoster.status,
      },
      assertions: {
        primaryAssignedCount: primaryOfferings.data[0].enrolledStudentCount,
        primaryRosterCount: primaryRoster.data.length,
        secondaryRosterCount: secondRoster.data.length,
        validAttendanceSync: firstSync.data[0].status,
        repeatedAttendanceSync: repeatedSync.data[0].status,
        persistedAttendanceRows: finalAttendanceCount,
        nonEnrolledRecordRejected: true,
        unauthorizedResponseContainsStudentData: false,
        unauthorizedRecordCountsUnchanged: true,
        foreignKeyErrors: foreignKeyErrors.length,
      },
    },
    null,
    2,
  ),
);
