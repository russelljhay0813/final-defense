import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import sqlite3 from "sqlite3";
import { fileURLToPath } from "node:url";
import { hashPassword } from "../password-auth.js";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(scriptDir, "../..");
const sourcePath = path.join(rootDir, "database", "piat.db");
const outputPath = path.join(rootDir, "database", "piat-analytics-demo.sqlite");
const marker = "PIAT_ANALYTICS_DEMO_2028_SYNTHETIC_V1";
const enrollmentYears = ["2025-2026", "2026-2027", "2027-2028"];
const levels = ["1st Year", "2nd Year", "3rd Year"];
const firstNames = [
  "Ariella",
  "Mateo",
  "Luna",
  "Rafael",
  "Isla",
  "Nico",
  "Sofia",
  "Enzo",
  "Mira",
  "Lorenzo",
  "Amara",
  "Elias",
  "Alina",
  "Dante",
  "Nina",
  "Marco",
  "Elena",
  "Tomas",
  "Clara",
  "Andre",
  "Maya",
  "Felix",
  "Inez",
  "Noel",
  "Celeste",
  "Paolo",
  "Rina",
  "Gabriel",
  "Talia",
  "Joaquin",
];
const lastNames = [
  "Rivera",
  "Santos",
  "Reyes",
  "Garcia",
  "Mendoza",
  "Castillo",
  "Cruz",
  "Flores",
  "Ramos",
  "Villanueva",
  "Aquino",
  "Navarro",
  "Bautista",
  "Dela Vega",
  "Salazar",
  "Domingo",
  "Mercado",
  "Valdez",
  "Rosales",
  "Aguilar",
  "Torres",
  "Pascual",
  "Manalo",
  "Soriano",
  "Estrada",
  "Lim",
];
const facultyNames = [
  ["Lilia", "Reyes"],
  ["Andres", "Santos"],
  ["Mara", "Castillo"],
  ["Nestor", "Rivera"],
  ["Celia", "Mendoza"],
  ["Ramon", "Flores"],
];
const attendanceDays = {
  1: ["06-09", "06-23", "07-14", "08-04", "09-01"],
  2: ["11-10", "12-01", "01-12", "02-02", "03-02"],
};

function openDatabase(databasePath, flags) {
  return new Promise((resolve, reject) => {
    const database = new sqlite3.Database(databasePath, flags, (error) => {
      if (error) reject(error);
      else resolve(database);
    });
  });
}

function execute(database, sql, params = []) {
  return new Promise((resolve, reject) => {
    database.run(sql, params, function onRun(error) {
      if (error) reject(error);
      else resolve(this);
    });
  });
}

function queryAll(database, sql, params = []) {
  return new Promise((resolve, reject) => {
    database.all(sql, params, (error, rows) => (error ? reject(error) : resolve(rows)));
  });
}

function queryOne(database, sql, params = []) {
  return new Promise((resolve, reject) => {
    database.get(sql, params, (error, row) => (error ? reject(error) : resolve(row)));
  });
}

function closeDatabase(database) {
  return new Promise((resolve, reject) => {
    database.close((error) => (error ? reject(error) : resolve()));
  });
}

function digest(filePath) {
  return crypto.createHash("sha256").update(fs.readFileSync(filePath)).digest("hex");
}

function randomPassword() {
  return crypto.randomBytes(24).toString("base64url");
}

function insertStatement(table, row) {
  const columns = Object.keys(row);
  return {
    sql: `INSERT INTO "${table}" (${columns.map((column) => `"${column}"`).join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`,
    values: columns.map((column) => row[column]),
  };
}

function dateTimestamp(date) {
  return Date.parse(`${date}T12:00:00Z`);
}

function shortAcademicYear(code) {
  return code.slice(2, 4);
}

function sumSeed(value) {
  let total = 0;
  for (const character of value) total = (total * 31 + character.charCodeAt(0)) >>> 0;
  return total;
}

function gradeValues(seed) {
  const prelim = 66 + (seed % 33);
  const midterm = 66 + ((seed * 7) % 33);
  const final = 60 + ((seed * 13) % 41);
  return [
    ["prelim", prelim],
    ["midterm", midterm],
    ["final", final],
  ];
}

async function copyRows(source, target, table, sql, params = []) {
  const rows = await queryAll(source, sql, params);
  for (const row of rows) {
    const statement = insertStatement(table, row);
    await execute(target, statement.sql, statement.values);
  }
  return rows;
}

async function main() {
  if (!fs.existsSync(sourcePath)) throw new Error(`Local source database not found: ${sourcePath}`);
  if (path.resolve(sourcePath) === path.resolve(outputPath)) {
    throw new Error("The demo output must never overwrite the source database.");
  }
  if (fs.existsSync(outputPath)) {
    throw new Error(`Demo database already exists; refusing to overwrite it: ${outputPath}`);
  }

  const sourceHashBefore = digest(sourcePath);
  const source = await openDatabase(sourcePath, sqlite3.OPEN_READONLY);
  const target = await openDatabase(outputPath, sqlite3.OPEN_READWRITE | sqlite3.OPEN_CREATE);
  const createdAt = Date.now();
  const credentials = {
    admin: { username: "piat-demo-admin", password: randomPassword() },
    registrar: { username: "piat-demo-registrar", password: randomPassword() },
  };
  const syntheticStudents = new Map();
  const generatedCounts = new Map();
  const syntheticEnrollmentCounts = new Map();
  let generatedRecords = 0;

  async function add(table, row, track = true) {
    const statement = insertStatement(table, row);
    await execute(target, statement.sql, statement.values);
    if (track) {
      const recordId = table === "studentRegistrationApplications" ? row.studentId : row.id;
      await execute(
        target,
        "INSERT INTO syntheticDemoRecords (tableName, recordId, marker) VALUES (?, ?, ?)",
        [table, String(recordId), marker],
      );
      generatedRecords += 1;
      generatedCounts.set(table, (generatedCounts.get(table) || 0) + 1);
    }
  }

  try {
    await execute(target, "PRAGMA foreign_keys = ON");
    const sourceObjects = await queryAll(
      source,
      `SELECT type, name, sql FROM sqlite_master
       WHERE type IN ('table', 'index', 'trigger', 'view')
         AND sql IS NOT NULL AND name NOT LIKE 'sqlite_%'
       ORDER BY CASE type WHEN 'table' THEN 0 WHEN 'index' THEN 1 WHEN 'trigger' THEN 2 ELSE 3 END, name`,
    );
    for (const object of sourceObjects) await execute(target, object.sql);

    await execute(target, "BEGIN");
    const sourceYearRows = await queryAll(
      source,
      "SELECT * FROM academicYears WHERE code IN (?, ?, ?) ORDER BY code",
      enrollmentYears,
    );
    if (sourceYearRows.length !== enrollmentYears.length) {
      throw new Error("Source academic reference data is missing one or more requested years.");
    }
    const yearIds = sourceYearRows.map((year) => year.id);
    const activePrograms = await queryAll(
      source,
      "SELECT * FROM programs WHERE status = 'active' ORDER BY name",
    );
    if (!activePrograms.length)
      throw new Error("No active programs exist in the source references.");

    await copyRows(
      source,
      target,
      "programs",
      "SELECT * FROM programs WHERE status = 'active' ORDER BY name",
    );
    await copyRows(
      source,
      target,
      "academicYears",
      "SELECT * FROM academicYears WHERE code IN (?, ?, ?) ORDER BY code",
      enrollmentYears,
    );
    await copyRows(
      source,
      target,
      "semesters",
      `SELECT * FROM semesters WHERE academicYearId IN (${yearIds.map(() => "?").join(", ")}) ORDER BY academicYearId, sequence`,
      yearIds,
    );
    const curriculumRows = await queryAll(
      source,
      `SELECT c.*, s.code AS subjectCode, s.title AS subjectTitle, s.units AS subjectUnits
       FROM curriculum c
       JOIN programs p ON p.id = c.programId AND p.status = 'active'
       JOIN subjects s ON s.id = c.subjectId
       WHERE c.yearLevel IN ('1st Year', '2nd Year', '3rd Year')
       ORDER BY c.programId, c.yearLevel, c.semester, s.code`,
    );
    const subjectIds = [...new Set(curriculumRows.map((row) => row.subjectId))];
    if (!curriculumRows.length) throw new Error("No active program curriculum is available.");
    await copyRows(
      source,
      target,
      "subjects",
      `SELECT * FROM subjects WHERE id IN (${subjectIds.map(() => "?").join(", ")}) ORDER BY code`,
      subjectIds,
    );
    await copyRows(
      source,
      target,
      "curriculum",
      `SELECT c.* FROM curriculum c
       JOIN programs p ON p.id = c.programId AND p.status = 'active'
       WHERE c.yearLevel IN ('1st Year', '2nd Year', '3rd Year')
       ORDER BY c.programId, c.yearLevel, c.semester, c.subjectId`,
    );
    await copyRows(
      source,
      target,
      "settings",
      "SELECT * FROM settings WHERE key IN ('schoolName', 'academicYear', 'semester') ORDER BY key",
    );

    await execute(
      target,
      `CREATE TABLE syntheticDemoMetadata (
         key TEXT PRIMARY KEY,
         value TEXT NOT NULL
       )`,
    );
    await execute(
      target,
      `CREATE TABLE syntheticDemoRecords (
         tableName TEXT NOT NULL,
         recordId TEXT NOT NULL,
         marker TEXT NOT NULL,
         PRIMARY KEY (tableName, recordId)
       )`,
    );
    await execute(
      target,
      "INSERT INTO syntheticDemoMetadata (key, value) VALUES (?, ?), (?, ?), (?, ?), (?, ?)",
      [
        "marker",
        marker,
        "createdAt",
        new Date(createdAt).toISOString(),
        "sourceSchemaHash",
        sourceHashBefore,
        "periods",
        enrollmentYears.join(","),
      ],
    );

    const academicYears = await queryAll(
      target,
      "SELECT id, code FROM academicYears WHERE code IN (?, ?, ?) ORDER BY code",
      enrollmentYears,
    );
    const semesters = await queryAll(
      target,
      `SELECT id, code, name, sequence, academicYearId FROM semesters
       WHERE academicYearId IN (${academicYears.map(() => "?").join(", ")}) AND sequence IN (1, 2)
       ORDER BY academicYearId, sequence`,
      academicYears.map((year) => year.id),
    );
    if (semesters.length !== 6)
      throw new Error("Expected two available teaching semesters per academic year.");
    const academicYearByCode = new Map(academicYears.map((year) => [year.code, year]));
    const semestersByYear = new Map();
    for (const semester of semesters) {
      const key = academicYearByCode.get(
        academicYears.find((year) => year.id === semester.academicYearId)?.code,
      )?.code;
      const list = semestersByYear.get(key) || [];
      list.push(semester);
      semestersByYear.set(key, list);
    }

    const faculty = [];
    for (let index = 0; index < facultyNames.length; index += 1) {
      const [firstName, lastName] = facultyNames[index];
      const userId = crypto.randomUUID();
      const facultyId = crypto.randomUUID();
      const username = `piat-demo-faculty-${String(index + 1).padStart(2, "0")}`;
      const email = `${username}@piat-demo.invalid`;
      await add("users", {
        id: userId,
        userId: `2025-${String(index + 1).padStart(4, "0")}`,
        username,
        email,
        password: hashPassword(randomPassword()),
        firstName,
        lastName,
        middleName: null,
        role: "faculty",
        status: "active",
        createdAt,
        temporaryPassword: null,
      });
      await add("faculty", {
        id: facultyId,
        userId,
        employeeId: `2025-${String(index + 1).padStart(4, "0")}`,
        firstName,
        lastName,
        middleName: null,
        email,
        department: activePrograms[index % activePrograms.length].name,
        designation: "Instructor",
        status: "active",
        createdAt,
      });
      faculty.push({ id: facultyId, index });
    }

    const adminId = crypto.randomUUID();
    const registrarId = crypto.randomUUID();
    for (const [role, id] of [
      ["admin", adminId],
      ["registrar", registrarId],
    ]) {
      const account = credentials[role];
      const isAdmin = role === "admin";
      await add("users", {
        id,
        userId: isAdmin ? "ADM-90001" : "REG-90001",
        username: account.username,
        email: `${account.username}@piat-demo.invalid`,
        password: hashPassword(account.password),
        firstName: isAdmin ? "Demo" : "Demo",
        lastName: isAdmin ? "Administrator" : "Registrar",
        middleName: null,
        role,
        status: "active",
        createdAt,
        temporaryPassword: null,
      });
    }

    async function createStudent({
      entryYear,
      index,
      programId,
      yearLevel,
      status,
      submittedAt,
      reviewedAt,
      applicantOnly = false,
    }) {
      const firstName = firstNames[(index * 7 + entryYear) % firstNames.length];
      const lastName = lastNames[(index * 11 + entryYear) % lastNames.length];
      const middleName = firstNames[(index * 13 + entryYear) % firstNames.length];
      const studentId = `STD${String(entryYear).slice(-2)}-${String(index + 1).padStart(4, "0")}`;
      const userId = crypto.randomUUID();
      const studentUuid = crypto.randomUUID();
      const username = `piat-demo-${studentId.toLowerCase()}`;
      const email = `${studentId.toLowerCase()}@students.piat-demo.invalid`;
      const userPassword = randomPassword();
      const studentPassword = randomPassword();
      const accountStatus = status === "rejected" || status === "inactive" ? "inactive" : "active";
      const createdAtForStudent = submittedAt;
      await add("users", {
        id: userId,
        userId: studentId,
        username,
        email,
        password: hashPassword(userPassword),
        firstName,
        lastName,
        middleName,
        role: "student",
        status: accountStatus,
        createdAt: createdAtForStudent,
        temporaryPassword: null,
      });
      await add("students", {
        id: studentUuid,
        studentId,
        userId,
        firstName,
        lastName,
        middleName,
        suffix: null,
        email,
        password: hashPassword(studentPassword),
        gender: index % 2 ? "Female" : "Male",
        dob: `${2003 + (index % 6)}-${String((index % 12) + 1).padStart(2, "0")}-15`,
        civilStatus: "Single",
        nationality: "Filipino",
        religion: null,
        educationLevel: "Senior High School",
        previousSchool: "Synthetic Demo Secondary School",
        lastGrade: "Grade 12",
        contactNumber: null,
        address: "Synthetic Demo Record",
        city: "Demo City",
        province: "Demo Province",
        zip: null,
        fatherName: null,
        fatherOccupation: null,
        fatherContact: null,
        motherName: null,
        motherOccupation: null,
        motherContact: null,
        guardianName: null,
        guardianOccupation: null,
        guardianContact: null,
        guardianRelation: null,
        parentName: null,
        parentContact: null,
        parentAddress: null,
        emergencyName: null,
        emergencyContact: null,
        emergencyAddress: null,
        emergencyRelation: null,
        placeOfBirth: "Demo City",
        barangay: null,
        parentRelationship: null,
        status,
        submittedAt,
        reviewedAt,
        reviewNote:
          status === "inactive"
            ? "Synthetic demo student did not reenroll in the latest period."
            : null,
        firstLoginAt: null,
        lastLoginAt: null,
        region: "Synthetic Demo Region",
      });
      const record = {
        id: studentUuid,
        studentId,
        userId,
        programId,
        status,
        firstName,
        lastName,
        entryYear,
        entryYearLevel: yearLevel,
        applicantOnly,
      };
      syntheticStudents.set(studentId, record);
      return record;
    }

    const cohortGroups = [
      { entryYear: 2025, yearCode: "2025-2026", count: 120 },
      { entryYear: 2026, yearCode: "2026-2027", count: 55 },
      { entryYear: 2027, yearCode: "2027-2028", count: 65 },
    ];
    const programById = new Map(activePrograms.map((program, index) => [program.id, index]));
    for (const cohort of cohortGroups) {
      for (let index = 0; index < cohort.count; index += 1) {
        const program = activePrograms[(index * 2 + cohort.entryYear) % activePrograms.length];
        const programIndex = programById.get(program.id);
        const firstSemester = semestersByYear
          .get(cohort.yearCode)
          .find((semester) => semester.sequence === 1);
        const applicationMonth = (index % 4) + 2;
        const submittedDate = `${cohort.yearCode.slice(0, 4)}-${String(applicationMonth).padStart(2, "0")}-${String((index % 27) + 1).padStart(2, "0")}`;
        const submittedAt = dateTimestamp(submittedDate);
        const reviewDelay = 2 + (index % 16);
        const latestEnrolled =
          cohort.entryYear === 2027 ||
          (cohort.entryYear === 2026 && index < 55) ||
          (cohort.entryYear === 2025 && index < 50);
        const status = latestEnrolled ? "active" : "inactive";
        const reviewedAt = submittedAt + reviewDelay * 86400000;
        const student = await createStudent({
          entryYear: cohort.entryYear,
          index,
          programId: program.id,
          yearLevel: "1st Year",
          status,
          submittedAt,
          reviewedAt,
        });
        student.programIndex = programIndex;
        student.firstSemesterId = firstSemester.id;
        student.entryAcademicYearId = academicYearByCode.get(cohort.yearCode).id;
        await add("studentRegistrationApplications", {
          studentId: student.id,
          programId: student.programId,
          yearLevel: "1st Year",
          semesterId: student.firstSemesterId,
          academicYearId: student.entryAcademicYearId,
          submittedAt,
        });
        student.entryDate = submittedDate;
      }
    }

    const nonEnrolledApplicants = [
      { year: 2025, count: 2, status: "pending" },
      { year: 2025, count: 2, status: "rejected" },
      { year: 2026, count: 2, status: "pending" },
      { year: 2026, count: 2, status: "rejected" },
      { year: 2027, count: 2, status: "pending" },
      { year: 2027, count: 2, status: "rejected" },
    ];
    const applicantIndexes = new Map();
    for (const applicantBatch of nonEnrolledApplicants) {
      const yearCode = `${applicantBatch.year}-${applicantBatch.year + 1}`;
      let nextIndex = applicantIndexes.get(applicantBatch.year) || 800;
      for (let offset = 0; offset < applicantBatch.count; offset += 1) {
        const index = nextIndex++;
        const program = activePrograms[index % activePrograms.length];
        const firstSemester = semestersByYear
          .get(yearCode)
          .find((semester) => semester.sequence === 1);
        const submittedAt = dateTimestamp(
          `${applicantBatch.year}-04-${String(offset + 4).padStart(2, "0")}`,
        );
        const reviewedAt = applicantBatch.status === "pending" ? null : submittedAt + 5 * 86400000;
        const student = await createStudent({
          entryYear: applicantBatch.year,
          index,
          programId: program.id,
          yearLevel: "1st Year",
          status: applicantBatch.status,
          submittedAt,
          reviewedAt,
          applicantOnly: true,
        });
        await add("studentRegistrationApplications", {
          studentId: student.id,
          programId: student.programId,
          yearLevel: "1st Year",
          semesterId: firstSemester.id,
          academicYearId: academicYearByCode.get(yearCode).id,
          submittedAt,
        });
      }
      applicantIndexes.set(applicantBatch.year, nextIndex);
    }

    const curriculumByKey = new Map();
    for (const row of curriculumRows) {
      const semesterSequence =
        row.semester === "1st Semester" ? 1 : row.semester === "2nd Semester" ? 2 : null;
      if (!semesterSequence) continue;
      const key = `${row.programId}|${row.yearLevel}|${semesterSequence}`;
      const rows = curriculumByKey.get(key) || [];
      rows.push(row);
      curriculumByKey.set(key, rows);
    }
    const facultyLoad = new Map(faculty.map((member) => [member.id, 0]));
    const offerings = new Map();

    for (const year of academicYears) {
      const yearCode = year.code;
      const yearNumber = Number(yearCode.slice(0, 4));
      const semesterRows = semestersByYear.get(yearCode);
      for (const semester of semesterRows) {
        const termNumber = semester.sequence;
        for (const level of levels) {
          for (let programIndex = 0; programIndex < activePrograms.length; programIndex += 1) {
            const program = activePrograms[programIndex];
            const curriculum = curriculumByKey.get(`${program.id}|${level}|${termNumber}`) || [];
            if (!curriculum.length) continue;
            const code = `DEMO-${shortAcademicYear(yearCode)}-P${String(programIndex + 1).padStart(2, "0")}-Y${level[0]}-S${termNumber}`;
            const sectionId = crypto.randomUUID();
            await add("sections", {
              id: sectionId,
              code,
              name: `Demo ${programIndex + 1} ${level} ${shortAcademicYear(yearCode)} S${termNumber}`,
              programId: program.id,
              yearLevel: level,
              semesterId: semester.id,
              academicYearId: year.id,
              capacity: 60,
              status: "active",
              createdAt,
            });
            for (let subjectIndex = 0; subjectIndex < curriculum.length; subjectIndex += 1) {
              const subject = curriculum[subjectIndex];
              const facultyIndex =
                (programIndex * 3 + subjectIndex + termNumber + level.charCodeAt(0)) %
                faculty.length;
              const assignedFaculty = faculty[facultyIndex];
              const offeringId = crypto.randomUUID();
              const schedulePatterns = [
                ["MWF", "08:00-09:00", "Room 302"],
                ["TTH", "09:00-10:30", "Room 204"],
                ["MW", "13:00-14:30", "Room 305"],
                ["TF", "10:00-11:30", "Room 201"],
              ];
              const [meetingDays, meetingTime, classroom] = schedulePatterns[
                (programIndex + subjectIndex + termNumber + level.charCodeAt(0)) %
                  schedulePatterns.length
              ];
              const offering = {
                id: offeringId,
                subjectId: subject.subjectId,
                academicYearId: year.id,
                semesterId: semester.id,
                sectionId,
                facultyId: assignedFaculty.id,
                schedule: `${meetingDays}, ${meetingTime}`,
                room: classroom,
                capacity: 60,
                status: "active",
                createdAt,
              };
              await add("subjectOfferings", offering);
              offerings.set(
                `${yearCode}|${termNumber}|${program.id}|${level}|${subject.subjectId}`,
                {
                  ...offering,
                  units: subject.subjectUnits,
                  facultyIndex,
                  programIndex,
                },
              );
              facultyLoad.set(assignedFaculty.id, facultyLoad.get(assignedFaculty.id) + 1);
            }
          }
        }
      }
    }

    const studentsByYear = new Map();
    for (const student of syntheticStudents.values()) {
      if (student.applicantOnly) continue;
      const cohort = student.entryYear;
      const cohortIndex = Number(student.studentId.split("-")[1]);
      const enrolledYears = [];
      if (cohort === 2025) {
        enrolledYears.push({ code: "2025-2026", level: "1st Year" });
        if (cohortIndex <= 90) enrolledYears.push({ code: "2026-2027", level: "2nd Year" });
        if (cohortIndex <= 50) enrolledYears.push({ code: "2027-2028", level: "3rd Year" });
      } else if (cohort === 2026) {
        enrolledYears.push({ code: "2026-2027", level: "1st Year" });
        enrolledYears.push({ code: "2027-2028", level: "2nd Year" });
      } else if (cohort === 2027) {
        enrolledYears.push({ code: "2027-2028", level: "1st Year" });
      } else {
        continue;
      }
      for (const enrollmentYear of enrolledYears) {
        const items = studentsByYear.get(enrollmentYear.code) || [];
        items.push({ student, level: enrollmentYear.level });
        studentsByYear.set(enrollmentYear.code, items);
      }
    }

    for (const year of academicYears) {
      const yearStudents = studentsByYear.get(year.code) || [];
      const yearNumber = Number(year.code.slice(0, 4));
      for (const semester of semestersByYear.get(year.code)) {
        const semesterMonthDays = attendanceDays[semester.sequence];
        for (const { student, level } of yearStudents) {
          const studentIndex = Number(student.studentId.split("-")[1]);
          const curriculum =
            curriculumByKey.get(`${student.programId}|${level}|${semester.sequence}`) || [];
          for (let subjectIndex = 0; subjectIndex < curriculum.length; subjectIndex += 1) {
            const subject = curriculum[subjectIndex];
            const offering = offerings.get(
              `${year.code}|${semester.sequence}|${student.programId}|${level}|${subject.subjectId}`,
            );
            if (!offering)
              throw new Error(
                `Missing demo offering for ${student.studentId} ${subject.subjectCode}`,
              );
            const rosterSizes = [2, 15, 40];
            if (!syntheticEnrollmentCounts.has(offering.id)) {
              syntheticEnrollmentCounts.set(
                offering.id,
                {
                  target: rosterSizes[sumSeed(offering.id) % rosterSizes.length],
                  current: 0,
                },
              );
            }
            const offeringCount = syntheticEnrollmentCounts.get(offering.id);
            if (offeringCount.current >= offeringCount.target) continue;
            offeringCount.current += 1;
            const enrolledAt = dateTimestamp(
              `${year.code.slice(0, 4)}-${semester.sequence === 1 ? "06-01" : "11-01"}`,
            );
            await add("enrollments", {
              id: crypto.randomUUID(),
              studentId: student.id,
              subjectOfferingId: offering.id,
              status: "enrolled",
              enrolledAt,
            });

            const seed = sumSeed(
              `${student.studentId}|${subject.subjectCode}|${year.code}|${semester.sequence}`,
            );
            if (seed % 5 !== 0) {
              for (const [period, grade] of gradeValues(seed)) {
                await add("grades", {
                  id: crypto.randomUUID(),
                  studentId: student.id,
                  subjectOfferingId: offering.id,
                  grade,
                  remarks: null,
                  period,
                  type: "overall",
                  component: null,
                  maxPoints: 100,
                  status: "finalized",
                  submittedAt: enrolledAt + (120 + (seed % 35)) * 86400000,
                });
              }
            }
            for (let dayIndex = 0; dayIndex < semesterMonthDays.length; dayIndex += 1) {
              const day = semesterMonthDays[dayIndex];
              const [month] = day.split("-").map(Number);
              const attendanceYear =
                semester.sequence === 2 && month <= 3 ? yearNumber + 1 : yearNumber;
              const date = `${attendanceYear}-${day}`;
              const attendanceSeed = sumSeed(`${student.studentId}|${subject.subjectCode}|${date}`);
              const status =
                attendanceSeed % 100 < 78
                  ? "present"
                  : attendanceSeed % 100 < 88
                    ? "late"
                    : attendanceSeed % 100 < 96
                      ? "absent"
                      : "excused";
              await add("attendance", {
                id: crypto.randomUUID(),
                studentId: student.id,
                subjectOfferingId: offering.id,
                date,
                time: "09:00",
                status,
                updatedAt: dateTimestamp(date),
              });
            }
          }
        }
      }
    }

    for (const [key, value] of Object.entries({
      studentTargets: "120,145,170",
      studentCounts: "120,145,170",
      progression:
        "120 initial; 90 return in year 2; 50 continue in year 3; 55 year-2 entrants continue; 65 year-3 entrants",
      generatedRecordCount: String(generatedRecords),
    })) {
      await execute(target, "INSERT INTO syntheticDemoMetadata (key, value) VALUES (?, ?)", [
        key,
        value,
      ]);
    }

    const counts = [];
    for (const [tableName, count] of [...generatedCounts].sort(([left], [right]) =>
      left.localeCompare(right),
    )) {
      counts.push({ tableName, count });
    }
    for (const [yearCode, expected] of enrollmentYears.map((yearCode, index) => [
      yearCode,
      [120, 145, 170][index],
    ])) {
      const actual = await queryOne(
        target,
        `SELECT COUNT(DISTINCT e.studentId) AS count
         FROM enrollments e
         JOIN subjectOfferings o ON o.id = e.subjectOfferingId
         WHERE o.academicYearId = ? AND o.status = 'active'
           AND e.status IN ('enrolled', 'completed')`,
        [academicYearByCode.get(yearCode).id],
      );
      if (Number(actual.count) !== expected) {
        throw new Error(
          `Annual student count mismatch for ${yearCode}: expected ${expected}, got ${actual.count}`,
        );
      }
    }
    const integrity = await queryOne(target, "PRAGMA integrity_check");
    const foreignKeyErrors = await queryAll(target, "PRAGMA foreign_key_check");
    if (integrity.integrity_check !== "ok" || foreignKeyErrors.length) {
      throw new Error(
        `Database verification failed: integrity=${integrity.integrity_check}; foreignKeys=${foreignKeyErrors.length}`,
      );
    }
    await execute(target, "COMMIT");

    const sourceHashAfter = digest(sourcePath);
    if (sourceHashAfter !== sourceHashBefore)
      throw new Error("Source database changed while creating the demo copy.");
    console.log(
      JSON.stringify(
        {
          status: "created",
          outputPath,
          marker,
          sourceHash: sourceHashAfter,
          schemaTableCount: sourceObjects.filter((object) => object.type === "table").length,
          academicYears: enrollmentYears,
          annualDistinctEnrolledStudents: [120, 145, 170],
          generatedRecordCount: generatedRecords,
          generatedCounts: counts,
          integrity: integrity.integrity_check,
          foreignKeyErrors: foreignKeyErrors.length,
          credentials,
        },
        null,
        2,
      ),
    );
  } catch (error) {
    try {
      await execute(target, "ROLLBACK");
    } catch (rollbackError) {
      console.error("Could not roll back the isolated demo transaction.", rollbackError);
    }
    throw error;
  } finally {
    await closeDatabase(source);
    await closeDatabase(target);
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
