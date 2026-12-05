# PIAT Mobile Attendance — Post-Fix Read-Only Verification

## Result

**The source-level eligibility rules and disposable regression fixtures are consistent, but the actual screenshot-related academic records could not be verified safely.** The active backend configuration would select the repository's `database\piat.db`, which is not an explicitly identified test database. It was not opened or queried. The screenshots' counts alone do not identify a student, offering, term, section, or attendance date.

The code findings and regression results below are therefore not evidence that the specific student shown in the screenshots currently has an active enrollment.

## 1. Database path and environment identification

- Workspace: `C:\capstone2-main` on Windows.
- `backend/index.js` loads `backend\.env`. Its configured keys are `JWT_SECRET`, `PORT`, and `PIAT_ALLOW_DEMO_ACCOUNTS`; secret values were not read or reported.
- No `PIAT_DB_PATH` or `DATABASE_URL` was present in the process environment or backend `.env`.
- `backend/db.js` prefers `PIAT_DB_PATH`, otherwise `DATABASE_URL` (when no `PIAT_DB_PATH` is set), and otherwise its SQLite fallback. The legacy `backend\piat.db` file does not exist, so the active fallback resolves to `C:\capstone2-main\database\piat.db`. The file exists, but **was not opened** because it is not identified as a test database.
- The process also has `PIAT_SUPABASE_TEST_DATABASE_URL` and `PIAT_SUPABASE_TEST_SSL_CA` variables. Their values were not displayed or used. `openDb` does not select either variable.
- `mobile_build\.env` contains `EXPO_PUBLIC_API_BASE`; its value was not displayed, and no mobile API request was made during this verification.

### Read-only boundary

No existing academic database was queried or changed. Source files were read only; this verification added this report and made no code changes. The regression suites below wrote only to an in-memory SQLite fixture or a temporary SQLite file under the operating-system temp directory. The backend test harness sets `PIAT_DB_PATH` to that temporary file and removes its temp directory during teardown.

## 2. Enrollment relationship findings

### Comparison of the five data paths

| Path | Relationship and eligibility rule | Verification finding |
|---|---|---|
| Roster endpoint: `GET /api/faculty/subjects/:subjectId/students` | Checks faculty ownership of the requested offering, then selects enrollments by `subjectOfferingId` with `e.status = 'enrolled'`. | Matches the intended active-enrollment rule. |
| Dashboard student total | `getTotalStudentsForFaculty` counts distinct cached `offering_students.studentId` values for cached offerings owned by the faculty. The cache is populated from the roster endpoint. The per-offering count is separately returned by `GET /api/faculty/offerings`, whose count subquery also requires `e.status = 'enrolled'`. | Compatible after an online cache refresh. The local distinct-count query itself has no status column, so an old/offline roster cache can remain stale. |
| Assigned Subjects student count | Reads the cached `enrolledStudentCount` from `GET /api/faculty/offerings`; that endpoint counts by the same offering ID and active status. | Same server-side eligibility rule; screen can display a stale cached value until cache refresh. |
| Attendance sync validation | Resolves the submitted human-readable student ID to an internal student UUID, loads the requested offering, checks faculty ownership, and requires an `enrolled` enrollment for that exact student UUID and offering ID. | Compatible with the roster rule. Validation remains enforced. |
| Local attendance queue | Stores the human-readable `studentId` and `offeringId`; it does not assert current enrollment. Sync maps the student ID and revalidates the current relationship on the server. Server snapshot lookup resolves the cached student ID to its local row. | Intentionally permits offline capture; a stale queued record can be rejected at sync if enrollment or offering eligibility has changed. Queue data is not proof of current enrollment. |

### Requested relationship cases

- **Active enrollment:** The route predicates and fixture test agree: an `enrolled` record for the exact offering is returned and can sync.
- **Dropped enrollment:** Excluded from the roster/count and rejected at sync. The backend fixture explicitly changes an enrollment to `dropped` and verifies both outcomes.
- **Completed enrollment:** The exact `status = 'enrolled'` predicates exclude it from the roster, assigned-subject count, and sync validation. The existing disposable backend test does not separately seed a `completed` case.
- **Incorrect offering:** Enrollment lookup uses exact `subjectOfferingId`; a student enrolled in a different offering is not eligible. The disposable fixture tests a student assigned to another offering.
- **Incorrect section:** `enrollments` links to `subjectOfferings` by offering ID; section is reached through `subjectOfferings.sectionId`, not a separate enrollment section field. A student linked to a different offering is therefore not made eligible by matching course/term labels. Actual section IDs were not inspected.
- **Stale local attendance:** Offline records remain locally stored. Sync rechecks current faculty ownership and active enrollment; stale/ineligible records are rejected rather than bypassing validation. A permanent enrollment/authorization rejection is not automatically retried; the local record remains available for review.

## 3. Regression checks

Both requested test suites were run after confirming their fixture boundaries:

- `Set-Location C:\capstone2-main\mobile_build; npm run test:queue` — **3 passed, 0 failed**. The test uses `node:sqlite` with `DatabaseSync(':memory:')`. It verifies eligible retry selection, excludes permanent/delayed/synced rows, confirms an old sync acknowledgment cannot replace a newer local edit, and checks retry/permanent-error classification.
- `Set-Location C:\capstone2-main\backend; node --test tests/security-regression.test.mjs` — **1 integration test passed, 0 failed**. The harness creates a unique temporary SQLite database, explicitly passes it as `PIAT_DB_PATH` to its backend process, and removes it on teardown. Assertions include active roster/count agreement, enrolled sync success, rejection of a student linked to another offering, rejection of a dropped enrollment, retry after the fixture enrollment is restored, another faculty member's attendance submission receiving 403, idempotent repeats, and one attendance row for the student/offering/date.

### Authorization test coverage note

The roster route itself checks faculty ownership before returning rows. The existing fixture test verifies unauthorized attendance submission and cross-offering attendance-history denial, but does **not** make a separate unauthorized `GET` request to another faculty member's roster. That specific route-level denial is supported by the inspected handler but lacks a direct integration assertion in the existing test.

## 4. Remaining discrepancies and information needed

The specific screenshot-related records remain unverified. To safely continue, provide one of:

1. An explicitly identified **disposable local SQLite test database** containing a sanitized copy of only the relevant student, offering, section, term, and enrollment relationships; or
2. A request to verify a fixture with synthetic IDs, along with the relationship details that should be reproduced.

The screenshots show counts but do not include a safe identifying key. A student ID, offering ID, academic year/semester, section, and—if checking attendance history—the date are needed to distinguish the relevant records. No credentials, tokens, or personal data should be sent.

The Subjects screen reads its cached offerings/counts; it does not independently refresh them on focus. Dashboard pull-to-refresh updates the shared cache when online, while offline use can still show stale counts. That is a cache-freshness limitation, not evidence that the active database records satisfy the corrected rule.

## 5. Native iPhone testing readiness

The queue and API code paths pass their isolated regression tests, but **the application is not ready for a native iPhone test against the currently configured backend target**: the default backend database path is the unverified repository database above. Do not start the backend with its current defaults for testing.

An isolated native-device test can proceed after configuring the backend with an explicit disposable local SQLite path and configuring the mobile API base to reach only that local test server. No iOS device/emulator test or native build was performed as part of this read-only verification.
