# PIAT Academic Remarks and Synthetic Provenance Cleanup

## Database and inspection

- Database verified: `database/piat.db` (`C:\capstone2-main\database\piat.db`). The backend resolves this path by default; neither `PIAT_DB_PATH` nor `DATABASE_URL` is set in the current environment.
- The database and several related Joyce-history files were already modified in the worktree before this cleanup began. The cleanup preserves that existing state and is limited to the approved academic-remarks changes.
- Grade schema inspection found no existing provenance field. Inspection found 1,196 grade remarks containing the explicitly recognized marker `[SYNTHETIC-DEMO:JOYCE-HISTORY]`. These are the only marker-bearing grade remarks; no unknown or ambiguous marker and no ordinary bracketed academic remark was found in the `grades.remarks` field.
- Other recognized marker-bearing database fields were left out of scope: `[MOCK-DATA:PIAT-SYSTEM-TEST]` appears in 180 `students.reviewNote` values, and `[SYNTHETIC-DEMO:JOYCE-HISTORY]` appears in one academic-year name, 14 section names, and three semester codes. Those values are not academic grade remarks and are not changed.
- The 1,196 affected rows are all finalized: 966 have the remaining remark `Passed`, and 230 have `Failed`. Their stored grade values range from 61 to 97. None contains only the marker.
- Before applying the schema change, the proposed change is a nullable `grades.syntheticMarker TEXT` field. It keeps provenance directly associated with its original grade record without changing the table inventory. Normal grade API responses will omit this field; provenance retrieval will be admin-authorized.

## Backup and baseline

- Timestamped database backup: `database/backups/piat.db.academic-remarks-20261210T021950251.sqlite`
- Original database SHA-256: `5f8c7979153a6885f3a7d99d6dd700c476fc1f5b1cd401588c0d1fb01ea51817`
- Backup SHA-256: `74065272c52ee08ca047f557fe2270eea723b2f87c560acd75d27175bb48a484`
- Affected-record baseline (IDs, grade values, original remarks, statuses, periods, and components): `database/backups/piat.db.academic-remarks-20261210T021950251.original-grades.json`
- Source and backup SQLite integrity checks returned `ok`; both foreign-key checks returned zero violations. The backup's affected rows matched the live database at backup time.

## Migration and validation

### Applied change

- Applied to the verified local database only: `C:\capstone2-main\database\piat.db`.
- Added nullable `grades.syntheticMarker TEXT` in SQLite and PostgreSQL. The provenance value stays on the original grade row; ordinary grade and gradebook API responses omit it. Provenance is available through admin-authorized `GET /api/admin/grade-provenance`.
- Separated 1,196 recognized markers: 966 remarks now read `Passed`; 230 now read `Failed`. No marker-only records were found. No unknown or ambiguous markers were found in grade remarks, and no ordinary bracketed grade remarks were changed.
- After cleanup, there are 1,196 Joyce provenance values and zero recognized Joyce markers left in `grades.remarks`. Other recognized marker-bearing, non-grade fields listed above remain unchanged.
- The affected grade values, statuses, periods, types, components, maximum points, submission timestamps, and record IDs match the baseline manifest. The eight pre-existing Joyce Cruz grade rows remain unchanged. The sampled table counts remain: students 217, faculty 22, subject offerings 1,149, enrollments 4,644, grades 4,615, and attendance 2,967.
- Post-migration database SHA-256: `c6f1b27cef780b19db70acee480a4bd3219cbd0445f616e7fc0f1dbfd45a0e27`.
- The actual-database migration reported integrity `ok` and zero foreign-key violations. Its repeat run extracted zero additional rows and left the database hash unchanged. The focused migration tests also cover rollback, idempotency, unknown/ordinary bracketed text, and marker-only remarks.

### Application and export coverage

- Grade and gradebook API responses omit provenance; the admin audit endpoint retains it behind the admin role check. Academic pages using these shared APIs receive the cleaned remarks.
- Automated export assertions verified clean academic remarks in generated PDF, DOCX, and XLSX gradebook exports. The DOCX remains an editable document and XLSX retains gradebook columns/headers. Exports also retain the existing student, subject, and period data used by the report.
- Validation results:
  - Complete backend suite: **83 passed, 0 failed**.
  - PostgreSQL/PGlite suite: **8 passed, 0 failed**.
  - Focused schema-integration, PostgreSQL, and SQLite-to-PostgreSQL migration tests: **20 passed, 0 failed**.
  - Targeted ESLint: **passed**.
  - `npx tsc --noEmit -p frontend\tsconfig.json`: **passed**.
  - `npm run build`: **passed**.
  - SQLite integrity and foreign-key checks: **passed** (`ok`; zero violations).

### Task-specific files and records

- Application/schema: `backend/db.js`, `backend/index.js`, `backend/grades/provenance.js`, `backend/migration/cleanup-academic-remarks-provenance.mjs`, `backend/migration/integrate-joyce-cruz-history-actual.mjs`, `backend/migration/sqlite-to-postgres.mjs`, and `database/postgres/schema.sql`.
- Tests: `backend/tests/academic-remarks-provenance.test.mjs`, `backend/tests/step4-exports.test.mjs`, `backend/tests/joyce-history-demo.test.mjs`, `backend/tests/postgres-integration.test.mjs`, and `backend/tests/sqlite-to-postgres-migration.test.mjs`.
- Database records changed: only the 1,196 affected `grades` rows had `remarks` cleaned and `syntheticMarker` populated. No grade values, grade statuses, or unrelated records were changed by this cleanup.

## Rollback

- To transactionally restore the 1,196 original remarks and clear their provenance values while retaining the nullable schema column, run from the repository root:
  `node backend/migration/cleanup-academic-remarks-provenance.mjs --rollback --manifest database/backups/piat.db.academic-remarks-20261210T021950251.original-grades.json`
- For complete file-level restoration to the backed-up pre-migration database, stop application processes, preserve a separate copy of the current database, then restore `database/backups/piat.db.academic-remarks-20261210T021950251.sqlite` to `database/piat.db`. Verify the restored file against the original SHA-256 above. The rollback script validates original grade values and statuses before changing rows.

## Limitations

- Export tests verify document generation and extracted content; PDF pagination/table layout was not manually reviewed in a document viewer.
- Unknown/ambiguous marker counts are zero for `grades.remarks`; recognized markers in other database fields were intentionally not modified.
- No hosted or production database was accessed or changed.
