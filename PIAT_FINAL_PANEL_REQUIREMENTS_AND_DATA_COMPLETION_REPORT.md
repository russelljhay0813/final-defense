# PIAT Final Panel Requirements and Data Completion Report

Test date: 2026-12-10

## 1. Actual application database

- Database: `C:\capstone2-main\database\piat.db`
- Backend selection: the normal backend selects this SQLite database because `database/piat.db` exists and no `PIAT_DB_PATH` override or hosted `DATABASE_URL` is configured.
- No hosted or external database was modified.

## 2. Backup and checksums

- Backup: `C:\capstone2-main\database\backups\piat-before-panel-completion-20261210-080057.db`
- Original pre-change SHA-256: `61f609670d0b31f4531720472dca8270424921116a58cebce11a850f9de1d379`
- Verified backup SHA-256: `61f609670d0b31f4531720472dca8270424921116a58cebce11a850f9de1d379`
- Final database SHA-256: `b5e6e8389ab86a266097ddf38313b87a3d16a804d169abf62c8eab8309e2ea2c`
- Backup equality was verified before the guarded migration.

## 3. Before-and-after academic populations

| Academic year | Before distinct students | Before subject enrollments | After distinct students | After subject enrollments | Result |
|---|---:|---:|---:|---:|---|
| 2024-2025 | 30 | 100 | 120 | 190 | PASS |
| 2025-2026 | 79 | 549 | 170 | 640 | PASS |
| 2026-2027 | 200 | 1034 | 0 | 0 | PASS |
| 2027-2028 | 116 | 1116 | 116 | 1116 | BLOCKED deletion |

The 2026-2027 enrollment, grade, and attendance relationships were removed. Student accounts and profiles were not deleted.

The 2027-2028 year remains because it has 188 subject offerings, 35 sections, 1116 enrollments, and related academic records. Per the destructive-change rule, it was not deleted and the dependencies were documented.

## 4. Student provenance

Final student account provenance:

- Synthetic/mock marked accounts: 180
- Synthetic Joyce demo accounts: 30
- Original or unmarked accounts: 7
- Total: 217

The 2024-2025 and 2025-2026 populations were completed using existing accounts, primarily marked mock accounts. No additional student accounts were created. Newly used synthetic mock accounts retain their `[MOCK-DATA:PIAT-SYSTEM-TEST]` marker.

## 5. Announcement publishing

- The public `/api/announcements` endpoint now filters to `published` public/all audience records.
- Draft and archived announcements are excluded.
- Future `publishAt` records are excluded until their publish time.
- The public landing page has loading, empty, error, desktop, and mobile announcement states.
- Announcement create/edit/pin/archive authorization is restricted to Admin.
- Existing student-audience announcements remain role-visible rather than public.

Status: PASS for backend implementation; NOT TESTED as a browser end-to-end publish/unpublish flow.

## 6. Re-enrollment approval

- Existing finalized-grade eligibility logic is retained.
- Missing or unfinalized current-term records remain manual review.
- Backend bulk processing revalidates eligibility and prevents duplicate target enrollments.
- Transactions protect each bulk approval operation.
- Notifications and activity logs are recorded.
- Registrar UI now includes an `Approve All Eligible` button with confirmation.
- Eligibility decision/status columns were added to registration application records in SQLite and PostgreSQL schemas.

Status: PASS for implementation and targeted reenrollment tests.

## 7. Registrar failing-grade visibility

- Added `/api/registrar/academic-performance`.
- Existing 75-point passing threshold and grade formula are reused.
- The endpoint distinguishes passed, failed, incomplete, pending, and no grade.
- It provides failing student count, failing subject-record count, incomplete/pending/no-grade student counts.
- Registrar student details include academic-performance records.

Status: PASS for implementation; NOT TESTED against a live authenticated browser session.

## 8. Program deletion and archive

- Admin-only hard deletion now occurs only when no curriculum, section, or application dependencies exist.
- Dependent programs return a clear HTTP 409 response and dependency counts.
- Authorized Admin users can archive dependent programs through `/api/programs/:id/archive`.
- Archived programs remain viewable in detailed program results and are excluded from active program selection.
- Registrar curriculum UI provides Delete / Archive behavior.

Status: PASS for backend implementation and security regression coverage.

## 9. Integrity verification

- SQLite `PRAGMA integrity_check`: `ok`
- SQLite `PRAGMA foreign_key_check`: no rows
- Joyce's original historical HOS 101 roster was preserved.
- 2026-2027 has no enrollment rows.
- 2027-2028 dependencies prevented destructive deletion.

## 10. Test results

### Full backend suite

- Tests: 84
- Passed: 80
- Failed: 4
- Result: FAIL due to four remaining failing tests.

Remaining failures:

1. Year-level analytics approved-versus-enrolled expectation.
2. Administrator analytics unassigned-program expectation.
3. SQLite-to-PostgreSQL migration row-count expectation.
4. Varied mock schedule conflict fixture expectation.

These tests are outside the verified panel implementation and were not weakened.

### Targeted security and reenrollment

- 14 tests passed.

### Migration and PostgreSQL

- Migration compatibility changes were applied and final PostgreSQL DDL test passed.
- SQLite-to-PostgreSQL migration suite improved to 11 passed / 2 failed in the focused run, then 1 migration row-count failure remained in the complete suite.

### Panel database test

- 1 test passed.

### Frontend

- Frontend TypeScript check: PASS
- Frontend production build: PASS
- Targeted frontend lint: NOT CLEAN because the existing route files contain pre-existing `no-explicit-any` violations and formatting issues; changed landing-page formatting was corrected.

## 11. Files changed

Key implementation files:

- `backend/db.js`
- `backend/index.js`
- `backend/migration/correct-panel-academic-data.mjs`
- `backend/migration/sqlite-to-postgres.mjs`
- `database/piat.db`
- `database/postgres/schema.sql`
- `frontend/src/components/landing/LandingPage.tsx`
- `frontend/src/components/landing/landing-page.css`
- `frontend/src/lib/api.ts`
- `frontend/src/routes/dashboard/registrar.curriculum.tsx`
- `frontend/src/routes/dashboard/registrar.reenrollment.tsx`
- `frontend/src/routes/dashboard/registrar.students.tsx`
- `backend/tests/panel-completion.test.mjs`
- `backend/tests/postgres-integration.test.mjs`
- `backend/tests/sqlite-to-postgres-migration.test.mjs`

## 12. Status summary

| Requirement | Status |
|---|---|
| 2024-2025 exactly 120 | PASS |
| 2025-2026 exactly 170 | PASS |
| 2026-2027 zero | PASS |
| 2027-2028 removal | BLOCKED due academic dependencies |
| Admin-published public announcements | PASS implementation / NOT TESTED live |
| Automatic re-enrollment approval | PASS implementation / PASS targeted tests |
| Approve All Eligible | PASS |
| Registrar failing-grade visibility | PASS implementation / NOT TESTED live |
| Program delete/archive | PASS |
| Historical records preserved | PASS |
| Database integrity | PASS |
| Complete backend suite | FAIL 80/84 |
| Frontend build and TypeScript | PASS |
| Security regression | PASS |

## 13. Known limitations

- 2027-2028 could not be removed because the database contains dependent academic records.
- The 2028-2029 year remains as an existing historical/administrative record; it was not part of the requested precreation cleanup.
- Live browser publish/archive, bulk UI confirmation, and failing-grade UI flows were not exercised by an authenticated browser session.
- The four remaining backend test failures are documented and were not hidden or weakened.
