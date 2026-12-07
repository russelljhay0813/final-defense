# PIAT Capstone System Validation Cleanup Report

## Assessment

The reported backend failures and faculty-grade TypeScript errors are resolved. The full backend suite passes, TypeScript passes, and the production frontend build succeeds. Full lint now completes after excluding dependencies and generated/local state, but it still reports pre-existing violations elsewhere in the repository. No deployment or production-release work was performed.

## Issues Investigated and Fixes

### SQLite-to-PostgreSQL migration

- The authoritative SQLite schema is established in [backend/db.js](./backend/db.js): table creation includes `grades.maxPoints`, and schema upgrade logic adds it to older databases. [database/postgres/schema.sql](./database/postgres/schema.sql) also defines this column. The current schema is therefore 29 tables and 260 columns; the supported legacy layout has 29 tables and 259 columns and omits only `grades.maxPoints`.
- Migration preflight previously hard-coded 29/259 and rejected the current schema before migration validation. It now fingerprints ordered table/column names and accepts only the verified current and legacy layouts. An unknown layout is rejected before destination writes. This preserves strict validation rather than accepting arbitrary column counts.
- Once preflight passed, schema comparison exposed that SQLite's named `idx_grades_component_unique` index was represented in PostgreSQL as an unnamed inline unique constraint. The PostgreSQL schema now gives that constraint the matching name; uniqueness remains enforced once, and migration index validation passes.
- Migration row-count assertions were tied to 15,322 rows even though the copied local fixture currently contains 15,457. Tests now independently count rows in the read-only disposable source copy and compare the migration result with that count.
- Tests cover current and legacy schema preview, rejection of an unknown layout, approved import, reconciliation/idempotent rerun, CLI approval, rollback paths, timestamp validation, and source integrity.

### Registrar Applications

- The test fixture copies the local SQLite database. It now removes application associations from the disposable copy and asserts the fixture starts empty before adding its 105 synthetic applications.
- This isolates expected totals and sort order from pre-existing records and timestamps without changing actual applications. Sorting, filters, approval/rejection behavior, CSV export, counts, and authorization remain covered.

### Faculty Grades TypeScript

- [faculty.grades.tsx](./frontend/src/routes/dashboard/faculty.grades.tsx) now imports the existing `GradeEntry` API type.
- The score map is typed as `Record<string, Record<string, string>>`, matching the actual student-ID → period/assessment-key → score structure used when loading, rendering, and submitting grades.
- The already-narrowed grading period is used directly. Grading calculations and submission behavior were not changed.

### Lint traversal

- [eslint.config.js](./eslint.config.js) now globally ignores dependency, generated build/cache, test-output, and local tool-state directories while leaving backend, web, and `mobile_build` source paths included. The generated `frontend/src/routeTree.gen.ts` is excluded.
- [.prettierrc](./.prettierrc) now uses `endOfLine: "auto"` to avoid platform-specific CRLF-only lint noise without rewriting source files.
- The existing root `npm run lint` script remains `eslint .`; its full traversal now completes. Cleanup-touched source files pass targeted lint.

## Files Modified

- [backend/migration/sqlite-to-postgres.mjs](./backend/migration/sqlite-to-postgres.mjs)
- [database/postgres/schema.sql](./database/postgres/schema.sql)
- [backend/tests/sqlite-to-postgres-migration.test.mjs](./backend/tests/sqlite-to-postgres-migration.test.mjs)
- [backend/tests/postgres-integration.test.mjs](./backend/tests/postgres-integration.test.mjs)
- [backend/tests/registrar-applications.test.mjs](./backend/tests/registrar-applications.test.mjs)
- [frontend/src/routes/dashboard/faculty.grades.tsx](./frontend/src/routes/dashboard/faculty.grades.tsx)
- [eslint.config.js](./eslint.config.js)
- [.prettierrc](./.prettierrc)
- [PIAT_CAPSTONE_SYSTEM_VALIDATION_CLEANUP_REPORT.md](./PIAT_CAPSTONE_SYSTEM_VALIDATION_CLEANUP_REPORT.md)

## Validation Results

| Validation | Result |
|---|---|
| Full backend suite (`npm --prefix backend test`) | Passed: 70/70 |
| SQLite-to-PostgreSQL migration suite | Passed: 13/13 |
| Registrar Applications suite | Passed: 8/8 |
| Analytics regression tests | Passed: 3/3 |
| Registrar Reports tests | Passed: 10/10 |
| PostgreSQL/PGlite integration tests | Passed: 5/5 |
| Frontend TypeScript (`npx tsc --noEmit -p frontend\\tsconfig.json`) | Passed |
| Targeted lint on cleanup-touched source files | Passed |
| Production build (`npm run build`) | Passed |
| Full lint (`npm run lint`) | Completed in 110.6 seconds; 799 errors and 13 warnings remain |
| `git diff --check` | Passed; Git emitted only existing line-ending normalization notices |

The isolated full-suite rerun passed. An earlier run overlapped the full suite with other CPU-heavy validation commands and caused isolated test servers to exceed their startup windows; those failures did not reproduce when the backend suite ran alone.

### Remaining lint findings

The full lint command completes but exits nonzero due to repository-wide pre-existing findings, including Prettier formatting violations and `no-explicit-any` errors; the output also contains React Hook dependency warnings. The files changed for this cleanup pass lint cleanly. The unrelated violations were not hidden, disabled, or mass-formatted because doing so would create broad unrelated changes.

## Analytics and Permissions Regression

The complete suite includes analytics checks for direct SQL reconciliation, current/historical academic filters, distinct student versus subject-enrollment counts, grade calculation, and the zero-ungraded-count correction. Admin and Registrar access remains allowed; Faculty and Student direct requests to the protected analytics endpoint remain denied.

## Data Protection

All migration writes use disposable PostgreSQL/PGlite targets; source changes for schema-layout tests are made to disposable SQLite copies. The migration test verifies the original SQLite source hash is unchanged throughout its run. Registrar Application tests delete rows only from their disposable copy. No production or hosted database was used, and no deployment was performed.

## Overall Capstone Validation Assessment

Backend regressions, migration compatibility, Registrar Applications isolation, TypeScript, and production build are validated successfully. Analytics and portal authorization regressions remain covered by passing tests. The remaining limitation is repository-wide lint debt (799 errors and 13 warnings), which is documented and not suppressed. The system is substantially more reliable for capstone evaluation, but a completely clean lint gate still requires a separately scoped cleanup of the existing violations.
