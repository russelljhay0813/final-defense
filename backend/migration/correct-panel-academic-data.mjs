import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sqlite3 from "sqlite3";
import { all, get, run, withTransaction } from "../db.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "../..");
const sourcePath = path.resolve(root, "database/piat.db");

function argument(name) {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 ? process.argv[index + 1] : null;
}

function sha256(filePath) {
  return crypto.createHash("sha256").update(fs.readFileSync(filePath)).digest("hex");
}

if (process.env.DATABASE_URL) {
  throw new Error("REFUSING_REMOTE_DATABASE_URL");
}

const backupPath = argument("backup");
const expectedSource = argument("expected-source-sha256");
const expectedBackup = argument("expected-backup-sha256");
if (!backupPath) throw new Error("--backup is required");

const resolvedBackup = path.resolve(backupPath);
if (!fs.existsSync(resolvedBackup)) throw new Error("Backup file does not exist");
if (sha256(sourcePath).toLowerCase() !== String(expectedSource || "").toLowerCase()) {
  throw new Error("Current database checksum does not match the verified source checksum");
}
if (sha256(resolvedBackup).toLowerCase() !== String(expectedBackup || "").toLowerCase()) {
  throw new Error("Backup checksum does not match the verified backup checksum");
}

const db = await new Promise((resolve, reject) => {
  const connection = new sqlite3.Database(sourcePath, sqlite3.OPEN_READWRITE, (error) => {
    if (error) reject(error);
    else resolve(connection);
  });
});

try {
  await withTransaction(db, async () => {
    const announcementColumns = await all(db, "PRAGMA table_info(announcements)");
    if (!announcementColumns.some((column) => column.name === "status")) {
      await run(db, "ALTER TABLE announcements ADD COLUMN status TEXT DEFAULT 'published'");
    }
    if (!announcementColumns.some((column) => column.name === "publishAt")) {
      await run(db, "ALTER TABLE announcements ADD COLUMN publishAt INTEGER");
    }
    if (!announcementColumns.some((column) => column.name === "archivedAt")) {
      await run(db, "ALTER TABLE announcements ADD COLUMN archivedAt INTEGER");
    }
    const academicYears = await all(db, "SELECT id, code, name FROM academicYears");
    const year2026 = academicYears.find((year) => year.code === "2026-2027");
    if (year2026) {
      await run(
        db,
        `DELETE FROM attendance
         WHERE subjectOfferingId IN (
           SELECT id FROM subjectOfferings WHERE academicYearId = ?
         )`,
        [year2026.id],
      );
      await run(
        db,
        `DELETE FROM grades
         WHERE subjectOfferingId IN (
           SELECT id FROM subjectOfferings WHERE academicYearId = ?
         )`,
        [year2026.id],
      );
      await run(
        db,
        `DELETE FROM enrollments
         WHERE subjectOfferingId IN (
           SELECT id FROM subjectOfferings WHERE academicYearId = ?
         )`,
        [year2026.id],
      );
    }

    const year2027 = academicYears.find((year) => year.code === "2027-2028");
    if (year2027) {
      const dependencyCount = await get(
        db,
        `SELECT
           (SELECT COUNT(*) FROM subjectOfferings WHERE academicYearId = ?) AS offerings,
           (SELECT COUNT(*) FROM sections WHERE academicYearId = ?) AS sections,
           (SELECT COUNT(*) FROM enrollments e
            JOIN subjectOfferings o ON o.id = e.subjectOfferingId
            WHERE o.academicYearId = ?) AS enrollments,
           (SELECT COUNT(*) FROM grades g
            JOIN subjectOfferings o ON o.id = g.subjectOfferingId
            WHERE o.academicYearId = ?) AS grades,
           (SELECT COUNT(*) FROM attendance a
            JOIN subjectOfferings o ON o.id = a.subjectOfferingId
            WHERE o.academicYearId = ?) AS attendance`,
        [year2027.id, year2027.id, year2027.id, year2027.id, year2027.id],
      );
      const total = Object.values(dependencyCount).reduce(
        (sum, value) => sum + Number(value || 0),
        0,
      );
      if (total === 0) {
        await run(db, "DELETE FROM academicYears WHERE id = ?", [year2027.id]);
      }
    }

    const studentPool = await all(
      db,
      `SELECT s.id, s.studentId, s.reviewNote
       FROM students s
       JOIN users u ON u.id = s.userId
       WHERE LOWER(u.role) = 'student'
       ORDER BY
         CASE WHEN s.reviewNote = '[MOCK-DATA:PIAT-SYSTEM-TEST]' THEN 0 ELSE 1 END,
         s.lastName,
         s.firstName`,
    );

    for (const [code, requiredCount] of [
      ["2024-2025", 120],
      ["2025-2026", 170],
    ]) {
      const year = academicYears.find((candidate) => candidate.code === code);
      if (!year) throw new Error(`Required academic year ${code} is missing`);

      const semesters = await all(
        db,
        "SELECT id, sequence FROM semesters WHERE academicYearId = ? ORDER BY sequence",
        [year.id],
      );
      if (semesters.length === 0) throw new Error(`Academic year ${code} has no semesters`);

      const offerings = await all(
        db,
        `SELECT o.id, o.sectionId, sec.programId, sec.yearLevel, o.facultyId,
                u.firstName AS facultyFirstName, u.lastName AS facultyLastName
         FROM subjectOfferings o
         JOIN sections sec ON sec.id = o.sectionId
         LEFT JOIN faculty f ON f.id = o.facultyId
         LEFT JOIN users u ON u.id = f.userId
         WHERE o.academicYearId = ?
         ORDER BY o.createdAt, o.id`,
        [year.id],
      );
      if (code === "2025-2026") {
        for (let index = offerings.length - 1; index >= 0; index -= 1) {
          if (
            String(offerings[index].facultyFirstName || "").toLowerCase() === "joyce" &&
            String(offerings[index].facultyLastName || "").toLowerCase() === "cruz"
          ) {
            offerings.splice(index, 1);
          }
        }
      }
      if (offerings.length === 0) throw new Error(`Academic year ${code} has no subject offerings`);

      const existing = await all(
        db,
        `SELECT DISTINCT e.studentId
         FROM enrollments e
         JOIN subjectOfferings o ON o.id = e.subjectOfferingId
         WHERE o.academicYearId = ?`,
        [year.id],
      );
      const existingIds = new Set(existing.map((row) => row.studentId));

      for (const student of studentPool) {
        if (existingIds.size >= requiredCount) break;
        if (existingIds.has(student.id)) continue;

        let application = await get(
          db,
          "SELECT programId, yearLevel FROM studentRegistrationApplications WHERE studentId = ?",
          [student.id],
        );
        if (!application) {
          application = await get(
            db,
            `SELECT sec.programId, sec.yearLevel
             FROM enrollments e
             JOIN subjectOfferings o ON o.id = e.subjectOfferingId
             JOIN sections sec ON sec.id = o.sectionId
             WHERE e.studentId = ?
             ORDER BY e.enrolledAt DESC
             LIMIT 1`,
            [student.id],
          );
        }

        const matching = application
          ? offerings.find(
              (offering) =>
                offering.programId === application.programId &&
                (!application.yearLevel || offering.yearLevel === application.yearLevel),
            )
          : null;
        const offering = matching || offerings[existingIds.size % offerings.length];
        await run(
          db,
          `INSERT INTO enrollments (id, studentId, subjectOfferingId, status, enrolledAt)
           VALUES (?, ?, ?, 'enrolled', ?)`,
          [crypto.randomUUID(), student.id, offering.id, Date.now()],
        );
        existingIds.add(student.id);
      }

      if (existingIds.size !== requiredCount) {
        throw new Error(
          `Unable to reach ${requiredCount} distinct students for ${code}; reached ${existingIds.size}`,
        );
      }
    }

    await run(db, "UPDATE announcements SET status = 'published' WHERE status IS NULL");
  });
} finally {
  await new Promise((resolve) => db.close(resolve));
}

console.log(JSON.stringify({
  source: sourcePath,
  backup: resolvedBackup,
  sourceSha256: sha256(sourcePath),
  backupSha256: sha256(resolvedBackup),
  result: "applied",
}, null, 2));
