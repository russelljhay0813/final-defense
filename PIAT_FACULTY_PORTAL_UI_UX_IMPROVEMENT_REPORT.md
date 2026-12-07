# PIAT Faculty Portal UI/UX and Data Consistency Improvement Report

## Problems Identified

- Faculty sidebar active items did not have a consistently visible white/gold border.
- The dashboard header showed a welcome message but not a concise faculty identity with an avatar.
- Secondary faculty pages did not share breadcrumbs.
- Attendance subject tabs wrapped and became visually crowded.
- Attendance status controls showed icons without readable labels.
- There was no prominent Mark All Present action.
- Student Performance filtered for overall grade rows and also looked for period rows inside that filtered dataset.
- Student Performance applied a `3.0` threshold to grades stored in the application's 0–100 grade format.
- Period averages rendered `0.00` even when no period records existed.
- Student Performance had no real grade distribution chart.
- The failed-student progress area was only a green bar and did not explain its context.

## Root Causes

The performance page used two incompatible grade assumptions:

1. It selected only `grade.type === "overall"`.
2. It calculated passing by `grade <= 3.0`, while the database and seed records store grades such as 75, 88, 91, and 95.

This caused valid 0–100 grades to be treated as failures and prevented period-specific records from supplying period averages. The period fallback now uses actual period overall/component records and does not treat missing components as zero.

No database setting or backend passing-grade configuration was found. The implemented pass threshold is 75, consistent with the 0–100 grade records and the requested chart range where below 75 is failed.

## UI Components and APIs Changed

- Added `frontend/src/components/FacultyBreadcrumb.tsx`.
- Updated `frontend/src/components/AppSidebar.tsx` with a persistent four-pixel gold/white active border and maroon active background.
- Updated `frontend/src/components/DashboardHeader.tsx` with faculty initials, readable faculty name, sidebar trigger, and notification bell.
- Updated faculty Attendance, Subject Offerings, and Gradebook pages with breadcrumbs.
- Reworked `frontend/src/routes/dashboard/faculty.attendance.tsx`.
- Reworked `frontend/src/routes/dashboard/faculty.performance.tsx`.

APIs reused:

- `GET /api/faculty/offerings`
- `GET /api/faculty/subjects/:offeringId/students`
- `GET /api/attendance`
- `POST /api/attendance`
- `GET /api/grades`

No new backend endpoint was required.

## Attendance Behavior

- Subject offerings are displayed in a horizontally scrollable, no-wrap selector.
- The active subject has an outlined left accent and default button state.
- Present, Late, Absent, and Excused controls display icons and readable labels on larger layouts.
- Individual changes call `POST /api/attendance` and show success only after the backend response succeeds.
- Failed individual saves show the API error or a generic save error.
- Mark All Present asks for confirmation, saves every currently displayed roster student for the selected offering and date, and updates the summary from successful backend results.
- Mark All Present does not target a different offering.
- The summary reads the selected offering/date records and updates after individual and bulk saves.
- During bulk saving, the action and feedback show the pending state.

## Student Performance Calculation

Only submitted or finalized records are considered valid.

- Overall records use `period = overall`.
- Period records use actual `period = prelim | midterm | final` with `type = overall` records first.
- If a period overall record is unavailable, component records are combined using the existing UI formula:
  - Activity average: 30%
  - Quiz average: 30%
  - Exam average: 40%
- Missing component categories are excluded and available weights are renormalized instead of being stored as zero.
- Overall values prefer an overall record. Otherwise, available period grades are combined with 30%/30%/40% weights and renormalized.
- Passing is `grade >= 75`.
- Failed count is valid grade count minus passing count.
- Missing class values display `N/A`; missing period values display `N/A`.

The chart uses the same eligible student overall values and groups them into 90–100, 85–89, 80–84, 75–79, and Below 75.

## Responsive Implementation

- Subject selection uses horizontal overflow rather than wrapping.
- Student status controls compact at narrow widths and retain accessible text/tooltips.
- Attendance summary cards adapt from five columns to two columns.
- Student Performance subject selection has a subtle border and focus ring.
- The grade distribution chart uses `ResponsiveContainer`.
- Header identity is reduced on small screens to avoid overlap.
- Breadcrumb wrapping is constrained to prevent layout overflow.

No browser or screenshot automation was available in this turn to verify exact 1366×768, tablet, and mobile viewport pixels. The implementation uses existing responsive utilities and was source/type/build validated.

## Test Results

- Frontend TypeScript check: passed.
- Targeted frontend ESLint for the breadcrumb, header, Attendance, and Performance components: passed after formatting.
- Frontend production build: passed.
- `git diff --check`: passed.
- Joyce roster API and existing security regression suite: passed 7 tests.
- Attendance API tests confirmed active enrolled records are accepted, completed records are rejected, duplicates remain idempotent, and faculty ownership blocks cross-faculty access.
- Registrar and prior report suites were previously verified and no Registrar/Student source files were changed in this task.

## Files Modified

- `frontend/src/components/AppSidebar.tsx`
- `frontend/src/components/DashboardHeader.tsx`
- `frontend/src/components/FacultyBreadcrumb.tsx`
- `frontend/src/routes/dashboard/faculty.attendance.tsx`
- `frontend/src/routes/dashboard/faculty.performance.tsx`
- `frontend/src/routes/dashboard/faculty.subjects.tsx`
- `frontend/src/routes/dashboard/faculty.grades.tsx`

No backend source file was changed for this UI task.

## Remaining Issues

- Real device/screenshot verification at 1366×768, tablet, and mobile sizes was not performed.
- A no-configured-passing-threshold database setting was found. The 75 threshold should be moved to a settings/API value if the institution later adds a configurable policy.
- Physical Mark All Present failure-state testing was not performed; backend ownership and save endpoints were validated through existing tests.

## Data Integrity Confirmation

No real grades, attendance records, enrollments, student accounts, faculty assignments, or other academic records were modified. Backend write tests used disposable databases and temporary copies.
