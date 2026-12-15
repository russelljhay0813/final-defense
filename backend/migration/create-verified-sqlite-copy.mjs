import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sqlite3 from "sqlite3";

const backendDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const repoDir = path.resolve(backendDir, "..");
const originalPath = path.resolve(repoDir, "database", "piat.db");

function openSqlite(databasePath, mode) {
  return new Promise((resolve, reject) => {
    const database = new sqlite3.Database(databasePath, mode, (error) =>
      error ? reject(error) : resolve(database),
    );
  });
}

function closeSqlite(database) {
  return new Promise((resolve, reject) => {
    database.close((error) => (error ? reject(error) : resolve()));
  });
}

function sqliteGet(database, sql) {
  return new Promise((resolve, reject) => {
    database.get(sql, (error, row) => (error ? reject(error) : resolve(row)));
  });
}

function sqliteAll(database, sql) {
  return new Promise((resolve, reject) => {
    database.all(sql, (error, rows) => (error ? reject(error) : resolve(rows)));
  });
}

function sleep(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

async function hashFile(filePath) {
  const hash = crypto.createHash("sha256");
  const file = await fs.open(filePath, "r");
  try {
    for await (const chunk of file.createReadStream()) hash.update(chunk);
  } finally {
    await file.close();
  }
  return hash.digest("hex");
}

async function createBackup(sourcePath, destinationPath) {
  const source = await openSqlite(sourcePath, sqlite3.OPEN_READONLY);
  source.configure("busyTimeout", 10000);
  try {
    let completed = false;
    for (let attempt = 0; attempt < 8 && !completed; attempt += 1) {
      try {
        await new Promise((resolve, reject) => {
          let backup;
          backup = source.backup(destinationPath, (initializeError) => {
            if (initializeError) {
              reject(initializeError);
              return;
            }
            const step = () =>
              backup.step(-1, (stepError, isDone) => {
                if (stepError) {
                  backup.finish(() => reject(stepError));
                } else if (isDone) {
                  backup.finish((finishError) => (finishError ? reject(finishError) : resolve()));
                } else {
                  setImmediate(step);
                }
              });
            step();
          });
        });
        completed = true;
      } catch (error) {
        if (error.code !== "SQLITE_BUSY" || attempt === 7) throw error;
        await sleep(250 * (attempt + 1));
      }
    }
  } finally {
    await closeSqlite(source);
  }
}

async function inspectCopy(databasePath) {
  const database = await openSqlite(databasePath, sqlite3.OPEN_READONLY);
  try {
    const integrity = await sqliteGet(database, "PRAGMA integrity_check");
    const violations = await sqliteAll(database, "PRAGMA foreign_key_check");
    const tables = await sqliteAll(
      database,
      `SELECT name FROM sqlite_master
       WHERE type = 'table' AND name NOT LIKE 'sqlite_%'
       ORDER BY name`,
    );
    let columns = 0;
    let rows = 0;
    for (const { name } of tables) {
      const escaped = `"${name.replaceAll('"', '""')}"`;
      columns += (await sqliteAll(database, `PRAGMA table_info(${escaped})`)).length;
      const count = await sqliteGet(database, `SELECT COUNT(*) AS count FROM ${escaped}`);
      rows += Number(count.count);
    }
    if (integrity?.integrity_check !== "ok" || violations.length !== 0) {
      throw new Error("COPY_INTEGRITY_FAILED");
    }
    return { tables: tables.length, columns, rows, integrity: integrity.integrity_check };
  } finally {
    await closeSqlite(database);
  }
}

async function main() {
  const outputPath = process.argv[2];
  if (!outputPath) throw new Error("OUTPUT_PATH_REQUIRED");
  const resolvedOutput = path.resolve(outputPath);
  const relativeOutput = path.relative(repoDir, resolvedOutput);
  if (
    resolvedOutput.toLowerCase() === originalPath.toLowerCase() ||
    (relativeOutput !== ".." &&
      !relativeOutput.startsWith(`..${path.sep}`) &&
      !path.isAbsolute(relativeOutput))
  ) {
    throw new Error("OUTPUT_MUST_BE_OUTSIDE_REPOSITORY");
  }
  await fs.mkdir(path.dirname(resolvedOutput), { recursive: true });
  const originalHashBefore = await hashFile(originalPath);
  const originalInventory = await inspectCopy(originalPath);
  await fs.access(resolvedOutput).then(
    () => {
      throw new Error("OUTPUT_ALREADY_EXISTS");
    },
    (error) => {
      if (error.code !== "ENOENT") throw error;
    },
  );
  try {
    await createBackup(originalPath, resolvedOutput);
    const sourceHash = await hashFile(originalPath);
    const copyHash = await hashFile(resolvedOutput);
    const inventory = await inspectCopy(resolvedOutput);
    if (sourceHash !== originalHashBefore) {
      throw new Error("SOURCE_CHANGED_DURING_BACKUP");
    }
    if (
      inventory.tables !== originalInventory.tables ||
      inventory.columns !== originalInventory.columns ||
      inventory.rows !== originalInventory.rows ||
      inventory.integrity !== originalInventory.integrity
    ) {
      throw new Error("COPY_INVENTORY_MISMATCH");
    }
    process.stdout.write(
      `PASS — verified SQLite online backup: ${inventory.tables} tables, ${inventory.columns} columns, ${inventory.rows} rows, integrity ok.\n`,
    );
    process.stdout.write(`Source SHA-256 approval value: ${copyHash}\n`);
    process.stdout.write(`Verified copy path: ${resolvedOutput}\n`);
  } catch (error) {
    await fs.rm(resolvedOutput, { force: true });
    throw error;
  }
}

main().catch((error) => {
  const code = /^[A-Z0-9_]{2,64}$/.test(error?.message || "")
    ? error.message
    : "SOURCE_BACKUP_FAILED";
  const driverCode = /^[A-Z0-9_]{2,64}$/.test(error?.code || "") ? `; driver ${error.code}` : "";
  process.stderr.write(`SQLite backup stopped (${code}${driverCode}).\n`);
  process.exitCode = 1;
});
