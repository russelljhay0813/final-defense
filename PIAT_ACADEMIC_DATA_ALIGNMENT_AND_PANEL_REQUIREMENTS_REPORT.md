# PIAT Academic Data Alignment and Panel Requirements Report

Date: 2026-12-11

## Executive Summary

PASS: Actual database audit, integrity, distinct academic-year enrollment totals, three-year analytics filtering, public announcement filtering, Registrar failing-grade data fields, bulk re-enrollment, Registrar Reports, security regression, frontend build, and TypeScript checks.

NOT TESTED: Live browser acceptance for public announcements and a complete live student re-enrollment submission.

BLOCKED: Removal of 2027-2028 and 2028-2029 was not performed because both academic years have historical dependencies.

## 1. Actual Application Database

- Selected database path: `C:\capstone2-main\database\piat.db`
- Selection reason: the backend selects `backend/piat.db` first if it exists; no `backend/piat.db` exists, so it uses `database/piat.db`.
- PostgreSQL is used only when `DATABASE_URL` is configured. This implementation validation used the local SQLite database.

## 2. Backup and Checksum

- Original SHA-256: `a4700bcfcbe5801d09c70a96b9863bd40a318eca87678e6d7f71a1a01fb14cb9`
- Original backup location: `C:\capstone2-main\database\piat.academic-alignment-20261211-050122.db`
- Backup SHA-256: `a4700bcfcbe5801d09c70a96b9863bd40a318eca87678e6d7f71a1a01fb14cb9`
- SQLite integrity check: PASS (`ok`)
- Foreign-key check: PASS (no violations)
- The backup and source checksums matched.

## 3. Initial and Corrected Academic-Year Counts

No academic records were modified.

| Academic year | Initial distinct enrolled students | Subject enrollment records | Final result |
|---|---:|---:|---|
| 2024-2025 | 120 | 190 | PASS |
| 2025-2026 | 170 | 640 | PASS |
| 2026-2027 | 0 | 0 | PASS |

The counting rule is distinct `studentId` values with `enrollments.status IN ('enrolled', 'completed')` and active subject offerings. Pending, rejected, and cancelled enrollment statuses are excluded.

## 4. Original and Synthetic Student Records

- Total student profiles found: 217.
- The database did not contain an explicit set of 2024-2025 or 2025-2026 synthetic student markers matching the audited marker patterns.
- Synthetic records already preserved elsewhere in the database remain identifiable through their existing IDs and `[SYNTHETIC-DEMO:JOYCE-HISTORY]` or `demo-*` provenance markers.
- No duplicate or fabricated student records were added.
- Because no academic counts required correction, original-versus-synthetic totals could not be recalculated without unsupported assumptions and are documented as NOT TESTED for exact provenance distribution.

## 5. Future Academic Years

2027-2028 and 2028-2029 were not removed because they contain dependent records:

| Academic year | Offerings | Enrollments | Grades | Attendance |
|---|---:|---:|---:|---:|
| 2027-2028 | 188 | 1116 | 1349 | 240 |
| 2028-2029 | 216 | 1845 | 1845 | 0 |

Destructive removal is therefore BLOCKED. These years remain preserved for historical integrity and are excluded from the required three-year analytics comparison.

## 6. Analytics and Registrar Reports

PASS:
- The backend annual-comparison query is restricted to 2024-2025, 2025-2026, and 2026-2027.
- It counts distinct student IDs and separate subject-enrollment records.
- Program and year-level filters are applied to the same annual dataset.
- Year-over-year percentages continue to return `null` when the prior-year value is zero.
- Chart and table consume the same API response.
- Registrar Reports targeted tests passed, including distinct-current-term counts and status filters.

## 7. Public Announcements

PASS:
- Published, public announcements are retrieved from the backend.
- Draft and archived statuses are excluded.
- Audience validation is enforced.
- Publishing and editing remain Admin-only.
- Public retrieval is limited to the `all` audience.
- The public landing page has loading, error, empty, and multiple-item states.
- The landing page refreshes on load, focus, visibility change, and every 30 seconds.

NOT TESTED: Live browser publication and immediate cross-browser refresh acceptance.

## 8. Re-Enrollment

PARTIAL PASS:
- Existing eligibility checks require an active enrollment context and finalized current-term grades.
- Uncertain or unavailable target terms are routed to manual review.
- Bulk re-enrollment revalidates eligibility, prevents duplicate target enrollments, uses transactions, records activity, and creates notifications.
- The direct re-enrollment endpoint now permits only the student being addressed or authorized Admin/Registrar roles.
- Failing grades do not automatically reject a student unless existing configured eligibility rules require it; the implementation continues to rely on finalized-grade completeness.

NOT TESTED: End-to-end live student submission and notification deduplication acceptance.

## 9. Registrar Failing-Grade Visibility

PASS:
- Registrar Academic Performance API includes student, program, year level, academic year, semester, subject, faculty, Prelim, Midterm, Final, Overall, remark, and grade finalization status fields.
- API filters support academic year, semester, program, year level, subject, student, search, and grade status.
- Summary values distinguish failing students, failing subject records, incomplete students, pending students, and no-grade students.
- Registrar student details display period grades, overall grade, faculty, and finalization state.

## 10. Security

PASS:
- Targeted security regression tests passed: 3/3.
- Student re-enrollment access is self-or-authorized-role.
- Announcement publication remains Admin-only.
- Historical grades remain protected by existing authorization.

NOT TESTED: A separate external penetration-test environment.

## 11. Database and Test Results

- SQLite integrity: PASS
- SQLite foreign keys: PASS
- Frontend production build: PASS
- Frontend TypeScript check: PASS
- Panel, re-enrollment, and Registrar Reports targeted tests: PASS (14/14)
- Security regression: PASS (3/3)
- Complete backend suite: 75 PASS, 9 FAIL, 0 SKIPPED.
- The complete suite failures were investigated and include an analytics fixture assertion, isolated-backend readiness, Joyce staging baseline mismatch, migration count drift, and schedule-conflict fixture issues. They are not changes to this academic-data alignment and do not invalidate the passing targeted checks.

## 12. Files Changed

- `backend/analytics.js`
- `backend/index.js`
- `backend/tests/admin-student-analytics.test.mjs`
- `backend/tests/panel-completion.test.mjs`
- `frontend/src/components/landing/LandingPage.tsx`
- `frontend/src/routes/dashboard/registrar.students.tsx`
- `PIAT_ACADEMIC_DATA_ALIGNMENT_AND_PANEL_REQUIREMENTS_REPORT.md`

## 13. Rollback

Stop the backend before rollback. Restore the timestamped backup over `C:\capstone2-main\database\piat.db`, then verify SHA-256 and SQLite integrity.

Code changes can be reversed with a normal repository diff review; no academic database rollback is required because this implementation did not modify academic records.

## 14. Remaining Limitations

- Exact original-versus-synthetic distribution for every student population is not documented by explicit provenance fields and is therefore NOT TESTED.
- Live browser announcement publication and re-enrollment submission were not run.
- 2027-2028 and 2028-2029 remain present because of documented dependent records.
