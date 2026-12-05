# PIAT Mobile Attendance Improvements Report

## 1. Root causes

### Enrollment counts and roster mismatch

The mobile screens were backed by different cached values:

- Dashboard's faculty-wide total came from the local `offering_students` cache via `getTotalStudentsForFaculty`.
- Each Subjects card displayed `enrolledStudentCount` cached from `GET /api/faculty/offerings`. Its SQL counts only enrollments with `status = 'enrolled'`.
- Attendance loaded its local roster from `GET /api/faculty/subjects/:subjectId/students`, then `getOfferingRoster` read the cached roster. The API query previously returned every enrollment status, including `dropped` and `completed`.

The sync validator already required an enrollment with `status = 'enrolled'`. Consequently, a dropped/completed enrollment could appear on the roster and Dashboard while Subjects counted zero, then be rejected by sync. The roster query now uses the same active-enrollment condition as the count and sync validator. All three views continue to use the offering ID as the enrollment key; academic year, semester, and section are properties of that offering, not separate enrollment filters.

The current academic records were not inspected, by design. The code defect is confirmed, and disposable integration fixtures demonstrate the mismatch and corrected behavior. Whether the reported specific student currently has an active enrollment, and their actual term/section, cannot be confirmed without querying a real database.

### Attendance synchronization

The mobile payload uses the roster's human-readable `studentId` and offering ID. The backend resolves the student to its internal UUID, checks faculty ownership, and checks active enrollment before writing attendance. The root inconsistency was the unfiltered roster query, not a missing authorization or enrollment check; those checks remain in place.

Two related queue/version defects were also corrected:

- Native server snapshots were stored by internal student UUID, but local snapshot lookup used the human-readable ID. Snapshot lookup now joins the local `students` table, preserving existing cache rows and requiring no schema migration.
- A bulk success did not return the server's `updatedAt`, so later edits could lack a valid conflict baseline. A response to an in-flight older status could also mark a newer local edit as synced. Bulk success now returns the stored server version, timestamps advance monotonically, and queue claims/acks/failures are conditional on the record version being sent. If a newer local edit exists, it stays pending and receives the version returned for the older accepted update.
- A retry of an already accepted update could conflict against an outdated base version even when status and time matched the stored attendance. An identical request is now treated idempotently; the existing unique key/upsert still guarantees one server row.

### UI and usability issues

- The bottom navigation rendered each label's first letter as its icon. It now renders Home, Book, Clipboard/check, and User icons with accessible tab labels.
- No floating settings control was present in the inspected source. A Profile/settings entry is now in the top header and routes to the existing Profile destination.
- History had search only; it now filters actual local attendance records by Failed, Synced, or Date. Search inputs include icons.
- Attendance statuses used pale backgrounds and small touch targets. Controls now have selected solid fills, icons, larger targets, and accessible selected state.
- The sync summary's failed count was not actionable, and there was no dedicated retry action. Failed records now link to the filtered history view; Retry Sync and explicit pending/syncing/failed/synced counts are provided.
- Assigned-subject roster navigation was an understated text button; it is now an outlined, 48-pixel touch action with a chevron.
- Save/sync availability is derived from pending or retryable queue records, with a loading state and explicit local-save messaging. Repeated taps do not start concurrent runs or schedule a duplicate follow-up run.
- Status changes now offer a five-second Undo that restores the prior local record (including its prior queue state). Mark remaining present confirms the number affected and does not overwrite existing statuses.
- Dashboard now supports pull-to-refresh of offerings, active rosters, attendance snapshots, and queue counts. Offline refresh uses saved data and does not clear queued attendance.
- Secondary text was darkened; unavailable schedule/room values are omitted rather than repeatedly showing TBA.

## 2. Files changed

- `backend/index.js`
- `backend/tests/security-regression.test.mjs`
- `mobile_build/app/history.tsx`
- `mobile_build/app/subjects.tsx`
- `mobile_build/package.json`
- `mobile_build/src/components/MobileShell.tsx`
- `mobile_build/src/lib/attendance-sync-policy.test.mjs`
- `mobile_build/src/lib/attendance-sync-policy.ts`
- `mobile_build/src/lib/db.ts`
- `mobile_build/src/lib/sync-store.ts`
- `mobile_build/src/screens/attendance.tsx`
- `mobile_build/src/screens/dashboard.tsx`

## 3. Backend, mobile, and API/database changes

- Backend roster retrieval now filters on `enrollments.status = 'enrolled'`.
- `/api/attendance/bulk` keeps its existing request and response shape, with additive `serverStatus`, `serverTime`, and `serverUpdatedAt` values on successful records. Existing authorization, active-enrollment validation, and unique attendance key remain unchanged.
- Identical retries are accepted when status/time already match, even if a prior request's base version is now stale. Conflicting content with a stale version is still rejected.
- Mobile queue operations use version-conditional claim, acknowledgment, and failure updates. Transient failures remain eligible for retry; permanent authorization/enrollment failures are not automatically retried.
- Local server-snapshot lookup now resolves the human ID through the cached student row.
- No database schema change or migration was made.

## 4. Before and after

| Area | Before | After |
|---|---|---|
| Enrollment roster | Could include dropped/completed enrollments | Only active/enrolled students appear |
| Count consistency | Subjects count could differ from Dashboard/Attendance | All views use the same active roster relationship after refresh |
| Sync validation | Correctly rejected inactive enrollment, despite roster showing it | Roster and sync validation agree; no validation bypass |
| Sync updates | Missing server version; stale acknowledgment could hide a newer edit | Server version returned and queue transitions are version-guarded |
| Navigation/settings | Initial-letter icons; no header Profile shortcut | Consistent icons and accessible Profile/settings shortcut |
| History/sync feedback | Search-only history; failed count not actionable | Failed/Synced/Date filters, failed-record navigation, retry and state counts |
| Attendance entry | Low-emphasis controls and no undo | Larger icon controls, undo, safe bulk action, local-save status |
| Dashboard | No pull-to-refresh | Refreshes server data and queue summary while retaining local queue |

## 5. Automated tests and results

All API/database regression testing used a temporary SQLite database created by the test harness; mobile queue tests use an in-memory SQLite fixture.

- `mobile_build`: `npm run test:queue` — **3 passed, 0 failed**. Covers retry eligibility, excludes permanent/delayed/synced records, guards stale acknowledgments, preserves a newer local edit, and checks retry/permanent-error classification.
- `backend`: `node --test tests/security-regression.test.mjs` — **1 integration test passed, 0 failed**. Its assertions cover active roster/count agreement, enrolled sync success, rejection of inactive enrollment, successful retry after enrollment is restored, faculty ownership denial, idempotent repeated requests, server version advancement, and one attendance row per student/offering/date.
- `mobile_build`: `npm run lint` — **passed**.
- `mobile_build`: `npx tsc --noEmit` — **passed**.
- `mobile_build`: `npx expo export --platform web --dev ...` — **passed**, Metro bundled 1,176 modules. This was a development-mode compile only, not a production release.
- `git diff --check` — **passed**.

The Node test runner emits experimental-feature/module-type warnings for built-in SQLite and TypeScript stripping; these did not fail tests or lint.

## 6. Remaining issues and limitations

- The specific reported student/offering/term/section records were not queried. Production and hosted databases were intentionally not used; the disposable fixture verifies the code path, not the current contents of an academic database.
- Offline rosters can necessarily be stale until a successful refresh. Attendance captured offline remains queued, and the backend still rejects it if the enrollment is no longer active; the app communicates that condition rather than bypassing validation.
- The new backend response metadata must be deployed alongside the mobile client for normal versioned sync. Deployment was not performed. Against an older backend, the client retains/retries a response that lacks a server version instead of marking it synchronized.
- No device/emulator visual run or native release build was performed. The Expo development web bundle, lint, typecheck, and regression tests passed.

## 7. Data safety confirmation

No production, hosted, or repository academic database was opened or modified. Backend API tests used and removed a temporary SQLite fixture; queue tests used an in-memory SQLite database. No faculty offerings or assignments were changed outside those disposable fixtures. Offline attendance capture, retry handling, server-side authorization, enrollment validation, and server-side idempotency were preserved.
