import assert from "node:assert/strict";
import crypto from "node:crypto";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { inflateRawSync } from "node:zlib";
import { fileURLToPath } from "node:url";
import sqlite3 from "sqlite3";
import jwt from "jsonwebtoken";
import { after, before, test } from "node:test";

const here = path.dirname(fileURLToPath(import.meta.url));
const backendDir = path.resolve(here, "..");
const root = path.resolve(backendDir, "..");
const sourcePath = path.join(root, "database", "piat.db");
const seedScript = path.join(backendDir, "demo-data", "create-joyce-cruz-history-demo.mjs");
const testSecret = "piat_joyce_history_demo_test_secret_minimum_32";
let tempDir;
let demoPath;
let server;
let baseUrl;
let serverOutput = "";
let joyce;
let otherFaculty;
let sourceHashBefore;
let baselineOfferings;

function database(filePath) {
  return new Promise((resolve, reject) => {
    const db = new sqlite3.Database(filePath, sqlite3.OPEN_READONLY, (error) =>
      error ? reject(error) : resolve(db),
    );
  });
}

function all(db, sql, params = []) {
  return new Promise((resolve, reject) => {
    db.all(sql, params, (error, rows) => (error ? reject(error) : resolve(rows)));
  });
}

function get(db, sql, params = []) {
  return new Promise((resolve, reject) => {
    db.get(sql, params, (error, row) => (error ? reject(error) : resolve(row)));
  });
}

function close(db) {
  return new Promise((resolve, reject) => {
    db.close((error) => (error ? reject(error) : resolve()));
  });
}

async function hashFile(filePath) {
  return crypto
    .createHash("sha256")
    .update(await readFile(filePath))
    .digest("hex");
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

async function seed() {
  const child = spawn(process.execPath, [seedScript], {
    cwd: backendDir,
    env: {
      ...process.env,
      DATABASE_URL: "",
      PIAT_DB_PATH: sourcePath,
      PIAT_JOYCE_DEMO_DB_PATH: demoPath,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let stdout = "";
  let stderr = "";
  child.stdout.setEncoding("utf8").on("data", (chunk) => (stdout += chunk));
  child.stderr.setEncoding("utf8").on("data", (chunk) => (stderr += chunk));
  const exitCode = await new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("exit", resolve);
  });
  assert.equal(exitCode, 0, stderr || stdout);
  return JSON.parse(stdout);
}

async function waitForBackend() {
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    if (server.exitCode !== null) {
      throw new Error(`Backend exited: ${server.exitCode}\n${serverOutput}`);
    }
    try {
      const response = await fetch(`${baseUrl}/health`);
      if (response.ok) return;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
  throw new Error("Joyce demo backend did not become ready.");
}

async function request(route, token) {
  const response = await fetch(`${baseUrl}${route}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const text = await response.text();
  let body;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = text;
  }
  return { status: response.status, body };
}

function tokenFor(userId) {
  return jwt.sign({ id: userId, role: "faculty", studentId: "" }, testSecret, {
    expiresIn: "1h",
  });
}

function readZipEntry(zipBytes, entryName) {
  const endRecordSignature = Buffer.from([0x50, 0x4b, 0x05, 0x06]);
  const endRecordOffset = zipBytes.lastIndexOf(endRecordSignature);
  assert.notEqual(endRecordOffset, -1);
  const entryCount = zipBytes.readUInt16LE(endRecordOffset + 10);
  let directoryOffset = zipBytes.readUInt32LE(endRecordOffset + 16);

  for (let index = 0; index < entryCount; index += 1) {
    assert.equal(zipBytes.readUInt32LE(directoryOffset), 0x02014b50);
    const method = zipBytes.readUInt16LE(directoryOffset + 10);
    const compressedSize = zipBytes.readUInt32LE(directoryOffset + 20);
    const fileNameLength = zipBytes.readUInt16LE(directoryOffset + 28);
    const extraLength = zipBytes.readUInt16LE(directoryOffset + 30);
    const commentLength = zipBytes.readUInt16LE(directoryOffset + 32);
    const localHeaderOffset = zipBytes.readUInt32LE(directoryOffset + 42);
    const fileName = zipBytes
      .subarray(directoryOffset + 46, directoryOffset + 46 + fileNameLength)
      .toString("utf8");

    if (fileName === entryName) {
      assert.equal(zipBytes.readUInt32LE(localHeaderOffset), 0x04034b50);
      const localFileNameLength = zipBytes.readUInt16LE(localHeaderOffset + 26);
      const localExtraLength = zipBytes.readUInt16LE(localHeaderOffset + 28);
      const dataOffset = localHeaderOffset + 30 + localFileNameLength + localExtraLength;
      const compressed = zipBytes.subarray(dataOffset, dataOffset + compressedSize);
      return (method === 0 ? compressed : inflateRawSync(compressed)).toString("utf8");
    }

    directoryOffset += 46 + fileNameLength + extraLength + commentLength;
  }

  throw new Error(`ZIP_ENTRY_NOT_FOUND:${entryName}`);
}

before(async () => {
  tempDir = await mkdtemp(path.join(os.tmpdir(), "piat-joyce-history-"));
  demoPath = path.join(tempDir, "joyce-demo.sqlite");
  sourceHashBefore = await hashFile(sourcePath);

  const source = await database(sourcePath);
  try {
    joyce = await get(
      source,
      `SELECT f.id AS facultyId,f.userId,u.id AS authUserId,u.password
       FROM faculty f JOIN users u ON u.id=f.userId
       WHERE lower(u.email)=lower(?)`,
      ["joyce.cruz@piat.edu.ph"],
    );
    assert.ok(joyce);
    baselineOfferings = await all(
      source,
      `SELECT id,subjectId,academicYearId,semesterId,sectionId,facultyId,schedule,room,status
       FROM subjectOfferings
       WHERE facultyId=? AND id NOT LIKE 'demo-joyce-offering-%'
         AND academicYearId NOT LIKE 'demo-joyce-ay-%' ORDER BY id`,
      [joyce.facultyId],
    );
    assert.equal(baselineOfferings.length, 18);
    otherFaculty = await get(
      source,
      `SELECT f.userId FROM faculty f JOIN users u ON u.id=f.userId
       WHERE f.id<>? AND u.role='faculty' AND u.status='active' LIMIT 1`,
      [joyce.facultyId],
    );
    assert.ok(otherFaculty);
  } finally {
    await close(source);
  }

  const firstSeed = await seed();
  const secondSeed = await seed();
  assert.deepEqual(secondSeed.years, firstSeed.years);
  assert.equal(secondSeed.preservedOriginalOfferings, 18);
  assert.equal(secondSeed.newSyntheticOfferings, 6);
  assert.equal(await hashFile(sourcePath), sourceHashBefore);

  const port = await freePort();
  baseUrl = `http://127.0.0.1:${port}`;
  server = spawn(process.execPath, ["index.js"], {
    cwd: backendDir,
    env: {
      ...process.env,
      PIAT_DB_PATH: demoPath,
      JWT_SECRET: testSecret,
      PORT: String(port),
      DATABASE_URL: "",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  server.stdout.setEncoding("utf8").on("data", (chunk) => (serverOutput += chunk));
  server.stderr.setEncoding("utf8").on("data", (chunk) => (serverOutput += chunk));
  await waitForBackend();
});

after(async () => {
  if (server && server.exitCode === null) {
    server.kill();
    await new Promise((resolve) => server.once("exit", resolve));
  }
  if (tempDir) await rm(tempDir, { recursive: true, force: true });
});

test("isolated Joyce fixture preserves her account and eight original offerings", async () => {
  const db = await database(demoPath);
  try {
    const copiedUser = await get(db, "SELECT id,password FROM users WHERE id=?", [
      joyce.authUserId,
    ]);
    assert.equal(copiedUser.id, joyce.authUserId);
    assert.equal(copiedUser.password, joyce.password);
    const copiedFaculty = await get(db, "SELECT id,userId FROM faculty WHERE id=?", [
      joyce.facultyId,
    ]);
    assert.deepEqual(copiedFaculty, { id: joyce.facultyId, userId: joyce.userId });

    for (const table of ["enrollments", "grades", "attendance"]) {
      const sourceDb = await database(sourcePath);
      try {
        const sourceRows = await all(
          sourceDb,
          `SELECT * FROM ${table} WHERE subjectOfferingId IN
             (SELECT id FROM subjectOfferings WHERE facultyId=? AND academicYearId=
               (SELECT id FROM academicYears WHERE code='2025-2026')
              AND semesterId=(SELECT id FROM semesters WHERE academicYearId=
                (SELECT id FROM academicYears WHERE code='2025-2026') AND sequence=1)) ORDER BY id`,
          [joyce.facultyId],
        );
        const demoRows = await all(
          db,
          `SELECT * FROM ${table} WHERE subjectOfferingId IN
             (SELECT id FROM subjectOfferings WHERE facultyId=? AND academicYearId=
               (SELECT id FROM academicYears WHERE code='2025-2026')
              AND semesterId=(SELECT id FROM semesters WHERE academicYearId=
                (SELECT id FROM academicYears WHERE code='2025-2026') AND sequence=1)) ORDER BY id`,
          [joyce.facultyId],
        );
        assert.deepEqual(demoRows, sourceRows);
      } finally {
        await close(sourceDb);
      }
    }
    const integrity = await all(db, "PRAGMA foreign_key_check");
    assert.deepEqual(integrity, []);
  } finally {
    await close(db);
  }
});

test("Joyce retrieves assignments, rosters, grades, and attendance in all requested periods", async () => {
  const token = tokenFor(joyce.authUserId);
  for (const year of ["2025-2026", "2026-2027"]) {
    for (const semester of ["First Semester", "Second Semester"]) {
      const offeringsResponse = await request(
        `/api/faculty/offerings?academicYear=${encodeURIComponent(year)}&semester=${encodeURIComponent(semester)}`,
        token,
      );
      assert.equal(offeringsResponse.status, 200);
      const offerings = offeringsResponse.body;
      assert.ok(offerings.length > 0, `${year} ${semester} has offerings`);
      if (year === "2025-2026" && semester === "First Semester") {
        assert.equal(offerings.length, 13);
      }

      for (const offering of offerings) {
        assert.equal(offering.facultyId, joyce.facultyId);
        assert.equal(offering.academicYearCode, year);
        assert.equal(offering.semesterName, semester);
        const roster = await request(
          `/api/faculty/subjects/${encodeURIComponent(offering.id)}/students?includeCompleted=true`,
          token,
        );
        assert.equal(roster.status, 200);
        if (roster.body.length === 0) continue;
        assert.equal(offering.enrolledStudentCount, roster.body.length);

        const gradebook = await request(
          `/api/gradebook/${encodeURIComponent(offering.id)}/export`,
          token,
        );
        assert.equal(gradebook.status, 200);
        assert.equal(gradebook.body.offering.academicYear, year);
        assert.equal(gradebook.body.offering.semester, semester);
        assert.equal(gradebook.body.rows.length, roster.body.length);

        const attendance = await request(
          `/api/attendance?subjectOfferingId=${encodeURIComponent(offering.id)}`,
          token,
        );
        assert.equal(attendance.status, 200);
        if (offering.id.startsWith("demo-joyce-")) assert.ok(attendance.body.length > 0);
      }
    }
  }
});

test("Joyce cannot retrieve another faculty member's offering, roster, or gradebook", async () => {
  const joyceToken = tokenFor(joyce.authUserId);
  const db = await database(demoPath);
  let otherOffering;
  try {
    otherOffering = await get(db, "SELECT id FROM subjectOfferings WHERE facultyId=? LIMIT 1", [
      otherFaculty.userId,
    ]);
    if (!otherOffering) {
      const otherProfile = await get(db, "SELECT id FROM faculty WHERE userId=?", [
        otherFaculty.userId,
      ]);
      otherOffering = await get(db, "SELECT id FROM subjectOfferings WHERE facultyId=? LIMIT 1", [
        otherProfile?.id,
      ]);
    }
    assert.ok(otherOffering);
  } finally {
    await close(db);
  }
  assert.equal(
    (await request(`/api/subject-offerings/${otherOffering.id}`, joyceToken)).status,
    403,
  );
  assert.equal(
    (await request(`/api/faculty/subjects/${otherOffering.id}/students`, joyceToken)).status,
    403,
  );
  assert.equal(
    (await request(`/api/gradebook/${otherOffering.id}/export`, joyceToken)).status,
    403,
  );
});

test("PDF, DOCX, and XLSX can be generated from the authorized historical gradebook", async () => {
  const token = tokenFor(joyce.authUserId);
  const offerings = await request(
    "/api/faculty/offerings?academicYear=2025-2026&semester=First%20Semester",
    token,
  );
  const gradebook = await request(`/api/gradebook/${offerings.body[0].id}/export`, token);
  assert.equal(gradebook.status, 200);
  assert.ok(gradebook.body.rows.length > 0);
  assert.ok(
    gradebook.body.rows.every(
      (row) => !String(row.remarks).includes("[SYNTHETIC-DEMO:JOYCE-HISTORY]"),
    ),
  );

  const { jsPDF } = await import("jspdf");
  const pdf = new jsPDF();
  pdf.text(`${gradebook.body.offering.academicYear} ${gradebook.body.offering.semester}`, 12, 12);
  pdf.text(gradebook.body.rows[0].remarks, 12, 24);
  const pdfBytes = Buffer.from(pdf.output("arraybuffer"));
  assert.equal(pdfBytes.subarray(0, 4).toString("ascii"), "%PDF");
  assert.ok(!pdf.output().includes("[SYNTHETIC-DEMO:JOYCE-HISTORY]"));
  assert.ok(pdf.output().includes(gradebook.body.rows[0].remarks));

  const XLSX = await import("xlsx");
  const worksheet = XLSX.utils.aoa_to_sheet([
    ["Student ID", "Student Name", "Overall", "Remarks"],
    ...gradebook.body.rows.map((row) => [row.studentId, row.name, row.finalGrade, row.remarks]),
  ]);
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, "Gradebook");
  const xlsxBytes = XLSX.write(workbook, { type: "buffer", bookType: "xlsx" });
  assert.equal(xlsxBytes.subarray(0, 2).toString("ascii"), "PK");
  const parsedXlsx = XLSX.read(xlsxBytes);
  assert.equal(parsedXlsx.SheetNames[0], "Gradebook");
  const xlsxRows = XLSX.utils.sheet_to_json(parsedXlsx.Sheets.Gradebook, { header: 1 });
  assert.equal(xlsxRows[1][3], gradebook.body.rows[0].remarks);
  assert.ok(!JSON.stringify(xlsxRows).includes("[SYNTHETIC-DEMO:JOYCE-HISTORY]"));

  const { Document, Packer, Paragraph, Table, TableCell, TableRow } = await import("docx");
  const document = new Document({
    sections: [
      {
        children: [
          new Paragraph(
            `${gradebook.body.offering.academicYear} ${gradebook.body.offering.semester}`,
          ),
          new Table({
            rows: [
              new TableRow({
                children: ["Student ID", "Student Name", "Overall", "Remarks"].map(
                  (value) => new TableCell({ children: [new Paragraph(value)] }),
                ),
              }),
              ...gradebook.body.rows.slice(0, 1).map(
                (row) =>
                  new TableRow({
                    children: [row.studentId, row.name, String(row.finalGrade), row.remarks].map(
                      (value) => new TableCell({ children: [new Paragraph(value)] }),
                    ),
                  }),
              ),
            ],
          }),
        ],
      },
    ],
  });
  const docxBytes = await Packer.toBuffer(document);
  assert.equal(docxBytes.subarray(0, 2).toString("ascii"), "PK");
  const documentXml = readZipEntry(docxBytes, "word/document.xml");
  assert.ok(documentXml.includes(gradebook.body.rows[0].remarks));
  assert.ok(!documentXml.includes("[SYNTHETIC-DEMO:JOYCE-HISTORY]"));
});

test("repeat seeding does not duplicate records and leaves the application source unchanged", async () => {
  const db = await database(demoPath);
  try {
    const duplicates = await get(
      db,
      `SELECT
        (SELECT COUNT(*)-COUNT(DISTINCT id) FROM subjectOfferings WHERE id LIKE 'demo-joyce-%') AS duplicateIds,
        (SELECT COUNT(*) FROM (
          SELECT studentId,subjectOfferingId FROM enrollments
          GROUP BY studentId,subjectOfferingId HAVING COUNT(*)>1
        )) AS duplicateEnrollments`,
    );
    assert.deepEqual(duplicates, { duplicateIds: 0, duplicateEnrollments: 0 });
  } finally {
    await close(db);
  }
  assert.equal(await hashFile(sourcePath), sourceHashBefore);
});
