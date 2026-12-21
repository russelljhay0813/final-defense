import sqlite3 from "sqlite3";
import crypto from "crypto";
import { existsSync } from "fs";
import path from "path";
import { fileURLToPath } from "url";
import pg from "pg";
import { AsyncLocalStorage } from "node:async_hooks";
import { FACULTY_EVALUATION_QUESTIONNAIRE } from "./faculty-evaluation-questionnaire.js";
import { preparePostgresSql } from "./postgres-sql.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const databasePath = path.resolve(__dirname, "..", "database", "piat.db");
const legacyDatabasePath = path.join(__dirname, "piat.db");
const DB_PATH =
  process.env.PIAT_DB_PATH || (existsSync(legacyDatabasePath) ? legacyDatabasePath : databasePath);
const { Pool, types } = pg;
const transactionContext = new AsyncLocalStorage();

types.setTypeParser(20, (value) => {
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) ? parsed : value;
});
types.setTypeParser(1700, (value) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : value;
});

class PostgresDatabase {
  constructor(pool) {
    this.driver = "postgres";
    this.pool = pool;
  }
}

function hashSeedPassword(password) {
  const salt = crypto.randomBytes(16).toString("hex");
  return `scrypt$${salt}$${crypto.scryptSync(password, salt, 64).toString("hex")}`;
}

// ---------------------------------------------------------------------
// Database helper functions
// ---------------------------------------------------------------------
export function openDb({ readOnly = false } = {}) {
  const databaseUrl = String(process.env.DATABASE_URL || "").trim();
  if (databaseUrl && !process.env.PIAT_DB_PATH) {
    const pool = new Pool({
      connectionString: databaseUrl,
      max: 10,
      connectionTimeoutMillis: 5000,
      idleTimeoutMillis: 30000,
      ...(readOnly ? { options: "-c default_transaction_read_only=on" } : {}),
    });
    pool.on("error", (error) => {
      console.error("Unexpected error from an idle PostgreSQL client.", error.code || "unknown");
    });
    return new PostgresDatabase(pool);
  }

  return new Promise((resolve, reject) => {
    const flags = readOnly ? sqlite3.OPEN_READONLY : sqlite3.OPEN_READWRITE | sqlite3.OPEN_CREATE;
    const db = new sqlite3.Database(DB_PATH, flags, (err) => {
      if (err) reject(err);
      else resolve(db);
    });
  });
}

function postgresTarget(db) {
  if (!(db instanceof PostgresDatabase)) return null;
  const context = transactionContext.getStore();
  return context?.database === db ? context.client : db.pool;
}

export async function run(db, sql, params = []) {
  const target = postgresTarget(db);
  if (target) {
    const result = await target.query(preparePostgresSql(sql), params);
    return {
      changes: result.rowCount ?? 0,
      lastID: result.rows[0]?.id,
      rowCount: result.rowCount ?? 0,
      rows: result.rows,
    };
  }

  return new Promise((resolve, reject) => {
    db.run(sql, params, function (err) {
      if (err) reject(err);
      else resolve(this);
    });
  });
}

export async function all(db, sql, params = []) {
  const target = postgresTarget(db);
  if (target) return (await target.query(preparePostgresSql(sql), params)).rows;

  return new Promise((resolve, reject) => {
    db.all(sql, params, (err, rows) => {
      if (err) reject(err);
      else resolve(rows);
    });
  });
}

export async function get(db, sql, params = []) {
  const target = postgresTarget(db);
  if (target) return (await target.query(preparePostgresSql(sql), params)).rows[0];

  return new Promise((resolve, reject) => {
    db.get(sql, params, (err, row) => {
      if (err) reject(err);
      else resolve(row);
    });
  });
}

export async function withTransaction(db, callback) {
  if (db instanceof PostgresDatabase) {
    const currentContext = transactionContext.getStore();
    if (currentContext?.database === db) {
      const savepoint = `piat_savepoint_${++currentContext.savepointCounter}`;
      await currentContext.client.query(`SAVEPOINT ${savepoint}`);
      try {
        const result = await callback();
        await currentContext.client.query(`RELEASE SAVEPOINT ${savepoint}`);
        return result;
      } catch (error) {
        try {
          await currentContext.client.query(`ROLLBACK TO SAVEPOINT ${savepoint}`);
          await currentContext.client.query(`RELEASE SAVEPOINT ${savepoint}`);
        } catch (rollbackError) {
          throw new AggregateError(
            [error, rollbackError],
            "The nested database transaction failed and its rollback also failed.",
            { cause: error },
          );
        }
        throw error;
      }
    }

    const client = await db.pool.connect();
    let transactionStarted = false;
    try {
      await client.query("BEGIN");
      transactionStarted = true;
      return await transactionContext.run(
        { database: db, client, savepointCounter: 0 },
        async () => {
          const result = await callback();
          await client.query("COMMIT");
          transactionStarted = false;
          return result;
        },
      );
    } catch (error) {
      if (transactionStarted) {
        try {
          await client.query("ROLLBACK");
        } catch (rollbackError) {
          throw new AggregateError(
            [error, rollbackError],
            "The database transaction failed and rollback also failed.",
            { cause: error },
          );
        }
      }
      throw error;
    } finally {
      client.release();
    }
  }

  return new Promise((resolve, reject) => {
    db.serialize(async () => {
      try {
        await run(db, "BEGIN");
        const result = await callback();
        await run(db, "COMMIT");
        resolve(result);
      } catch (error) {
        try {
          await run(db, "ROLLBACK");
        } catch (rollbackError) {
          reject(
            new AggregateError(
              [error, rollbackError],
              "The SQLite transaction failed and rollback also failed.",
              { cause: error },
            ),
          );
          return;
        }
        reject(error);
      }
    });
  });
}

export async function checkDbHealth(db) {
  const result = await get(db, "SELECT 1 AS ok");
  if (Number(result?.ok) !== 1)
    throw new Error("Database health check returned an unexpected result.");
  return true;
}

export async function assertPostgresSchema(db) {
  if (!(db instanceof PostgresDatabase)) {
    throw new TypeError("PostgreSQL schema checks require a PostgreSQL database connection.");
  }
  await checkDbHealth(db);

  const tableCount = Number(
    (
      await get(
        db,
        `SELECT COUNT(*) AS count
       FROM information_schema.tables
       WHERE table_schema = 'public' AND table_type = 'BASE TABLE'`,
      )
    )?.count,
  );
  if (tableCount < 29) {
    throw new Error(
      `PostgreSQL schema is incomplete (${tableCount}/29 tables). Apply database/postgres/schema.sql before starting the backend.`,
    );
  }

  const ratingCheckCount = Number(
    (
      await get(
        db,
        `SELECT COUNT(*) AS count
       FROM pg_constraint
       WHERE connamespace = (SELECT oid FROM pg_namespace WHERE nspname = 'public')
         AND conrelid = 'public."evaluation_period_questions"'::regclass
         AND contype = 'c'
         AND pg_get_constraintdef(oid) LIKE '%questionType%'`,
      )
    )?.count,
  );
  if (ratingCheckCount !== 1) {
    throw new Error(
      "PostgreSQL schema is missing the approved rating-only questionType constraint.",
    );
  }
  return true;
}

export async function closeDb(db) {
  if (db instanceof PostgresDatabase) {
    await db.pool.end();
    return;
  }
  await new Promise((resolve, reject) => {
    db.close((error) => (error ? reject(error) : resolve()));
  });
}

export function isConstraintViolation(error) {
  const code = String(error?.code || "");
  return code.startsWith("SQLITE_CONSTRAINT") || code.startsWith("23");
}

// ---------------------------------------------------------------------
// Helper to check if a column exists (for future migrations)
// ---------------------------------------------------------------------
async function columnExists(db, table, column) {
  const rows = await all(db, `PRAGMA table_info(${table})`);
  return rows.some((row) => row.name === column);
}

async function addColumnIfMissing(db, table, column, type) {
  if (!(await columnExists(db, table, column))) {
    await run(db, `ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
  }
}

async function ensureStudentRequestSchema(db) {
  if (db instanceof PostgresDatabase) {
    await run(db, 'ALTER TABLE studentRequests ADD COLUMN IF NOT EXISTS "referenceNumber" TEXT');
    await run(db, 'ALTER TABLE studentRequests ADD COLUMN IF NOT EXISTS "subject" TEXT');
    await run(db, 'ALTER TABLE studentRequests ADD COLUMN IF NOT EXISTS "academicYear" TEXT');
  } else {
    await addColumnIfMissing(db, "studentRequests", "referenceNumber", "TEXT");
    await addColumnIfMissing(db, "studentRequests", "subject", "TEXT");
    await addColumnIfMissing(db, "studentRequests", "academicYear", "TEXT");
  }

  const requests = await all(
    db,
    "SELECT id, submittedAt FROM studentRequests WHERE referenceNumber IS NULL OR referenceNumber = ''",
  );
  for (const request of requests) {
    const year = new Date(Number(request.submittedAt) || Date.now()).getUTCFullYear();
    await run(db, "UPDATE studentRequests SET referenceNumber = ? WHERE id = ?", [
      `PIAT-REQ-${year}-${String(request.id).replace(/-/g, "").toUpperCase()}`,
      request.id,
    ]);
  }

  await run(
    db,
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_studentRequests_referenceNumber ON studentRequests(referenceNumber)",
  );
}

async function ensureStudentYearLevelSchema(db) {
  if (db instanceof PostgresDatabase) {
    await run(db, 'ALTER TABLE students ADD COLUMN IF NOT EXISTS "yearLevel" TEXT');
    return;
  }
  await addColumnIfMissing(db, "students", "yearLevel", "TEXT");
}

async function ensureGradeComponentSchema(db) {
  const indexes = await all(db, "PRAGMA index_list(grades)");
  let hasLegacyUniqueIndex = false;

  for (const index of indexes.filter((candidate) => candidate.unique)) {
    const escapedName = String(index.name).replace(/"/g, '""');
    const columns = await all(db, `PRAGMA index_info("${escapedName}")`);
    const columnNames = columns.map((column) => column.name);
    if (
      columnNames.length === 4 &&
      ["studentId", "subjectOfferingId", "period", "type"].every((name) =>
        columnNames.includes(name),
      )
    ) {
      hasLegacyUniqueIndex = true;
      break;
    }
  }

  if (hasLegacyUniqueIndex) {
    const hasSyntheticMarker = await columnExists(db, "grades", "syntheticMarker");
    await run(
      db,
      `CREATE TABLE grades_migrated (
        id TEXT PRIMARY KEY,
        studentId TEXT NOT NULL,
        subjectOfferingId TEXT NOT NULL,
        grade REAL,
        remarks TEXT,
        period TEXT CHECK(period IN ('prelim', 'midterm', 'final', 'overall')),
        type TEXT CHECK(type IN ('activity', 'quiz', 'exam', 'overall')),
        component TEXT,
        maxPoints REAL NOT NULL DEFAULT 100,
        status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft', 'submitted', 'finalized')),
        submittedAt INTEGER NOT NULL,
        syntheticMarker TEXT,
        FOREIGN KEY (studentId) REFERENCES students(id) ON DELETE CASCADE,
        FOREIGN KEY (subjectOfferingId) REFERENCES subjectOfferings(id) ON DELETE CASCADE
      )`,
    );
    await run(
      db,
      `INSERT INTO grades_migrated
        (id, studentId, subjectOfferingId, grade, remarks, period, type, component, maxPoints, status, submittedAt, syntheticMarker)
       SELECT id, studentId, subjectOfferingId, grade, remarks, period, type,
        CASE WHEN type IN ('activity', 'quiz', 'exam') THEN COALESCE(component, '1') ELSE component END,
        100, status, submittedAt, ${hasSyntheticMarker ? "syntheticMarker" : "NULL"}
       FROM grades`,
    );
    await run(db, "DROP TABLE grades");
    await run(db, "ALTER TABLE grades_migrated RENAME TO grades");
  } else {
    await addColumnIfMissing(db, "grades", "maxPoints", "REAL NOT NULL DEFAULT 100");
  }

  await run(
    db,
    `CREATE UNIQUE INDEX IF NOT EXISTS idx_grades_component_unique
     ON grades(studentId, subjectOfferingId, period, type, component)`,
  );
}

// ---------------------------------------------------------------------
// Create indexes for foreign keys
// ---------------------------------------------------------------------
async function createFkIndexes(db) {
  const indexes = [
    "CREATE INDEX IF NOT EXISTS idx_semesters_academicYearId ON semesters(academicYearId)",
    "CREATE INDEX IF NOT EXISTS idx_sections_programId ON sections(programId)",
    "CREATE INDEX IF NOT EXISTS idx_sections_semesterId ON sections(semesterId)",
    "CREATE INDEX IF NOT EXISTS idx_sections_academicYearId ON sections(academicYearId)",
    "CREATE INDEX IF NOT EXISTS idx_curriculum_programId ON curriculum(programId)",
    "CREATE INDEX IF NOT EXISTS idx_curriculum_subjectId ON curriculum(subjectId)",
    "CREATE INDEX IF NOT EXISTS idx_subjectOfferings_subjectId ON subjectOfferings(subjectId)",
    "CREATE INDEX IF NOT EXISTS idx_subjectOfferings_academicYearId ON subjectOfferings(academicYearId)",
    "CREATE INDEX IF NOT EXISTS idx_subjectOfferings_semesterId ON subjectOfferings(semesterId)",
    "CREATE INDEX IF NOT EXISTS idx_subjectOfferings_sectionId ON subjectOfferings(sectionId)",
    "CREATE INDEX IF NOT EXISTS idx_subjectOfferings_facultyId ON subjectOfferings(facultyId)",
    "CREATE INDEX IF NOT EXISTS idx_enrollments_studentId ON enrollments(studentId)",
    "CREATE INDEX IF NOT EXISTS idx_enrollments_offeringId ON enrollments(subjectOfferingId)",
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_enrollments_student_offering_unique ON enrollments(studentId, subjectOfferingId)",
    "CREATE INDEX IF NOT EXISTS idx_grades_studentId ON grades(studentId)",
    "CREATE INDEX IF NOT EXISTS idx_grades_offeringId ON grades(subjectOfferingId)",
    "CREATE INDEX IF NOT EXISTS idx_attendance_studentId ON attendance(studentId)",
    "CREATE INDEX IF NOT EXISTS idx_attendance_offeringId ON attendance(subjectOfferingId)",
    "CREATE INDEX IF NOT EXISTS idx_attendance_date ON attendance(date)",
    "CREATE INDEX IF NOT EXISTS idx_faculty_userId ON faculty(userId)",
    "CREATE INDEX IF NOT EXISTS idx_students_userId ON students(userId)",
    "CREATE INDEX IF NOT EXISTS idx_notifications_userId ON notifications(userId)",
    "CREATE INDEX IF NOT EXISTS idx_activityLogs_actorId ON activityLogs(actorId)",
    "CREATE INDEX IF NOT EXISTS idx_academicRecords_studentId ON academicRecords(studentId)",
    "CREATE INDEX IF NOT EXISTS idx_academicRecords_offeringId ON academicRecords(subjectOfferingId)",
  ];
  for (const sql of indexes) {
    await run(db, sql);
  }
}

async function ensureFacultyEvaluationSchema(db) {
  await run(
    db,
    `CREATE TABLE IF NOT EXISTS faculty_evaluations (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      academicYearId TEXT NOT NULL,
      semesterId TEXT NOT NULL,
      startDate TEXT NOT NULL,
      endDate TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft', 'active', 'closed')),
      createdBy TEXT NOT NULL,
      createdAt INTEGER NOT NULL,
      FOREIGN KEY (academicYearId) REFERENCES academicYears(id) ON DELETE RESTRICT,
      FOREIGN KEY (semesterId) REFERENCES semesters(id) ON DELETE RESTRICT,
      FOREIGN KEY (createdBy) REFERENCES users(id) ON DELETE RESTRICT
    )`,
  );
  await run(
    db,
    `CREATE TABLE IF NOT EXISTS evaluation_criteria (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL UNIQUE,
      description TEXT,
      displayOrder INTEGER NOT NULL DEFAULT 0,
      isActive INTEGER NOT NULL DEFAULT 1 CHECK(isActive IN (0, 1))
    )`,
  );
  await run(
    db,
    `CREATE TABLE IF NOT EXISTS evaluation_questions (
      id TEXT PRIMARY KEY,
      criteriaId TEXT NOT NULL,
      questionText TEXT NOT NULL,
      isRequired INTEGER NOT NULL DEFAULT 1 CHECK(isRequired IN (0, 1)),
      displayOrder INTEGER NOT NULL DEFAULT 0,
      isActive INTEGER NOT NULL DEFAULT 1 CHECK(isActive IN (0, 1)),
      FOREIGN KEY (criteriaId) REFERENCES evaluation_criteria(id) ON DELETE RESTRICT,
      UNIQUE(criteriaId, questionText)
    )`,
  );
  await run(
    db,
    `CREATE TABLE IF NOT EXISTS evaluation_period_categories (
      evaluationId TEXT NOT NULL,
      criteriaId TEXT NOT NULL,
      categoryName TEXT NOT NULL,
      description TEXT,
      categoryOrder INTEGER NOT NULL,
      PRIMARY KEY(evaluationId, criteriaId),
      FOREIGN KEY (evaluationId) REFERENCES faculty_evaluations(id) ON DELETE CASCADE,
      FOREIGN KEY (criteriaId) REFERENCES evaluation_criteria(id) ON DELETE RESTRICT
    )`,
  );
  await run(
    db,
    `CREATE TABLE IF NOT EXISTS evaluation_period_questions (
      evaluationId TEXT NOT NULL,
      questionId TEXT NOT NULL,
      criteriaId TEXT NOT NULL,
      categoryName TEXT NOT NULL,
      categoryOrder INTEGER NOT NULL,
      questionText TEXT NOT NULL,
      questionOrder INTEGER NOT NULL,
      isRequired INTEGER NOT NULL CHECK(isRequired IN (0, 1)),
      questionType TEXT NOT NULL DEFAULT 'rating' CHECK(questionType IN ('rating')),
      PRIMARY KEY(evaluationId, questionId),
      FOREIGN KEY (evaluationId) REFERENCES faculty_evaluations(id) ON DELETE CASCADE,
      FOREIGN KEY (questionId) REFERENCES evaluation_questions(id) ON DELETE RESTRICT,
      FOREIGN KEY (criteriaId) REFERENCES evaluation_criteria(id) ON DELETE RESTRICT
    )`,
  );
  await addColumnIfMissing(
    db,
    "evaluation_period_questions",
    "questionType",
    "TEXT NOT NULL DEFAULT 'rating'",
  );
  await addColumnIfMissing(
    db,
    "faculty_evaluations",
    "ratingScale",
    'TEXT NOT NULL DEFAULT \'[{"value":1,"label":"Poor"},{"value":2,"label":"Fair"},{"value":3,"label":"Satisfactory"},{"value":4,"label":"Very Satisfactory"},{"value":5,"label":"Excellent"}]\'',
  );
  await addColumnIfMissing(
    db,
    "faculty_evaluations",
    "questionnaireVersion",
    "INTEGER NOT NULL DEFAULT 0",
  );
  await addColumnIfMissing(
    db,
    "faculty_evaluations",
    "questionnaireDraftSaved",
    "INTEGER NOT NULL DEFAULT 0",
  );
  await run(
    db,
    `CREATE TABLE IF NOT EXISTS evaluation_questionnaire_versions (
      id TEXT PRIMARY KEY,
      evaluationId TEXT NOT NULL,
      version INTEGER NOT NULL,
      questionnaireJson TEXT NOT NULL,
      publishedAt INTEGER NOT NULL,
      FOREIGN KEY (evaluationId) REFERENCES faculty_evaluations(id) ON DELETE CASCADE,
      UNIQUE(evaluationId, version)
    )`,
  );
  await run(
    db,
    `CREATE TABLE IF NOT EXISTS evaluation_participation (
      id TEXT PRIMARY KEY,
      evaluationId TEXT NOT NULL,
      studentId TEXT NOT NULL,
      subjectOfferingId TEXT NOT NULL,
      completedAt INTEGER NOT NULL,
      FOREIGN KEY (evaluationId) REFERENCES faculty_evaluations(id) ON DELETE CASCADE,
      FOREIGN KEY (studentId) REFERENCES students(id) ON DELETE CASCADE,
      FOREIGN KEY (subjectOfferingId) REFERENCES subjectOfferings(id) ON DELETE RESTRICT,
      UNIQUE(evaluationId, studentId, subjectOfferingId)
    )`,
  );
  await run(
    db,
    `CREATE TABLE IF NOT EXISTS evaluation_responses (
      id TEXT PRIMARY KEY,
      evaluationId TEXT NOT NULL,
      facultyId TEXT NOT NULL,
      subjectOfferingId TEXT NOT NULL,
      feedback TEXT,
      facultyStrengths TEXT,
      areasForImprovement TEXT,
      additionalComments TEXT,
      FOREIGN KEY (evaluationId) REFERENCES faculty_evaluations(id) ON DELETE CASCADE,
      FOREIGN KEY (facultyId) REFERENCES faculty(id) ON DELETE RESTRICT,
      FOREIGN KEY (subjectOfferingId) REFERENCES subjectOfferings(id) ON DELETE RESTRICT
    )`,
  );
  await run(
    db,
    `CREATE TABLE IF NOT EXISTS evaluation_answers (
      id TEXT PRIMARY KEY,
      responseId TEXT NOT NULL,
      questionId TEXT NOT NULL,
      rating INTEGER NOT NULL CHECK(rating BETWEEN 1 AND 5),
      comment TEXT,
      FOREIGN KEY (responseId) REFERENCES evaluation_responses(id) ON DELETE CASCADE,
      FOREIGN KEY (questionId) REFERENCES evaluation_questions(id) ON DELETE RESTRICT,
      UNIQUE(responseId, questionId)
    )`,
  );
  await addColumnIfMissing(db, "evaluation_responses", "facultyStrengths", "TEXT");
  await addColumnIfMissing(db, "evaluation_responses", "areasForImprovement", "TEXT");
  await addColumnIfMissing(db, "evaluation_responses", "additionalComments", "TEXT");

  const duplicatePeriod = await get(
    db,
    `SELECT academicYearId, semesterId
     FROM faculty_evaluations
     GROUP BY academicYearId, semesterId
     HAVING COUNT(*) > 1
     LIMIT 1`,
  );
  if (duplicatePeriod) {
    throw new Error(
      "Cannot enforce unique faculty evaluation periods: duplicate academic year and semester records already exist.",
    );
  }
  await run(
    db,
    `CREATE UNIQUE INDEX IF NOT EXISTS idx_faculty_evaluations_year_semester
     ON faculty_evaluations(academicYearId, semesterId)`,
  );
  await run(
    db,
    "CREATE INDEX IF NOT EXISTS idx_evaluation_participation_student ON evaluation_participation(evaluationId, studentId)",
  );
  await run(
    db,
    "CREATE INDEX IF NOT EXISTS idx_evaluation_responses_offering ON evaluation_responses(evaluationId, subjectOfferingId, facultyId)",
  );
  await run(
    db,
    "CREATE INDEX IF NOT EXISTS idx_evaluation_answers_response ON evaluation_answers(responseId)",
  );
  await run(
    db,
    "CREATE INDEX IF NOT EXISTS idx_questionnaire_versions_evaluation ON evaluation_questionnaire_versions(evaluationId, version)",
  );

  for (const [categoryOrder, category] of FACULTY_EVALUATION_QUESTIONNAIRE.entries()) {
    await run(
      db,
      `INSERT INTO evaluation_criteria
       (id, name, description, displayOrder, isActive)
       VALUES (?, ?, ?, ?, 1)
       ON CONFLICT DO NOTHING`,
      [
        `faculty-evaluation-category-${categoryOrder + 1}`,
        category.name,
        category.description,
        categoryOrder + 1,
      ],
    );
    const savedCategory = await get(db, "SELECT id FROM evaluation_criteria WHERE name = ?", [
      category.name,
    ]);
    for (const [questionOrder, questionText] of category.questions.entries()) {
      await run(
        db,
        `INSERT INTO evaluation_questions
         (id, criteriaId, questionText, isRequired, displayOrder, isActive)
         VALUES (?, ?, ?, 1, ?, 1)
         ON CONFLICT DO NOTHING`,
        [
          `faculty-evaluation-question-${categoryOrder + 1}-${questionOrder + 1}`,
          savedCategory.id,
          questionText,
          questionOrder + 1,
        ],
      );
    }
  }
  const legacyPublishedPeriods = await all(
    db,
    `SELECT id, createdAt, ratingScale
     FROM faculty_evaluations
     WHERE status IN ('active', 'closed') AND questionnaireVersion = 0`,
  );
  const defaultScale = [
    { value: 1, label: "Poor" },
    { value: 2, label: "Fair" },
    { value: 3, label: "Satisfactory" },
    { value: 4, label: "Very Satisfactory" },
    { value: 5, label: "Excellent" },
  ];
  for (const period of legacyPublishedPeriods) {
    let questions = await all(
      db,
      `SELECT criteriaId, categoryName AS category, categoryOrder, questionId, questionText,
              isRequired, questionType, questionOrder AS displayOrder
       FROM evaluation_period_questions
       WHERE evaluationId = ? ORDER BY categoryOrder, questionOrder`,
      [period.id],
    );
    if (!questions.length) {
      await run(
        db,
        `INSERT INTO evaluation_period_questions
         (evaluationId, questionId, criteriaId, categoryName, categoryOrder, questionText,
          questionOrder, isRequired, questionType)
         SELECT ?, q.id, c.id, c.name, c.displayOrder, q.questionText, q.displayOrder, 1, 'rating'
         FROM evaluation_questions q
         JOIN evaluation_criteria c ON c.id = q.criteriaId
         WHERE ${FACULTY_EVALUATION_QUESTIONNAIRE.flatMap((category) =>
           category.questions.map(() => "(c.name = ? AND q.questionText = ?)"),
         ).join(" OR ")}
         ON CONFLICT DO NOTHING`,
        [
          period.id,
          ...FACULTY_EVALUATION_QUESTIONNAIRE.flatMap((category) =>
            category.questions.flatMap((questionText) => [category.name, questionText]),
          ),
        ],
      );
      questions = await all(
        db,
        `SELECT criteriaId, categoryName AS category, categoryOrder, questionId, questionText,
                isRequired, questionType, questionOrder AS displayOrder
         FROM evaluation_period_questions
         WHERE evaluationId = ? ORDER BY categoryOrder, questionOrder`,
        [period.id],
      );
    }
    let ratingScale = defaultScale;
    try {
      const savedScale = JSON.parse(period.ratingScale);
      if (Array.isArray(savedScale) && savedScale.length === 5) ratingScale = savedScale;
    } catch {
      // Use the canonical scale for legacy periods with invalid settings.
    }
    const snapshot = { version: 1, ratingScale, questions };
    await run(
      db,
      `INSERT INTO evaluation_questionnaire_versions
       (id, evaluationId, version, questionnaireJson, publishedAt)
       VALUES (?, ?, 1, ?, ?)
       ON CONFLICT DO NOTHING`,
      [crypto.randomUUID(), period.id, JSON.stringify(snapshot), period.createdAt || Date.now()],
    );
    await run(db, "UPDATE faculty_evaluations SET questionnaireVersion = 1 WHERE id = ?", [
      period.id,
    ]);
  }
}

// ---------------------------------------------------------------------
// MAIN INITIALIZATION
// ---------------------------------------------------------------------
export async function initDb(db) {
  if (db instanceof PostgresDatabase) {
    await ensureStudentYearLevelSchema(db);
    await ensureStudentRequestSchema(db);
    await run(db, 'ALTER TABLE curriculum ADD COLUMN IF NOT EXISTS "classification" TEXT');
    await run(db, 'ALTER TABLE enrollments ADD COLUMN IF NOT EXISTS "classification" TEXT');
    await assertPostgresSchema(db);
    return;
  }

  await run(db, "PRAGMA foreign_keys = ON");

  // ------------------------------------------------------------------
  // 1. CREATE TABLES (normalized schema)
  // ------------------------------------------------------------------

  // Programs
  await run(
    db,
    `CREATE TABLE IF NOT EXISTS programs (
      id TEXT PRIMARY KEY,
      name TEXT UNIQUE NOT NULL,
      description TEXT,
      durationYears INTEGER,
      status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active', 'archived')),
      createdAt INTEGER NOT NULL
    )`,
  );
  const programColumns = await all(db, "PRAGMA table_info(programs)");
  if (!programColumns.some((column) => column.name === "durationYears")) {
    await run(db, "ALTER TABLE programs ADD COLUMN durationYears INTEGER");
  }
  await run(
    db,
    `UPDATE programs
     SET durationYears = 3
     WHERE LOWER(name) LIKE '%diploma%' AND (durationYears IS NULL OR durationYears != 3)`,
  );

  // Academic years
  await run(
    db,
    `CREATE TABLE IF NOT EXISTS academicYears (
      id TEXT PRIMARY KEY,
      code TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL,
      startDate TEXT,
      endDate TEXT,
      status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active', 'inactive')),
      createdAt INTEGER NOT NULL
    )`,
  );

  // Semesters
  await run(
    db,
    `CREATE TABLE IF NOT EXISTS semesters (
      id TEXT PRIMARY KEY,
      code TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL,
      sequence INTEGER NOT NULL,
      academicYearId TEXT,
      status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active', 'inactive')),
      createdAt INTEGER NOT NULL,
      FOREIGN KEY (academicYearId) REFERENCES academicYears(id) ON DELETE SET NULL
    )`,
  );

  // Sections (class groups)
  await run(
    db,
    `CREATE TABLE IF NOT EXISTS sections (
      id TEXT PRIMARY KEY,
      code TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL,
      programId TEXT,
      yearLevel TEXT,
      semesterId TEXT,
      academicYearId TEXT,
      capacity INTEGER,
      status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active', 'inactive')),
      createdAt INTEGER NOT NULL,
      FOREIGN KEY (programId) REFERENCES programs(id) ON DELETE SET NULL,
      FOREIGN KEY (semesterId) REFERENCES semesters(id) ON DELETE SET NULL,
      FOREIGN KEY (academicYearId) REFERENCES academicYears(id) ON DELETE SET NULL
    )`,
  );

  // Users (system login)
  await run(
    db,
    `CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      userId TEXT UNIQUE NOT NULL,
      username TEXT UNIQUE NOT NULL,
      email TEXT UNIQUE NOT NULL,
      password TEXT NOT NULL,
      firstName TEXT NOT NULL,
      lastName TEXT NOT NULL,
      middleName TEXT,
      role TEXT NOT NULL CHECK(role IN ('admin', 'faculty', 'registrar', 'student')),
      status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active', 'inactive')),
      createdAt INTEGER NOT NULL,
      temporaryPassword TEXT,
      firstLoginAt INTEGER,
      lastLoginAt INTEGER
    )`,
  );

  // Students (personal info – no academic fields)
  await run(
    db,
    `CREATE TABLE IF NOT EXISTS students (
      id TEXT PRIMARY KEY,
      studentId TEXT UNIQUE NOT NULL,
      userId TEXT UNIQUE,
      firstName TEXT NOT NULL,
      lastName TEXT NOT NULL,
      middleName TEXT,
      suffix TEXT,
      email TEXT UNIQUE,
      password TEXT NOT NULL,
      gender TEXT CHECK(gender IN ('Male', 'Female', 'Other')),
      dob TEXT,
      civilStatus TEXT,
      nationality TEXT,
      religion TEXT,
      educationLevel TEXT NOT NULL,
      yearLevel TEXT,
      previousSchool TEXT,
      lastGrade TEXT,
      contactNumber TEXT,
      address TEXT,
      city TEXT,
      province TEXT,
      zip TEXT,
      fatherName TEXT,
      fatherOccupation TEXT,
      fatherContact TEXT,
      motherName TEXT,
      motherOccupation TEXT,
      motherContact TEXT,
      guardianName TEXT,
      guardianOccupation TEXT,
      guardianContact TEXT,
      guardianRelation TEXT,
      parentName TEXT,
      parentContact TEXT,
      parentAddress TEXT,
      emergencyName TEXT,
      emergencyContact TEXT,
      emergencyAddress TEXT,
      emergencyRelation TEXT,
      placeOfBirth TEXT,
      barangay TEXT,
      parentRelationship TEXT,
      status TEXT CHECK(status IN ('active', 'inactive', 'graduated', 'transferred', 'pending', 'approved', 'rejected')),
      submittedAt INTEGER,
      reviewedAt INTEGER,
      reviewNote TEXT,
      firstLoginAt INTEGER,
      lastLoginAt INTEGER,
      FOREIGN KEY (userId) REFERENCES users(id) ON DELETE SET NULL
    )`,
  );
  const studentColumns = await all(db, "PRAGMA table_info(students)");
  if (!studentColumns.some((column) => column.name === "region")) {
    await run(db, "ALTER TABLE students ADD COLUMN region TEXT");
  }
  await ensureStudentYearLevelSchema(db);
  await run(
    db,
    `CREATE TABLE IF NOT EXISTS studentRegistrationApplications (
      studentId TEXT PRIMARY KEY,
      programId TEXT NOT NULL,
      yearLevel TEXT NOT NULL,
      semesterId TEXT NOT NULL,
      academicYearId TEXT NOT NULL,
      submittedAt INTEGER NOT NULL,
      FOREIGN KEY (studentId) REFERENCES students(id) ON DELETE CASCADE,
      FOREIGN KEY (programId) REFERENCES programs(id),
      FOREIGN KEY (semesterId) REFERENCES semesters(id),
      FOREIGN KEY (academicYearId) REFERENCES academicYears(id)
    )`,
  );
  await addColumnIfMissing(db, "studentRegistrationApplications", "eligibilityStatus", "TEXT");
  await addColumnIfMissing(db, "studentRegistrationApplications", "eligibilityReason", "TEXT");
  await addColumnIfMissing(db, "studentRegistrationApplications", "decidedAt", "INTEGER");
  await addColumnIfMissing(db, "studentRegistrationApplications", "decidedBy", "TEXT");

  // Faculty (teaching staff)
  await run(
    db,
    `CREATE TABLE IF NOT EXISTS faculty (
      id TEXT PRIMARY KEY,
      userId TEXT UNIQUE NOT NULL,
      employeeId TEXT UNIQUE,
      firstName TEXT NOT NULL,
      lastName TEXT NOT NULL,
      middleName TEXT,
      email TEXT UNIQUE NOT NULL,
      department TEXT,
      designation TEXT,
      status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active', 'inactive')),
      createdAt INTEGER NOT NULL,
      FOREIGN KEY (userId) REFERENCES users(id) ON DELETE CASCADE
    )`,
  );

  // Subjects (global list)
  await run(
    db,
    `CREATE TABLE IF NOT EXISTS subjects (
      id TEXT PRIMARY KEY,
      code TEXT UNIQUE NOT NULL,
      title TEXT NOT NULL,
      units INTEGER NOT NULL,
      description TEXT
    )`,
  );

  // Curriculum (maps subjects to programs, year, semester)
  await run(
    db,
    `CREATE TABLE IF NOT EXISTS curriculum (
      id TEXT PRIMARY KEY,
      programId TEXT NOT NULL,
      yearLevel TEXT NOT NULL,
      semester TEXT NOT NULL,  -- e.g., '1st Semester', '2nd Semester', 'Summer'
      subjectId TEXT NOT NULL,
      classification TEXT,
      FOREIGN KEY (programId) REFERENCES programs(id) ON DELETE CASCADE,
      FOREIGN KEY (subjectId) REFERENCES subjects(id) ON DELETE CASCADE,
      UNIQUE(programId, yearLevel, semester, subjectId)
    )`,
  );
  await addColumnIfMissing(db, "curriculum", "classification", "TEXT");
  await run(
    db,
    `DELETE FROM curriculum
     WHERE yearLevel = '4th Year'
       AND programId IN (SELECT id FROM programs WHERE LOWER(name) LIKE '%diploma%')`,
  );

  // Subject Offerings (specific instance per academic year, semester, section)
  await run(
    db,
    `CREATE TABLE IF NOT EXISTS subjectOfferings (
      id TEXT PRIMARY KEY,
      subjectId TEXT NOT NULL,
      academicYearId TEXT NOT NULL,
      semesterId TEXT NOT NULL,
      sectionId TEXT NOT NULL,
      facultyId TEXT,
      schedule TEXT,
      room TEXT,
      capacity INTEGER,
      status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active', 'inactive', 'closed')),
      createdAt INTEGER NOT NULL,
      FOREIGN KEY (subjectId) REFERENCES subjects(id) ON DELETE CASCADE,
      FOREIGN KEY (academicYearId) REFERENCES academicYears(id) ON DELETE CASCADE,
      FOREIGN KEY (semesterId) REFERENCES semesters(id) ON DELETE CASCADE,
      FOREIGN KEY (sectionId) REFERENCES sections(id) ON DELETE CASCADE,
      FOREIGN KEY (facultyId) REFERENCES faculty(id) ON DELETE SET NULL,
      UNIQUE(subjectId, academicYearId, semesterId, sectionId)
    )`,
  );

  // Enrollments (student enrollment in a specific offering)
  await run(
    db,
    `CREATE TABLE IF NOT EXISTS enrollments (
      id TEXT PRIMARY KEY,
      studentId TEXT NOT NULL,
      subjectOfferingId TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'enrolled' CHECK(status IN ('enrolled', 'dropped', 'completed')),
      enrolledAt INTEGER NOT NULL,
      classification TEXT,
      FOREIGN KEY (studentId) REFERENCES students(id) ON DELETE CASCADE,
      FOREIGN KEY (subjectOfferingId) REFERENCES subjectOfferings(id) ON DELETE CASCADE,
      UNIQUE(studentId, subjectOfferingId)
    )`,
  );
  await addColumnIfMissing(db, "enrollments", "classification", "TEXT");

  // Grades
  await run(
    db,
    `CREATE TABLE IF NOT EXISTS grades (
      id TEXT PRIMARY KEY,
      studentId TEXT NOT NULL,
      subjectOfferingId TEXT NOT NULL,
      grade REAL,
      remarks TEXT,
      period TEXT CHECK(period IN ('prelim', 'midterm', 'final', 'overall')),
      type TEXT CHECK(type IN ('activity', 'quiz', 'exam', 'overall')),
      component TEXT,
      maxPoints REAL NOT NULL DEFAULT 100,
      status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft', 'submitted', 'finalized')),
      submittedAt INTEGER NOT NULL,
      syntheticMarker TEXT,
      FOREIGN KEY (studentId) REFERENCES students(id) ON DELETE CASCADE,
      FOREIGN KEY (subjectOfferingId) REFERENCES subjectOfferings(id) ON DELETE CASCADE
    )`,
  );
  await ensureGradeComponentSchema(db);
  await addColumnIfMissing(db, "grades", "syntheticMarker", "TEXT");

  // Attendance
  await run(
    db,
    `CREATE TABLE IF NOT EXISTS attendance (
      id TEXT PRIMARY KEY,
      studentId TEXT NOT NULL,
      subjectOfferingId TEXT NOT NULL,
      date TEXT NOT NULL,          -- ISO date string
      time TEXT,
      status TEXT NOT NULL CHECK(status IN ('present', 'absent', 'late', 'excused')),
      updatedAt INTEGER NOT NULL,
      FOREIGN KEY (studentId) REFERENCES students(id) ON DELETE CASCADE,
      FOREIGN KEY (subjectOfferingId) REFERENCES subjectOfferings(id) ON DELETE CASCADE,
      UNIQUE(studentId, subjectOfferingId, date)
    )`,
  );

  // Academic Records (summary/transcript)
  await run(
    db,
    `CREATE TABLE IF NOT EXISTS academicRecords (
      id TEXT PRIMARY KEY,
      studentId TEXT NOT NULL,
      subjectOfferingId TEXT,
      academicYearId TEXT,
      semesterId TEXT,
      recordType TEXT NOT NULL DEFAULT 'summary' CHECK(recordType IN ('summary', 'transcript', 'certificate')),
      summary TEXT,
      createdAt INTEGER NOT NULL,
      FOREIGN KEY (studentId) REFERENCES students(id) ON DELETE CASCADE,
      FOREIGN KEY (subjectOfferingId) REFERENCES subjectOfferings(id) ON DELETE SET NULL,
      FOREIGN KEY (academicYearId) REFERENCES academicYears(id) ON DELETE SET NULL,
      FOREIGN KEY (semesterId) REFERENCES semesters(id) ON DELETE SET NULL
    )`,
  );

  // Notifications
  await run(
    db,
    `CREATE TABLE IF NOT EXISTS notifications (
      id TEXT PRIMARY KEY,
      userId TEXT NOT NULL,
      type TEXT NOT NULL,
      title TEXT NOT NULL,
      message TEXT NOT NULL,
      read INTEGER NOT NULL DEFAULT 0 CHECK(read IN (0,1)),
      createdAt INTEGER NOT NULL,
      relatedId TEXT,
      FOREIGN KEY (userId) REFERENCES users(id) ON DELETE CASCADE
    )`,
  );

  // Announcements
  await run(
    db,
    `CREATE TABLE IF NOT EXISTS announcements (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      body TEXT NOT NULL,
      category TEXT CHECK(category IN ('general', 'academic', 'event', 'urgent')),
      audience TEXT CHECK(audience IN ('all', 'student', 'faculty')),
      subjectId TEXT,
      pinned INTEGER DEFAULT 0 CHECK(pinned IN (0,1)),
      authorName TEXT,
      authorRole TEXT,
      createdAt INTEGER NOT NULL,
      datePosted TEXT
    )`,
  );
  await addColumnIfMissing(db, "announcements", "status", "TEXT DEFAULT 'published'");
  await addColumnIfMissing(db, "announcements", "publishAt", "INTEGER");
  await addColumnIfMissing(db, "announcements", "archivedAt", "INTEGER");

  // Activity Logs
  await run(
    db,
    `CREATE TABLE IF NOT EXISTS activityLogs (
      id TEXT PRIMARY KEY,
      actorId TEXT NOT NULL,
      actorName TEXT NOT NULL,
      action TEXT NOT NULL,
      details TEXT NOT NULL,
      role TEXT NOT NULL,
      createdAt INTEGER NOT NULL,
      FOREIGN KEY (actorId) REFERENCES users(id) ON DELETE CASCADE
    )`,
  );

  // Settings
  await run(
    db,
    `CREATE TABLE IF NOT EXISTS settings (
      id TEXT PRIMARY KEY,
      key TEXT UNIQUE NOT NULL,
      value TEXT NOT NULL,
      type TEXT NOT NULL DEFAULT 'string',
      updatedAt INTEGER NOT NULL
    )`,
  );

  // Student Request Forms
  await run(
    db,
    `CREATE TABLE IF NOT EXISTS studentRequestTypes (
      id TEXT PRIMARY KEY,
      code TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL,
      description TEXT,
      status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active', 'inactive')),
      createdAt INTEGER NOT NULL
    )`,
  );
  await run(
    db,
    `CREATE TABLE IF NOT EXISTS studentRequests (
      id TEXT PRIMARY KEY,
      studentId TEXT NOT NULL,
      requestTypeId TEXT NOT NULL,
      details TEXT,
      purpose TEXT,
      referenceNumber TEXT,
      subject TEXT,
      academicYear TEXT,
      status TEXT NOT NULL DEFAULT 'pending'
        CHECK(status IN ('pending', 'under_review', 'approved', 'rejected', 'completed')),
      remarks TEXT,
      submittedAt INTEGER NOT NULL,
      updatedAt INTEGER NOT NULL,
      reviewedAt INTEGER,
      reviewedBy TEXT,
      FOREIGN KEY (studentId) REFERENCES students(id) ON DELETE CASCADE,
      FOREIGN KEY (requestTypeId) REFERENCES studentRequestTypes(id) ON DELETE RESTRICT,
      FOREIGN KEY (reviewedBy) REFERENCES users(id) ON DELETE SET NULL
    )`,
  );
  await ensureStudentRequestSchema(db);
  await run(
    db,
    `CREATE TABLE IF NOT EXISTS studentRequestHistory (
      id TEXT PRIMARY KEY,
      requestId TEXT NOT NULL,
      status TEXT NOT NULL,
      remarks TEXT,
      changedBy TEXT,
      changedAt INTEGER NOT NULL,
      FOREIGN KEY (requestId) REFERENCES studentRequests(id) ON DELETE CASCADE,
      FOREIGN KEY (changedBy) REFERENCES users(id) ON DELETE SET NULL
    )`,
  );
  const requestTypes = [
    ["CERT-ENROL", "Certificate of Enrollment", "Request an enrollment certificate"],
    [
      "GOOD-MORAL",
      "Good Moral Character Certificate",
      "Request a good moral character certificate",
    ],
    [
      "COR-COPY",
      "Certificate of Registration Copy",
      "Request a copy of the registration certificate",
    ],
    [
      "INFO-CORRECT",
      "Student Information Correction",
      "Request correction of student profile information",
    ],
  ];
  for (const [code, name, description] of requestTypes) {
    await run(
      db,
      `INSERT INTO studentRequestTypes (id, code, name, description, status, createdAt)
       SELECT ?, ?, ?, ?, 'active', ?
       WHERE NOT EXISTS (SELECT 1 FROM studentRequestTypes WHERE code = ?)`,
      [crypto.randomUUID(), code, name, description, Date.now(), code],
    );
  }

  await ensureFacultyEvaluationSchema(db);

  // ------------------------------------------------------------------
  // 2. CREATE INDEXES
  // ------------------------------------------------------------------
  await createFkIndexes(db);
  // ------------------------------------------------------------------
  // 3. RECONCILE INVALID APPROVED-EMPTY STUDENT RECORDS
  // ------------------------------------------------------------------
  const invalidApprovedStudents = await all(
    db,
    `SELECT s.id, s.studentId, s.status
     FROM students s
     LEFT JOIN enrollments e ON e.studentId = s.id
     WHERE s.status = 'approved'
     GROUP BY s.id, s.studentId, s.status
     HAVING COUNT(e.id) = 0`,
  );
  for (const student of invalidApprovedStudents) {
    await run(
      db,
      "UPDATE students SET status = 'pending', reviewedAt = NULL, reviewNote = ? WHERE id = ?",
      ["Created by admin; registration requires completion before approval.", student.id],
    );
  }

  // ------------------------------------------------------------------
  // 4. GENERATE MISSING SUBJECT OFFERINGS FROM CURRICULUM
  // ------------------------------------------------------------------
  const activePrograms = await all(db, "SELECT * FROM programs WHERE status = 'active'");
  const activeAcademicYears = await all(
    db,
    "SELECT * FROM academicYears WHERE status = 'active' ORDER BY code DESC",
  );
  for (const program of activePrograms) {
    for (const academicYear of activeAcademicYears) {
      const semesters = await all(
        db,
        "SELECT * FROM semesters WHERE academicYearId = ? AND status = 'active' ORDER BY sequence",
        [academicYear.id],
      );
      for (const semester of semesters) {
        const yearLevels = await all(
          db,
          "SELECT DISTINCT yearLevel FROM curriculum WHERE programId = ? AND semester = ? ORDER BY yearLevel",
          [program.id, semester.code],
        );
        for (const yearLevelRow of yearLevels) {
          let section = await get(
            db,
            "SELECT id FROM sections WHERE programId = ? AND yearLevel = ? AND semesterId = ? AND academicYearId = ?",
            [program.id, yearLevelRow.yearLevel, semester.id, academicYear.id],
          );
          if (!section) {
            const programHash = crypto
              .createHash("md5")
              .update(String(program.id || program.name || "program"))
              .digest("hex")
              .slice(0, 6)
              .toUpperCase();
            const yearToken =
              String(yearLevelRow.yearLevel || "1st Year")
                .replace(/\D/g, "")
                .slice(0, 2) || "1";
            const semesterToken = String(semester.sequence || "1").padStart(2, "0");
            const academicToken =
              String(academicYear.code || "2025-2026")
                .replace(/[^0-9]/g, "")
                .slice(-2) || "26";
            const sectionCode = `SEC-${programHash}-${yearToken}-${semesterToken}-${academicToken}`;
            const sectionId = crypto.randomUUID();
            await run(
              db,
              `INSERT INTO sections (id, code, name, programId, yearLevel, semesterId, academicYearId, status, createdAt)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
              [
                sectionId,
                sectionCode,
                `${yearLevelRow.yearLevel} ${semester.name}`,
                program.id,
                yearLevelRow.yearLevel,
                semester.id,
                academicYear.id,
                "active",
                Date.now(),
              ],
            );
            section = { id: sectionId };
          }

          const curriculumItems = await all(
            db,
            "SELECT subjectId FROM curriculum WHERE programId = ? AND yearLevel = ? AND semester = ?",
            [program.id, yearLevelRow.yearLevel, semester.code],
          );
          for (const item of curriculumItems) {
            const existingOffering = await get(
              db,
              "SELECT id FROM subjectOfferings WHERE subjectId = ? AND academicYearId = ? AND semesterId = ? AND sectionId = ?",
              [item.subjectId, academicYear.id, semester.id, section.id],
            );
            if (!existingOffering) {
              await run(
                db,
                `INSERT INTO subjectOfferings (id, subjectId, academicYearId, semesterId, sectionId, schedule, room, status, createdAt)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                [
                  crypto.randomUUID(),
                  item.subjectId,
                  academicYear.id,
                  semester.id,
                  section.id,
                  "TBA",
                  "TBA",
                  "active",
                  Date.now(),
                ],
              );
            }
          }
        }
      }
    }
  }

  // ------------------------------------------------------------------
  // 5. SEED INITIAL DATA (if empty)
  // ------------------------------------------------------------------

  // ---- Academic Years ----
  const existingAY = await get(db, "SELECT id FROM academicYears LIMIT 1");
  if (!existingAY) {
    const years = [
      {
        code: "2024-2025",
        name: "Academic Year 2024-2025",
        start: "2024-06-01",
        end: "2025-03-31",
      },
      {
        code: "2025-2026",
        name: "Academic Year 2025-2026",
        start: "2025-06-01",
        end: "2026-03-31",
      },
    ];
    const now = Date.now();
    for (const y of years) {
      await run(
        db,
        `INSERT INTO academicYears (id, code, name, startDate, endDate, status, createdAt)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [crypto.randomUUID(), y.code, y.name, y.start, y.end, "active", now],
      );
    }

    // ---- Semesters (linked to first academic year) ----
    const firstAY = await get(db, "SELECT id FROM academicYears ORDER BY code LIMIT 1");
    if (firstAY) {
      const semesters = [
        { code: "1st Semester", name: "First Semester", seq: 1 },
        { code: "2nd Semester", name: "Second Semester", seq: 2 },
      ];
      for (const s of semesters) {
        await run(
          db,
          `INSERT INTO semesters (id, code, name, sequence, academicYearId, status, createdAt)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
          [crypto.randomUUID(), s.code, s.name, s.seq, firstAY.id, "active", now],
        );
      }
    }
  }

  // Keep the semester catalog available for every academic year, including databases created before this schema was normalized.
  const academicYears = await all(
    db,
    "SELECT id, code FROM academicYears WHERE status = 'active'",
  );
  const semesterTemplates = [
    { code: "1st Semester", name: "First Semester", sequence: 1 },
    { code: "2nd Semester", name: "Second Semester", sequence: 2 },
  ];
  for (const academicYear of academicYears) {
    for (const semester of semesterTemplates) {
      const existingSemester = await get(
        db,
        "SELECT id FROM semesters WHERE academicYearId = ? AND name = ? AND sequence = ?",
        [academicYear.id, semester.name, semester.sequence],
      );
      if (!existingSemester) {
        await run(
          db,
          `INSERT INTO semesters (id, code, name, sequence, academicYearId, status, createdAt)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
          [
            crypto.randomUUID(),
            `${semester.code} (${academicYear.code})`,
            semester.name,
            semester.sequence,
            academicYear.id,
            "active",
            Date.now(),
          ],
        );
      }
    }
  }

  // ---- Programs and Curriculum ----
  const existingProg = await get(db, "SELECT id FROM programs LIMIT 1");
  if (!existingProg) {
    const programNames = [
      "Diploma in Hospitality Services and Technology",
      "Diploma in Tourism and Travel Services",
      "Diploma in Multimedia Arts and Design",
      "Diploma in Industrial Education (Major in Hotel and Restaurant Services)",
      "Diploma in Industrial Education (Major in Multimedia Arts and Design)",
    ];
    const now = Date.now();
    const progIds = {};
    for (const name of programNames) {
      const id = crypto.randomUUID();
      progIds[name] = id;
      await run(
        db,
        `INSERT INTO programs (id, name, description, durationYears, status, createdAt) VALUES (?, ?, ?, ?, ?, ?)`,
        [id, name, "", /\bdiploma\b/i.test(name) ? 3 : null, "active", now],
      );
    }

    // ---- Full Curriculum Data (copied verbatim from your original file) ----
    const curriculumItems = [
      [
        "Diploma in Hospitality Services and Technology",
        "1st Year",
        "1st Semester",
        "COM 101",
        "Purposive Communication",
        3,
      ],
      [
        "Diploma in Hospitality Services and Technology",
        "1st Year",
        "1st Semester",
        "MATH 101",
        "Mathematics in the Modern World",
        3,
      ],
      [
        "Diploma in Hospitality Services and Technology",
        "1st Year",
        "1st Semester",
        "HOS 101",
        "Introduction to Hospitality Industry",
        3,
      ],
      [
        "Diploma in Hospitality Services and Technology",
        "1st Year",
        "1st Semester",
        "HOS 102",
        "Fundamentals of Food Service Operations",
        3,
      ],
      [
        "Diploma in Hospitality Services and Technology",
        "1st Year",
        "1st Semester",
        "HOS 103",
        "Basic Housekeeping Procedures",
        3,
      ],
      [
        "Diploma in Hospitality Services and Technology",
        "1st Year",
        "1st Semester",
        "CS 101",
        "Computer Fundamentals",
        3,
      ],
      [
        "Diploma in Hospitality Services and Technology",
        "1st Year",
        "1st Semester",
        "PE 101",
        "Physical Fitness 1",
        2,
      ],
      [
        "Diploma in Hospitality Services and Technology",
        "1st Year",
        "1st Semester",
        "NSTP 101",
        "National Service Training Program 1",
        3,
      ],
      [
        "Diploma in Hospitality Services and Technology",
        "1st Year",
        "2nd Semester",
        "PSY 101",
        "Understanding the Self",
        3,
      ],
      [
        "Diploma in Hospitality Services and Technology",
        "1st Year",
        "2nd Semester",
        "HIST 101",
        "Readings in Philippine History",
        3,
      ],
      [
        "Diploma in Hospitality Services and Technology",
        "1st Year",
        "2nd Semester",
        "HOS 104",
        "Front Office Operations",
        3,
      ],
      [
        "Diploma in Hospitality Services and Technology",
        "1st Year",
        "2nd Semester",
        "HOS 105",
        "Food and Beverage Service",
        3,
      ],
      [
        "Diploma in Hospitality Services and Technology",
        "1st Year",
        "2nd Semester",
        "HOS 106",
        "Basic Culinary Arts",
        3,
      ],
      [
        "Diploma in Hospitality Services and Technology",
        "1st Year",
        "2nd Semester",
        "HOS 107",
        "Hospitality Computer Applications",
        3,
      ],
      [
        "Diploma in Hospitality Services and Technology",
        "1st Year",
        "2nd Semester",
        "PE 102",
        "Physical Fitness 2",
        2,
      ],
      [
        "Diploma in Hospitality Services and Technology",
        "1st Year",
        "2nd Semester",
        "NSTP 102",
        "National Service Training Program 2",
        3,
      ],
      [
        "Diploma in Hospitality Services and Technology",
        "2nd Year",
        "1st Semester",
        "HOS 201",
        "Kitchen Operations",
        3,
      ],
      [
        "Diploma in Hospitality Services and Technology",
        "2nd Year",
        "1st Semester",
        "HOS 202",
        "Housekeeping Management",
        3,
      ],
      [
        "Diploma in Hospitality Services and Technology",
        "2nd Year",
        "1st Semester",
        "HOS 203",
        "Food Safety and Sanitation",
        3,
      ],
      [
        "Diploma in Hospitality Services and Technology",
        "2nd Year",
        "1st Semester",
        "HOS 204",
        "Event Planning Fundamentals",
        3,
      ],
      [
        "Diploma in Hospitality Services and Technology",
        "2nd Year",
        "1st Semester",
        "HOS 205",
        "Customer Service Excellence",
        3,
      ],
      [
        "Diploma in Hospitality Services and Technology",
        "2nd Year",
        "1st Semester",
        "ACC 101",
        "Hospitality Accounting",
        3,
      ],
      [
        "Diploma in Hospitality Services and Technology",
        "2nd Year",
        "1st Semester",
        "LANG 101",
        "Foreign Language for Hospitality I",
        3,
      ],
      [
        "Diploma in Hospitality Services and Technology",
        "2nd Year",
        "2nd Semester",
        "HOS 206",
        "Restaurant Operations",
        3,
      ],
      [
        "Diploma in Hospitality Services and Technology",
        "2nd Year",
        "2nd Semester",
        "HOS 207",
        "Hotel Operations Management",
        3,
      ],
      [
        "Diploma in Hospitality Services and Technology",
        "2nd Year",
        "2nd Semester",
        "HOS 208",
        "Bartending and Beverage Management",
        3,
      ],
      [
        "Diploma in Hospitality Services and Technology",
        "2nd Year",
        "2nd Semester",
        "HOS 209",
        "Tourism Geography",
        3,
      ],
      [
        "Diploma in Hospitality Services and Technology",
        "2nd Year",
        "2nd Semester",
        "MKT 101",
        "Hospitality Marketing",
        3,
      ],
      [
        "Diploma in Hospitality Services and Technology",
        "2nd Year",
        "2nd Semester",
        "LANG 102",
        "Foreign Language for Hospitality II",
        3,
      ],
      [
        "Diploma in Hospitality Services and Technology",
        "2nd Year",
        "2nd Semester",
        "ENT 101",
        "Entrepreneurship",
        3,
      ],
      [
        "Diploma in Hospitality Services and Technology",
        "3rd Year",
        "1st Semester",
        "HOS 301",
        "Hospitality Human Resource Management",
        3,
      ],
      [
        "Diploma in Hospitality Services and Technology",
        "3rd Year",
        "1st Semester",
        "HOS 302",
        "Banquet and Catering Management",
        3,
      ],
      [
        "Diploma in Hospitality Services and Technology",
        "3rd Year",
        "1st Semester",
        "MKT 301",
        "Hospitality Sales and Marketing",
        3,
      ],
      [
        "Diploma in Hospitality Services and Technology",
        "3rd Year",
        "1st Semester",
        "HOS 303",
        "Property Management Systems",
        3,
      ],
      [
        "Diploma in Hospitality Services and Technology",
        "3rd Year",
        "1st Semester",
        "HOS 304",
        "Sustainable Hospitality",
        3,
      ],
      [
        "Diploma in Hospitality Services and Technology",
        "3rd Year",
        "1st Semester",
        "RES 101",
        "Research Methods",
        3,
      ],
      [
        "Diploma in Hospitality Services and Technology",
        "3rd Year",
        "2nd Semester",
        "FIN 101",
        "Hospitality Financial Management",
        3,
      ],
      [
        "Diploma in Hospitality Services and Technology",
        "3rd Year",
        "2nd Semester",
        "HOS 305",
        "Resort Operations",
        3,
      ],
      [
        "Diploma in Hospitality Services and Technology",
        "3rd Year",
        "2nd Semester",
        "HOS 306",
        "Hospitality Laws and Ethics",
        3,
      ],
      [
        "Diploma in Hospitality Services and Technology",
        "3rd Year",
        "2nd Semester",
        "HOS 307",
        "Leadership and Supervision",
        3,
      ],
      [
        "Diploma in Hospitality Services and Technology",
        "3rd Year",
        "2nd Semester",
        "HOS 308",
        "Events Management",
        3,
      ],
      [
        "Diploma in Hospitality Services and Technology",
        "3rd Year",
        "2nd Semester",
        "FEAS 101",
        "Feasibility Study",
        3,
      ],
      [
        "Diploma in Hospitality Services and Technology",
        "4th Year",
        "1st Semester",
        "HOS 401",
        "Strategic Hospitality Management",
        3,
      ],
      [
        "Diploma in Hospitality Services and Technology",
        "4th Year",
        "1st Semester",
        "HOS 402",
        "Hospitality Innovation and Technology",
        3,
      ],
      [
        "Diploma in Hospitality Services and Technology",
        "4th Year",
        "1st Semester",
        "HOS 403",
        "Quality Assurance in Hospitality",
        3,
      ],
      [
        "Diploma in Hospitality Services and Technology",
        "4th Year",
        "1st Semester",
        "OJT 401",
        "Internship/OJT (300-600 Hours)",
        6,
      ],
      [
        "Diploma in Hospitality Services and Technology",
        "4th Year",
        "2nd Semester",
        "CAP 401",
        "Capstone Project",
        3,
      ],
      [
        "Diploma in Hospitality Services and Technology",
        "4th Year",
        "2nd Semester",
        "OJT 402",
        "Internship II",
        3,
      ],
      [
        "Diploma in Hospitality Services and Technology",
        "4th Year",
        "2nd Semester",
        "SEMINAR 401",
        "Seminar in Hospitality Trends",
        2,
      ],
      [
        "Diploma in Hospitality Services and Technology",
        "4th Year",
        "2nd Semester",
        "CAREER 101",
        "Career Development",
        2,
      ],
      [
        "Diploma in Tourism and Travel Services",
        "1st Year",
        "1st Semester",
        "COM 101",
        "Purposive Communication",
        3,
      ],
      [
        "Diploma in Tourism and Travel Services",
        "1st Year",
        "1st Semester",
        "MATH 101",
        "Mathematics in the Modern World",
        3,
      ],
      [
        "Diploma in Tourism and Travel Services",
        "1st Year",
        "1st Semester",
        "TOUR 101",
        "Introduction to Tourism",
        3,
      ],
      [
        "Diploma in Tourism and Travel Services",
        "1st Year",
        "1st Semester",
        "TOUR 102",
        "Tourism Geography",
        3,
      ],
      [
        "Diploma in Tourism and Travel Services",
        "1st Year",
        "1st Semester",
        "CS 101",
        "Computer Applications",
        3,
      ],
      [
        "Diploma in Tourism and Travel Services",
        "1st Year",
        "1st Semester",
        "PE 101",
        "Physical Fitness 1",
        2,
      ],
      [
        "Diploma in Tourism and Travel Services",
        "1st Year",
        "1st Semester",
        "NSTP 101",
        "National Service Training Program 1",
        3,
      ],
      [
        "Diploma in Tourism and Travel Services",
        "1st Year",
        "2nd Semester",
        "PSY 101",
        "Understanding the Self",
        3,
      ],
      [
        "Diploma in Tourism and Travel Services",
        "1st Year",
        "2nd Semester",
        "HIST 101",
        "Philippine History",
        3,
      ],
      [
        "Diploma in Tourism and Travel Services",
        "1st Year",
        "2nd Semester",
        "TOUR 103",
        "Tourism Principles",
        3,
      ],
      [
        "Diploma in Tourism and Travel Services",
        "1st Year",
        "2nd Semester",
        "TOUR 104",
        "Customer Relations",
        3,
      ],
      [
        "Diploma in Tourism and Travel Services",
        "1st Year",
        "2nd Semester",
        "TOUR 105",
        "Tour Guiding Fundamentals",
        3,
      ],
      [
        "Diploma in Tourism and Travel Services",
        "1st Year",
        "2nd Semester",
        "PE 102",
        "Physical Fitness 2",
        2,
      ],
      [
        "Diploma in Tourism and Travel Services",
        "1st Year",
        "2nd Semester",
        "NSTP 102",
        "National Service Training Program 2",
        3,
      ],
      [
        "Diploma in Tourism and Travel Services",
        "2nd Year",
        "1st Semester",
        "TOUR 201",
        "Airline Ticketing and Reservation Systems",
        3,
      ],
      [
        "Diploma in Tourism and Travel Services",
        "2nd Year",
        "1st Semester",
        "TOUR 202",
        "Travel Agency Operations",
        3,
      ],
      [
        "Diploma in Tourism and Travel Services",
        "2nd Year",
        "1st Semester",
        "TOUR 203",
        "Tour Packaging",
        3,
      ],
      [
        "Diploma in Tourism and Travel Services",
        "2nd Year",
        "1st Semester",
        "TOUR 204",
        "Tourism Marketing",
        3,
      ],
      [
        "Diploma in Tourism and Travel Services",
        "2nd Year",
        "1st Semester",
        "ECON 101",
        "Tourism Economics",
        3,
      ],
      [
        "Diploma in Tourism and Travel Services",
        "2nd Year",
        "1st Semester",
        "LANG 101",
        "Foreign Language I",
        3,
      ],
      [
        "Diploma in Tourism and Travel Services",
        "2nd Year",
        "2nd Semester",
        "TOUR 205",
        "Airport and Airline Operations",
        3,
      ],
      [
        "Diploma in Tourism and Travel Services",
        "2nd Year",
        "2nd Semester",
        "TOUR 206",
        "Sustainable Tourism",
        3,
      ],
      [
        "Diploma in Tourism and Travel Services",
        "2nd Year",
        "2nd Semester",
        "TOUR 207",
        "Tour Guiding Techniques",
        3,
      ],
      [
        "Diploma in Tourism and Travel Services",
        "2nd Year",
        "2nd Semester",
        "TOUR 208",
        "Event Tourism",
        3,
      ],
      [
        "Diploma in Tourism and Travel Services",
        "2nd Year",
        "2nd Semester",
        "ENT 101",
        "Entrepreneurship",
        3,
      ],
      [
        "Diploma in Tourism and Travel Services",
        "2nd Year",
        "2nd Semester",
        "LANG 102",
        "Foreign Language II",
        3,
      ],
      [
        "Diploma in Tourism and Travel Services",
        "3rd Year",
        "1st Semester",
        "TOUR 301",
        "International Tourism",
        3,
      ],
      [
        "Diploma in Tourism and Travel Services",
        "3rd Year",
        "1st Semester",
        "TOUR 302",
        "Ecotourism Management",
        3,
      ],
      [
        "Diploma in Tourism and Travel Services",
        "3rd Year",
        "1st Semester",
        "TOUR 303",
        "Cruise Operations",
        3,
      ],
      [
        "Diploma in Tourism and Travel Services",
        "3rd Year",
        "1st Semester",
        "TOUR 304",
        "Hospitality and Tourism Laws",
        3,
      ],
      [
        "Diploma in Tourism and Travel Services",
        "3rd Year",
        "1st Semester",
        "RES 101",
        "Tourism Research",
        3,
      ],
      [
        "Diploma in Tourism and Travel Services",
        "3rd Year",
        "2nd Semester",
        "TOUR 305",
        "Destination Management",
        3,
      ],
      [
        "Diploma in Tourism and Travel Services",
        "3rd Year",
        "2nd Semester",
        "TOUR 306",
        "MICE (Meetings, Incentives, Conferences and Exhibitions)",
        3,
      ],
      [
        "Diploma in Tourism and Travel Services",
        "3rd Year",
        "2nd Semester",
        "TOUR 307",
        "Tourism Planning",
        3,
      ],
      [
        "Diploma in Tourism and Travel Services",
        "3rd Year",
        "2nd Semester",
        "STAT 101",
        "Tourism Statistics",
        3,
      ],
      [
        "Diploma in Tourism and Travel Services",
        "3rd Year",
        "2nd Semester",
        "FEAS 101",
        "Feasibility Study",
        3,
      ],
      [
        "Diploma in Tourism and Travel Services",
        "4th Year",
        "1st Semester",
        "TOUR 401",
        "Tourism Management Strategies",
        3,
      ],
      [
        "Diploma in Tourism and Travel Services",
        "4th Year",
        "1st Semester",
        "QM 101",
        "Quality Management",
        3,
      ],
      [
        "Diploma in Tourism and Travel Services",
        "4th Year",
        "1st Semester",
        "OJT 401",
        "Internship/OJT",
        6,
      ],
      [
        "Diploma in Tourism and Travel Services",
        "4th Year",
        "2nd Semester",
        "CAP 401",
        "Capstone Project",
        3,
      ],
      [
        "Diploma in Tourism and Travel Services",
        "4th Year",
        "2nd Semester",
        "OJT 402",
        "Internship II",
        3,
      ],
      [
        "Diploma in Tourism and Travel Services",
        "4th Year",
        "2nd Semester",
        "SEMINAR 401",
        "Tourism Seminar",
        2,
      ],
      [
        "Diploma in Tourism and Travel Services",
        "4th Year",
        "2nd Semester",
        "CAREER 101",
        "Career Preparation",
        2,
      ],
      [
        "Diploma in Multimedia Arts and Design",
        "1st Year",
        "1st Semester",
        "COM 101",
        "Purposive Communication",
        3,
      ],
      [
        "Diploma in Multimedia Arts and Design",
        "1st Year",
        "1st Semester",
        "MDA 101",
        "Introduction to Multimedia Arts",
        3,
      ],
      [
        "Diploma in Multimedia Arts and Design",
        "1st Year",
        "1st Semester",
        "DRAW 101",
        "Drawing Fundamentals",
        3,
      ],
      [
        "Diploma in Multimedia Arts and Design",
        "1st Year",
        "1st Semester",
        "DES 101",
        "Design Principles",
        3,
      ],
      [
        "Diploma in Multimedia Arts and Design",
        "1st Year",
        "1st Semester",
        "CS 101",
        "Computer Fundamentals",
        3,
      ],
      [
        "Diploma in Multimedia Arts and Design",
        "1st Year",
        "1st Semester",
        "MDA 102",
        "Digital Imaging",
        3,
      ],
      [
        "Diploma in Multimedia Arts and Design",
        "1st Year",
        "1st Semester",
        "PE 101",
        "Physical Fitness 1",
        2,
      ],
      [
        "Diploma in Multimedia Arts and Design",
        "1st Year",
        "1st Semester",
        "NSTP 101",
        "National Service Training Program 1",
        3,
      ],
      [
        "Diploma in Multimedia Arts and Design",
        "1st Year",
        "2nd Semester",
        "PSY 101",
        "Understanding the Self",
        3,
      ],
      [
        "Diploma in Multimedia Arts and Design",
        "1st Year",
        "2nd Semester",
        "ART 101",
        "Art Appreciation",
        3,
      ],
      [
        "Diploma in Multimedia Arts and Design",
        "1st Year",
        "2nd Semester",
        "DES 102",
        "Typography",
        3,
      ],
      [
        "Diploma in Multimedia Arts and Design",
        "1st Year",
        "2nd Semester",
        "DES 103",
        "Graphic Design",
        3,
      ],
      [
        "Diploma in Multimedia Arts and Design",
        "1st Year",
        "2nd Semester",
        "DES 104",
        "Color Theory",
        3,
      ],
      [
        "Diploma in Multimedia Arts and Design",
        "1st Year",
        "2nd Semester",
        "PE 102",
        "Physical Fitness 2",
        2,
      ],
      [
        "Diploma in Multimedia Arts and Design",
        "1st Year",
        "2nd Semester",
        "NSTP 102",
        "National Service Training Program 2",
        3,
      ],
      [
        "Diploma in Multimedia Arts and Design",
        "2nd Year",
        "1st Semester",
        "MDA 201",
        "Adobe Photoshop",
        3,
      ],
      [
        "Diploma in Multimedia Arts and Design",
        "2nd Year",
        "1st Semester",
        "MDA 202",
        "Adobe Illustrator",
        3,
      ],
      [
        "Diploma in Multimedia Arts and Design",
        "2nd Year",
        "1st Semester",
        "MDA 203",
        "Photography",
        3,
      ],
      [
        "Diploma in Multimedia Arts and Design",
        "2nd Year",
        "1st Semester",
        "DES 201",
        "Branding and Identity Design",
        3,
      ],
      [
        "Diploma in Multimedia Arts and Design",
        "2nd Year",
        "1st Semester",
        "MDA 204",
        "Digital Illustration",
        3,
      ],
      [
        "Diploma in Multimedia Arts and Design",
        "2nd Year",
        "1st Semester",
        "WEB 101",
        "Web Design Fundamentals",
        3,
      ],
      [
        "Diploma in Multimedia Arts and Design",
        "2nd Year",
        "2nd Semester",
        "MDA 205",
        "Adobe InDesign",
        3,
      ],
      [
        "Diploma in Multimedia Arts and Design",
        "2nd Year",
        "2nd Semester",
        "MDA 206",
        "Motion Graphics",
        3,
      ],
      [
        "Diploma in Multimedia Arts and Design",
        "2nd Year",
        "2nd Semester",
        "MDA 207",
        "Video Editing",
        3,
      ],
      [
        "Diploma in Multimedia Arts and Design",
        "2nd Year",
        "2nd Semester",
        "DES 202",
        "UI/UX Design",
        3,
      ],
      [
        "Diploma in Multimedia Arts and Design",
        "2nd Year",
        "2nd Semester",
        "MDA 208",
        "Audio Production",
        3,
      ],
      [
        "Diploma in Multimedia Arts and Design",
        "2nd Year",
        "2nd Semester",
        "ENT 101",
        "Entrepreneurship",
        3,
      ],
      [
        "Diploma in Multimedia Arts and Design",
        "3rd Year",
        "1st Semester",
        "MDA 301",
        "Animation Principles",
        3,
      ],
      [
        "Diploma in Multimedia Arts and Design",
        "3rd Year",
        "1st Semester",
        "MDA 302",
        "2D Animation",
        3,
      ],
      [
        "Diploma in Multimedia Arts and Design",
        "3rd Year",
        "1st Semester",
        "MDA 303",
        "3D Modeling",
        3,
      ],
      [
        "Diploma in Multimedia Arts and Design",
        "3rd Year",
        "1st Semester",
        "MDA 304",
        "Visual Effects",
        3,
      ],
      [
        "Diploma in Multimedia Arts and Design",
        "3rd Year",
        "1st Semester",
        "MDA 305",
        "Storyboarding",
        3,
      ],
      [
        "Diploma in Multimedia Arts and Design",
        "3rd Year",
        "1st Semester",
        "RES 101",
        "Multimedia Research",
        3,
      ],
      [
        "Diploma in Multimedia Arts and Design",
        "3rd Year",
        "2nd Semester",
        "MDA 306",
        "3D Animation",
        3,
      ],
      [
        "Diploma in Multimedia Arts and Design",
        "3rd Year",
        "2nd Semester",
        "MDA 307",
        "Game Art Fundamentals",
        3,
      ],
      [
        "Diploma in Multimedia Arts and Design",
        "3rd Year",
        "2nd Semester",
        "WEB 201",
        "Web Development",
        3,
      ],
      [
        "Diploma in Multimedia Arts and Design",
        "3rd Year",
        "2nd Semester",
        "PORT 101",
        "Portfolio Development",
        3,
      ],
      [
        "Diploma in Multimedia Arts and Design",
        "3rd Year",
        "2nd Semester",
        "CAP 301",
        "Capstone Proposal",
        3,
      ],
      [
        "Diploma in Multimedia Arts and Design",
        "4th Year",
        "1st Semester",
        "MDA 401",
        "Advanced Multimedia Production",
        3,
      ],
      [
        "Diploma in Multimedia Arts and Design",
        "4th Year",
        "1st Semester",
        "MDA 402",
        "Creative Project Management",
        3,
      ],
      [
        "Diploma in Multimedia Arts and Design",
        "4th Year",
        "1st Semester",
        "OJT 401",
        "Internship/OJT",
        6,
      ],
      [
        "Diploma in Multimedia Arts and Design",
        "4th Year",
        "2nd Semester",
        "CAP 401",
        "Capstone Project",
        3,
      ],
      [
        "Diploma in Multimedia Arts and Design",
        "4th Year",
        "2nd Semester",
        "OJT 402",
        "Internship II",
        3,
      ],
      [
        "Diploma in Multimedia Arts and Design",
        "4th Year",
        "2nd Semester",
        "MDA 403",
        "Portfolio Exhibition",
        2,
      ],
      [
        "Diploma in Multimedia Arts and Design",
        "4th Year",
        "2nd Semester",
        "CAREER 101",
        "Career Development",
        2,
      ],
      [
        "Diploma in Industrial Education (Major in Hotel and Restaurant Services)",
        "1st Year",
        "1st Semester",
        "COM 101",
        "Purposive Communication",
        3,
      ],
      [
        "Diploma in Industrial Education (Major in Hotel and Restaurant Services)",
        "1st Year",
        "1st Semester",
        "MATH 101",
        "Mathematics in the Modern World",
        3,
      ],
      [
        "Diploma in Industrial Education (Major in Hotel and Restaurant Services)",
        "1st Year",
        "1st Semester",
        "IND 101",
        "Introduction to Industrial Education",
        3,
      ],
      [
        "Diploma in Industrial Education (Major in Hotel and Restaurant Services)",
        "1st Year",
        "1st Semester",
        "HOS 106",
        "Basic Cookery",
        3,
      ],
      [
        "Diploma in Industrial Education (Major in Hotel and Restaurant Services)",
        "1st Year",
        "1st Semester",
        "CS 101",
        "Computer Fundamentals",
        3,
      ],
      [
        "Diploma in Industrial Education (Major in Hotel and Restaurant Services)",
        "1st Year",
        "1st Semester",
        "PE 101",
        "Physical Fitness 1",
        2,
      ],
      [
        "Diploma in Industrial Education (Major in Hotel and Restaurant Services)",
        "1st Year",
        "1st Semester",
        "NSTP 101",
        "National Service Training Program 1",
        3,
      ],
      [
        "Diploma in Industrial Education (Major in Hotel and Restaurant Services)",
        "1st Year",
        "2nd Semester",
        "PSY 101",
        "Understanding the Self",
        3,
      ],
      [
        "Diploma in Industrial Education (Major in Hotel and Restaurant Services)",
        "1st Year",
        "2nd Semester",
        "HIST 101",
        "Philippine History",
        3,
      ],
      [
        "Diploma in Industrial Education (Major in Hotel and Restaurant Services)",
        "1st Year",
        "2nd Semester",
        "HOS 107",
        "Food Preparation",
        3,
      ],
      [
        "Diploma in Industrial Education (Major in Hotel and Restaurant Services)",
        "1st Year",
        "2nd Semester",
        "HOS 103",
        "Housekeeping",
        3,
      ],
      [
        "Diploma in Industrial Education (Major in Hotel and Restaurant Services)",
        "1st Year",
        "2nd Semester",
        "HOS 108",
        "Basic Baking",
        3,
      ],
      [
        "Diploma in Industrial Education (Major in Hotel and Restaurant Services)",
        "1st Year",
        "2nd Semester",
        "PE 102",
        "Physical Fitness 2",
        2,
      ],
      [
        "Diploma in Industrial Education (Major in Hotel and Restaurant Services)",
        "1st Year",
        "2nd Semester",
        "NSTP 102",
        "National Service Training Program 2",
        3,
      ],
      [
        "Diploma in Industrial Education (Major in Hotel and Restaurant Services)",
        "2nd Year",
        "1st Semester",
        "HOS 209",
        "Commercial Cooking",
        3,
      ],
      [
        "Diploma in Industrial Education (Major in Hotel and Restaurant Services)",
        "2nd Year",
        "1st Semester",
        "HOS 210",
        "Restaurant Service",
        3,
      ],
      [
        "Diploma in Industrial Education (Major in Hotel and Restaurant Services)",
        "2nd Year",
        "1st Semester",
        "HOS 203",
        "Food Safety and HACCP",
        3,
      ],
      [
        "Diploma in Industrial Education (Major in Hotel and Restaurant Services)",
        "2nd Year",
        "1st Semester",
        "NUTR 101",
        "Nutrition",
        3,
      ],
      [
        "Diploma in Industrial Education (Major in Hotel and Restaurant Services)",
        "2nd Year",
        "1st Semester",
        "MATH 201",
        "Hospitality Mathematics",
        3,
      ],
      [
        "Diploma in Industrial Education (Major in Hotel and Restaurant Services)",
        "2nd Year",
        "1st Semester",
        "ENT 101",
        "Entrepreneurship",
        3,
      ],
      [
        "Diploma in Industrial Education (Major in Hotel and Restaurant Services)",
        "2nd Year",
        "2nd Semester",
        "HOS 211",
        "Front Office Operations",
        3,
      ],
      [
        "Diploma in Industrial Education (Major in Hotel and Restaurant Services)",
        "2nd Year",
        "2nd Semester",
        "HOS 212",
        "Beverage Management",
        3,
      ],
      [
        "Diploma in Industrial Education (Major in Hotel and Restaurant Services)",
        "2nd Year",
        "2nd Semester",
        "HOS 103",
        "Hotel Housekeeping",
        3,
      ],
      [
        "Diploma in Industrial Education (Major in Hotel and Restaurant Services)",
        "2nd Year",
        "2nd Semester",
        "HOS 213",
        "Catering Services",
        3,
      ],
      [
        "Diploma in Industrial Education (Major in Hotel and Restaurant Services)",
        "2nd Year",
        "2nd Semester",
        "MKT 101",
        "Hospitality Marketing",
        3,
      ],
      [
        "Diploma in Industrial Education (Major in Hotel and Restaurant Services)",
        "2nd Year",
        "2nd Semester",
        "EDU 101",
        "Educational Technology",
        3,
      ],
      [
        "Diploma in Industrial Education (Major in Hotel and Restaurant Services)",
        "3rd Year",
        "1st Semester",
        "HOS 214",
        "Hotel Operations",
        3,
      ],
      [
        "Diploma in Industrial Education (Major in Hotel and Restaurant Services)",
        "3rd Year",
        "1st Semester",
        "HOS 215",
        "Restaurant Management",
        3,
      ],
      [
        "Diploma in Industrial Education (Major in Hotel and Restaurant Services)",
        "3rd Year",
        "1st Semester",
        "EDU 201",
        "Teaching Strategies in Technical Education",
        3,
      ],
      [
        "Diploma in Industrial Education (Major in Hotel and Restaurant Services)",
        "3rd Year",
        "1st Semester",
        "EDU 202",
        "Assessment of Learning",
        3,
      ],
      [
        "Diploma in Industrial Education (Major in Hotel and Restaurant Services)",
        "3rd Year",
        "1st Semester",
        "RES 101",
        "Hospitality Research",
        3,
      ],
      [
        "Diploma in Industrial Education (Major in Hotel and Restaurant Services)",
        "3rd Year",
        "2nd Semester",
        "EDU 203",
        "Instructional Materials Development",
        3,
      ],
      [
        "Diploma in Industrial Education (Major in Hotel and Restaurant Services)",
        "3rd Year",
        "2nd Semester",
        "HOS 216",
        "Hospitality Supervision",
        3,
      ],
      [
        "Diploma in Industrial Education (Major in Hotel and Restaurant Services)",
        "3rd Year",
        "2nd Semester",
        "HRM 101",
        "Human Resource Management",
        3,
      ],
      [
        "Diploma in Industrial Education (Major in Hotel and Restaurant Services)",
        "3rd Year",
        "2nd Semester",
        "FEAS 101",
        "Feasibility Study",
        3,
      ],
      [
        "Diploma in Industrial Education (Major in Hotel and Restaurant Services)",
        "3rd Year",
        "2nd Semester",
        "EDU 204",
        "Practice Teaching I",
        3,
      ],
      [
        "Diploma in Industrial Education (Major in Hotel and Restaurant Services)",
        "4th Year",
        "1st Semester",
        "EDU 205",
        "Practice Teaching II",
        3,
      ],
      [
        "Diploma in Industrial Education (Major in Hotel and Restaurant Services)",
        "4th Year",
        "1st Semester",
        "OJT 401",
        "Internship/OJT",
        6,
      ],
      [
        "Diploma in Industrial Education (Major in Hotel and Restaurant Services)",
        "4th Year",
        "1st Semester",
        "HOS 217",
        "Hospitality Leadership",
        3,
      ],
      [
        "Diploma in Industrial Education (Major in Hotel and Restaurant Services)",
        "4th Year",
        "1st Semester",
        "IND 201",
        "School and Industry Partnership",
        3,
      ],
      [
        "Diploma in Industrial Education (Major in Hotel and Restaurant Services)",
        "4th Year",
        "2nd Semester",
        "CAP 401",
        "Capstone Project",
        3,
      ],
      [
        "Diploma in Industrial Education (Major in Hotel and Restaurant Services)",
        "4th Year",
        "2nd Semester",
        "IND 202",
        "Industry Immersion",
        3,
      ],
      [
        "Diploma in Industrial Education (Major in Hotel and Restaurant Services)",
        "4th Year",
        "2nd Semester",
        "SEMINAR 201",
        "Seminar in Hospitality Education",
        2,
      ],
      [
        "Diploma in Industrial Education (Major in Hotel and Restaurant Services)",
        "4th Year",
        "2nd Semester",
        "CAREER 101",
        "Career Development",
        2,
      ],
      [
        "Diploma in Industrial Education (Major in Multimedia Arts and Design)",
        "1st Year",
        "1st Semester",
        "COM 101",
        "Purposive Communication",
        3,
      ],
      [
        "Diploma in Industrial Education (Major in Multimedia Arts and Design)",
        "1st Year",
        "1st Semester",
        "IND 101",
        "Introduction to Industrial Education",
        3,
      ],
      [
        "Diploma in Industrial Education (Major in Multimedia Arts and Design)",
        "1st Year",
        "1st Semester",
        "DRAW 101",
        "Basic Drawing",
        3,
      ],
      [
        "Diploma in Industrial Education (Major in Multimedia Arts and Design)",
        "1st Year",
        "1st Semester",
        "CS 101",
        "Computer Fundamentals",
        3,
      ],
      [
        "Diploma in Industrial Education (Major in Multimedia Arts and Design)",
        "1st Year",
        "1st Semester",
        "DES 101",
        "Design Principles",
        3,
      ],
      [
        "Diploma in Industrial Education (Major in Multimedia Arts and Design)",
        "1st Year",
        "1st Semester",
        "PE 101",
        "Physical Fitness 1",
        2,
      ],
      [
        "Diploma in Industrial Education (Major in Multimedia Arts and Design)",
        "1st Year",
        "1st Semester",
        "NSTP 101",
        "National Service Training Program 1",
        3,
      ],
      [
        "Diploma in Industrial Education (Major in Multimedia Arts and Design)",
        "1st Year",
        "2nd Semester",
        "PSY 101",
        "Understanding the Self",
        3,
      ],
      [
        "Diploma in Industrial Education (Major in Multimedia Arts and Design)",
        "1st Year",
        "2nd Semester",
        "ART 101",
        "Art Appreciation",
        3,
      ],
      [
        "Diploma in Industrial Education (Major in Multimedia Arts and Design)",
        "1st Year",
        "2nd Semester",
        "DES 103",
        "Graphic Design Fundamentals",
        3,
      ],
      [
        "Diploma in Industrial Education (Major in Multimedia Arts and Design)",
        "1st Year",
        "2nd Semester",
        "MDA 104",
        "Digital Illustration",
        3,
      ],
      [
        "Diploma in Industrial Education (Major in Multimedia Arts and Design)",
        "1st Year",
        "2nd Semester",
        "PE 102",
        "Physical Fitness 2",
        2,
      ],
      [
        "Diploma in Industrial Education (Major in Multimedia Arts and Design)",
        "1st Year",
        "2nd Semester",
        "NSTP 102",
        "National Service Training Program 2",
        3,
      ],
      [
        "Diploma in Industrial Education (Major in Multimedia Arts and Design)",
        "2nd Year",
        "1st Semester",
        "MDA 201",
        "Adobe Photoshop",
        3,
      ],
      [
        "Diploma in Industrial Education (Major in Multimedia Arts and Design)",
        "2nd Year",
        "1st Semester",
        "MDA 202",
        "Adobe Illustrator",
        3,
      ],
      [
        "Diploma in Industrial Education (Major in Multimedia Arts and Design)",
        "2nd Year",
        "1st Semester",
        "MDA 105",
        "Photography",
        3,
      ],
      [
        "Diploma in Industrial Education (Major in Multimedia Arts and Design)",
        "2nd Year",
        "1st Semester",
        "DES 102",
        "Typography",
        3,
      ],
      [
        "Diploma in Industrial Education (Major in Multimedia Arts and Design)",
        "2nd Year",
        "1st Semester",
        "EDU 101",
        "Educational Technology",
        3,
      ],
      [
        "Diploma in Industrial Education (Major in Multimedia Arts and Design)",
        "2nd Year",
        "2nd Semester",
        "MDA 206",
        "Motion Graphics",
        3,
      ],
      [
        "Diploma in Industrial Education (Major in Multimedia Arts and Design)",
        "2nd Year",
        "2nd Semester",
        "MDA 207",
        "Video Production",
        3,
      ],
      [
        "Diploma in Industrial Education (Major in Multimedia Arts and Design)",
        "2nd Year",
        "2nd Semester",
        "DES 202",
        "UI/UX Design",
        3,
      ],
      [
        "Diploma in Industrial Education (Major in Multimedia Arts and Design)",
        "2nd Year",
        "2nd Semester",
        "MDA 106",
        "Animation Fundamentals",
        3,
      ],
      [
        "Diploma in Industrial Education (Major in Multimedia Arts and Design)",
        "2nd Year",
        "2nd Semester",
        "ENT 101",
        "Entrepreneurship",
        3,
      ],
      [
        "Diploma in Industrial Education (Major in Multimedia Arts and Design)",
        "3rd Year",
        "1st Semester",
        "MDA 303",
        "3D Modeling",
        3,
      ],
      [
        "Diploma in Industrial Education (Major in Multimedia Arts and Design)",
        "3rd Year",
        "1st Semester",
        "MDA 304",
        "Visual Communication",
        3,
      ],
      [
        "Diploma in Industrial Education (Major in Multimedia Arts and Design)",
        "3rd Year",
        "1st Semester",
        "MDA 305",
        "Multimedia Production",
        3,
      ],
      [
        "Diploma in Industrial Education (Major in Multimedia Arts and Design)",
        "3rd Year",
        "1st Semester",
        "EDU 201",
        "Teaching Strategies",
        3,
      ],
      [
        "Diploma in Industrial Education (Major in Multimedia Arts and Design)",
        "3rd Year",
        "1st Semester",
        "RES 101",
        "Multimedia Research",
        3,
      ],
      [
        "Diploma in Industrial Education (Major in Multimedia Arts and Design)",
        "3rd Year",
        "2nd Semester",
        "EDU 202",
        "Instructional Design",
        3,
      ],
      [
        "Diploma in Industrial Education (Major in Multimedia Arts and Design)",
        "3rd Year",
        "2nd Semester",
        "WEB 201",
        "Web Development",
        3,
      ],
      [
        "Diploma in Industrial Education (Major in Multimedia Arts and Design)",
        "3rd Year",
        "2nd Semester",
        "PORT 101",
        "Portfolio Development",
        3,
      ],
      [
        "Diploma in Industrial Education (Major in Multimedia Arts and Design)",
        "3rd Year",
        "2nd Semester",
        "EDU 203",
        "Practice Teaching I",
        3,
      ],
      [
        "Diploma in Industrial Education (Major in Multimedia Arts and Design)",
        "3rd Year",
        "2nd Semester",
        "FEAS 101",
        "Feasibility Study",
        3,
      ],
      [
        "Diploma in Industrial Education (Major in Multimedia Arts and Design)",
        "4th Year",
        "1st Semester",
        "EDU 204",
        "Practice Teaching II",
        3,
      ],
      [
        "Diploma in Industrial Education (Major in Multimedia Arts and Design)",
        "4th Year",
        "1st Semester",
        "OJT 401",
        "Internship/OJT",
        6,
      ],
      [
        "Diploma in Industrial Education (Major in Multimedia Arts and Design)",
        "4th Year",
        "1st Semester",
        "MDA 205",
        "Multimedia Project Management",
        3,
      ],
      [
        "Diploma in Industrial Education (Major in Multimedia Arts and Design)",
        "4th Year",
        "1st Semester",
        "IND 203",
        "Industry Collaboration",
        3,
      ],
      [
        "Diploma in Industrial Education (Major in Multimedia Arts and Design)",
        "4th Year",
        "2nd Semester",
        "CAP 401",
        "Capstone Project",
        3,
      ],
      [
        "Diploma in Industrial Education (Major in Multimedia Arts and Design)",
        "4th Year",
        "2nd Semester",
        "MDA 401",
        "Multimedia Portfolio Defense",
        3,
      ],
      [
        "Diploma in Industrial Education (Major in Multimedia Arts and Design)",
        "4th Year",
        "2nd Semester",
        "SEMINAR 301",
        "Seminar in Digital Media",
        2,
      ],
      [
        "Diploma in Industrial Education (Major in Multimedia Arts and Design)",
        "4th Year",
        "2nd Semester",
        "CAREER 101",
        "Career Development",
        2,
      ],
    ];

    // Step 1: Create all subjects (unique by code) from curriculumItems
    const subjectMap = {}; // code -> id
    const seenCodes = new Set();
    for (const item of curriculumItems) {
      const [, , , code, title, units] = item;
      if (!seenCodes.has(code)) {
        seenCodes.add(code);
        const id = crypto.randomUUID();
        subjectMap[code] = id;
        await run(
          db,
          `INSERT INTO subjects (id, code, title, units, description) VALUES (?, ?, ?, ?, ?)`,
          [id, code, title, Number(units), null],
        );
      }
    }

    // Step 2: Insert into curriculum using subjectId
    for (const item of curriculumItems) {
      const [progName, yearLevel, semester, subjectCode] = item;
      const programId = progIds[progName];
      if (!programId) continue;
      const subjectId = subjectMap[subjectCode];
      if (!subjectId) continue;
      // Check if already exists (should not, but guard)
      const existing = await get(
        db,
        `SELECT id FROM curriculum WHERE programId = ? AND yearLevel = ? AND semester = ? AND subjectId = ?`,
        [programId, yearLevel, semester, subjectId],
      );
      if (!existing) {
        await run(
          db,
          `INSERT INTO curriculum (id, programId, yearLevel, semester, subjectId) VALUES (?, ?, ?, ?, ?)`,
          [crypto.randomUUID(), programId, yearLevel, semester, subjectId],
        );
      }
    }
  }

  // ---- Default Users ----
  const adminExists = await get(db, "SELECT id FROM users WHERE role = 'admin' LIMIT 1");
  if (!adminExists && process.env.PIAT_ALLOW_DEMO_ACCOUNTS === "true") {
    const now = Date.now();
    const adminId = crypto.randomUUID();
    const adminPassword = hashSeedPassword("admin123");
    await run(
      db,
      `INSERT INTO users (id, userId, username, email, password, firstName, lastName, role, status, createdAt, temporaryPassword)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        adminId,
        "ADM-00001",
        "admin",
        "admin@piat.edu.ph",
        adminPassword,
        "System",
        "Administrator",
        "admin",
        "active",
        now,
        "admin123",
      ],
    );
    const defaultUsers = [
      {
        id: crypto.randomUUID(),
        userId: "REG-00001",
        username: "registrar",
        email: "registrar@example.com",
        pass: "password",
        fname: "Maria",
        lname: "Santos",
        role: "registrar",
      },
      {
        id: crypto.randomUUID(),
        userId: "FAC-00001",
        username: "faculty",
        email: "faculty@example.com",
        pass: "password",
        fname: "Ramon",
        lname: "Cruz",
        role: "faculty",
      },
      {
        id: crypto.randomUUID(),
        userId: "STU-00001",
        username: "student",
        email: "student@example.com",
        pass: "password",
        fname: "Anna",
        lname: "Dela Cruz",
        role: "student",
      },
    ];
    for (const u of defaultUsers) {
      await run(
        db,
        `INSERT INTO users (id, userId, username, email, password, firstName, lastName, role, status, createdAt, temporaryPassword)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          u.id,
          u.userId,
          u.username,
          u.email,
          hashSeedPassword(u.pass),
          u.fname,
          u.lname,
          u.role,
          "active",
          now,
          u.pass,
        ],
      );
    }
  }

  // ---- Settings ----
  const settingsExist = await get(db, "SELECT id FROM settings LIMIT 1");
  if (!settingsExist) {
    const now = Date.now();
    const defaults = [
      { key: "schoolName", value: "Philtech Institute Of Arts And Technology", type: "string" },
      { key: "academicYear", value: "2025-2026", type: "string" },
      { key: "semester", value: "1st Semester", type: "string" },
      { key: "enrollmentOpen", value: "true", type: "boolean" },
      { key: "emailNotifications", value: "true", type: "boolean" },
      { key: "maintenanceMode", value: "false", type: "boolean" },
      { key: "autoBackup", value: "true", type: "boolean" },
    ];
    for (const s of defaults) {
      await run(
        db,
        `INSERT INTO settings (id, key, value, type, updatedAt) VALUES (?, ?, ?, ?, ?)`,
        [crypto.randomUUID(), s.key, s.value, s.type, now],
      );
    }
  }
}
