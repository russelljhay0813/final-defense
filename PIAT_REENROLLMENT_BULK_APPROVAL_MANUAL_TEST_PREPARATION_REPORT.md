# PIAT Re-Enrollment Bulk Approval Manual Test Preparation Report

**Date:** 2026-12-16  
**Status:** BLOCKED — no eligible test cohort can be prepared without changing or fabricating academic data.

## Executive summary

- The configured local database is `database/piat.db`; the small root-level `capstone2-maindatabasepiat.db` has no student or enrollment records.
- The active settings in the populated database are **2025-2026 / First Semester**. The academic year and that semester are active.
- A disposable snapshot was created at:
  `C:\Users\Lenovo\.copilot\session-state\79c26203-8f17-45a2-96f3-f45f61682d44\files\reenrollment-manual-test.db`
- Snapshot integrity check: **PASS**. The source database SHA-256 was `81820327d8cd4ea568da68fe10dd3eefa4782cd60798a86e276cb47d4d9c97f5` before and after snapshot creation and remained unchanged after the isolated tests.
- No source or snapshot grades, attendance, enrollment, student, or account rows were changed. No student was approved, and no test student or duplicate enrollment was created.
- **Neither approval button could be meaningfully exercised:** no current candidate passed the finalized-grade readiness check. The UI should show an eligible count of zero and disable both approval actions.

## Candidate assessment

The backend's eligibility-list query starts from approved students with at least one `enrolled` enrollment. There are **105** such students in the snapshot. The database-derived review against the backend's finalized-grade prerequisite found:

| Status | Count | Basis |
|---|---:|---|
| Eligible for automatic approval | **0** | No student in the active 2025-2026 First or Second Semester cohort has every current-term enrolled subject backed by a finalized grade. |
| Manual review required | **105 expected** | The 105 approved/enrolled candidates fail the latest-context readiness check; no prior-term continuation case with finalized grades was found. This is a database-derived classification, not a completed response from the live eligibility endpoint. |
| Ineligible rows surfaced by the eligibility list | **0** | The list query excludes students who are not approved or do not have an enrolled record, so no existing such student is available as an in-page ineligible sentinel. |

Latest enrollment contexts among those 105 candidates:

| Latest context | Students |
|---|---:|
| 2025-2026, First Semester | 19 |
| 2025-2026, Second Semester | 10 |
| 2027-2028, Second Semester (completed) | 30 |
| 2028-2029, Second Semester (completed) | 46 |

The latter 76 contexts are outside the configured active academic year. No status or historical record was changed to force them into the active period.

### Representative manual-review records

These are **not eligible test students**. They are existing records that should remain untouched until their actual grades are finalized through the legitimate academic workflow.

| Student ID | Current context | Enrolled subjects | Finalized subjects | Actual review reason |
|---|---|---:|---:|---|
| `STD2026-8935` | 2025-2026, First Semester | 1 | 0 | Current-term grade is not finalized. |
| `STD2026-1627` | 2025-2026, First Semester | 1 | 0 | Current-term grade is not finalized. |
| `STD2026-8749` | 2025-2026, First Semester | 7 | 0 | Current-term grades are not finalized. |

**Records finalized during preparation:** 0. No selected record had the complete, finalized academic data required for approval.

## Button verification results

| Check | Result |
|---|---|
| Eligible count | Database-derived expected count: **0**. Browser rendering was not exercised. |
| Approve All Eligible | Not clicked. With zero eligible students, the frontend disables the button. |
| Approve Selected | Not clicked. No eligible rows can be selected; selected count remains zero and the button is disabled. |
| Ineligible/manual-review protection | No approval request was sent. The listed manual-review records are not eligible and must remain unchanged. |
| Clear Selection / Select All | Not browser-tested. The page-level Select All control is implemented for selectable eligible rows only. |
| Loading, confirmation, success/error feedback, and refreshed statuses | Not browser-tested because approval controls are unavailable with this dataset. |
| Duplicate approval / partial failure | Covered only by isolated backend tests described below; not exercised against the prepared snapshot. |

An authenticated, read-only eligibility-list request against the snapshot did not return during a wait exceeding three minutes and was stopped. Therefore, the **105 manual-review count above is an offline database assessment using the backend's readiness rule, not a captured API response**. This also leaves endpoint response time and live UI counts unverified.

## Backend and database findings

### Verified from code and isolated tests

- The eligibility-list endpoint returns approved students with enrolled rows and computes each student's readiness and target term.
- The bulk endpoint is protected by `requireRole("admin", "registrar")`; the auth middleware verifies that the token maps to an active user with the matching role. Registrar access is allowed; Admin access is also allowed.
- Before inserting, bulk processing re-derives the student's enrollment state, rejects missing/unfinalized current-term grades, checks that the inferred target academic year and semester are active, resolves the program, and requires target curriculum.
- The bulk handler removes duplicate student IDs from its request, checks for an existing student/offering enrollment before inserting, uses a transaction per student, and reports per-student success, partial, skipped, rejected, and failed outcomes. The database also has a unique index on `(studentId, subjectOfferingId)`.
- Targeted isolated tests passed: **8 passed, 0 failed** (`reenrollment.test.mjs` and `enrollment-workflow.test.mjs`). They cover semester inference, partial reconciliation, repeat/idempotent processing, and preservation of dropped/completed records. These tests use disposable test data and do not approve records in the prepared snapshot.

### Scope and authorization caveats

- The bulk request contains student IDs but no selected academic-year/semester scope. The handler checks that each student's *inferred target* term is active, but does not compare it with the configured settings (`2025-2026 / First Semester`). Accordingly, the requirement that bulk approval never processes students outside the selected academic period is **not verified by the current implementation**.
- The eligibility-list query filters to approved students, but the bulk handler's student lookup does not independently check `students.status = 'approved'`. UI filtering alone should not be treated as backend rejection of a directly submitted non-approved student.
- The current dataset has no eligible students, so neither caveat could be exercised through the normal buttons. Resolve these scope/eligibility gaps before treating a bulk run as verified for the requested period.
- Mixed-batch partial failures, Registrar-vs-other-role HTTP authorization behavior, database writes from either button, and browser confirmation/loading/refresh behavior remain **untested**.

## Manual testing instructions

**Do not click either approval button against the current snapshot expecting a successful test.** It contains zero eligible students. Do not alter grades or attendance to make the count nonzero.

When genuine academic records have been finalized through the approved workflow and the active-period scope has been resolved:

1. Keep `database/piat.db` untouched. Make a fresh copy of the snapshot for **each** button scenario so the first approval run cannot affect the second:

   ```powershell
   $source = 'C:\Users\Lenovo\.copilot\session-state\79c26203-8f17-45a2-96f3-f45f61682d44\files\reenrollment-manual-test.db'
   Copy-Item $source 'C:\Users\Lenovo\.copilot\session-state\79c26203-8f17-45a2-96f3-f45f61682d44\files\reenrollment-approve-all.db'
   Copy-Item $source 'C:\Users\Lenovo\.copilot\session-state\79c26203-8f17-45a2-96f3-f45f61682d44\files\reenrollment-approve-selected.db'
   ```

2. Start the backend against only the relevant disposable copy. In a backend PowerShell window:

   ```powershell
   Set-Location C:\capstone2-main\backend
   $env:PIAT_DB_PATH = 'C:\Users\Lenovo\.copilot\session-state\79c26203-8f17-45a2-96f3-f45f61682d44\files\reenrollment-approve-all.db'
   $env:DATABASE_URL = ''
   $env:PIAT_DB_READ_ONLY = 'false'
   $env:PORT = '4000'
   npm start
   ```

   For the second scenario, stop that backend and restart it with `PIAT_DB_PATH` set to `reenrollment-approve-selected.db`. Do not start it without the explicit disposable `PIAT_DB_PATH`.

3. In a separate PowerShell window, start the frontend:

   ```powershell
   Set-Location C:\capstone2-main
   $env:VITE_API_PROXY_TARGET = 'http://localhost:4000'
   npm run dev
   ```

   Sign in with an existing active Registrar account available in the snapshot. Open `http://localhost:8080/dashboard/registrar/reenrollment`.

4. Before either scenario, confirm the eligible count and row statuses. Proceed only if there are at least three genuinely eligible students for the intended active period and manual-review records remain non-selectable. If the count is zero or the targets are outside the intended period, stop.

5. **Approve All Eligible scenario** (first fresh copy):
   - Record the eligible IDs and their target academic period.
   - Confirm the displayed count equals the number of eligible rows; verify manual-review rows cannot be selected.
   - Click **Approve All Eligible**, inspect the confirmation count, and confirm only after checking the IDs and scope.
   - Verify only eligible IDs changed, enrollment rows point to offerings in the intended period, no duplicate `(studentId, subjectOfferingId)` pairs exist, statuses refresh, and repeat processing creates no additional enrollments.

6. **Approve Selected scenario** (second fresh copy):
   - Select exactly two eligible students while leaving at least one eligible student unselected. Confirm the selected count is two.
   - Click **Clear Selection** and confirm the count returns to zero. Use the header checkbox to verify it selects only eligible students visible on the current page; clear again.
   - Select exactly two eligible students, click **Approve Selected**, verify the confirmation count, then confirm.
   - Verify only the selected IDs changed; unselected eligible and all manual-review students remain untouched. Recheck enrollment relationships, duplicate pairs, statuses after refresh, and repeat-request idempotency.

7. Record mixed-batch rejection/partial-failure and role-negative results separately. Do not use a genuinely ineligible student's ID as a substitute for an eligible student; any direct API negative test must remain on the disposable copy.

## Final disposition

Preparation stopped without changing student records. The test cohort requested for either bulk button **could not be produced without unauthorized academic-data changes**. The snapshot is preserved for further review, but both button scenarios remain blocked until genuine eligible records exist and the active-period scope is enforced or explicitly resolved.
