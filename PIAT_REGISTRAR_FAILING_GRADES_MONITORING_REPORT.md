# PIAT Registrar Failing Grades Monitoring Report

## Implementation Status

- PASS - Existing grade threshold logic is preserved; finalized grades use the PIAT passing threshold of 75.
- PASS - Registrar academic-performance summary counts were added to the dashboard.
- PASS - A failing-students table now displays unique students and their exact failed subject codes/names.
- PASS - Student academic details display failed subjects, prelim, midterm, final, overall grades, faculty, period, and finalization state.
- PASS - Academic year, semester, program, and text filters are available for failing-grade records.
- PASS - Re-enrollment eligibility uses the existing eligible-reenrollment data and policy reason.
- PASS - Excel XLSX and print-style PDF exports are implemented for filtered failing-grade rows.
- PASS - Institution-wide endpoints remain restricted to Admin and Registrar roles.
- PASS - Existing missing-grade handling remains unchanged; missing values are not converted to zero.

## Existing Grading Logic Inspected

- Authoritative finalized-failure rule: finalized overall grade below 75 is failed.
- Draft grades are incomplete.
- Submitted grades are pending.
- Missing grades are `No Grade Recorded`.
- Historical values remain grouped by subject offering, academic year, and semester.
- The existing `/api/registrar/academic-performance` endpoint supplies the Registrar records.

## Backend Changes

- Added academic-performance counts to `/api/dashboard/registrar`:
  - students with failing grades;
  - finalized failing subject records;
  - incomplete students;
  - pending students;
  - students with no grade.
- Added subject units to academic-performance query results.
- No existing grade formula or threshold was modified.

## Frontend Changes

- Added Academic Performance cards to the Registrar Dashboard.
- Enhanced Registrar Student Registration with:
  - finalized failing-student summary table;
  - failed subject count and subject-code list;
  - academic year, semester, program, and search filters;
  - Excel and PDF exports;
  - failed-subject and complete academic-performance detail sections;
  - existing re-enrollment eligibility status and reason.

## Testing

- PASS - Frontend production build.
- PASS - Backend JavaScript syntax check.
- FAIL - Full backend suite: 13 migration and fixture-related failures.
- FAIL - Targeted admin-student-analytics test: 1 existing year-level fixture/assertion mismatch; 2 tests passed.
- NOT TESTED - Live browser verification of PDF/XLSX download dialogs.
- NOT TESTED - Automated Registrar failing-grade endpoint test because no dedicated existing test case was present.

## Security

- PASS - Academic performance endpoint remains role-restricted to Admin and Registrar.
- PASS - Registrar dashboard endpoint remains role-restricted to Admin and Registrar.
- NOT TESTED - Additional IDOR browser test.

## Database Integrity

- PASS - No grade, enrollment, faculty assignment, or attendance records were modified.
- PASS - Missing grades remain absent rather than zero.

## Remaining Limitations

- PDF export is generated from the selected filtered failing-grade rows as a text report.
- Re-enrollment eligibility depends on the existing eligibility endpoint and may show Manual Review or Pending when it cannot be determined reliably.
