# PIAT Registrar Failing Grades Final Verification Report

## 1. Executive Summary

- PASS - Disposable-fixture PDF and XLSX export generation and file inspection.
- PASS - PDF contents match the Registrar academic-performance fixture records.
- PASS - XLSX workbook contents match the Registrar academic-performance fixture records.
- PASS - Registrar browser login and failing-grades workflow with synthetic records.
- PASS - Student detail, exact failed subjects, grades, and category separation.
- PASS - Authorization, student IDOR, and faculty ownership protections.
- PASS - Historical API filtering and feature-specific backend tests.
- PASS - Frontend build, frontend TypeScript check, and feature-targeted lint.
- PASS - Original database checksum remained unchanged.
- NOT TESTED - Browser Excel workbook download.
- NOT TESTED - Browser historical-year switching; API-level historical filtering passed.
- NOT TESTED - Browser browser-search/historical workflow beyond the implemented visible flow.

## 2. Existing Implementation Reviewed

Reviewed:

- `backend/index.js`
- `backend/tests/failing-grades-verification.test.mjs`
- `frontend/src/routes/dashboard/registrar.index.tsx`
- `frontend/src/routes/dashboard/registrar.students.tsx`
- `frontend/src/lib/api.ts`
- `frontend/src/lib/failing-grade-exports.js`

Confirmed:

- Finalized failures use `gradeStatus = finalized`, `period = overall`, `type = overall`, and the existing threshold of 75.
- Dropped enrollments are excluded from academic-performance data.
- Failed, incomplete, pending, passed, and no-grade statuses remain distinct.
- Invalid academic period and student filters are rejected by the backend.
- Historical records remain associated with their original academic year and semester.
- Registrar-only endpoints remain restricted to Registrar/Admin roles.

## 3. PDF Export Verification

PASS - A real PDF was generated using the shared `createFailingGradePdf` implementation.

Actual verification filenames:

- `PIAT_Failing_Grades_Verification.pdf`
- `PIAT_Failing_Grades_Multipage_Verification.pdf`
- `PIAT_Failing_Grades_Browser_Verification.pdf`
- Browser download: `C:\Users\Lenovo\Downloads\PIAT_Failing_Grades.pdf`

Verified with a PDF reader:

- PDF header exists.
- One-page fixture PDF has exactly the failing rows compared with the API response.
- Student IDs and subject codes were extracted.
- Subject names and academic periods were present.
- Final/overall grades and failure status were present.
- Units, remarks, and finalization status were added to the PDF layout and verified in the final shared implementation test.
- A 25-row stress fixture generated at least two PDF pages.
- Page headers are repeated after a page break.
- No unrelated or duplicate records were present in the fixture exports.

Evidence: focused test `PDF and XLSX exports match the Registrar fixture API response` passed after extracting PDF text with `pypdf`.

## 4. XLSX Export Verification

PASS - A real XLSX workbook was generated using the shared `createFailingGradeWorkbook` implementation.

Actual verification filename:

- `PIAT_Failing_Grades_Verification.xlsx`

Verified using the XLSX reader:

- Worksheet name: `Failing Grades`
- Failed rows match the API fixture response.
- Subject-code set matches the fixture API response with no duplicates.
- Column headers include student, program, period, subject, grades, remark, and grade status.
- The failing row count matches the fixture.
- Filtered records are represented as structured worksheet values usable for sorting/filtering.

NOT TESTED - Browser XLSX download event. The Excel button was clicked in the browser, but the browser automation context did not produce a downloadable XLSX file event and no XLSX file appeared in the browser Downloads location.

## 5. Registrar Browser Workflow Verification

PASS - Disposable browser environment:

- Registrar account login succeeded.
- Registrar dashboard/page navigation succeeded.
- Synthetic browser fixture displayed:
  - 1 student with failing grades;
  - 2 failing subject records;
  - 1 incomplete grade;
  - 0 pending grades.
- Student detail opened for `Browser StudentA`.
- Exact failed subjects were visible:
  - `SYN-BROWSER-1 - Synthetic Browser Programming`, overall 72;
  - `SYN-BROWSER-2 - Synthetic Browser Database`, overall 70.
- Passed and incomplete categories were visibly separated.
- Re-enrollment eligibility showed `Manual review` with the existing missing/unfinalized-grade reason.

PASS - The browser-generated PDF button produced `PIAT_Failing_Grades.pdf` in the browser Downloads location.

NOT TESTED - Browser XLSX download and browser historical-year switching.

## 6. Authorization and IDOR Verification

PASS - Registrar can retrieve institutional failing-grade records.

PASS - Student and faculty roles receive 403 for Registrar academic-performance reports.

PASS - Student A can retrieve self grades and cannot retrieve Student B grades.

PASS - Faculty A can export Faculty A's offering.

PASS - Faculty B receives 403 for Faculty A's offering export.

PASS - Invalid academic-year and semester IDs return 400.

PASS - Invalid student IDs return 404.

## 7. Historical Academic Records Verification

PASS - API historical filtering passed.

PASS - A synthetic historical failure remained associated with `SY-2024-2025` and `1st Semester`.

PASS - Current-period and historical-period queries were independently filtered.

NOT TESTED - Browser historical-period switching.

## 8. Targeted Lint and Code Quality

PASS - Feature-targeted ESLint:

`npx eslint frontend/src/routes/dashboard/registrar.students.tsx frontend/src/routes/dashboard/registrar.index.tsx frontend/src/lib/failing-grade-exports.js`

No feature-targeted lint violations remained.

Remaining API-wide lint findings outside this feature include pre-existing explicit `any` findings in `frontend/src/lib/api.ts`.

## 9. Backend and Frontend Test Results

PASS - Focused backend test file:

`node --test tests/failing-grades-verification.test.mjs`

5 tests passed, 0 failed.

PASS - Backend syntax:

`node --check index.js`

PASS - Frontend TypeScript:

`npx tsc --noEmit -p frontend/tsconfig.json`

PASS - Frontend build:

`npm run build`

PASS - PDF/XLSX focused test was included in the 5-test result.

## 10. Full Backend Regression Results

FAIL - Complete suite result: 98 tests, 85 passed, 13 failed.

The 13 failures are migration, staging-baseline, analytics-fixture, timestamp, or schedule-related failures outside the failing-grades feature.

Failure groups remain:

- Year-level analytics fixture mismatch.
- Actual-database migration staging baseline mismatch.
- Administrator analytics Unassigned-program fixture mismatch.
- SQLite/PostgreSQL migration source-schema unexpected failures.
- Migration preview/import/interruption reconciliation failures.
- Invalid timestamp fixtures.
- Mock schedule conflict fixtures.

No failing-grades verification test failed.

## 11. Database Integrity and SHA-256 Comparison

PASS - Original database:

- Before: `CAF3246DF89DE059D5199DEDE030534E35CBC8576CDBF8CAD6E0F84B78EE7308`
- After: `CAF3246DF89DE059D5199DEDE030534E35CBC8576CDBF8CAD6E0F84B78EE7308`

PASS - The original `database/piat.db` remained unchanged.

PASS - Browser and export fixtures were isolated in disposable temporary databases and removed after testing.

## 12. Files Modified

- `frontend/src/lib/failing-grade-exports.js`
- `frontend/src/routes/dashboard/registrar.students.tsx`
- `frontend/src/lib/api.ts`
- `backend/index.js`
- `backend/tests/failing-grades-verification.test.mjs`
- `PIAT_REGISTRAR_FAILING_GRADES_FINAL_VERIFICATION_REPORT.md`

## 13. Remaining Issues and Limitations

- XLSX browser download was not observed and is NOT TESTED.
- Browser historical-period switching was NOT TESTED.
- Browser search interaction was only source-inspected and not independently scripted.
- The full backend suite retains 13 unrelated existing failures.
- Some API-wide `any` lint findings remain in `frontend/src/lib/api.ts`; feature-targeted changed files pass.

## 14. Final Assessment

FINAL STATUS: PARTIALLY COMPLETE / NOT FULLY ACCEPTED

- PDF export actual file: PASS
- XLSX export actual file: PASS
- Registrar browser workflow and synthetic counts/details: PASS
- Browser PDF download: PASS
- Browser XLSX download: NOT TESTED
- Browser historical switching: NOT TESTED
- Authorization/IDOR: PASS
- Focused backend tests: PASS
- Frontend TypeScript/build/lint: PASS
- Database integrity: PASS
