import assert from "node:assert/strict";
import crypto from "node:crypto";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import jwt from "jsonwebtoken";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import { assertPostgresSchema, closeDb, get, openDb, run, withTransaction } from "../db.js";
import { after, before, test } from "node:test";

const backendDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const jwtSecret = "postgres_integration_test_secret_2026_only";
let pglite;
let socketServer;
let adapter;
let backendProcess;
let databaseUrl;
let baseUrl;
let admin;
let studentUser;
let studentId;
let adminToken;
let studentToken;
let previousDatabaseUrl;
let previousDatabasePath;
let backendOutput = "";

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

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString("hex");
  return `scrypt$${salt}$${crypto.scryptSync(password, salt, 64).toString("hex")}`;
}

async function request(method, route, body, token) {
  try {
    const response = await fetch(`${baseUrl}${route}`, {
      method,
      headers: {
        ...(body ? { "Content-Type": "application/json" } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await response.text();
    return { status: response.status, data: text ? JSON.parse(text) : null };
  } catch (error) {
    throw new Error(`${error.message}\nPostgreSQL backend output:\n${backendOutput}`);
  }
}

async function waitForBackend() {
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    if (backendProcess?.exitCode !== null && backendProcess?.exitCode !== undefined) {
      throw new Error(
        `PostgreSQL integration backend exited with code ${backendProcess.exitCode}.`,
      );
    }
    try {
      const response = await fetch(`${baseUrl}/health`);
      if (response.status === 200) return;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
  throw new Error("PostgreSQL integration backend did not become ready.");
}

before(async () => {
  previousDatabaseUrl = process.env.DATABASE_URL;
  previousDatabasePath = process.env.PIAT_DB_PATH;

  pglite = new PGlite();
  const schemaPath = path.resolve(backendDir, "..", "database", "postgres", "schema.sql");
  await pglite.exec(await readFile(schemaPath, "utf8"));

  const databasePort = await findFreePort();
  socketServer = new PGLiteSocketServer({
    db: pglite,
    host: "127.0.0.1",
    port: databasePort,
    maxConnections: 12,
  });
  await socketServer.start();
  databaseUrl = `postgresql://postgres:postgres@127.0.0.1:${databasePort}/postgres`;
  process.env.DATABASE_URL = databaseUrl;
  process.env.PIAT_DB_PATH = "";

  adapter = await openDb();
  await assertPostgresSchema(adapter);
  assert.equal(Number((await get(adapter, "SELECT COUNT(*) AS count FROM programs")).count), 0);

  admin = {
    id: crypto.randomUUID(),
    email: "postgres.admin@example.test",
    password: "Postgres-Integration-Admin-2026!",
  };
  await run(
    adapter,
    `INSERT INTO users
     (id, userId, username, email, password, firstName, lastName, role, createdAt)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'admin', ?)`,
    [
      admin.id,
      "PG-ADMIN-01",
      "pg-admin",
      admin.email,
      hashPassword(admin.password),
      "Postgres",
      "Admin",
      Date.now(),
    ],
  );

  studentUser = {
    id: crypto.randomUUID(),
    studentId: `PG-STUDENT-${crypto.randomUUID()}`,
  };
  studentId = crypto.randomUUID();
  await run(
    adapter,
    `INSERT INTO users
     (id, userId, username, email, password, firstName, lastName, role, createdAt)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'student', ?)`,
    [
      studentUser.id,
      studentUser.studentId,
      studentUser.studentId.toLowerCase(),
      "postgres.student@example.test",
      hashPassword("Postgres-Integration-Student-2026!"),
      "Postgres",
      "Student",
      Date.now(),
    ],
  );
  await run(
    adapter,
    `INSERT INTO students
     (id, studentId, userId, firstName, lastName, email, password, educationLevel, status)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'College', 'pending')`,
    [
      studentId,
      studentUser.studentId,
      studentUser.id,
      "Postgres",
      "Student",
      "postgres.student@example.test",
      hashPassword("Postgres-Integration-Student-2026!"),
    ],
  );
  studentToken = jwt.sign(
    { id: studentUser.id, role: "student", studentId: studentUser.studentId },
    jwtSecret,
    { expiresIn: "7d" },
  );

  const apiPort = await findFreePort();
  baseUrl = `http://127.0.0.1:${apiPort}`;
  backendProcess = spawn(process.execPath, ["index.js"], {
    cwd: backendDir,
    env: {
      ...process.env,
      DATABASE_URL: databaseUrl,
      PIAT_DB_PATH: "",
      JWT_SECRET: jwtSecret,
      PORT: String(apiPort),
      PIAT_DB_READ_ONLY: "false",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  backendProcess.stdout.setEncoding("utf8").on("data", (chunk) => {
    backendOutput += chunk;
  });
  backendProcess.stderr.setEncoding("utf8").on("data", (chunk) => {
    backendOutput += chunk;
  });
  await waitForBackend();
  assert.equal(Number((await get(adapter, "SELECT COUNT(*) AS count FROM programs")).count), 0);
});

after(async () => {
  if (backendProcess && backendProcess.exitCode === null) {
    backendProcess.kill("SIGTERM");
    await new Promise((resolve) => {
      backendProcess.once("exit", resolve);
      setTimeout(resolve, 5000).unref();
    });
  }
  if (adapter) await closeDb(adapter);
  if (socketServer) await socketServer.stop();
  if (pglite) await pglite.close();

  if (previousDatabaseUrl === undefined) delete process.env.DATABASE_URL;
  else process.env.DATABASE_URL = previousDatabaseUrl;
  if (previousDatabasePath === undefined) delete process.env.PIAT_DB_PATH;
  else process.env.PIAT_DB_PATH = previousDatabasePath;
});

test("final PostgreSQL DDL creates the audited schema and corrected index", async () => {
  const counts = await get(
    adapter,
    `SELECT
       (SELECT COUNT(*) FROM information_schema.tables
        WHERE table_schema = 'public' AND table_type = 'BASE TABLE') AS tables,
       (SELECT COUNT(*) FROM information_schema.columns
        WHERE table_schema = 'public') AS columns,
       (SELECT COUNT(*) FROM pg_constraint
        WHERE connamespace = (SELECT oid FROM pg_namespace WHERE nspname = 'public')
          AND contype = 'f') AS foreign_keys,
       (SELECT COUNT(*) FROM pg_constraint
        WHERE connamespace = (SELECT oid FROM pg_namespace WHERE nspname = 'public')
          AND contype = 'c') AS checks,
       (SELECT COUNT(*) FROM pg_indexes
        WHERE schemaname = 'public' AND indexname LIKE 'idx_%') AS named_indexes`,
  );
  assert.deepEqual(counts, {
    tables: 32,
    columns: 292,
    foreign_keys: 52,
    checks: 29,
    named_indexes: 32,
  });

  const gradeProvenanceColumn = await get(
    adapter,
    `SELECT is_nullable FROM information_schema.columns
     WHERE table_schema = 'public'
       AND table_name = 'grades'
       AND column_name = 'syntheticMarker'`,
  );
  assert.equal(gradeProvenanceColumn.is_nullable, "YES");

  const activityLogTimestampType = await get(
    adapter,
    `SELECT data_type FROM information_schema.columns
     WHERE table_schema = 'public'
       AND table_name = 'activityLogs'
       AND column_name = 'createdAt'`,
  );
  assert.equal(activityLogTimestampType.data_type, "timestamp with time zone");

  const participationIndex = await get(
    adapter,
    "SELECT indexdef FROM pg_indexes WHERE schemaname = 'public' AND indexname = ?",
    ["idx_evaluation_participation_student"],
  );
  assert.match(participationIndex.indexdef, /USING btree \("evaluationId", "studentId"\)$/);

  const gradeComponentIndex = await get(
    adapter,
    "SELECT indexdef FROM pg_indexes WHERE schemaname = 'public' AND indexname = ?",
    ["idx_grades_component_unique"],
  );
  assert.match(
    gradeComponentIndex.indexdef,
    /CREATE UNIQUE INDEX idx_grades_component_unique .*"studentId", "subjectOfferingId", period, type, component\)$/,
  );

  const questionTypeCheck = await get(
    adapter,
    `SELECT pg_get_constraintdef(oid) AS definition
     FROM pg_constraint
     WHERE conrelid = 'public."evaluation_period_questions"'::regclass
       AND contype = 'c'
       AND pg_get_constraintdef(oid) LIKE '%questionType%'`,
  );
  assert.equal(questionTypeCheck.definition, `CHECK (("questionType" = 'rating'::text))`);
});

test("PostgreSQL adapter preserves identifiers, parameter binding, and numeric result types", async () => {
  const result = await get(
    adapter,
    `SELECT id, createdAt AS createdAt
     FROM users WHERE email = ?`,
    [admin.email],
  );
  assert.equal(result.id, admin.id);
  assert.equal(typeof result.createdAt, "number");

  const count = await get(adapter, "SELECT COUNT(*) AS count FROM users");
  assert.equal(typeof count.count, "number");
  assert.equal(count.count, 2);
});

test("PostgreSQL transactions roll back and concurrent writes remain independent", async () => {
  const rolledBackId = crypto.randomUUID();
  await assert.rejects(
    withTransaction(adapter, async () => {
      await run(
        adapter,
        `INSERT INTO users
         (id, userId, username, email, password, firstName, lastName, role, createdAt)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'admin', ?)`,
        [
          rolledBackId,
          `ROLLBACK-${rolledBackId}`,
          `rollback-${rolledBackId}`,
          `${rolledBackId}@example.test`,
          "hash",
          "Rollback",
          "Test",
          Date.now(),
        ],
      );
      throw new Error("intentional rollback");
    }),
    /intentional rollback/,
  );
  assert.equal(await get(adapter, "SELECT id FROM users WHERE id = ?", [rolledBackId]), undefined);

  const concurrentIds = Array.from({ length: 5 }, () => crypto.randomUUID());
  await Promise.all(
    concurrentIds.map((id) =>
      run(
        adapter,
        `INSERT INTO users
         (id, userId, username, email, password, firstName, lastName, role, createdAt)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'admin', ?)`,
        [
          id,
          `CONCURRENT-${id}`,
          `concurrent-${id}`,
          `${id}@example.test`,
          "hash",
          "Concurrent",
          "Test",
          Date.now(),
        ],
      ),
    ),
  );
  const count = await get(adapter, "SELECT COUNT(*) AS count FROM users");
  assert.equal(count.count, 7);
});

test("PostgreSQL-backed Express authentication preserves role authorization", async () => {
  const login = await request("POST", "/api/users/login", {
    email: admin.email,
    password: admin.password,
  });
  assert.equal(login.status, 200, JSON.stringify(login.data));
  adminToken = login.data.token;

  const [health, adminUsers, studentUsers] = await Promise.all([
    request("GET", "/health"),
    request("GET", "/api/users", undefined, adminToken),
    request("GET", "/api/users", undefined, studentToken),
  ]);
  assert.equal(health.status, 200);
  assert.equal(adminUsers.status, 200, JSON.stringify(adminUsers.data));
  assert.ok(Array.isArray(adminUsers.data.data));
  assert.equal(adminUsers.data.total, 7);
  assert.equal(studentUsers.status, 403);

  const activityTimestampInputs = [
    ["later", "2026-10-13T05:00:59.088Z"],
    ["offset", "2026-10-13T10:26:44.305+05:30"],
    ["earlier", "2026-10-13T04:56:37.699Z"],
  ];
  for (const [label, createdAt] of activityTimestampInputs) {
    await run(
      adapter,
      `INSERT INTO activityLogs
       (id, actorId, actorName, action, details, role, createdAt)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [
        `activity-${label}`,
        admin.id,
        "Postgres Admin",
        "Timestamp test",
        label,
        "admin",
        createdAt,
      ],
    );
  }

  const activityLogs = await request("GET", "/api/activity-logs", undefined, adminToken);
  assert.equal(activityLogs.status, 200);
  assert.deepEqual(
    activityLogs.data.map((log) => log.createdAt),
    ["2026-10-13T05:00:59.088Z", "2026-10-13T04:56:44.305Z", "2026-10-13T04:56:37.699Z"],
  );
  assert.ok(activityLogs.data.every((log) => typeof log.createdAt === "string"));
});

test("comprehensive analytics aggregates PostgreSQL data and returns empty states", async () => {
  const response = await request("GET", "/api/analytics", undefined, adminToken);
  assert.equal(response.status, 200, `${JSON.stringify(response.data)}\n${backendOutput}`);
  assert.equal(response.data.overview.totalStudents, 1);
  assert.equal(response.data.overview.pendingStudents, 1);
  assert.equal(response.data.performance.classAverage, null);
  assert.equal(response.data.attendance.rate, null);
  assert.equal(response.data.enrollment.subjectEnrollmentRecords, 0);
  assert.equal(response.data.applications.total, 0);
  assert.equal(
    response.data.overview.totalStudents,
    response.data.overview.activeStudents +
      response.data.overview.pendingStudents +
      response.data.overview.inactiveStudents +
      response.data.overview.otherStudentStatuses,
  );
});
