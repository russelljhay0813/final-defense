# PIAT Student Schedule Conflict Fix Report

## Scope and Root Cause

The conflict source was identified as the built-in mock data seeder. It created every mock subject offering with:

- Schedule: `MWF 08:00-09:00`
- Room: `TEST-ROOM`

Reliable markers:

- Mock sections: `sections.code LIKE 'MOCK-%'`
- Mock students: `students.reviewNote = '[MOCK-DATA:PIAT-SYSTEM-TEST]'`

The 891 repeated schedules all belong to mock sections. The 239 `TBA / TBA` offerings were outside the mock marker and were left unchanged.

## Counts

- Subject offerings inspected: 1130
- Synthetic/mock offerings inspected: 891
- Synthetic/mock offerings updated: 891
- Affected mock students: 170
- Mock enrollments verified: 4294
- Mock grades preserved: 3419
- Mock attendance records preserved: 2040
- Backup created before the persistent synthetic update.

Backup:

`database/backups/piat-before-mock-schedule-update-20261206-045315.db`

## Before and After

Before:

- 891 mock offerings used `MWF 08:00-09:00 / TEST-ROOM`.
- 2354 overlapping meeting pairs existed across 170 active mock students.
- Every affected mock student had at least one conflict.

After:

- 0 mock offerings retain `MWF 08:00-09:00 / TEST-ROOM`.
- 12 distinct schedule/room combinations are used.
- 0 conflict pairs remain.
- 0 of 170 affected mock students has an overlapping enrolled class.

Schedule and room examples:

- `MWF 07:30-09:00 / MOCK-RM-101`
- `TTH 07:30-09:00 / MOCK-RM-102`
- `MWF 09:00-10:30 / MOCK-RM-103`
- `TTH 09:00-10:30 / MOCK-RM-104`
- `MWF 10:30-12:00 / MOCK-RM-105`
- `TTH 10:30-12:00 / MOCK-RM-106`
- `MWF 13:00-14:30 / MOCK-RM-107`
- `TTH 13:00-14:30 / MOCK-RM-108`
- `MW 14:30-16:00 / MOCK-RM-109`
- `TF 14:30-16:00 / MOCK-RM-110`
- `MW 07:30-09:00 / MOCK-RM-111`
- `TF 09:00-10:30 / MOCK-RM-112`

## Conflict Detection

Conflict checking parsed:

- Meeting-day combinations
- Start times
- End times

For each mock student, every pair of active enrolled offerings was checked using interval overlap and shared meeting days.

Final result:

- Conflict pairs: 0
- Students with conflicts: 0

## Database and Code Changes

Persistent SQLite database change:

- Updated `schedule` and `room` only on 891 mock offerings under `MOCK-%` sections.
- Did not change offerings outside mock sections.
- Did not change student, enrollment, grade, attendance, academic-record, faculty, or enrollment-status records.

Source files changed:

- `backend/seed-test-data.mjs`
- `backend/schedule/mock-schedule.js`
- `backend/tests/student-schedule-conflict.test.mjs`

The seeder now uses the mock schedule assignment helper for newly created mock data and normalizes existing mock offerings when the seeder runs.

The Student Portal schedule parser supports MWF, TTH, MW, TF, and named weekday combinations. It reads the actual schedule and room fields; it does not hardcode schedule values.

## Testing

Passed:

- Disposable-copy schedule conflict test.
- Faculty evaluation regression suite.
- Frontend TypeScript check.
- Frontend production build.
- ESLint on schedule source and student schedule/enrollment pages.
- `git diff --check`.

Verification:

- Mock offerings inspected: 891
- Old repeated mock schedule remaining: 0
- Distinct mock schedule/room combinations: 12
- Affected active mock students: 170
- Conflict pairs: 0
- Students with conflicts: 0

No real academic schedules outside `MOCK-%` sections were modified.

## Data Integrity Confirmation

No real student accounts, genuine academic schedules, rooms, enrollments, grades, attendance records, faculty assignments, or academic records were modified. The only persistent schedule/room updates were for offerings in mock sections. All write testing used a disposable database copy except the explicitly synthetic main `MOCK-%` records, which were updated after backup.
