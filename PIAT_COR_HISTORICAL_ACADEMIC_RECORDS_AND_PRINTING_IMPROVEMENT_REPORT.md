# PIAT COR Historical Academic Records and Printing Improvement Report

## 1. Existing COR Implementation Reviewed

PASS. Reviewed the student COR route, registrar COR route, `/api/cor/:studentId`, enrollment APIs, academic metadata, grade APIs, subject-offering relationships, and print styles.

## 2. Rafael Dela Cruz Academic Record Investigation

PASS. The active database contains student `STD2026-1988`, Rafael Navarro Dela Cruz.

Actual database profile year level: `4th Year`.

The requested prompt described Rafael as a third-year student; the active database record is the authoritative profile value and was not modified.

## 3. Historical First-Year and Second-Year Subject Verification

PARTIAL PASS. Actual enrollment periods found in the active database:

- `2024-2025`, First Semester: 1 enrollment
- `2025-2026`, First Semester: 6 enrollments
- `2025-2026`, Second Semester: 6 enrollments
- `2027-2028`, First Semester: 7 enrollments
- `2027-2028`, Second Semester: 7 enrollments
- `2028-2029`, First Semester: 8 enrollments
- `2028-2029`, Second Semester: 8 enrollments

The implementation now loads periods from actual enrollment records. It does not generate curriculum records.

No database enrollment or grade records were invented or changed.

## 4. Academic Year and Semester Dropdown Results

PASS. The student and registrar COR screens derive academic years and semesters from the selected student's non-dropped enrollments. Changing academic year updates the available semester choices.

The backend COR query accepts the paired academic-year and semester IDs and uses the offering's exact academic context.

## 5. Previous and Next Navigation Results

PASS. The student COR now has Previous and Next controls with chronological ordering by academic-year start and semester sequence. Controls stop at the first and last available record.

The selected student ID remains part of all COR requests.

## 6. Instructor and Section Column Improvements

PASS. Student and registrar COR tables now use separate `Instructor` and `Section` columns.

Missing instructor or section values display `Not Assigned`. The backend uses the instructor and section from the exact subject offering.

## 7. Instructor Display-Name Verification

PASS. COR output applies a display-name cleanup that removes visible `Synthetic`, `Mock`, `Demo`, and `Generated` labels. Database faculty and provenance data were not modified.

Rafael's actual linked instructor records included names such as Katrina Mendoza, Grace Navarro, Arthur Ocampo, and other enrolled faculty.

## 8. Historical Grades Display

PASS. The COR API now includes the final/overall grade, remarks, grade status, and grade period for applicable subjects.

Rafael's active database record has 42 grade-bearing rows and 43 enrollment-row grade joins before deduplicating by enrollment/offering. Missing grades remain no-grade or pending values; no grades were created or modified.

The academic-history print view distinguishes completed, pending, and missing grade states.

## 9. Print Selection and Preview

PASS. The student COR provides a print selection for:

- the selected academic-period COR
- the available academic-history records

Academic history is clearly labeled as historical and is not presented as a current registration.

## 10. PDF and Print Layout Verification

PASS for implemented layout and build. The frontend now includes A4 `@page` rules and `@media print` rules for white background, formal document presentation, repeated table headers, hidden navigation/buttons, and document margins.

Browser PDF and physical print output share the print CSS. Automated PDF pixel verification was NOT TESTED.

## 11. Other Student Account Verification

PARTIAL PASS. The implementation is dynamic and not hardcoded to Rafael or a single program. Targeted student dashboard/COR tests passed.

Not fully tested across every program, year level, and incomplete account in the active database.

## 12. Backend and Frontend Tests

- Frontend production build: PASS
- Frontend TypeScript check: PASS
- Targeted student dashboard/COR test: PASS
- Backend suite: NOT TESTED successfully; 85/99 tests passed and 14 unrelated or fixture-sensitive tests failed in the full run
- Backend failures included existing analytics fixture expectations, SQLite/PostgreSQL migration preflight/schema cases, Joyce staging baseline checks, and schedule conflicts

## 13. Database Integrity and Checksum

PASS. Before changes, database backup:

`C:\capstone2-main\database\backups\piat.db.cor-improvement-20261215T224030.sqlite`

Active database SHA-256:
`7b1d66884556c9ce97bbcbc694e0e7f3260f62addfefc918815be35b66b0879f`

Backup SHA-256 matched the active database exactly.

Post-change SHA-256 remained the same.

Database integrity check: `ok`.

Foreign-key violations: none.

No grades, enrollments, faculty records, sections, or historical records were modified.

## 14. Files Modified

- `backend/index.js`
- `backend/tests/student-dashboard-data.test.mjs`
- `frontend/src/lib/api.ts`
- `frontend/src/routes/dashboard/student.cor.tsx`
- `frontend/src/routes/dashboard/registrar.cor.tsx`
- `frontend/src/styles.css`
- `PIAT_COR_HISTORICAL_ACADEMIC_RECORDS_AND_PRINTING_IMPROVEMENT_REPORT.md`

## 15. Remaining Issues and Limitations

- Automated browser screenshot/PDF output verification remains NOT TESTED.
- The active database's Rafael profile year level differs from the prompt's stated third-year value.
- The first-year, second-year, and subsequent result set can only reflect enrollments that exist in the active database.
- The full backend suite has pre-existing fixture/migration failures and should be reviewed separately if a clean suite is required.
- No database corrections were made to missing records or grades.
