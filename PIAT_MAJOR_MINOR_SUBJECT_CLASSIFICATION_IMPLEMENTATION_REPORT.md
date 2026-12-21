# PIAT Major/Minor Subject Classification Implementation Report

## Summary

Implemented program-specific Major/Minor classification on curriculum assignments. The Registrar searches the existing subject catalog using an in-dialog paginated picker, can select multiple subjects for a batch, undo the latest selection before saving, and apply one Major/Minor classification to the entire batch. New enrollment records snapshot the classification so later curriculum edits do not rewrite historical COR, enrollment, or academic-history labels.

## Database and Data Integrity

- Added nullable `classification` fields to `curriculum` and `enrollments`.
- Added safe SQLite and PostgreSQL startup migrations. The PostgreSQL schema definition includes both fields.
- `curriculum.classification` accepts only `Major` or `Minor` through the API. Existing assignments remain `NULL` and display as **Unclassified**.
- New enrollments copy the classification from the matching program, year, semester, and subject curriculum assignment. Existing enrollment snapshots are not backfilled.
- Classification is stored on the curriculum-program assignment, not on the global subject, so the same subject can differ across programs.
- Curriculum deletion is rejected when matching academic enrollments exist. Editing a classification does not change existing enrollment snapshots.
- No grades, historical enrollment statuses, or attendance records are updated.
- No classification was inferred from subject code, title, or units.

### Existing Local Data

Read-only inspection of the local `database/piat.db` found **185 curriculum assignments** and no classification column at inspection time. After the additive migration, these assignments will remain `NULL` and display as **Unclassified** until classified by the Registrar. Existing enrollment snapshots likewise remain `NULL`.

This count describes the local workspace database only; production database contents were not inspected.

## Endpoints and Workflows Updated

- `GET /api/curriculum`: returns classification and supports All, Major, Minor, and Unclassified filters.
- `POST /api/curriculum/bulk`: validates and atomically creates multiple curriculum assignments with one shared classification; invalid or duplicate subjects reject the whole batch.
- The curriculum subject form loads the subject catalog and provides an in-dialog searchable picker with six subjects per page, multi-selection, and Undo for the most recently selected subject.
- `POST /api/curriculum` and `PUT /api/curriculum/:id`: require and validate Major/Minor.
- Enrollment creation paths: snapshot the matching curriculum classification.
- `GET /api/enrollments`, `GET /api/academic-history/:studentId`, and `GET /api/cor/:studentId`: return the enrollment snapshot.
- Re-enrollment offering selection: returns the current program curriculum classification.
- `GET /api/reports/curriculum`: includes classification.
- Updated Registrar program/curriculum management, student enrollment and subject selection, student grades, student and Registrar COR, academic history, Registrar academic records, and curriculum report/export screens.

## Test and Validation Results

| Area | Status | Result |
|---|---|---|
| Curriculum API validation, program-specific classifications, filters, edits, Unclassified legacy rows, and atomic multi-subject creation | **PASS** | Focused backend test suite: 12 passed |
| Enrollment snapshot and historical COR/academic-history consistency | **PASS** | Focused backend test confirms old records remain Unclassified while new enrollment captures the assigned class |
| PostgreSQL schema and integration tests | **PASS** | 5 passed |
| Frontend production build | **PASS** | `npm run build` exited successfully |
| Scoped ESLint checks excluding pre-existing violations | **PASS** | No classification-related lint/format issues |
| Standard ESLint on changed files | **BLOCKED** | 21 existing `no-explicit-any` violations remain in `frontend/src/lib/api.ts` and `frontend/src/routes/dashboard/registrar.curriculum.tsx`, plus an existing Prettier issue in `backend/db.js`; no new violations were introduced |
| TypeScript check | **BLOCKED** | The repository `tsconfig.json` does not resolve the app’s `@/` aliases under direct `tsc`. A temporary targeted config resolved aliases; remaining diagnostics were pre-existing errors in `frontend/src/routes/login.tsx`, with no diagnostics in the changed classification files |
| Browser/mobile visual verification | **NOT TESTED** | No manual browser or device verification was run |
| Production data inventory | **NOT TESTED** | Only the local workspace database was inspected, read-only |

## Files Changed

- `backend/db.js`
- `backend/index.js`
- `backend/tests/registrar-enrollment-report.test.mjs`
- `backend/tests/postgres-integration.test.mjs`
- `database/postgres/schema.sql`
- `frontend/src/lib/api.ts`
- `frontend/src/lib/subjects-store.ts`
- `frontend/src/routes/dashboard/registrar.curriculum.tsx`
- `frontend/src/routes/dashboard/registrar.cor.tsx`
- `frontend/src/routes/dashboard/registrar.records.tsx`
- `frontend/src/routes/dashboard/registrar.reports.tsx`
- `frontend/src/routes/dashboard/student.cor.tsx`
- `frontend/src/routes/dashboard/student.enrollment.tsx`
- `frontend/src/routes/dashboard/student.grades.tsx`
