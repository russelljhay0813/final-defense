import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "node:net";
import { spawn } from "node:child_process";
import sqlite3 from "sqlite3";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import pg from "pg";
import {
  MigrationError,
  migrateSqliteToPostgres,
  validateLocalPostgresDestination,
} from "../migration/sqlite-to-postgres.mjs";
import { after, before, test } from "node:test";

const backendDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const repoDir = path.resolve(backendDir, "..");
const originalDatabasePath = path.resolve(repoDir, "database", "piat.db");
const schemaPath = path.resolve(repoDir, "database", "postgres", "schema.sql");
let temporaryDirectory;
let verifiedSourcePath;
let verifiedSourceHash;
let originalSourceHash;
let verifiedSourceRows;

function openSqlite(databasePath, mode = sqlite3.OPEN_READONLY) {
  return new Promise((resolve, reject) => {
    const database = new sqlite3.Database(databasePath, mode, (error) =>
      error ? reject(error) : resolve(database),
    );
  });
}

function sqliteRun(database, sql, parameters = []) {
  return new Promise((resolve, reject) => {
    database.run(sql, parameters, function onRun(error) {
      if (error) reject(error);
      else resolve(this.changes);
    });
  });
}

function sqliteAll(database, sql, parameters = []) {
  return new Promise((resolve, reject) => {
    database.all(sql, parameters, (error, rows) => (error ? reject(error) : resolve(rows)));
  });
}

function sqliteGet(database, sql, parameters = []) {
  return new Promise((resolve, reject) => {
    database.get(sql, parameters, (error, row) => (error ? reject(error) : resolve(row)));
  });
}

function closeSqlite(database) {
  return new Promise((resolve, reject) => {
    database.close((error) => (error ? reject(error) : resolve()));
  });
}

async function countSourceRows(databasePath) {
  const database = await openSqlite(databasePath);
  try {
    const tables = await sqliteAll(
      database,
      `SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'`,
    );
    let rows = 0;
    for (const { name } of tables) {
      const quotedName = `"${name.replaceAll('"', '""')}"`;
      const result = await sqliteGet(database, `SELECT COUNT(*) AS count FROM ${quotedName}`);
      rows += Number(result.count);
    }
    return rows;
  } finally {
    await closeSqlite(database);
  }
}

async function hashFile(filePath) {
  const contents = await fs.readFile(filePath);
  return crypto.createHash("sha256").update(contents).digest("hex");
}

async function createSourceCopy(name, mutate) {
  const filePath = path.join(temporaryDirectory, name);
  await fs.copyFile(verifiedSourcePath, filePath);
  if (mutate) {
    const database = await openSqlite(filePath, sqlite3.OPEN_READWRITE);
    try {
      await mutate(database);
    } finally {
      await closeSqlite(database);
    }
  }
  return { filePath, hash: await hashFile(filePath) };
}

async function createPostgres() {
  const database = new PGlite();
  await database.exec(await fs.readFile(schemaPath, "utf8"));
  return database;
}

function executeMigration(options) {
  return migrateSqliteToPostgres({ ...options, execute: true });
}

async function findFreePort() {
  const server = createServer();
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const { port } = server.address();
  await new Promise((resolve, reject) =>
    server.close((error) => (error ? reject(error) : resolve())),
  );
  return port;
}

async function databaseRowCount(database) {
  const tables = await database.query(
    `SELECT table_name FROM information_schema.tables
     WHERE table_schema = 'public' AND table_type = 'BASE TABLE'`,
  );
  let count = 0;
  for (const { table_name: table } of tables.rows) {
    const result = await database.query(`SELECT COUNT(*) AS count FROM public."${table}"`);
    count += Number(result.rows[0].count);
  }
  return count;
}

async function assertDatabaseEmpty(database) {
  const count = await databaseRowCount(database);
  assert.equal(count, 0);
}

before(async () => {
  temporaryDirectory = await fs.mkdtemp(path.join(os.tmpdir(), "piat-postgres-migration-"));
  originalSourceHash = await hashFile(originalDatabasePath);
  verifiedSourcePath = path.join(temporaryDirectory, "verified-source.db");
  await fs.copyFile(originalDatabasePath, verifiedSourcePath);
  verifiedSourceHash = await hashFile(verifiedSourcePath);
  verifiedSourceRows = await countSourceRows(verifiedSourcePath);

  const sourceDatabase = await openSqlite(verifiedSourcePath);
  try {
    const integrity = await new Promise((resolve, reject) =>
      sourceDatabase.get("PRAGMA integrity_check", (error, row) =>
        error ? reject(error) : resolve(row.integrity_check),
      ),
    );
    const violations = await new Promise((resolve, reject) =>
      sourceDatabase.all("PRAGMA foreign_key_check", (error, rows) =>
        error ? reject(error) : resolve(rows),
      ),
    );
    assert.equal(integrity, "ok");
    assert.equal(violations.length, 0);
  } finally {
    await closeSqlite(sourceDatabase);
  }
});

after(async () => {
  assert.equal(await hashFile(originalDatabasePath), originalSourceHash);
  await fs.rm(temporaryDirectory, { recursive: true, force: true });
});

test("defaults to preview, imports all rows only when explicitly executed, then recognizes an identical rerun", async () => {
  const database = await createPostgres();
  try {
    const dryRun = await migrateSqliteToPostgres({
      sourcePath: verifiedSourcePath,
      expectedSourceSha256: verifiedSourceHash,
      destination: database,
    });
    assert.equal(dryRun.status, "DRY_RUN");
    assert.equal(dryRun.sourceTables, 32);
    assert.equal(dryRun.sourceColumns, 288);
    assert.equal(dryRun.sourceRows, verifiedSourceRows);
    assert.equal(dryRun.reconciled, false);
    await assertDatabaseEmpty(database);

    const imported = await executeMigration({
      sourcePath: verifiedSourcePath,
      expectedSourceSha256: verifiedSourceHash,
      destination: database,
    });
    assert.equal(imported.status, "IMPORTED");
    assert.equal(imported.reconciled, true);
    assert.equal(imported.tables.length, 32);
    assert.equal(
      imported.tables.reduce((total, table) => total + table.insertedRows, 0),
      verifiedSourceRows,
    );
    assert.equal(imported.sequencesSynced, 0);
    assert.equal(
      imported.tables.find((table) => table.table === "studentCreationBatches").sourceRows,
      0,
    );
    assert.deepEqual(imported.migrationOrder, [
      "academicYears",
      "announcements",
      "evaluation_criteria",
      "programs",
      "settings",
      "studentCreationBatches",
      "studentRequestTypes",
      "subjects",
      "users",
      "activityLogs",
      "curriculum",
      "evaluation_questions",
      "faculty",
      "notifications",
      "semesters",
      "students",
      "faculty_evaluations",
      "sections",
      "studentRegistrationApplications",
      "studentRequests",
      "evaluation_period_categories",
      "evaluation_period_questions",
      "evaluation_questionnaire_versions",
      "studentRequestHistory",
      "subjectOfferings",
      "academicRecords",
      "attendance",
      "enrollments",
      "evaluation_participation",
      "evaluation_responses",
      "grades",
      "evaluation_answers",
    ]);
    assert.ok(
      imported.tables.every((table) => table.countsMatch && table.keysMatch && table.valuesMatch),
    );
    const provenanceCount = await database.query(
      `SELECT COUNT(*) AS count FROM public.grades
       WHERE "syntheticMarker" = $1`,
      ["[SYNTHETIC-DEMO:JOYCE-HISTORY]"],
    );
    assert.equal(Number(provenanceCount.rows[0].count), 1196);

    const rerun = await executeMigration({
      sourcePath: verifiedSourcePath,
      expectedSourceSha256: verifiedSourceHash,
      destination: database,
    });
    assert.equal(rerun.status, "ALREADY_IDENTICAL");
    assert.equal(rerun.idempotent, true);
    assert.equal(
      rerun.tables.reduce((total, table) => total + table.insertedRows, 0),
      0,
    );
    assert.equal(rerun.reconciled, true);

    await database.query(
      `UPDATE public.programs SET description = $1 WHERE id = (
         SELECT id FROM public.programs LIMIT 1
       )`,
      ["preexisting-destination-change"],
    );
    await assert.rejects(
      executeMigration({
        sourcePath: verifiedSourcePath,
        expectedSourceSha256: verifiedSourceHash,
        destination: database,
      }),
      (error) => error instanceof MigrationError && error.code === "DESTINATION_CONFLICT",
    );
    const untouchedConflict = await database.query(
      "SELECT description FROM public.programs WHERE description = $1",
      ["preexisting-destination-change"],
    );
    assert.equal(untouchedConflict.rows.length, 1);
  } finally {
    await database.close();
  }
});

test("supports the explicit legacy schema without grades.maxPoints", async () => {
  const legacySource = await createSourceCopy("legacy-schema-source.db", async (database) => {
    await sqliteRun(database, "ALTER TABLE grades DROP COLUMN maxPoints");
  });
  const database = await createPostgres();
  try {
    const dryRun = await migrateSqliteToPostgres({
      sourcePath: legacySource.filePath,
      expectedSourceSha256: legacySource.hash,
      destination: database,
    });
    assert.equal(dryRun.status, "DRY_RUN");
    assert.equal(dryRun.sourceTables, 32);
    assert.equal(dryRun.sourceColumns, 287);
    assert.equal(dryRun.sourceRows, verifiedSourceRows);
    await assertDatabaseEmpty(database);
  } finally {
    await database.close();
  }
});

test("rejects unrecognized SQLite column layouts before destination writes", async () => {
  const unexpectedSource = await createSourceCopy(
    "unexpected-schema-source.db",
    async (database) => {
      await sqliteRun(database, "ALTER TABLE grades ADD COLUMN migrationUnexpected TEXT");
    },
  );
  const database = await createPostgres();
  try {
    await assert.rejects(
      migrateSqliteToPostgres({
        sourcePath: unexpectedSource.filePath,
        expectedSourceSha256: unexpectedSource.hash,
        destination: database,
      }),
      (error) => error instanceof MigrationError && error.code === "SOURCE_SCHEMA_UNEXPECTED",
    );
    await assertDatabaseEmpty(database);
  } finally {
    await database.close();
  }
});

test("imports through a pinned local PostgreSQL pool connection", async () => {
  const database = await createPostgres();
  const port = await findFreePort();
  const socketServer = new PGLiteSocketServer({
    db: database,
    host: "127.0.0.1",
    port,
    maxConnections: 2,
  });
  await socketServer.start();
  const pool = new pg.Pool({
    connectionString: `postgresql://postgres@127.0.0.1:${port}/postgres`,
    max: 2,
    allowExitOnIdle: true,
  });
  try {
    const report = await executeMigration({
      sourcePath: verifiedSourcePath,
      expectedSourceSha256: verifiedSourceHash,
      destination: pool,
    });
    assert.equal(report.status, "IMPORTED");
    assert.equal(report.reconciled, true);
    assert.equal(report.sourceRows, verifiedSourceRows);
  } finally {
    await pool.end();
    await socketServer.stop();
    await database.close();
  }
});

test("CLI defaults to preview and requires exact-source approval for local writes", async () => {
  const database = await createPostgres();
  const port = await findFreePort();
  const socketServer = new PGLiteSocketServer({
    db: database,
    host: "127.0.0.1",
    port,
    maxConnections: 2,
  });
  await socketServer.start();
  const runCli = (extraArgs) =>
    new Promise((resolve, reject) => {
      const child = spawn(
        process.execPath,
        [
          path.join(backendDir, "migration", "import-sqlite-to-postgres.mjs"),
          "--source",
          verifiedSourcePath,
          "--source-sha256",
          verifiedSourceHash,
          "--destination-env",
          "PIAT_LOCAL_MIGRATION_TEST_URL",
          ...extraArgs,
        ],
        {
          cwd: backendDir,
          env: {
            PATH: process.env.PATH,
            SystemRoot: process.env.SystemRoot,
            TEMP: process.env.TEMP,
            PIAT_LOCAL_MIGRATION_TEST_URL: `postgresql://postgres@127.0.0.1:${port}/postgres`,
          },
          stdio: ["ignore", "pipe", "pipe"],
        },
      );
      let stdout = "";
      let stderr = "";
      child.stdout.setEncoding("utf8").on("data", (chunk) => {
        stdout += chunk;
      });
      child.stderr.setEncoding("utf8").on("data", (chunk) => {
        stderr += chunk;
      });
      child.once("error", reject);
      child.once("close", (exitCode) => resolve({ exitCode, stdout, stderr }));
    });
  try {
    const preview = await runCli([]);
    assert.equal(preview.exitCode, 0, preview.stderr);
    assert.match(preview.stdout, /PASS — DRY RUN/);
    assert.match(preview.stdout, new RegExp(`${verifiedSourceRows} rows`));
    assert.match(preview.stdout, /NOT TESTED/);
    assert.match(preview.stdout, /studentCreationBatches/);
    const source = await openSqlite(verifiedSourcePath);
    let sensitiveValues;
    try {
      sensitiveValues = await new Promise((resolve, reject) =>
        source.get(
          `SELECT users.password AS passwordHash, students.studentId AS studentIdentifier
           FROM users CROSS JOIN students LIMIT 1`,
          (error, row) =>
            error ? reject(error) : resolve([row.passwordHash, row.studentIdentifier]),
        ),
      );
    } finally {
      await closeSqlite(source);
    }
    assert.equal(
      sensitiveValues.some((value) => preview.stdout.includes(value)),
      false,
      "CLI output must not contain account hashes or student identifiers.",
    );
    await assertDatabaseEmpty(database);
    const unapproved = await runCli(["--execute"]);
    assert.equal(unapproved.exitCode, 1);
    assert.match(unapproved.stdout, /EXECUTION_APPROVAL_REQUIRED/);
    await assertDatabaseEmpty(database);
    const mismatchedApproval = await runCli([
      "--execute",
      "--approve-source-sha256",
      "0".repeat(64),
    ]);
    assert.equal(mismatchedApproval.exitCode, 1);
    assert.match(mismatchedApproval.stdout, /APPROVAL_SOURCE_MISMATCH/);
    await assertDatabaseEmpty(database);

    const approved = await runCli(["--execute", "--approve-source-sha256", verifiedSourceHash]);
    assert.equal(approved.exitCode, 0, approved.stderr);
    assert.match(approved.stdout, /PASS — IMPORTED/);
    assert.match(approved.stdout, new RegExp(`${verifiedSourceRows} rows`));
    assert.equal(await databaseRowCount(database), verifiedSourceRows);
  } finally {
    await socketServer.stop();
    await database.close();
  }
});

test("rolls back a failed import and permits a clean retry", async () => {
  const database = await createPostgres();
  const source = await openSqlite(verifiedSourcePath);
  let programName;
  try {
    programName = await new Promise((resolve, reject) =>
      source.get("SELECT name FROM programs LIMIT 1", (error, row) =>
        error ? reject(error) : resolve(row.name),
      ),
    );
  } finally {
    await closeSqlite(source);
  }
  let conflictInjected = false;
  const failingDestination = {
    query: async (sql, parameters) => {
      if (!conflictInjected && /INSERT INTO public\."programs"/i.test(sql)) {
        conflictInjected = true;
        await database.query(
          `INSERT INTO public."programs" (id, name, "createdAt")
           VALUES ($1, $2, $3)`,
          ["migration-conflict", programName, parameters[5]],
        );
      }
      return database.query(sql, parameters);
    },
  };
  try {
    await assert.rejects(
      executeMigration({
        sourcePath: verifiedSourcePath,
        expectedSourceSha256: verifiedSourceHash,
        destination: failingDestination,
      }),
      (error) =>
        error instanceof MigrationError &&
        error.code === "UNIQUE_VIOLATION" &&
        !error.message.includes(programName),
    );
    await assertDatabaseEmpty(database);

    const recovered = await executeMigration({
      sourcePath: verifiedSourcePath,
      expectedSourceSha256: verifiedSourceHash,
      destination: database,
    });
    assert.equal(recovered.status, "IMPORTED");
    assert.equal(recovered.reconciled, true);
  } finally {
    await database.close();
  }
});

test("rolls back a cooperatively interrupted transaction", async () => {
  const database = await createPostgres();
  const controller = new AbortController();
  const interruptingDestination = {
    query: async (sql, parameters) => {
      const result = await database.query(sql, parameters);
      if (/INSERT INTO public\./i.test(sql)) controller.abort();
      return result;
    },
  };
  try {
    await assert.rejects(
      executeMigration({
        sourcePath: verifiedSourcePath,
        expectedSourceSha256: verifiedSourceHash,
        destination: interruptingDestination,
        signal: controller.signal,
      }),
      (error) => error instanceof MigrationError && error.code === "MIGRATION_INTERRUPTED",
    );
    await assertDatabaseEmpty(database);
    const recovered = await executeMigration({
      sourcePath: verifiedSourcePath,
      expectedSourceSha256: verifiedSourceHash,
      destination: database,
    });
    assert.equal(recovered.status, "IMPORTED");
    assert.equal(recovered.reconciled, true);
  } finally {
    await database.close();
  }
});

test("reports an uncertain commit and safely reconciles before retry", async () => {
  const database = await createPostgres();
  let commitAcknowledgementLost = false;
  const uncertainDestination = {
    query: async (sql, parameters) => {
      const result = await database.query(sql, parameters);
      if (!commitAcknowledgementLost && /^\s*COMMIT\s*$/i.test(sql)) {
        commitAcknowledgementLost = true;
        throw new Error("simulated lost commit acknowledgement");
      }
      return result;
    },
  };
  try {
    await assert.rejects(
      executeMigration({
        sourcePath: verifiedSourcePath,
        expectedSourceSha256: verifiedSourceHash,
        destination: uncertainDestination,
      }),
      (error) =>
        error instanceof MigrationError &&
        error.code === "COMMIT_OUTCOME_UNKNOWN" &&
        !error.message.includes("simulated lost commit acknowledgement"),
    );

    const reconciled = await executeMigration({
      sourcePath: verifiedSourcePath,
      expectedSourceSha256: verifiedSourceHash,
      destination: database,
    });
    assert.equal(reconciled.status, "ALREADY_IDENTICAL");
    assert.equal(reconciled.reconciled, true);
    assert.equal(
      reconciled.tables.reduce((total, table) => total + table.insertedRows, 0),
      0,
    );
  } finally {
    await database.close();
  }
});

test("rejects foreign-key-invalid source data before destination writes", async () => {
  const corruptSource = await createSourceCopy("foreign-key-source.db", async (database) => {
    await sqliteRun(database, "PRAGMA foreign_keys = OFF");
    await sqliteRun(
      database,
      `INSERT INTO studentRegistrationApplications
       (studentId, programId, yearLevel, semesterId, academicYearId, submittedAt)
       VALUES (?, ?, ?, ?, ?, ?)`,
      ["source-only-invalid", "missing-program", "1", "missing-semester", "missing-year", 1],
    );
  });
  const database = await createPostgres();
  try {
    await assert.rejects(
      migrateSqliteToPostgres({
        sourcePath: corruptSource.filePath,
        expectedSourceSha256: corruptSource.hash,
        destination: database,
      }),
      (error) =>
        error instanceof MigrationError &&
        error.code === "SOURCE_FOREIGN_KEY_VIOLATION" &&
        !error.message.includes("source-only-invalid"),
    );
    await assertDatabaseEmpty(database);
  } finally {
    await database.close();
  }
});

test("rejects invalid timestamps without exposing the source value", async () => {
  const invalidTimestamp = "do-not-log-this-invalid-timestamp";
  const corruptSource = await createSourceCopy("invalid-timestamp-source.db", async (database) => {
    await sqliteRun(
      database,
      `UPDATE activityLogs SET createdAt = ?
       WHERE rowid = (SELECT MIN(rowid) FROM activityLogs)`,
      [invalidTimestamp],
    );
  });
  const database = await createPostgres();
  try {
    await assert.rejects(
      migrateSqliteToPostgres({
        sourcePath: corruptSource.filePath,
        expectedSourceSha256: corruptSource.hash,
        destination: database,
      }),
      (error) =>
        error instanceof MigrationError &&
        error.code === "INVALID_TIMESTAMP" &&
        !error.message.includes(invalidTimestamp),
    );
    await assertDatabaseEmpty(database);
  } finally {
    await database.close();
  }
});

test("PostgreSQL rejects unique and foreign-key constraint violations", async () => {
  const database = await createPostgres();
  try {
    await database.query(
      `INSERT INTO programs (id, name, "createdAt")
       VALUES ('constraint-test-1', 'constraint-test-name', 1)`,
    );
    await assert.rejects(
      database.query(
        `INSERT INTO programs (id, name, "createdAt")
         VALUES ('constraint-test-2', 'constraint-test-name', 2)`,
      ),
      (error) => error.code === "23505",
    );
    await assert.rejects(
      database.query(
        `INSERT INTO public."activityLogs"
         (id, "actorId", "actorName", action, details, role, "createdAt")
         VALUES ('constraint-test-log', 'missing-user', 'test', 'test', 'test', 'admin', now())`,
      ),
      (error) => error.code === "23503",
    );
  } finally {
    await database.close();
  }
});

test("requires local PostgreSQL destinations and refuses remote hosts", () => {
  assert.doesNotThrow(() =>
    validateLocalPostgresDestination("postgresql://test:test@127.0.0.1:5432/piat"),
  );
  assert.doesNotThrow(() =>
    validateLocalPostgresDestination("postgresql://test:test@[::1]:5432/piat"),
  );
  assert.throws(
    () => validateLocalPostgresDestination("postgresql://user:secret@example.com/piat"),
    (error) =>
      error instanceof MigrationError &&
      error.code === "NON_LOCAL_DESTINATION_REFUSED" &&
      !error.message.includes("secret"),
  );
});

test("refuses the original SQLite database and a source hash mismatch", async () => {
  const database = await createPostgres();
  try {
    await assert.rejects(
      migrateSqliteToPostgres({
        sourcePath: originalDatabasePath,
        expectedSourceSha256: originalSourceHash,
        destination: database,
      }),
      (error) => error instanceof MigrationError && error.code === "ORIGINAL_DATABASE_REFUSED",
    );
    await assert.rejects(
      migrateSqliteToPostgres({
        sourcePath: verifiedSourcePath,
        expectedSourceSha256: "0".repeat(64),
        destination: database,
      }),
      (error) => error instanceof MigrationError && error.code === "SOURCE_SHA256_MISMATCH",
    );
    await assertDatabaseEmpty(database);
  } finally {
    await database.close();
  }
});
