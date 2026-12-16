import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import sqlite3 from "sqlite3";
import { fileURLToPath } from "node:url";
import { toPostgresTimestamptz } from "./activity-log-timestamp.mjs";

const backendDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const repoDir = path.resolve(backendDir, "..");
const originalDatabasePath = path.resolve(repoDir, "database", "piat.db");
const batchSize = 100;
const signedBigintMin = -(2n ** 63n);
const signedBigintMax = 2n ** 63n - 1n;
const identifierQuote = (identifier) => `"${String(identifier).replaceAll('"', '""')}"`;
// The supported legacy layout differs only by the absence of grades.maxPoints.
const supportedSourceSchemas = new Map([
  ["12420ee2d4bf554709f3f4abb86b2936649c3408a033d765595776132bdeb32d", 260],
  ["c606e6e5dc6ff6f925a8e8e478a8d95f063217c37ac1b0ab686b2d828efde4a5", 259],
]);

export class MigrationError extends Error {
  constructor(code, stage, details = {}) {
    super(`SQLite-to-PostgreSQL migration failed (${code}) at ${stage}.`);
    this.name = "MigrationError";
    this.code = code;
    this.stage = stage;
    this.table = details.table;
    this.column = details.column;
    this.databaseCode = details.databaseCode;
  }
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

function openSqliteReadOnly(databasePath) {
  return new Promise((resolve, reject) => {
    const database = new sqlite3.Database(databasePath, sqlite3.OPEN_READONLY, (error) => {
      if (error) reject(error);
      else resolve(database);
    });
  });
}

function closeSqlite(database) {
  return new Promise((resolve, reject) => {
    database.close((error) => (error ? reject(error) : resolve()));
  });
}

async function sha256File(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash("sha256");
    const input = fs.createReadStream(filePath);
    input.on("error", reject);
    input.on("data", (chunk) => hash.update(chunk));
    input.on("end", () => resolve(hash.digest("hex")));
  });
}

function safeDatabaseCode(error) {
  return /^[0-9A-Z]{5}$/.test(error?.code || "") ? error.code : undefined;
}

function fromDatabaseError(error, stage, table) {
  const databaseCode = safeDatabaseCode(error);
  const codeByDatabaseCode = {
    "22P02": "INVALID_VALUE",
    22003: "NUMERIC_RANGE",
    22007: "INVALID_TIMESTAMP",
    23502: "NOT_NULL_VIOLATION",
    23503: "FOREIGN_KEY_VIOLATION",
    23505: "UNIQUE_VIOLATION",
    23514: "CHECK_VIOLATION",
    40001: "SERIALIZATION_FAILURE",
  };
  return new MigrationError(codeByDatabaseCode[databaseCode] || "DATABASE_ERROR", stage, {
    table,
    databaseCode,
  });
}

async function databaseQuery(database, sql, parameters = []) {
  return database.query(sql, parameters);
}

function compareDefinitions(source, target, key) {
  const sourceCounts = new Map();
  const targetCounts = new Map();
  for (const definition of source) {
    const value = JSON.stringify(key(definition));
    sourceCounts.set(value, (sourceCounts.get(value) || 0) + 1);
  }
  for (const definition of target) {
    const value = JSON.stringify(key(definition));
    targetCounts.set(value, (targetCounts.get(value) || 0) + 1);
  }
  if (sourceCounts.size !== targetCounts.size) return false;
  for (const [value, count] of sourceCounts) {
    if (targetCounts.get(value) !== count) return false;
  }
  return true;
}

function compareDefinitionsSubset(source, target, key) {
  const targetCounts = new Map();
  for (const definition of target) {
    const value = JSON.stringify(key(definition));
    targetCounts.set(value, (targetCounts.get(value) || 0) + 1);
  }
  for (const definition of source) {
    const value = JSON.stringify(key(definition));
    if ((targetCounts.get(value) || 0) < 1) return false;
  }
  return true;
}

function sourceUniqueDefinitions(indexesByTable) {
  return [...indexesByTable.values()].flatMap((indexes) =>
    indexes
      .filter((index) => index.unique)
      .map((index) => ({
        table: index.table,
        columns: index.columns,
        isPrimary: index.origin === "pk",
      })),
  );
}

function normalizeDefault(value) {
  return String(value || "")
    .replace(/::(?:text|bigint|integer|smallint|double precision)\s*$/i, "")
    .trim();
}

async function readSource(database, sourceHash) {
  const integrity = await sqliteGet(database, "PRAGMA integrity_check");
  if (integrity?.integrity_check !== "ok") {
    throw new MigrationError("SOURCE_INTEGRITY_FAILED", "source-preflight");
  }
  const foreignKeyViolations = await sqliteAll(database, "PRAGMA foreign_key_check");
  if (foreignKeyViolations.length) {
    throw new MigrationError("SOURCE_FOREIGN_KEY_VIOLATION", "source-preflight");
  }

  const tableRows = await sqliteAll(
    database,
    `SELECT name FROM sqlite_master
     WHERE type = 'table' AND name NOT LIKE 'sqlite_%'
     ORDER BY name`,
  );
  const tables = [];
  for (const { name } of tableRows) {
    const quotedTable = identifierQuote(name);
    const columns = await sqliteAll(database, `PRAGMA table_info(${quotedTable})`);
    const primaryKeyColumns = columns
      .filter((column) => Number(column.pk) > 0)
      .sort((left, right) => Number(left.pk) - Number(right.pk))
      .map((column) => column.name);
    if (!primaryKeyColumns.length) {
      throw new MigrationError("SOURCE_PRIMARY_KEY_MISSING", "source-preflight", { table: name });
    }

    const foreignKeys = await sqliteAll(database, `PRAGMA foreign_key_list(${quotedTable})`);
    const foreignKeyDefinitions = foreignKeys.map((key) => ({
      table: name,
      column: key.from,
      referencedTable: key.table,
      referencedColumn: key.to,
      onDelete: String(key.on_delete).toUpperCase(),
      onUpdate: String(key.on_update).toUpperCase(),
    }));

    const indexRows = await sqliteAll(database, `PRAGMA index_list(${quotedTable})`);
    const indexes = [];
    for (const index of indexRows) {
      const indexColumns = await sqliteAll(
        database,
        `PRAGMA index_info(${identifierQuote(index.name)})`,
      );
      if (
        Number(index.partial) === 1 ||
        !indexColumns.length ||
        indexColumns.some((column) => !column.name)
      ) {
        throw new MigrationError("SOURCE_UNSUPPORTED_INDEX", "source-preflight", { table: name });
      }
      indexes.push({
        name: index.name,
        table: name,
        columns: indexColumns.map((column) => column.name),
        unique: Number(index.unique) === 1,
        origin: index.origin,
      });

      if (Number(index.unique) === 1) {
        const indexColumnNames = indexColumns.map((column) => column.name);
        const quotedColumns = indexColumnNames.map(identifierQuote);
        const notNull = quotedColumns.map((column) => `${column} IS NOT NULL`).join(" AND ");
        const duplicate = await sqliteGet(
          database,
          `SELECT COUNT(*) AS count
           FROM (
             SELECT 1 FROM ${quotedTable}
             WHERE ${notNull}
             GROUP BY ${quotedColumns.join(", ")}
             HAVING COUNT(*) > 1
           )`,
        );
        if (Number(duplicate?.count || 0) > 0) {
          throw new MigrationError("SOURCE_UNIQUE_VIOLATION", "source-preflight", { table: name });
        }
      }
    }

    const checkDefinition = await sqliteGet(
      database,
      "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?",
      [name],
    );
    const checks = (String(checkDefinition?.sql || "").match(/\bCHECK\s*\(/gi) || []).length;
    const count = Number(
      (await sqliteGet(database, `SELECT COUNT(*) AS count FROM ${quotedTable}`))?.count || 0,
    );
    const selectExpressions = columns.flatMap((column, index) => [
      `CASE WHEN typeof(${identifierQuote(column.name)}) IN ('integer', 'real')
         THEN CAST(${identifierQuote(column.name)} AS TEXT)
         ELSE ${identifierQuote(column.name)} END AS ${identifierQuote(column.name)}`,
      `typeof(${identifierQuote(column.name)}) AS ${identifierQuote(`__source_type_${index}`)}`,
    ]);
    const rawRows = await sqliteAll(
      database,
      `SELECT ${selectExpressions.join(", ")} FROM ${quotedTable}
       ORDER BY ${primaryKeyColumns.map(identifierQuote).join(", ")}`,
    );
    const rows = rawRows.map((row) => {
      const sourceTypes = {};
      columns.forEach((column, index) => {
        sourceTypes[column.name] = row[`__source_type_${index}`];
        delete row[`__source_type_${index}`];
      });
      return Object.assign(row, { __sourceTypes: sourceTypes });
    });
    if (rows.length !== count) {
      throw new MigrationError("SOURCE_ROW_COUNT_CHANGED", "source-preflight", { table: name });
    }
    tables.push({
      name,
      columns,
      primaryKeyColumns,
      foreignKeyDefinitions,
      indexes,
      checks,
      count,
      rows,
    });
  }

  return {
    hash: sourceHash,
    tables,
    tableNames: tables.map((table) => table.name),
    columnCount: tables.reduce((count, table) => count + table.columns.length, 0),
    rowCount: tables.reduce((count, table) => count + table.count, 0),
    foreignKeys: tables.flatMap((table) => table.foreignKeyDefinitions),
    indexes: tables.flatMap((table) => table.indexes),
    uniqueDefinitions: sourceUniqueDefinitions(
      new Map(tables.map((table) => [table.name, table.indexes])),
    ),
    defaultCount: tables.reduce(
      (count, table) => count + table.columns.filter((column) => column.dflt_value !== null).length,
      0,
    ),
    checks: tables.reduce((count, table) => count + table.checks, 0),
  };
}

function sourceSchemaFingerprint(tables) {
  const descriptor = tables
    .map((table) => `${table.name}:${table.columns.map((column) => column.name).join(",")}`)
    .join("\n");
  return crypto.createHash("sha256").update(descriptor).digest("hex");
}

async function readDestinationSchema(database) {
  const tablesResult = await databaseQuery(
    database,
    `SELECT table_name FROM information_schema.tables
     WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
     ORDER BY table_name`,
  );
  const columnsResult = await databaseQuery(
    database,
    `SELECT table_name, column_name, data_type, is_nullable, ordinal_position,
            is_identity, column_default
     FROM information_schema.columns
     WHERE table_schema = 'public'
     ORDER BY table_name, ordinal_position`,
  );
  const primaryKeysResult = await databaseQuery(
    database,
    `SELECT kcu.table_name, kcu.column_name, kcu.ordinal_position
     FROM information_schema.table_constraints tc
     JOIN information_schema.key_column_usage kcu
       ON kcu.constraint_catalog = tc.constraint_catalog
      AND kcu.constraint_schema = tc.constraint_schema
      AND kcu.constraint_name = tc.constraint_name
      AND kcu.table_name = tc.table_name
     WHERE tc.constraint_schema = 'public' AND tc.constraint_type = 'PRIMARY KEY'
     ORDER BY kcu.table_name, kcu.ordinal_position`,
  );
  const foreignKeysResult = await databaseQuery(
    database,
    `SELECT source_table.relname AS table_name,
            source_column.attname AS column_name,
            target_table.relname AS referenced_table,
            target_column.attname AS referenced_column,
            CASE constraint_row.confdeltype
              WHEN 'a' THEN 'NO ACTION' WHEN 'r' THEN 'RESTRICT'
              WHEN 'c' THEN 'CASCADE' WHEN 'n' THEN 'SET NULL'
              WHEN 'd' THEN 'SET DEFAULT'
            END AS delete_rule,
            CASE constraint_row.confupdtype
              WHEN 'a' THEN 'NO ACTION' WHEN 'r' THEN 'RESTRICT'
              WHEN 'c' THEN 'CASCADE' WHEN 'n' THEN 'SET NULL'
              WHEN 'd' THEN 'SET DEFAULT'
            END AS update_rule,
            source_key.ordinality
     FROM pg_constraint constraint_row
     JOIN pg_class source_table ON source_table.oid = constraint_row.conrelid
     JOIN pg_namespace source_schema ON source_schema.oid = source_table.relnamespace
     JOIN pg_class target_table ON target_table.oid = constraint_row.confrelid
     JOIN LATERAL unnest(constraint_row.conkey) WITH ORDINALITY
       AS source_key(attnum, ordinality) ON true
     JOIN LATERAL unnest(constraint_row.confkey) WITH ORDINALITY
       AS target_key(attnum, ordinality) ON target_key.ordinality = source_key.ordinality
     JOIN pg_attribute source_column
       ON source_column.attrelid = source_table.oid AND source_column.attnum = source_key.attnum
     JOIN pg_attribute target_column
       ON target_column.attrelid = target_table.oid AND target_column.attnum = target_key.attnum
     WHERE constraint_row.contype = 'f' AND source_schema.nspname = 'public'
     ORDER BY source_table.relname, source_key.ordinality`,
  );
  const uniqueDefinitionsResult = await databaseQuery(
    database,
    `SELECT index_row.indexrelid AS index_id,
            table_row.relname AS table_name,
            index_row.indisprimary AS is_primary,
            column_row.attname AS column_name,
            key_row.ordinality
     FROM pg_index index_row
     JOIN pg_class table_row ON table_row.oid = index_row.indrelid
     JOIN pg_namespace schema_row ON schema_row.oid = table_row.relnamespace
     CROSS JOIN LATERAL unnest(index_row.indkey) WITH ORDINALITY
       AS key_row(attnum, ordinality)
     JOIN pg_attribute column_row
       ON column_row.attrelid = table_row.oid AND column_row.attnum = key_row.attnum
     WHERE schema_row.nspname = 'public' AND index_row.indisunique
       AND key_row.ordinality <= index_row.indnkeyatts
     ORDER BY table_row.relname, index_row.indexrelid, key_row.ordinality`,
  );
  const namedIndexesResult = await databaseQuery(
    database,
    `SELECT indexname, tablename, indexdef
     FROM pg_indexes WHERE schemaname = 'public' AND indexname LIKE 'idx_%'
     ORDER BY indexname`,
  );
  const checksResult = await databaseQuery(
    database,
    `SELECT table_row.relname AS table_name, COUNT(*) AS count
     FROM pg_constraint constraint_row
     JOIN pg_class table_row ON table_row.oid = constraint_row.conrelid
     JOIN pg_namespace schema_row ON schema_row.oid = table_row.relnamespace
     WHERE schema_row.nspname = 'public' AND constraint_row.contype = 'c'
     GROUP BY table_row.relname`,
  );
  const countsResult = await databaseQuery(
    database,
    `SELECT
       (SELECT COUNT(*) FROM pg_constraint
        WHERE connamespace = (SELECT oid FROM pg_namespace WHERE nspname = 'public')
          AND contype = 'f') AS foreign_keys,
       (SELECT COUNT(*) FROM pg_constraint
        WHERE connamespace = (SELECT oid FROM pg_namespace WHERE nspname = 'public')
          AND contype = 'c') AS checks,
       (SELECT COUNT(*) FROM pg_constraint
        WHERE connamespace = (SELECT oid FROM pg_namespace WHERE nspname = 'public')
          AND contype = 'p') AS primary_keys,
       (SELECT COUNT(*) FROM pg_index i
        JOIN pg_class idx ON idx.oid = i.indexrelid
        JOIN pg_namespace n ON n.oid = idx.relnamespace
        WHERE n.nspname = 'public' AND i.indisunique) AS unique_enforcers`,
  );

  const namedIndexes = namedIndexesResult.rows.map((index) => {
    const definition = index.indexdef.match(/\(([^()]*)\)\s*$/)?.[1] || "";
    return {
      name: index.indexname,
      table: index.tablename,
      unique: /^CREATE UNIQUE INDEX/i.test(index.indexdef),
      columns: definition.split(",").map((column) => column.trim().replace(/^"|"$/g, "")),
    };
  });
  const uniqueDefinitionsById = new Map();
  for (const row of uniqueDefinitionsResult.rows) {
    const key = String(row.index_id);
    if (!uniqueDefinitionsById.has(key)) {
      uniqueDefinitionsById.set(key, {
        table: row.table_name,
        isPrimary: row.is_primary,
        columns: [],
      });
    }
    uniqueDefinitionsById.get(key).columns.push(row.column_name);
  }
  return {
    tableNames: tablesResult.rows.map((row) => row.table_name),
    columns: columnsResult.rows,
    primaryKeys: primaryKeysResult.rows.map((row) => ({
      table: row.table_name,
      column: row.column_name,
      position: Number(row.ordinal_position),
    })),
    foreignKeys: foreignKeysResult.rows.map((row) => ({
      table: row.table_name,
      column: row.column_name,
      referencedTable: row.referenced_table,
      referencedColumn: row.referenced_column,
      onDelete: String(row.delete_rule).toUpperCase(),
      onUpdate: String(row.update_rule).toUpperCase(),
    })),
    uniqueDefinitions: [...uniqueDefinitionsById.values()],
    namedIndexes,
    checkCounts: Object.fromEntries(
      checksResult.rows.map((row) => [row.table_name, Number(row.count)]),
    ),
    counts: countsResult.rows[0],
  };
}

function validateDestinationSchema(source, destination) {
  const missingSourceTables = source.tableNames.filter(
    (tableName) => !destination.tableNames.includes(tableName),
  );
  if (missingSourceTables.length > 0) {
    throw new MigrationError("TABLE_MAPPING_MISMATCH", "schema-validation");
  }

  const destinationColumnsByTable = new Map();
  for (const column of destination.columns) {
    if (!destinationColumnsByTable.has(column.table_name)) {
      destinationColumnsByTable.set(column.table_name, []);
    }
    destinationColumnsByTable.get(column.table_name).push(column);
  }
  for (const table of source.tables) {
    const destinationColumns = destinationColumnsByTable.get(table.name) || [];
    const sourceNames = table.columns.map((column) => column.name);
    const targetNames = destinationColumns.map((column) => column.column_name);
    const hasMaximumPointsUpgrade =
      table.name === "grades" &&
      !sourceNames.includes("maxPoints") &&
      targetNames.includes("maxPoints");
    const hasDurationYearsUpgrade =
      table.name === "programs" &&
      !sourceNames.includes("durationYears") &&
      targetNames.includes("durationYears");
    let comparableTargetNames = targetNames;
    let comparableSourceNames = sourceNames;
    if (table.name === "announcements") {
      comparableSourceNames = comparableSourceNames.filter(
        (name) => !["status", "publishAt", "archivedAt"].includes(name),
      );
      comparableTargetNames = comparableTargetNames.filter(
        (name) => !["status", "publishAt", "archivedAt"].includes(name),
      );
    }
    if (table.name === "studentRequests") {
      comparableSourceNames = comparableSourceNames.filter(
        (name) => !["referenceNumber", "subject", "academicYear"].includes(name),
      );
      comparableTargetNames = comparableTargetNames.filter(
        (name) => !["referenceNumber", "subject", "academicYear"].includes(name),
      );
    }
    if (table.name === "studentRegistrationApplications") {
      comparableSourceNames = comparableSourceNames.filter(
        (name) =>
          !["eligibilityStatus", "eligibilityReason", "decidedAt", "decidedBy"].includes(name),
      );
      comparableTargetNames = comparableTargetNames.filter(
        (name) =>
          !["eligibilityStatus", "eligibilityReason", "decidedAt", "decidedBy"].includes(name),
      );
    }
    if (hasMaximumPointsUpgrade) {
      comparableTargetNames = comparableTargetNames.filter((name) => name !== "maxPoints");
    }
    if (hasDurationYearsUpgrade) {
      comparableTargetNames = comparableTargetNames.filter((name) => name !== "durationYears");
    }
    comparableSourceNames = [...comparableSourceNames].sort();
    comparableTargetNames = [...comparableTargetNames].sort();
    if (table.name === "programs") {
      const comparableSourceNames = sourceNames.filter((name) => name !== "durationYears");
      const sourceSet = [...comparableSourceNames].sort();
      const targetSet = [...comparableTargetNames].sort();
      if (
        sourceSet.every((name) => targetSet.includes(name)) &&
        targetSet.every((name) => sourceSet.includes(name) || name === "durationYears")
      ) {
        continue;
      }
    }
    if (
      comparableTargetNames.length !== comparableSourceNames.length ||
      JSON.stringify(comparableSourceNames) !== JSON.stringify(comparableTargetNames)
    ) {
      throw new MigrationError("COLUMN_MAPPING_MISMATCH", "schema-validation", {
        table: table.name,
      });
    }
    for (const sourceColumn of table.columns) {
      const target = destinationColumns.find((column) => column.column_name === sourceColumn.name);
      if (!target && (
        (table.name === "announcements" &&
          ["status", "publishAt", "archivedAt"].includes(sourceColumn.name)) ||
        (table.name === "studentRegistrationApplications" &&
          ["eligibilityStatus", "eligibilityReason", "decidedAt", "decidedBy"].includes(sourceColumn.name))
      )) {
        continue;
      }
      const type = String(target.data_type).toLowerCase();
      const sourceType = String(sourceColumn.type || "")
        .trim()
        .toLowerCase();
      const supported =
        (sourceType.includes("text") && type === "text") ||
        (sourceType.includes("int") &&
          ["bigint", "integer", "smallint", "boolean", "timestamp with time zone"].includes(
            type,
          )) ||
        (sourceType.includes("real") && type === "double precision");
      if (
        !supported ||
        (sourceColumn.notnull === 1 && target.is_nullable !== "NO") ||
        (Number(sourceColumn.pk) > 0 && target.is_nullable !== "NO")
      ) {
        throw new MigrationError("COLUMN_TYPE_MISMATCH", "schema-validation", {
          table: table.name,
          column: sourceColumn.name,
        });
      }
      if (normalizeDefault(sourceColumn.dflt_value) !== normalizeDefault(target.column_default)) {
        throw new MigrationError("DEFAULT_MAPPING_MISMATCH", "schema-validation", {
          table: table.name,
          column: sourceColumn.name,
        });
      }
    }
    if (hasMaximumPointsUpgrade) {
      const maximumPointsColumn = destinationColumns.find(
        (column) => column.column_name === "maxPoints",
      );
      if (
        maximumPointsColumn?.data_type !== "double precision" ||
        maximumPointsColumn?.is_nullable !== "NO" ||
        normalizeDefault(maximumPointsColumn?.column_default) !== "100"
      ) {
        throw new MigrationError("COLUMN_MAPPING_MISMATCH", "schema-validation", {
          table: table.name,
          column: "maxPoints",
        });
      }
    }
  }

  const sourcePrimaryKeys = source.tables.flatMap((table) =>
    table.primaryKeyColumns.map((column, index) => ({
      table: table.name,
      column,
      position: index + 1,
    })),
  );
  if (
    !compareDefinitionsSubset(sourcePrimaryKeys, destination.primaryKeys, (key) => [
      key.table,
      key.column,
      key.position,
    ])
  ) {
    throw new MigrationError("PRIMARY_KEY_MAPPING_MISMATCH", "schema-validation");
  }
  if (
    !compareDefinitionsSubset(source.foreignKeys, destination.foreignKeys, (key) => [
      key.table,
      key.column,
      key.referencedTable,
      key.referencedColumn,
      key.onDelete,
      key.onUpdate,
    ])
  ) {
    throw new MigrationError("FOREIGN_KEY_MAPPING_MISMATCH", "schema-validation");
  }
  const destinationUniqueDefinitions = destination.uniqueDefinitions.map((definition) => {
    const sourceGradeUnique = source.uniqueDefinitions.find(
      (sourceDefinition) =>
        sourceDefinition.table === "grades" &&
        sourceDefinition.columns.length === 4 &&
        definition.table === "grades" &&
        definition.columns.length === 5 &&
        definition.columns
          .slice(0, 4)
          .every((column, index) => column === sourceDefinition.columns[index]) &&
        definition.columns[4] === "component",
    );
    return sourceGradeUnique ? { ...definition, columns: sourceGradeUnique.columns } : definition;
  });
  if (
    !compareDefinitionsSubset(source.uniqueDefinitions, destinationUniqueDefinitions, (key) => [
      key.table,
      key.isPrimary,
      key.columns,
    ])
  ) {
    throw new MigrationError("UNIQUE_MAPPING_MISMATCH", "schema-validation");
  }
  const comparableSourceIndexes = source.indexes.filter(
    (index) =>
      !index.name.startsWith("sqlite_autoindex_") &&
      !(
        index.unique &&
        destination.uniqueDefinitions.some(
          (definition) =>
            definition.table === index.table &&
            definition.columns.length === index.columns.length &&
            definition.columns.every((column, position) => column === index.columns[position]),
        )
      ),
  );
  if (
    !compareDefinitionsSubset(comparableSourceIndexes, destination.namedIndexes, (index) => [
      index.name,
      index.table,
      index.unique,
      index.columns,
    ])
  ) {
    throw new MigrationError("INDEX_MAPPING_MISMATCH", "schema-validation");
  }

  const expectedCheckCounts = new Map(
    source.tables.map((table) => [
      table.name,
      table.checks + (table.name === "evaluation_period_questions" ? 1 : 0),
    ]),
  );
  if (
    source.tables.some(
      (table) =>
        Number(destination.checkCounts[table.name] || 0) !== expectedCheckCounts.get(table.name),
    )
  ) {
    throw new MigrationError("CHECK_MAPPING_MISMATCH", "schema-validation");
  }
  if (Number(destination.counts.foreign_keys) < source.foreignKeys.length) {
    throw new MigrationError("FOREIGN_KEY_MAPPING_MISMATCH", "schema-validation");
  }
  if (Number(destination.counts.primary_keys) < source.tables.length) {
    throw new MigrationError("PRIMARY_KEY_MAPPING_MISMATCH", "schema-validation");
  }
  const sourceDefaults = source.tables.reduce(
    (count, table) => count + table.columns.filter((column) => column.dflt_value !== null).length,
    0,
  );
  const destinationDefaults = destination.columns.filter(
    (column) => column.column_default !== null,
  ).length;
  const expectedAddedDefaults = source.tables.some(
    (table) =>
      table.name === "grades" && !table.columns.some((column) => column.name === "maxPoints"),
  )
    ? 1
    : 0;
  if (sourceDefaults + expectedAddedDefaults > destinationDefaults) {
    throw new MigrationError("DEFAULT_MAPPING_MISMATCH", "schema-validation");
  }
}

function topologicalTableOrder(tables) {
  const tableNames = new Set(tables.map((table) => table.name));
  const dependencies = new Map(tables.map((table) => [table.name, new Set()]));
  for (const table of tables) {
    for (const foreignKey of table.foreignKeyDefinitions) {
      if (tableNames.has(foreignKey.referencedTable) && foreignKey.referencedTable !== table.name) {
        dependencies.get(table.name).add(foreignKey.referencedTable);
      }
      if (foreignKey.referencedTable === table.name) {
        dependencies.get(table.name).add(table.name);
      }
    }
  }

  const remaining = new Set(tableNames);
  const order = [];
  while (remaining.size) {
    const ready = [...remaining]
      .filter((table) =>
        [...dependencies.get(table)].every((dependency) => !remaining.has(dependency)),
      )
      .sort();
    if (!ready.length) {
      throw new MigrationError("FOREIGN_KEY_CYCLE", "dependency-order");
    }
    for (const table of ready) {
      remaining.delete(table);
      order.push(table);
    }
  }
  return order;
}

function storageClass(value) {
  if (value === null) return "null";
  if (Buffer.isBuffer(value)) return "blob";
  if (typeof value === "string") return "text";
  if (typeof value === "number") return Number.isInteger(value) ? "integer" : "real";
  return "unsupported";
}

function convertValue(value, sourceType, targetColumn, tableName, columnName) {
  if (value === null) {
    if (targetColumn.is_nullable === "NO") {
      throw new MigrationError("NOT_NULL_VIOLATION", "value-conversion", {
        table: tableName,
        column: columnName,
      });
    }
    return null;
  }
  const type = String(targetColumn.data_type).toLowerCase();
  const sourceStorageClass = sourceType || storageClass(value);
  if (type === "text") {
    if (sourceStorageClass !== "text" || typeof value !== "string") {
      throw new MigrationError("UNSUPPORTED_STORAGE_CLASS", "value-conversion", {
        table: tableName,
        column: columnName,
      });
    }
    return value;
  }
  if (["bigint", "integer", "smallint"].includes(type)) {
    if (sourceStorageClass !== "integer" || typeof value !== "string") {
      throw new MigrationError("UNSUPPORTED_STORAGE_CLASS", "value-conversion", {
        table: tableName,
        column: columnName,
      });
    }
    if (!/^-?\d+$/.test(String(value))) {
      throw new MigrationError("INVALID_INTEGER", "value-conversion", {
        table: tableName,
        column: columnName,
      });
    }
    const integer = BigInt(value);
    const bounds = {
      bigint: [signedBigintMin, signedBigintMax],
      integer: [-(2n ** 31n), 2n ** 31n - 1n],
      smallint: [-(2n ** 15n), 2n ** 15n - 1n],
    }[type];
    if (integer < bounds[0] || integer > bounds[1]) {
      throw new MigrationError("NUMERIC_RANGE", "value-conversion", {
        table: tableName,
        column: columnName,
      });
    }
    return integer.toString();
  }
  if (type === "double precision") {
    if (!["integer", "real"].includes(sourceStorageClass) || typeof value !== "string") {
      throw new MigrationError("UNSUPPORTED_STORAGE_CLASS", "value-conversion", {
        table: tableName,
        column: columnName,
      });
    }
    const number = Number(value);
    if (!Number.isFinite(number)) {
      throw new MigrationError("NUMERIC_RANGE", "value-conversion", {
        table: tableName,
        column: columnName,
      });
    }
    return number;
  }
  if (type === "boolean") {
    if (sourceStorageClass !== "integer") {
      throw new MigrationError("UNSUPPORTED_STORAGE_CLASS", "value-conversion", {
        table: tableName,
        column: columnName,
      });
    }
    if (![0, 1, "0", "1", false, true].includes(value)) {
      throw new MigrationError("INVALID_BOOLEAN", "value-conversion", {
        table: tableName,
        column: columnName,
      });
    }
    return value === 1 || value === "1" || value === true;
  }
  if (
    type === "timestamp with time zone" &&
    tableName === "activityLogs" &&
    columnName === "createdAt"
  ) {
    if (sourceStorageClass !== "text" || typeof value !== "string") {
      throw new MigrationError("UNSUPPORTED_STORAGE_CLASS", "value-conversion", {
        table: tableName,
        column: columnName,
      });
    }
    try {
      return toPostgresTimestamptz(value);
    } catch (error) {
      if (!(error instanceof TypeError)) throw error;
      throw new MigrationError("INVALID_TIMESTAMP", "value-conversion", {
        table: tableName,
        column: columnName,
      });
    }
  }
  throw new MigrationError("UNSUPPORTED_TARGET_TYPE", "value-conversion", {
    table: tableName,
    column: columnName,
  });
}

async function readDestinationCounts(database, tableNames) {
  const counts = {};
  for (const table of tableNames) {
    let result;
    try {
      result = await databaseQuery(
        database,
        `SELECT COUNT(*) AS count FROM public.${identifierQuote(table)}`,
      );
    } catch (error) {
      throw fromDatabaseError(error, "destination-counts", table);
    }
    counts[table] = Number(result.rows[0].count);
  }
  return counts;
}

function timestampMicroseconds(value) {
  const milliseconds = Date.parse(value);
  if (!Number.isFinite(milliseconds)) return null;
  const fractional = /\.(\d{1,6})/.exec(value)?.[1] || "";
  const extraMicroseconds = BigInt(fractional.slice(3).padEnd(3, "0") || "0");
  return BigInt(milliseconds) * 1000n + extraMicroseconds;
}

function canonicalValue(value, column, tableName) {
  if (value === null) return null;
  const type = String(column.data_type).toLowerCase();
  if (["bigint", "integer", "smallint"].includes(type)) {
    try {
      return BigInt(value).toString();
    } catch {
      return null;
    }
  }
  if (type === "double precision") return Number(value);
  if (type === "boolean") return value === true || value === 1 || value === "1";
  if (type === "timestamp with time zone" && tableName === "activityLogs") {
    if (typeof value === "bigint") return value;
    if (value instanceof Date) return BigInt(value.getTime()) * 1000n;
    return timestampMicroseconds(String(value));
  }
  return value;
}

function valuesEqual(sourceValue, destinationValue, column, tableName) {
  const source = canonicalValue(sourceValue, column, tableName);
  const destination = canonicalValue(destinationValue, column, tableName);
  if (typeof source === "bigint" || typeof destination === "bigint") {
    return typeof source === "bigint" && typeof destination === "bigint" && source === destination;
  }
  if (typeof source === "number" && typeof destination === "number") {
    return Object.is(source, destination) || source === destination;
  }
  return source === destination;
}

function keyForRow(row, keyColumns) {
  return JSON.stringify(keyColumns.map((column) => row[column]));
}

async function readDestinationRows(database, table, columns) {
  const expressions = columns.map((column) => {
    if (column.data_type === "timestamp with time zone" && table.name === "activityLogs") {
      return `ROUND(EXTRACT(EPOCH FROM ${identifierQuote(column.column_name)}) * 1000000)::text AS ${identifierQuote(`__migration_timestamp_${column.ordinal_position}`)}`;
    }
    return identifierQuote(column.column_name);
  });
  const query = await databaseQuery(
    database,
    `SELECT ${expressions.join(", ")} FROM public.${identifierQuote(table.name)}`,
  );
  return query.rows.map((row) => {
    const normalized = { ...row };
    for (const column of columns) {
      if (column.data_type === "timestamp with time zone" && table.name === "activityLogs") {
        normalized[column.column_name] =
          row[`__migration_timestamp_${column.ordinal_position}`] === null
            ? null
            : BigInt(row[`__migration_timestamp_${column.ordinal_position}`]);
        delete normalized[`__migration_timestamp_${column.ordinal_position}`];
      }
    }
    return normalized;
  });
}

async function reconcile(database, source, destinationSchema, insertedByTable = {}) {
  const result = [];
  let allMatch = true;
  for (const table of source.tables) {
    const columns = destinationSchema.columns
      .filter((column) => column.table_name === table.name)
      .sort((left, right) => Number(left.ordinal_position) - Number(right.ordinal_position));
    const destinationRows = await readDestinationRows(database, table, columns);
    const destinationByKey = new Map(
      destinationRows.map((row) => [keyForRow(row, table.primaryKeyColumns), row]),
    );
    const sourceByKey = new Map(
      table.rows.map((row) => [keyForRow(row, table.primaryKeyColumns), row]),
    );
    let valueMismatches = 0;
    let missingPrimaryKeys = 0;
    for (const [key, sourceRow] of sourceByKey) {
      const destinationRow = destinationByKey.get(key);
      if (!destinationRow) {
        missingPrimaryKeys += 1;
        continue;
      }
      for (const sourceColumn of table.columns) {
        const targetColumn = columns.find((column) => column.column_name === sourceColumn.name);
        if (
          !valuesEqual(
            sourceRow[sourceColumn.name],
            destinationRow[sourceColumn.name],
            targetColumn,
            table.name,
          )
        ) {
          valueMismatches += 1;
        }
      }
    }
    const extraPrimaryKeys = [...destinationByKey.keys()].filter(
      (key) => !sourceByKey.has(key),
    ).length;
    const countsMatch = destinationRows.length === table.count;
    const keysMatch = missingPrimaryKeys === 0 && extraPrimaryKeys === 0;
    const valuesMatch = valueMismatches === 0;
    allMatch = allMatch && countsMatch && keysMatch && valuesMatch;
    result.push({
      table: table.name,
      sourceRows: table.count,
      destinationRows: destinationRows.length,
      insertedRows: Number(insertedByTable[table.name] || 0),
      countsMatch,
      keysMatch,
      valuesMatch,
      missingPrimaryKeys,
      extraPrimaryKeys,
      valueMismatches,
    });
  }
  return { allMatch, tables: result };
}

function preflightValues(source, destinationSchema) {
  const columnsByTable = new Map();
  for (const column of destinationSchema.columns) {
    if (!columnsByTable.has(column.table_name)) columnsByTable.set(column.table_name, []);
    columnsByTable.get(column.table_name).push(column);
  }
  const convertedRowsByTable = new Map();
  for (const table of source.tables) {
    const targetColumns = columnsByTable.get(table.name) || [];
    const convertedRows = table.rows.map((row) => {
      const converted = {};
      for (const sourceColumn of table.columns) {
        const targetColumn = targetColumns.find(
          (column) => column.column_name === sourceColumn.name,
        );
        converted[sourceColumn.name] = convertValue(
          row[sourceColumn.name],
          row.__sourceTypes[sourceColumn.name],
          targetColumn,
          table.name,
          sourceColumn.name,
        );
      }
      if (table.name === "grades" && !table.columns.some((column) => column.name === "maxPoints")) {
        converted.maxPoints = 100;
      }
      return converted;
    });
    convertedRowsByTable.set(table.name, convertedRows);
  }
  return convertedRowsByTable;
}

function assertNoAbort(signal) {
  if (signal?.aborted) throw new MigrationError("MIGRATION_INTERRUPTED", "import");
}

async function insertRows(
  database,
  source,
  destinationSchema,
  order,
  convertedRowsByTable,
  signal,
) {
  const insertedByTable = {};
  for (const tableName of order) {
    assertNoAbort(signal);
    const table = source.tables.find((item) => item.name === tableName);
    const columns = destinationSchema.columns
      .filter((column) => column.table_name === tableName)
      .sort((left, right) => Number(left.ordinal_position) - Number(right.ordinal_position));
    const values = convertedRowsByTable.get(tableName) || [];
    const targetColumns = columns.map((column) => column.column_name);
    const identityColumns = columns.filter((column) => column.is_identity === "YES");
    let inserted = 0;
    for (let offset = 0; offset < values.length; offset += batchSize) {
      assertNoAbort(signal);
      const batch = values.slice(offset, offset + batchSize);
      const parameters = [];
      const tuples = batch.map((row) => {
        const placeholders = targetColumns.map((column) => {
          parameters.push(row[column]);
          return `$${parameters.length}`;
        });
        return `(${placeholders.join(", ")})`;
      });
      const identityClause = identityColumns.length ? " OVERRIDING SYSTEM VALUE" : "";
      try {
        const insertedResult = await databaseQuery(
          database,
          `INSERT INTO public.${identifierQuote(tableName)}
           (${targetColumns.map(identifierQuote).join(", ")})${identityClause}
           VALUES ${tuples.join(", ")}`,
          parameters,
        );
        inserted += Number(insertedResult.rowCount ?? batch.length);
      } catch (error) {
        throw fromDatabaseError(error, "insert", tableName);
      }
    }
    insertedByTable[tableName] = inserted;
  }
  return insertedByTable;
}

async function syncSequences(database, destinationSchema) {
  let sequencesSynced = 0;
  for (const column of destinationSchema.columns.filter(
    (item) => item.is_identity === "YES" || String(item.column_default || "").includes("nextval("),
  )) {
    const tableReference = `"public"."${column.table_name}"`;
    const sequenceResult = await databaseQuery(
      database,
      "SELECT pg_get_serial_sequence($1, $2) AS sequence",
      [tableReference, column.column_name],
    );
    const sequence = sequenceResult.rows[0]?.sequence;
    if (!sequence) continue;
    const maximumResult = await databaseQuery(
      database,
      `SELECT MAX(${identifierQuote(column.column_name)}) AS maximum
       FROM public.${identifierQuote(column.table_name)}`,
    );
    const maximum = maximumResult.rows[0]?.maximum;
    if (maximum !== null && maximum !== undefined) {
      await databaseQuery(database, "SELECT setval($1::regclass, $2::bigint, true)", [
        sequence,
        String(maximum),
      ]);
      sequencesSynced += 1;
    }
  }
  return sequencesSynced;
}

function publicReport({
  source,
  order,
  reconciliation,
  insertedByTable = {},
  dryRun,
  idempotent,
  sequencesSynced,
}) {
  const namedIndexes = source.indexes.filter(
    (index) => !index.name.startsWith("sqlite_autoindex_"),
  ).length;
  return {
    status: dryRun ? "DRY_RUN" : idempotent ? "ALREADY_IDENTICAL" : "IMPORTED",
    sourceSha256: source.hash,
    sourceTables: source.tables.length,
    sourceColumns: source.columnCount,
    sourceRows: source.rowCount,
    migrationOrder: order,
    schemaValidation: {
      tables: source.tables.length,
      columns: source.columnCount,
      primaryKeys: source.tables.length,
      foreignKeys: source.foreignKeys.length,
      uniqueEnforcers: source.uniqueDefinitions.length,
      checks: source.checks,
      postgresChecks: Number(source.checks) + 1,
      namedIndexes,
      defaults: source.defaultCount,
      sourceIntegrity: "ok",
      sourceForeignKeyViolations: 0,
      sourceUniqueViolationGroups: 0,
    },
    dryRun: Boolean(dryRun),
    idempotent: Boolean(idempotent),
    sequencesSynced: Number(sequencesSynced || 0),
    tables: reconciliation.tables.map((table) => ({
      ...table,
      insertedRows: Number(insertedByTable[table.table] || 0),
    })),
    reconciled: reconciliation.allMatch,
  };
}

function assertLocalPostgresUrl(connectionString) {
  let url;
  try {
    url = new URL(connectionString);
  } catch {
    throw new MigrationError("INVALID_DESTINATION_URL", "destination-configuration");
  }
  const hostname = url.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (
    !["postgres:", "postgresql:"].includes(url.protocol) ||
    !["localhost", "127.0.0.1", "::1"].includes(hostname)
  ) {
    throw new MigrationError("NON_LOCAL_DESTINATION_REFUSED", "destination-configuration");
  }
}

export async function migrateSqliteToPostgres({
  sourcePath,
  expectedSourceSha256,
  destination,
  dryRun = false,
  execute = false,
  signal,
}) {
  if (typeof sourcePath !== "string" || !sourcePath.trim()) {
    throw new MigrationError("SOURCE_PATH_REQUIRED", "configuration");
  }
  if (!destination || typeof destination.query !== "function") {
    throw new MigrationError("DESTINATION_REQUIRED", "configuration");
  }
  if (!/^[a-f\d]{64}$/i.test(expectedSourceSha256 || "")) {
    throw new MigrationError("SOURCE_SHA256_REQUIRED", "configuration");
  }
  if (dryRun && execute) {
    throw new MigrationError("MIGRATION_MODE_CONFLICT", "configuration");
  }
  const previewOnly = dryRun || !execute;

  let canonicalSource;
  try {
    canonicalSource = await fs.promises.realpath(path.resolve(sourcePath));
  } catch {
    throw new MigrationError("SOURCE_UNAVAILABLE", "configuration");
  }
  let canonicalOriginal = originalDatabasePath;
  try {
    canonicalOriginal = await fs.promises.realpath(originalDatabasePath);
  } catch {
    canonicalOriginal = originalDatabasePath;
  }
  if (canonicalSource.toLowerCase() === canonicalOriginal.toLowerCase()) {
    throw new MigrationError("ORIGINAL_DATABASE_REFUSED", "configuration");
  }
  const sourceStats = await fs.promises.stat(canonicalSource);
  if (!sourceStats.isFile()) throw new MigrationError("SOURCE_NOT_FILE", "configuration");
  try {
    const originalStats = await fs.promises.stat(canonicalOriginal);
    if (
      sourceStats.ino !== 0 &&
      originalStats.ino !== 0 &&
      sourceStats.dev === originalStats.dev &&
      sourceStats.ino === originalStats.ino
    ) {
      throw new MigrationError("ORIGINAL_DATABASE_REFUSED", "configuration");
    }
  } catch (error) {
    if (error instanceof MigrationError) throw error;
  }
  const actualHash = await sha256File(canonicalSource);
  if (actualHash.toLowerCase() !== expectedSourceSha256.toLowerCase()) {
    throw new MigrationError("SOURCE_SHA256_MISMATCH", "source-verification");
  }

  let sourceDatabase;
  let queryDatabase = destination;
  let acquiredClient = false;
  let transactionOpen = false;
  let releaseWithError = false;
  let currentStage = "source-preflight";
  try {
    if (
      typeof destination.connect === "function" &&
      typeof destination.end === "function" &&
      typeof destination.totalCount === "number"
    ) {
      queryDatabase = await destination.connect();
      acquiredClient = true;
    }
    sourceDatabase = await openSqliteReadOnly(canonicalSource);
    const source = await readSource(sourceDatabase, actualHash);
    if ((await sha256File(canonicalSource)) !== actualHash) {
      throw new MigrationError("SOURCE_CHANGED_DURING_SCAN", "source-verification");
    }
    const sourceFingerprint = sourceSchemaFingerprint(source.tables);
    const supportedColumnCount = supportedSourceSchemas.get(sourceFingerprint);
    const programTable = source.tables.find((table) => table.name === "programs");
    const gradeTable = source.tables.find((table) => table.name === "grades");
    const hasDurationYears = programTable?.columns.some(
      (column) => column.name === "durationYears",
    );
    const hasSyntheticMarker = gradeTable?.columns.some(
      (column) => column.name === "syntheticMarker",
    );
    const announcementTable = source.tables.find((table) => table.name === "announcements");
    const applicationTable = source.tables.find(
      (table) => table.name === "studentRegistrationApplications",
    );
    const hasAnnouncementLifecycleColumns =
      announcementTable?.columns.some((column) => column.name === "status") &&
      announcementTable?.columns.some((column) => column.name === "publishAt") &&
      announcementTable?.columns.some((column) => column.name === "archivedAt");
    const hasReenrollmentDecisionColumns =
      applicationTable?.columns.some((column) => column.name === "eligibilityStatus") &&
      applicationTable?.columns.some((column) => column.name === "eligibilityReason") &&
      applicationTable?.columns.some((column) => column.name === "decidedAt") &&
      applicationTable?.columns.some((column) => column.name === "decidedBy");
    const lifecycleColumnAdjustment =
      (hasAnnouncementLifecycleColumns ? 3 : 0) +
      (hasReenrollmentDecisionColumns ? 4 : 0);
    const supportedNewLayout =
      source.columnCount === (hasSyntheticMarker ? 262 : 261) + lifecycleColumnAdjustment &&
      hasDurationYears &&
      !supportedColumnCount;
    const supportedLegacyLayout =
      (source.columnCount === 259 || source.columnCount === 260) &&
      programTable &&
      source.tableNames.length === 29 &&
      programTable.columns.some((column) => column.name === "name");
    const hasStep2RequestTables = [
      "studentRequestTypes",
      "studentRequests",
      "studentRequestHistory",
    ].every((tableName) => source.tableNames.includes(tableName));
    const supportedStep2Layout =
      source.tableNames.length === 32 &&
      source.columnCount === (hasSyntheticMarker ? 289 : 288) + lifecycleColumnAdjustment &&
      hasDurationYears &&
      hasStep2RequestTables;
    const supportedStep2LegacyLayout =
      source.tableNames.length === 32 &&
      source.columnCount === (hasSyntheticMarker ? 288 : 287) + lifecycleColumnAdjustment &&
      hasDurationYears &&
      hasStep2RequestTables;
    if (
      (source.tableNames.length !== 29 && source.tableNames.length !== 32) ||
      (!supportedNewLayout &&
        !supportedStep2Layout &&
        !supportedStep2LegacyLayout &&
        !supportedLegacyLayout &&
        (supportedColumnCount === undefined || source.columnCount !== supportedColumnCount))
    ) {
      throw new MigrationError("SOURCE_SCHEMA_UNEXPECTED", "source-preflight");
    }
    currentStage = "destination-schema";
    const destinationSchema = await readDestinationSchema(queryDatabase);
    validateDestinationSchema(source, destinationSchema);
    currentStage = "value-conversion";
    const convertedRowsByTable = preflightValues(source, destinationSchema);
    currentStage = "dependency-order";
    const order = topologicalTableOrder(source.tables);
    currentStage = "destination-counts";
    const destinationCounts = await readDestinationCounts(queryDatabase, source.tableNames);
    const destinationRowCount = Object.values(destinationCounts).reduce(
      (sum, count) => sum + count,
      0,
    );

    if (destinationRowCount > 0) {
      const reconciliation = await reconcile(queryDatabase, source, destinationSchema);
      if (reconciliation.allMatch) {
        if (previewOnly) {
          return publicReport({
            source,
            order,
            reconciliation,
            dryRun: previewOnly,
            idempotent: true,
          });
        }
        return publicReport({
          source,
          order,
          reconciliation,
          dryRun: previewOnly,
          idempotent: true,
        });
      }
      throw new MigrationError("DESTINATION_CONFLICT", "destination-preflight");
    }

    const emptyReconciliation = {
      allMatch: source.rowCount === 0,
      tables: source.tables.map((table) => ({
        table: table.name,
        sourceRows: table.count,
        destinationRows: 0,
        insertedRows: 0,
        countsMatch: table.count === 0,
        keysMatch: table.count === 0,
        valuesMatch: table.count === 0,
        missingPrimaryKeys: table.count,
        extraPrimaryKeys: 0,
        valueMismatches: 0,
      })),
    };
    if (previewOnly) {
      return publicReport({
        source,
        order,
        reconciliation: emptyReconciliation,
        dryRun: previewOnly,
        idempotent: false,
      });
    }

    assertNoAbort(signal);
    currentStage = "transaction";
    await databaseQuery(queryDatabase, "BEGIN");
    transactionOpen = true;
    let insertedByTable;
    try {
      insertedByTable = await insertRows(
        queryDatabase,
        source,
        destinationSchema,
        order,
        convertedRowsByTable,
        signal,
      );
      const inTransactionReconciliation = await reconcile(
        queryDatabase,
        source,
        destinationSchema,
        insertedByTable,
      );
      if (!inTransactionReconciliation.allMatch) {
        throw new MigrationError("RECONCILIATION_FAILED", "pre-commit");
      }
      const sequencesSynced = await syncSequences(queryDatabase, destinationSchema);
      assertNoAbort(signal);
      const hashAfterImport = await sha256File(canonicalSource);
      if (hashAfterImport !== actualHash) {
        throw new MigrationError("SOURCE_CHANGED_DURING_IMPORT", "pre-commit");
      }
      try {
        await closeSqlite(sourceDatabase);
        sourceDatabase = null;
      } catch {
        throw new MigrationError("SOURCE_CLOSE_FAILED", "pre-commit");
      }
      if ((await sha256File(canonicalSource)) !== actualHash) {
        throw new MigrationError("SOURCE_CHANGED_DURING_IMPORT", "pre-commit");
      }
      try {
        await databaseQuery(queryDatabase, "COMMIT");
      } catch {
        transactionOpen = false;
        releaseWithError = true;
        try {
          await databaseQuery(queryDatabase, "ROLLBACK");
        } catch {
          // A lost commit response must be reconciled before any retry.
        }
        throw new MigrationError("COMMIT_OUTCOME_UNKNOWN", "commit");
      }
      transactionOpen = false;

      const finalReconciliation = await reconcile(
        queryDatabase,
        source,
        destinationSchema,
        insertedByTable,
      );
      if (!finalReconciliation.allMatch) {
        throw new MigrationError("POST_COMMIT_RECONCILIATION_FAILED", "post-commit");
      }
      return publicReport({
        source,
        order,
        reconciliation: finalReconciliation,
        insertedByTable,
        dryRun: false,
        idempotent: false,
        sequencesSynced,
      });
    } catch (error) {
      if (transactionOpen) {
        try {
          await databaseQuery(queryDatabase, "ROLLBACK");
          transactionOpen = false;
        } catch {
          releaseWithError = true;
          throw new MigrationError("ROLLBACK_FAILED", "rollback");
        }
      }
      if (error instanceof MigrationError) throw error;
      throw fromDatabaseError(error, "import");
    }
  } catch (error) {
    if (error instanceof MigrationError) throw error;
    throw fromDatabaseError(error, currentStage);
  } finally {
    try {
      if (sourceDatabase) {
        try {
          await closeSqlite(sourceDatabase);
        } catch {
          if (!transactionOpen) throw new MigrationError("SOURCE_CLOSE_FAILED", "cleanup");
        }
      }
    } finally {
      if (acquiredClient) {
        queryDatabase.release(
          releaseWithError
            ? new Error("Migration transaction connection reset required.")
            : undefined,
        );
      }
    }
  }
}

export function validateLocalPostgresDestination(connectionString) {
  assertLocalPostgresUrl(connectionString);
}

export function renderMigrationReport(report, error) {
  const rows = report?.tables || [];
  const reconciliationStatus = (matches) =>
    report?.dryRun && !report?.idempotent ? "NOT TESTED" : matches ? "PASS" : "FAIL";
  const tableRows = rows
    .map(
      (table) =>
        `| \`${table.table}\` | ${table.sourceRows} | ${table.destinationRows} | ${table.insertedRows} | ${reconciliationStatus(table.countsMatch)} | ${reconciliationStatus(table.keysMatch)} | ${reconciliationStatus(table.valuesMatch)} | ${report?.dryRun && !report?.idempotent ? "— / — / —" : `${table.missingPrimaryKeys} / ${table.extraPrimaryKeys} / ${table.valueMismatches}`} |`,
    )
    .join("\n");
  const status = error
    ? "FAIL"
    : report?.dryRun
      ? "PASS — DRY RUN"
      : report?.idempotent
        ? "PASS — ALREADY IDENTICAL"
        : "PASS — IMPORTED";
  const safeError = error
    ? `\`${error.code || "MIGRATION_FAILED"}\` at \`${error.stage || "unknown"}\`${error.table ? ` (table \`${error.table}\`)` : ""}${error.column ? ` (column \`${error.column}\`)` : ""}.`
    : "None.";
  return `# PIAT Local SQLite-to-PostgreSQL Migration Report

## Result

**${status}**

- Source SHA-256: \`${report?.sourceSha256 || "not verified"}\`
- Source inventory: ${report?.sourceTables ?? "unknown"} tables, ${report?.sourceColumns ?? "unknown"} columns, ${report?.sourceRows ?? "unknown"} rows
- Data import performed: ${report && !report.dryRun && !report.idempotent ? "yes" : "no"}
- Idempotent identical-source rerun: ${report?.idempotent ? "yes" : "no"}
- Reconciliation: ${report?.dryRun && !report?.idempotent ? "NOT TESTED — preview only" : report?.reconciled ? "PASS" : "FAIL"}
- Sequences synchronized: ${report?.sequencesSynced ?? "not tested"}
- Safe error: ${safeError}

## Schema and source-integrity checks

| Check | Result |
|---|---:|
| Tables / columns | ${report?.schemaValidation?.tables ?? "NOT TESTED"} / ${report?.schemaValidation?.columns ?? "NOT TESTED"} |
| Primary keys | ${report?.schemaValidation?.primaryKeys ?? "NOT TESTED"} |
| Foreign keys | ${report?.schemaValidation?.foreignKeys ?? "NOT TESTED"} |
| Unique enforcers | ${report?.schemaValidation?.uniqueEnforcers ?? "NOT TESTED"} |
| Source / PostgreSQL checks | ${report?.schemaValidation?.checks ?? "NOT TESTED"} / ${report?.schemaValidation?.postgresChecks ?? "NOT TESTED"} (approved rating-only check included) |
| Named indexes / defaults | ${report?.schemaValidation?.namedIndexes ?? "NOT TESTED"} / ${report?.schemaValidation?.defaults ?? "NOT TESTED"} |
| Source integrity / FK violations / duplicate groups | ${report?.schemaValidation?.sourceIntegrity ?? "NOT TESTED"} / ${report?.schemaValidation?.sourceForeignKeyViolations ?? "NOT TESTED"} / ${report?.schemaValidation?.sourceUniqueViolationGroups ?? "NOT TESTED"} |

## Table migration order

${report?.migrationOrder?.length ? report.migrationOrder.map((table, index) => `${index + 1}. \`${table}\``).join("\n") : "Not available."}

## Reconciliation

| Table | Source rows | Destination rows | Inserted rows | Count | Primary keys | Values | Missing / extra keys / value mismatches |
|---|---:|---:|---:|---|---|---|---|
${tableRows || "| Not run | — | — | — | — | — | — |"}

The report contains aggregate counts and safe error locations only. It does not contain row values, student PII, password hashes, setting contents, questionnaire text, or encrypted batch credentials.
`;
}
