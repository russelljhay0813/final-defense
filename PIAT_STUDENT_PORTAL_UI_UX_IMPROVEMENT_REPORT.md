# PIAT Student Portal UI/UX and Data Quality Improvement Report

## Issues Identified

- The Class Schedule page used daily cards and could incorrectly place schedules with no parsed meeting days on Monday.
- Daily class counts came from the frontend grouping and did not prove that schedule data was complete.
- The Student Enrollment page floated Student's Grade beside the table actions instead of the page heading.
- Enrollment rows could show a redundant Section column.
- The Others column contained only placeholder data.
- The evaluation status was hardcoded to "Unavailable" for every row.
- Semestral totals used summed duplicate/grouped enrollment rows without explicit offering de-duplication.
- Table headers were not sticky.
- The header/sidebar and faculty/student consistency were not fully aligned.

## Root Cause of Repeated TEST-ROOM Schedules

Read-only database inspection found the repeated values in actual `subjectOfferings` records:

- `MWF 08:00-09:00` / `TEST-ROOM`: 891 offerings
- `TBA` / `TBA`: 239 offerings

This is a database/seed/fixture data issue, not a hardcoded frontend schedule. The previous frontend schedule page directly displayed `enrollment.schedule` and `enrollment.room`, so it rendered the repeated database values. No real schedule or room records were changed. Synthetic TEST-ROOM data should remain clearly identified as test fixture data and should not be mistaken for the actual institutional timetable.

## Weekly Calendar Implementation

- The schedule page now uses a recurring weekly calendar grid with Monday through Sunday columns.
- MWF, TTH, MW, TF, MTH, and named weekdays are parsed from the actual schedule string.
- Start/end times are parsed and positioned using the 7:00 AM–7:00 PM timetable range.
- Subject code, title, time, room, and units are shown inside each block.
- Overlapping meetings receive separate lanes rather than hiding one another.
- Empty days show a clear No classes state.
- TBA schedules are not invented; they remain unplaced because no usable meeting day/time exists.
- Previous Week, Current Week, and Next Week controls are provided. The displayed date range is explicitly labeled as recurring, not a set of non-recurring meetings.

## Daily Class Counts

Each day count is now calculated from the number of distinct enrolled subject offerings whose parsed schedule includes that day. MWF contributes once to Monday, once to Wednesday, and once to Friday. It does not use semester session totals or all-enrollment counts.

## API and Database Sources

- Student enrollments use `/api/enrollments` through `useEnrollments`.
- The API result already includes subject code/title, units, academic year, semester, section, schedule, room, and faculty name.
- Subject identity is de-duplicated by `subjectOfferingId`.
- The actual schedule and room come from `subjectOfferings.schedule` and `subjectOfferings.room`.
- Evaluation status uses `/api/evaluations/eligible`, which applies the backend's active-period and date-range rules plus submitted-participation records.

## Enrollment Table Changes

- Student's Grade is now aligned beside the Enrollment page title and uses secondary border styling.
- The Section column is retained only when the displayed term contains multiple sections. If all rows share one section, the section remains in the term banner and is removed from the table.
- The unused Others column was removed.
- Body rows have alternating backgrounds and improved body text sizing.
- The table header is sticky inside a max-height scroll container.
- The table uses contained horizontal overflow rather than expanding the entire page.

## Evaluation Status Logic

Status values now come from `GET /api/evaluations/eligible`:

- `Available`: the backend period is open and the student has not submitted.
- `Completed`: the student has already submitted an evaluation.
- `Not Open Yet`: no open assignment exists for that subject.
- `Unavailable`: a genuine evaluation API load error occurred.

## Semestral Unit Calculation

The enrollment grouping helper now ignores dropped enrollments and de-duplicates by `subjectOfferingId` before summing units. Each term summary shows:

- Academic year
- Semester
- Total Enrolled Units

The table and summary use the same de-duplicated enrollment rows.

## Responsive Implementation

- Header changes use the existing DashboardHeader and hide/reduce identity elements on narrow screens.
- The schedule grid has a `980px` minimum width inside horizontal overflow for small screens.
- Enrollment controls wrap and align cleanly.
- The enrollment table remains scrollable inside its container.
- Breadcrumbs use the shared breadcrumb components and remain constrained.

Exact viewport screenshots were not available for automated visual verification. The implementation was source/type/build/lint validated.

## Test Results

- Student schedule and enrollment TypeScript check: passed.
- Targeted ESLint for the new StudentBreadcrumb, schedule, and enrollment files: passed.
- Frontend production build: passed.
- `git diff --check`: passed.
- Faculty evaluation and isolated Phase 2 regression suites: 8 passed.
- Evaluation tests verified open-period eligibility, completed history, and student authorization.
- No real academic records were included in write tests.

## Files Modified

- `frontend/src/components/StudentBreadcrumb.tsx`
- `frontend/src/lib/student-enrollment-terms.ts`
- `frontend/src/routes/dashboard/student.schedule.tsx`
- `frontend/src/routes/dashboard/student.enrollment.tsx`
- Existing shared header/sidebar styling also remains aligned with the Faculty and Student portals.

No backend source file was changed for this task.

## Remaining Issues

- The live database contains 891 actual offerings with `TEST-ROOM`, plus 239 with `TBA`. Those records were not changed.
- Browser/device viewport screenshot verification remains to be performed manually.
- The schedule grid has a 7:00 AM–7:00 PM range; schedule records outside that range require the configured range to be expanded in a future change.

## Data Integrity Confirmation

No student accounts, real schedules, rooms, enrollments, grades, attendance records, or faculty assignments were modified. The repeated schedule/room values were inspected read-only; write tests used disposable databases.
