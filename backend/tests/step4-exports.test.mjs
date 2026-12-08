import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { spawn } from "node:child_process";
import { copyFile, mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "node:net";
import sqlite3 from "sqlite3";
import jwt from "jsonwebtoken";

const here = path.dirname(fileURLToPath(import.meta.url));
const backendDir = path.resolve(here, "..");
const sourceDb = path.resolve(backendDir, "..", "database", "piat.db");
const secret = "step4_export_test_secret_1234567890";
let tempDir;
let dbPath;
let baseUrl;
let server;
let facultyToken;
let otherFacultyToken;
let registrarToken;
let offeringId;

function openDb() {
  return new sqlite3.Database(dbPath);
}
function get(db, sql, params = []) {
  return new Promise((resolve, reject) =>
    db.get(sql, params, (error, row) => (error ? reject(error) : resolve(row))),
  );
}
function close(db) {
  return new Promise((resolve, reject) => db.close((error) => (error ? reject(error) : resolve())));
}
function findPort() {
  return new Promise((resolve, reject) => {
    const listener = createServer();
    listener.once("error", reject);
    listener.listen(0, "127.0.0.1", () => {
      const port = listener.address().port;
      listener.close(() => resolve(port));
    });
  });
}
async function request(method, route, body, token) {
  const response = await fetch(`${baseUrl}${route}`, {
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

before(async () => {
  tempDir = await mkdtemp(path.join(os.tmpdir(), "piat-step4-"));
  dbPath = path.join(tempDir, "piat.db");
  await copyFile(sourceDb, dbPath);
  const db = openDb();
  const faculty = await get(
    db,
    `SELECT u.id, f.id AS facultyId
     FROM faculty f JOIN users u ON u.id=f.userId
     WHERE u.status='active' LIMIT 1`,
  );
  const otherFaculty = await get(
    db,
    `SELECT u.id
     FROM faculty f JOIN users u ON u.id=f.userId
     WHERE u.status='active' AND u.id != ? LIMIT 1`,
    [faculty.id],
  );
  const registrar = await get(
    db,
    "SELECT id FROM users WHERE role='registrar' AND status='active' LIMIT 1",
  );
  const offering = await get(db, "SELECT id FROM subjectOfferings WHERE facultyId=? LIMIT 1", [
    faculty.facultyId,
  ]);
  await close(db);
  assert.ok(faculty && registrar);
  if (!offering) {
    offeringId = "";
  } else {
    offeringId = offering.id;
  }
  facultyToken = jwt.sign({ id: faculty.id, role: "faculty" }, secret);
  registrarToken = jwt.sign({ id: registrar.id, role: "registrar" }, secret);
  if (otherFaculty) {
    otherFacultyToken = jwt.sign({ id: otherFaculty.id, role: "faculty" }, secret);
  }

  const port = await findPort();
  baseUrl = `http://127.0.0.1:${port}`;
  server = spawn(process.execPath, ["index.js"], {
    cwd: backendDir,
    env: {
      ...process.env,
      PIAT_DB_PATH: dbPath,
      JWT_SECRET: secret,
      PORT: String(port),
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`${baseUrl}/api/users`);
      if (response.status === 401) break;
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
});

after(async () => {
  if (server && !server.killed) {
    await new Promise((resolve) => {
      server.once("exit", resolve);
      server.kill();
      setTimeout(resolve, 2000);
    });
  }
  await rm(tempDir, { recursive: true, force: true });
});

test("gradebook export returns one row set for an owned offering", async () => {
  if (!offeringId) return;
  const response = await request("GET", `/api/gradebook/${offeringId}/export`, null, facultyToken);
  assert.equal(response.status, 200);
  assert.equal(response.data.offering.id, offeringId);
  assert.ok(Array.isArray(response.data.rows));
});

test("gradebook export rejects cross-faculty ownership", async () => {
  if (!offeringId || !otherFacultyToken) return;
  const response = await request(
    "GET",
    `/api/gradebook/${offeringId}/export`,
    null,
    otherFacultyToken,
  );
  assert.equal(response.status, 403);
});

test("registrar can access gradebook export", async () => {
  if (!offeringId) return;
  const response = await request(
    "GET",
    `/api/gradebook/${offeringId}/export`,
    null,
    registrarToken,
  );
  assert.equal(response.status, 200);
});
