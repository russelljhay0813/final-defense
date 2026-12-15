# PIAT Global Academic-Year Standardization Report

## Status key

- **PASS** — directly verified by database audit, API/test result, or build.
- **FAIL** — verification produced a failing result.
- **NOT TESTED** — no browser/manual verification was performed.
- **BLOCKED** — the requested behavior could not be verified because the required existing functionality or baseline is unavailable.

## 1. Existing Academic-Year Configuration

**PASS — active database inspected:** `database/piat.db` contains five academic-year rows. Active selections are limited to 2025–2026 and 2026–2027. The 2024–2025 demo year, 2027–2028, and 2028–2029 remain stored but inactive; no dependent academic records were deleted or reassigned.

| Academic year | Status | Semesters | Offerings | Enrollments | Grades | Attendance | Academic records | Applications |
|---|---|---:|---:|---:|---:|---:|---:|---:|
| 2024–2025 (synthetic demo) | Inactive | 3 | 4 | 190 | 392 | 300 | 0 | 0 |
| 2025–2026 | Active | 3 | 384 | 1,151 | 641 | 152 | 464 | 5 |
| 2026–2027 | Active | 3 | 357 | 0 | 0 | 0 | 0 | 0 |
| 2027–2028 | Inactive | 3 | 188 | 1,116 | 1,349 | 240 | 1,036 | 0 |
| 2028–2029 | Inactive | 3 | 216 | 1,845 | 1,845 | 0 | 1,845 | 0 |

The 2024–2025 demo data and the 2027–2029 records have dependent history. They were retained and deactivated, not deleted or moved.

## 2. Final Allowed Academic Years

**PASS:** Active academic-year selectors are backed by the shared academic-structure metadata and return only:

1. 2025–2026
2. 2026–2027

The options are chronologically ordered. Current settings are `2026-2027` / `First Semester`. No future academic year was created.

## 3. Modules and Components Updated

**PASS — implementation and targeted tests cover:**

- Backend academic metadata, current-context resolution, and active-period validation for academic operations.
- Admin current-period settings; Registrar COR, faculty, reports, requests, and subject-offering selectors; Faculty period switchers and teaching history; Student COR and registration selectors.
- Academic analytics and grade finalization period filtering.
- Demo generators, initialization defaults, and focused test fixtures.
- Selector behavior when “All academic years” is selected: duplicate semester names are avoided or distinguished with their academic year.

Historical record-backed views remain readable. Operating-period selectors and new academic operations use active years/semesters.

## 4. Admin Verification

**PASS (API/configuration tests):** Current settings resolve to 2026–2027 / First Semester; active metadata contains the two allowed years.

**BLOCKED:** No existing academic-year creation/management page or endpoint was found. The existing Admin settings UI selects the current period but does not provide a verified workflow for adding a year later. This report does not claim that future-year creation is available.

## 5. Registrar Verification

**PASS (focused API tests):** Academic-year/semester filters scope offerings and reports to the selected period; current-term defaults and empty-period results are covered. Inactive-year academic operations are rejected.

**NOT TESTED:** Manual browser walkthrough of Registrar screens was not performed.

## 6. Faculty Verification

**PASS (focused API tests):** Faculty authorization remains scoped to assigned offerings, and inactive-period grade/attendance writes are rejected. Shared period metadata and historical teaching views are covered by targeted tests.

**NOT TESTED:** Manual browser walkthrough of Faculty screens was not performed.

## 7. Student Verification

**PASS (focused API tests):** Student dashboard data, COR authorization, and period-scoped records were checked. The configured 2026–2027 period currently has no enrollment, grade, attendance, or academic-record rows, so empty current-period responses are expected; 2025–2026 history remains available.

**NOT TESTED:** Manual browser walkthrough for each student role was not performed.

## 8. Semester Verification

**PASS:** Both allowed years have actual First Semester and Second Semester rows. Each also has an existing Summer Term row with no offerings; it was retained because it is configured data, not a fabricated period. The current 2026–2027 year has 346 First Semester offerings and 11 Second Semester offerings, but no enrollment/grade/attendance/academic-record rows.

## 9. Backend Validation Results

**PASS (focused tests):** Active academic metadata, current context, academic-period filters, invalid academic IDs, inactive-period grade/attendance writes, enrollment selection, and historical reads were exercised. New operations cannot use inactive academic periods; historical record-backed reads are not globally hidden.

The focused academic-year/student-period run passed **37/37 tests**.

## 10. Seeder and Initialization Audit

**PASS:** Fresh database initialization seeds only 2025–2026 and 2026–2027 and does not auto-create future years. Demo-data generators and test fixtures were reviewed/updated for the two-year configuration, except isolated tests that explicitly construct inactive historical scenarios. Seeders were not run against the active database during this verification.

## 11. Existing Records Requiring Review

**PASS — preserved, not silently corrected:** Inactive years still contain valid dependent data:

- 2024–2025 synthetic demo data: 190 enrollments, 392 grades, and 300 attendance rows.
- 2027–2028: 1,116 enrollments, 1,349 grades, 240 attendance rows, and 1,036 academic records.
- 2028–2029: 1,845 enrollments, 1,845 grades, and 1,845 academic records.

These periods are excluded from active selections. Their records remain for historical review; no automatic student promotion/demotion or historical reassignment was performed.

## 12. Database Before-and-After Counts

**PASS:** Counts before and after the status/settings-only correction matched:

| Table | Count |
|---|---:|
| Academic years | 5 |
| Semesters | 15 |
| Subject offerings | 1,149 |
| Enrollments | 4,302 |
| Grades | 4,227 |
| Attendance | 692 |
| Academic records | 3,345 |
| Registration applications | 5 |

The active database checksum remained unchanged during the final test runs.

## 13. Database Integrity and SHA-256 Results

**PASS:** Final SQLite `integrity_check` returned `ok`; `foreign_key_check` returned zero violations. The recorded duplicate-enrollment-group count after the correction was zero.

- Verified pre-change backup: `database/backups/piat.db.global-academic-year-20261215T234429.sqlite`
- Backup SHA-256: `7b1d66884556c9ce97bbcbc694e0e7f3260f62addfefc918815be35b66b0879f`
- Final active database: `database/piat.db`
- Final active database SHA-256: `3efc1d48c685387a4fee209b733015194114a3a3d45be6233049805ec882d884`

The backup hash matches the verified pre-correction copy; the active database hash differs because the year/semester statuses and current settings were updated.

## 14. Regression Test Results

- **PASS:** Focused academic-year, enrollment, reporting, historical-grade, authorization, COR, and student-dashboard tests — 37 passed, 0 failed.
- **PASS:** Frontend TypeScript check (`npx tsc --noEmit --pretty false -p frontend/tsconfig.json`).
- **PASS:** Frontend production build (`npm run build`).
- **PASS with caveat:** Targeted ESLint passed with the repository’s existing Prettier and `no-explicit-any` rules disabled.
- **FAIL (existing findings in touched files):** Standard targeted ESLint reports formatting and explicit-`any` findings; these were not broadly reformatted or suppressed.
- **FAIL:** Final full backend run — 88 passed, 12 failed. Remaining failures:
  - Two Joyce actual-database migration tests stop at `STAGING_SOURCE_BASELINE_MISMATCH`.
  - Joyce roster-sync fixture expects 5 enrolled students but the API returns 6.
  - Eight SQLite-to-PostgreSQL migration tests stop at `SOURCE_SCHEMA_UNEXPECTED` or fail their exact-source CLI assertion.
  - One mock-schedule fixture has no marked enrolled students to inspect.

These remaining failures were not presented as passes and were not “fixed” by weakening unrelated tests.

## 15. Remaining Issues and Limitations

- **NOT TESTED:** Actual Admin, Registrar, Faculty, and Student browser screens were not manually inspected. Role/API tests are not equivalent to browser verification.
- **BLOCKED:** Existing Admin UI/API support for adding a new academic year was not found or verified.
- The full backend suite remains **FAIL** at 88/100 for the failures listed above.
- Standard targeted lint remains **FAIL** due formatting and explicit-`any` findings in modified files.
- Inactive-year records with dependencies remain available for historical reads and require separate review if the institution later decides to archive or reconcile them.
