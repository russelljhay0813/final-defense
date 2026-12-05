# Joyce Cruz Web/Mobile Roster Synchronization Report

## Result

The web faculty pages and PIAT Mobile Attendance now use the same faculty-owned offering and roster APIs. In the local database, Joyce Cruz (`2026-0803`) has eight active offerings for 2025–2026 First Semester. Each now returns the same five actively enrolled students on both platforms.

## Root Cause

- The web class and attendance pages fetched `/api/enrollments` and then `/api/students`. The latter is restricted to administrators and registrars, so Joyce's faculty request received `403`; the web pages caught that error and displayed an empty roster.
- `/api/enrollments` did not apply its `offeringId` query parameter and, without a status filter, included completed records. The corresponding web request could therefore return unrelated offering enrollments and completed students.
- Mobile already used `/api/faculty/offerings` and the ownership-checked `/api/faculty/subjects/:offeringId/students` endpoint, which returns only `enrolled` records.
- The web attendance submission also passed the internal student UUID to an API that resolves the human-readable student ID. It now submits the roster record's `studentId` while using its UUID for local state.

## API, SQL, and Filtering Changes

- Web and mobile now both use `GET /api/faculty/offerings` for Joyce's assigned offerings and `GET /api/faculty/subjects/:offeringId/students` for each roster.
- The roster query uses the existing `enrollments`/`students` relationship and `e.status = 'enrolled'`; the endpoint continues to verify that the authenticated faculty member owns the offering.
- `/api/enrollments` now applies `offeringId` as an offering-specific filter. Its existing optional `status` filter is preserved.
- No separate term selector is applied by either faculty offering list. The shared API returned all eight assigned active offerings, all in 2025–2026 First Semester.
- When connectivity returns (and when the app resumes online), mobile refreshes assigned offerings, rosters, and server attendance history using its existing cache refresh. This replaces roster snapshots only; it does not clear or recreate the local attendance queue.

## Before and After

| Offering | Before: web | Before: mobile | After: web | After: mobile |
|---|---:|---:|---:|---:|
| COM 101 | 0 (student lookup returned 403) | 5 | 5 | 5 |
| CS 101 | 0 (student lookup returned 403) | 5 | 5 | 5 |
| HOS 101 | 0 (student lookup returned 403) | 5 | 5 | 5 |
| HOS 102 | 0 (student lookup returned 403) | 5 | 5 | 5 |
| HOS 103 | 0 (student lookup returned 403) | 5 | 5 | 5 |
| MATH 101 | 0 (student lookup returned 403) | 5 | 5 | 5 |
| NSTP 101 | 0 (student lookup returned 403) | 5 | 5 | 5 |
| PE 101 | 0 (student lookup returned 403) | 5 | 5 | 5 |

The exact matched, distinct student IDs on **each** of the eight offerings are:

`STD2026-0447`, `STD2026-1718`, `STD2026-1760`, `STD2026-6356`, `STD2026-9442`

Each offering also has a `completed` enrollment for `STD2026-3548`. It is not part of the active roster and was correctly excluded by both platforms after the change.

## Verification

Tests ran against a temporary copy of `database/piat.db`; all test writes and the copy were removed afterward.

- Assigned offerings: **8 of 8 active**, all 2025–2026 First Semester.
- Roster comparison: **8 of 8 exact student-ID set matches**, five students per offering, no duplicates.
- Legacy endpoint checks: faculty access to `/api/students` returns `403`; `/api/enrollments?offeringId=...` returns only that offering's records.
- Login API: Joyce's account authenticated in the disposable copy using a test-only password. The actual existing password was not read or tested; a real credential-based login on either platform remains unverified.
- Attendance: an actively enrolled student was accepted; a completed enrollment was rejected with `403`; repeated direct and bulk sync submissions retained a single attendance row.
- Authorization: Joyce was denied another faculty member's offering (`403`); another faculty token was denied Joyce's offering (`403`).
- Roster refresh: after changing an enrollment only in the disposable copy, a subsequent roster request reflected the change; the fixture was restored before cleanup.
- Mobile offline queue regression tests: **4 passed**.
- Joyce roster plus registrar report regression suites: **12 passed**.
- Frontend production build: passed.
- Frontend and mobile TypeScript checks: passed.
- Mobile lint on changed files and `git diff --check`: passed.
- Frontend ESLint reported existing style/`any`/empty-block violations across the touched faculty files; no lint autofix was applied to avoid unrelated formatting changes.
- A physical mobile device/offline-to-online session was not run; connectivity refresh was validated through the shared API behavior and the mobile queue tests.

## Files Modified

- `backend/index.js`
- `backend/tests/joyce-roster-sync.test.mjs`
- `frontend/src/lib/api.ts`
- `frontend/src/routes/dashboard/faculty.announcements.tsx`
- `frontend/src/routes/dashboard/faculty.attendance.tsx`
- `frontend/src/routes/dashboard/faculty.classes.tsx`
- `frontend/src/routes/dashboard/faculty.grades.tsx`
- `frontend/src/routes/dashboard/faculty.index.tsx`
- `frontend/src/routes/dashboard/faculty.performance.tsx`
- `frontend/src/routes/dashboard/faculty.profile.tsx`
- `frontend/src/routes/dashboard/faculty.subject-details.tsx`
- `frontend/src/routes/dashboard/faculty.subjects.tsx`
- `mobile_build/app/_layout.tsx`
- `mobile_build/src/lib/refresh-faculty-cache.ts`
- `mobile_build/src/lib/sync-store.ts`

## Data Integrity

The main SQLite database was inspected read-only and **was not modified by this task**. No students, enrollments, grades, faculty assignments, or attendance records were changed in the main database. Attendance and enrollment write tests used only the disposable database copy. Nothing was deployed.
