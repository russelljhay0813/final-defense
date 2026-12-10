import assert from "node:assert/strict";
import crypto from "node:crypto";
import { copyFile, mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sqlite3 from "sqlite3";
import { test } from "node:test";
import { integrateJoyceHistory } from "../migration/integrate-joyce-cruz-history-actual.mjs";

const backendDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const root = path.resolve(backendDir, "..");
const sourcePath = path.join(root, "database", "piat.db");
const stagingPath = path.join(root, "database", "piat-joyce-cruz-teaching-history-demo.sqlite");

function createBackup(sourcePath, destinationPath) {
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

function removeIntegratedRows(filePath) {
  return new Promise((resolve, reject) => {
    const database = new sqlite3.Database(filePath, sqlite3.OPEN_READWRITE, (openError) => {
      if (openError) return reject(openError);
      database.exec(
        `PRAGMA foreign_keys=ON;
         BEGIN IMMEDIATE;
         DELETE FROM attendance WHERE id LIKE 'demo-joyce-attendance-%';
         DELETE FROM grades WHERE id LIKE 'demo-joyce-grade-%';
         DELETE FROM enrollments WHERE id LIKE 'demo-joyce-enrollment-%';
         DELETE FROM subjectOfferings WHERE id LIKE 'demo-joyce-offering-%';
         DELETE FROM sections WHERE id LIKE 'demo-joyce-section-%';
         DELETE FROM students WHERE id LIKE 'demo-joyce-student-%';
         DELETE FROM semesters WHERE id LIKE 'demo-joyce-sem-%';
         DELETE FROM academicYears WHERE id LIKE 'demo-joyce-ay-%';
         DELETE FROM semesters WHERE code='Summer (2024-2025)' AND academicYearId IS NULL;
         COMMIT;`,
        (error) =>
          database.close((closeError) => {
            const failure = error || closeError;
            if (failure) reject(failure);
            else resolve();
          }),
      );
    });
  });
}

function restoreRuntimeSummerRow(filePath) {
  return new Promise((resolve, reject) => {
    const database = new sqlite3.Database(filePath, sqlite3.OPEN_READWRITE, (openError) => {
      if (openError) return reject(openError);
      database.run(
        `UPDATE semesters SET id=?,code='Summer (2024-2025)',status='active'
         WHERE id='demo-joyce-sem-2024-2025-3'`,
        ["9f8a18a0-fd7d-4b13-90db-feae708b871a"],
        function (error) {
          database.close((closeError) => {
            const failure = error || closeError;
            if (failure) reject(failure);
            else if (this.changes !== 1) reject(new Error("Could not stage runtime Summer row"));
            else resolve();
          });
        },
      );
    });
  });
}

async function hashFile(filePath) {
  const hash = crypto.createHash("sha256");
  return hash.update(await readFile(filePath)).digest("hex");
}

test("actual-database migration is transactional, preserves other faculty, and is repeat-safe", async () => {
  const tempDir = await mkdtemp(path.join(os.tmpdir(), "piat-joyce-actual-migration-"));
  const targetPath = path.join(tempDir, "target.sqlite");
  const backupPath = path.join(tempDir, "backup.sqlite");
  try {
    await createBackup(sourcePath, targetPath);
    await removeIntegratedRows(targetPath);
    await copyFile(targetPath, backupPath);
    const sourceHashBefore = await hashFile(sourcePath);
    const targetHashBefore = await hashFile(targetPath);
    const backupHash = await hashFile(backupPath);

    const dryRun = await integrateJoyceHistory({
      targetPath,
      stagingPath,
      backupPath,
      expectedSourceSha256: targetHashBefore,
      expectedBackupSha256: backupHash,
      dryRun: true,
    });
    assert.equal(dryRun.mode, "dry-run-rolled-back");
    assert.equal(dryRun.wouldInsert, 2478);
    assert.equal(dryRun.logicalStateUnchanged, true);
    const targetHashAfterDryRun = await hashFile(targetPath);

    const applied = await integrateJoyceHistory({
      targetPath,
      stagingPath,
      backupPath,
      expectedSourceSha256: targetHashAfterDryRun,
      expectedBackupSha256: backupHash,
    });
    assert.equal(applied.mode, "committed");
    assert.equal(applied.inserted, 2478);
    assert.equal(applied.adopted, 0);
    assert.equal(applied.originalJoyceCounts.firstTermOfferings, 8);
    assert.equal(applied.originalJoyceCounts.enrollments, 48);
    assert.equal(applied.originalJoyceCounts.grades, 8);
    assert.equal(applied.postCheck.integrity.foreignKeyViolations, 0);

    const targetHashAfter = await hashFile(targetPath);
    const rerun = await integrateJoyceHistory({
      targetPath,
      stagingPath,
      backupPath,
      expectedSourceSha256: targetHashAfter,
      expectedBackupSha256: backupHash,
    });
    assert.equal(rerun.mode, "already-integrated");
    assert.equal(rerun.inserted, 0);
    assert.equal(rerun.adopted, 0);
    assert.equal(await hashFile(targetPath), targetHashAfter);
    assert.equal(await hashFile(sourcePath), sourceHashBefore);
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
});

test("migration safely adopts the unassigned runtime-created Summer reference", async () => {
  const tempDir = await mkdtemp(path.join(os.tmpdir(), "piat-joyce-summer-adoption-"));
  const targetPath = path.join(tempDir, "target.sqlite");
  const backupPath = path.join(tempDir, "backup.sqlite");
  try {
    await createBackup(sourcePath, targetPath);
    await removeIntegratedRows(targetPath);
    await copyFile(targetPath, backupPath);
    const sourceHashBefore = await hashFile(sourcePath);
    const backupHash = await hashFile(backupPath);
    const targetHashBeforeImport = await hashFile(targetPath);
    const initialImport = await integrateJoyceHistory({
      targetPath,
      stagingPath,
      backupPath,
      expectedSourceSha256: targetHashBeforeImport,
      expectedBackupSha256: backupHash,
    });
    assert.equal(initialImport.mode, "committed");
    assert.equal(initialImport.inserted, 2478);

    await restoreRuntimeSummerRow(targetPath);
    const targetHashBeforeAdoption = await hashFile(targetPath);

    const adopted = await integrateJoyceHistory({
      targetPath,
      stagingPath,
      backupPath,
      expectedSourceSha256: targetHashBeforeAdoption,
      expectedBackupSha256: backupHash,
    });
    assert.equal(adopted.mode, "committed");
    assert.equal(adopted.inserted, 0);
    assert.equal(adopted.adopted, 1);
    assert.equal(adopted.postCheck.rowCounts.semesters, 3);

    const targetHashAfter = await hashFile(targetPath);
    const rerun = await integrateJoyceHistory({
      targetPath,
      stagingPath,
      backupPath,
      expectedSourceSha256: targetHashAfter,
      expectedBackupSha256: backupHash,
    });
    assert.equal(rerun.mode, "already-integrated");
    assert.equal(rerun.adopted, 0);
    assert.equal(await hashFile(sourcePath), sourceHashBefore);
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
});
