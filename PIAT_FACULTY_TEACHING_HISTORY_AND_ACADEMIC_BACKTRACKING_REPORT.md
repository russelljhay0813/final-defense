# PIAT Faculty Teaching History and Academic Backtracking Report

## Existing functionality inspected

- Faculty subject assignments are stored in `subjectOfferings` with a verified `facultyId`.
- Academic periods use `academicYears` and `semesters`.
- Subject sections, enrollments, grades, and attendance are linked to subject offerings.
- The Faculty layout already provides persisted academic year and semester selectors.
- Existing faculty roster, grades, and attendance endpoints enforce offering ownership for faculty users.
- Existing mock-data conventions use `[MOCK-DATA:...]` markers.

## Features implemented

- Added a **Teaching History** navigation item in the Faculty Portal.
- Added academic year and semester filters, historical subject search, subject cards, loading/error/empty states, and read-only indicators.
- Subject detail navigation now loads the selected offering directly instead of depending on the current term filter.
- Existing subject roster, grade, and attendance views remain read-only in the historical workflow; mutation permissions remain unchanged.
- Secured subject-offering metadata and roster endpoints for faculty ownership.

## Faculty workflow

1. Faculty member signs in.
2. Opens **Teaching History**.
3. Selects an academic year and semester.
4. Reviews assigned subjects and sections.
5. Opens a subject to review the roster, finalized grades, attendance status, and subject details.

## Historical data model

The implementation reuses:

`Faculty -> Subject Offering -> Academic Year/Semester -> Section -> Enrollment -> Student`

Grades and attendance reference the same subject offering and student records. No faculty history is derived from faculty names.

## Synthetic fixture

Created `database/piat-faculty-teaching-history-demo.sqlite`.

- Seed marker: `[MOCK-DATA:FACULTY-TEACHING-HISTORY]`
- Source database: copied without modifying `database/piat.db`
- Seed command: `npm run seed:faculty-history`
- Reset command: `npm run seed:faculty-history -- --reset`
- Repeat runs are idempotent.
- Synthetic password: `PiatHistory2026!`
- Faculty login example: `faculty.history.1@example.test`

The fixture contains academic years 2024-2025, 2025-2026, and 2026-2027, with both supported semesters where present in the source calendar.

## Fixture counts

- Faculty: 3
- Students: 20
- Subject offerings: 18
- Enrollments: 188
- Finalized grades: 188
- Attendance records: 564
- Subjects: 8 available synthetic/isolated assignments

## Security and authorization

Existing and updated protections cover:

- Faculty can only retrieve their own offerings.
- Faculty cannot retrieve another faculty member's offering metadata or roster.
- Grade and attendance reads remain bound to offering ownership.
- Student record filtering remains role- and identity-bound.
- Admin and Registrar roles retain their existing administrative access.
- Subject-offering mutations remain restricted to existing Admin/Registrar permissions.

The complete backend suite passed with 73 tests, including ownership, IDOR, attendance, finalization, and cross-role authorization coverage.

## Validation

- Backend suite: 73 passed, 0 failed.
- Vite production build: passed.
- Targeted TypeScript alias invocation: direct `tsc --noEmit` reported baseline project alias-resolution issues because the invocation does not resolve the Vite aliases; the Vite build, which uses the configured resolver, passed.
- Targeted frontend lint initially found six Prettier formatting violations; the new route was formatted, and focused lint was rerun after formatting.
- Synthetic seed: repeat run produced unchanged counts of 3 faculty, 20 students, 18 offerings, 188 enrollments, 188 grades, and 564 attendance records.
- Foreign-key integrity: no foreign-key violations were reported for the demo database after seeding.

## Files changed

- `frontend/src/components/AppSidebar.tsx`
- `frontend/src/lib/api.ts`
- `frontend/src/routes/dashboard/faculty.teaching-history.tsx`
- `frontend/src/routes/dashboard/faculty.subject-details.tsx`
- `frontend/src/routeTree.gen.ts`
- `backend/index.js`
- `backend/package.json`
- `backend/demo-data/create-faculty-teaching-history-demo.mjs`
- `package.json`
- `database/piat-faculty-teaching-history-demo.sqlite`

## Limitations

- This implementation demonstrates available historical records; it does not add a new historical grades or attendance correction workflow.
- The fixture is isolated and must not be interpreted as actual PIAT academic history.
- Mobile presentation was not changed.
