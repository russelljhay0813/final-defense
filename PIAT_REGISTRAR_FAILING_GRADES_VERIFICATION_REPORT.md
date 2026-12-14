# PIAT Registrar Failing Grades Verification Report

## 1. Previous Implementation Reviewed

PASS - The previous implementation report and Registrar failing-grades dashboard, student list, academic-performance detail, backend academic-performance endpoint, dashboard counts, and frontend PDF/XLSX export code were inspected.

## 2. Files and Endpoints Inspected

- `backend/index.js`
- `backend/tests/failing-grades-verification.test.mjs`
- `frontend/src/routes/dashboard/registrar.index.tsx`
- `frontend/src/routes/dashboard/registrar.students.tsx`
- `frontend/src/lib/api.ts`
- `GET /api/registrar/academic-performance`
- `GET /api/dashboard/registrar`
- `GET /api/grades`
- `GET /api/gradebook/:offeringId/export`
- Existing re-enrollment eligibility endpoints

The existing passing threshold remains 75. No grading formula was changed.

## 3. Disposable Fixture Database

PASS - A disposable SQLite database was created under the operating-system temporary directory and removed after testing.

The isolated fixture contained synthetic labels and records for:

- Student A: two current finalized failures and one historical finalized failure.
- Student B: one finalized failure.
- Student C: one draft/incomplete grade.
- Student D: one finalized passing grade.
- Student E: one dropped submitted/pending offering.
- Student F: one dropped missing grade offering.
- Two faculty accounts assigned to different synthetic offerings.
- One synthetic Registrar account.
- One synthetic student account used for ownership checks.

The fixture used `SYNTHETIC_TEST_RECORD` provenance for grade rows.

## 4. SQL, API, and Dashboard Counts

PASS - Registrar API and dashboard counts passed the isolated scenario:

| Metric | Expected | Verified |
|---|---:|---:|
| Students with finalized failing grades | 2 | 2 |
| Finalized failing subject records | 3 | 3 |
| Students with incomplete grades | 1 | 1 |
| Students with pending grades | 0 | 0 |

The fixture also confirms a single student with multiple failures is counted once in the student metric and each failed offering is counted separately.

## 5. Failed-Subject Details

PASS - The API returns exact subject codes and names, academic periods, faculty names, units, prelim/midterm/final/overall grades, remarks, and finalization status.

PASS - The frontend detail view separates Passed, Failed, Incomplete, Pending, and No Grade Recorded categories.

## 6. Historical Grade Verification

PASS - Historical records are retained under their original academic year and semester. A synthetic historical failure was isolated by both academic year and semester filters.

PASS - Current-period API calls default to the configured current academic context, preventing historical and current grades from being mixed.

## 7. PDF Export Verification

NOT TESTED - The implementation contains a manual jsPDF failing-grades table with headers and page-break logic, but the generated PDF was not rendered or inspected as a file in this environment.

## 8. Excel Export Verification

NOT TESTED - The implementation contains an XLSX export that writes the selected failing rows to a worksheet, but the generated workbook was not downloaded and inspected in this environment.

## 9. Authorization and IDOR Results

PASS - Registrar can retrieve institutional academic-performance records.

PASS - Faculty and Student roles receive 403 for `/api/registrar/academic-performance`.

PASS - Student can retrieve self grades and cannot retrieve another student's grades.

PASS - Faculty can export its own assigned offering and receives 403 for another faculty's offering.

PASS - Invalid academic-year IDs return 400.

PASS - Invalid student IDs return 404.

## 10. Feature-Specific Defects and Fixes

FAIL before correction, PASS after correction:

1. **Overall-grade join defect**
   - Root cause: the academic-performance join could match non-overall grade rows.
   - Fix: restricted overall academic-performance joins to `period = 'overall'` and `type = 'overall'`.
   - Status: PASS.

2. **Dropped-enrollment contamination**
   - Root cause: dropped enrollments were included in the academic-performance query.
   - Fix: restricted records to `enrolled` and `completed` enrollments.
   - Status: PASS.

3. **Grade-finalization status overwritten**
   - Root cause: the response wrote the request's status-filter variable over `record.gradeStatus`.
   - Fix: return `record.gradeStatus` while retaining the filter variable separately.
   - Status: PASS.

4. **Invalid filter IDs**
   - Root cause: invalid academic IDs and student IDs were not validated.
   - Fix: academic IDs now return 400 and unknown students return 404.
   - Status: PASS.

5. **Dashboard context shape**
   - Root cause: dashboard code read direct `academicYearId`/`semesterId` properties from a context object containing nested academic-year and semester objects.
   - Fix: dashboard now uses the nested IDs.
   - Status: PASS.

## 11. Feature-Specific Automated Tests

PASS - `backend/tests/failing-grades-verification.test.mjs`

- Dashboard counts: PASS
- Failed-subject details: PASS
- Historical filtering: PASS
- Registrar authorization: PASS
- Student IDOR: PASS
- Faculty ownership: PASS
- Invalid ID handling: PASS

## 12. Full Backend Test Results

FAIL - 97 tests, 84 passed, 13 failed.

The remaining 13 failures are migration, staging-baseline, analytics-fixture, schedule, or timestamp-fixture failures. They are outside the failing-grades feature. No failing-grades verification test failed.

Notably reported failing groups:

- Year-level analytics fixture mismatch.
- Actual-database migration staging baseline mismatch.
- Administrator analytics Unassigned-program fixture mismatch.
- SQLite/PostgreSQL migration source-schema unexpected failures.
- Migration preview/import/interrupt reconciliation failures.
- Invalid timestamp fixture failures.
- Mock schedule conflict fixture failures.

## 13. Frontend and Backend Validation

- Backend JavaScript syntax: PASS
- Frontend production build: PASS
- Frontend TypeScript/build: PASS
- Targeted ESLint: FAIL due to existing explicit-`any` violations and hook formatting warnings in the targeted files; the changed files were formatted with Prettier.

## 14. Data Safety

PASS - Original database checksum before and after testing:

`CAF3246DF89DE059D5199DEDE030534E35CBC8576CDBF8CAD6E0F84B78EE7308`

PASS - The actual `database/piat.db` was not modified.

PASS - No genuine grades, enrollments, faculty assignments, or attendance records were changed.

## 15. Browser Verification

NOT TESTED - No browser login/session was available for interactive workflow verification.

## 16. Remaining Limitations

- PDF and XLSX files were not downloaded and byte-level inspected in this verification run.
- Browser workflow verification was not performed.
- Targeted lint remains failing because of existing explicit-`any` and hook-dependency findings in the scanned frontend files.
