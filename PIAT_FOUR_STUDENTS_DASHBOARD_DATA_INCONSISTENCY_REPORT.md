# PIAT Four-Student Dashboard Data Investigation Report

## 1. Executive Summary

**Overall outcome: PARTIAL; the requested academic-data corrections are not fully verified.**

The configured academic context in the isolated API tests is **2025-2026, First Semester**. The dashboard and COR code now use that context rather than treating a student's latest profile/enrollment period as the active period. Dashboard completion and grade summaries exclude completed enrollments after the configured context and flag them for Registrar review. COR requests use paired academic-year and semester IDs, validate the offering/section period relationships, and use the selected section's year level. No grades, enrollments, sections, profiles, or other database records were changed during this session.

The four-student authenticated API regression passed against an isolated copy of the active SQLite database. The mocked dashboard/COR Playwright suite passed 8/8 tests. Registrar/Faculty-related targeted tests passed 35/35. These checks do **not** establish that the real institutional dashboards match the UI fixtures or that the historical year levels have been approved.

Most importantly, Rafael Dela Cruz's stored `4th Year` conflicts with the code's three-year rule for Diploma programs. The API correctly withholds that invalid profile value (`null`); the dashboard can fall back to a section year level. This investigation found no authoritative Registrar record to determine Rafael's correct current year level, so no promotion or profile correction was made. The database's 2027-2029 enrollment provenance and curriculum mappings also remain unverified. Institutional login/browser verification is **NOT TESTED**.

## 2. Students Investigated

The API test matched each supplied student ID to one active student account with the supplied email. The database-backed profile rows have these stored year levels:

| Priority | Student ID     | Email                          | Stored `yearLevel` |
| -------- | -------------- | ------------------------------ | ------------------ |
| 1        | `STD2026-3548` | `althea.mercado@piat.edu.ph`   | 1st Year           |
| 2        | `STD2026-0159` | `francesca.rivera@piat.edu.ph` | 2nd Year           |
| 3        | `STD2026-0203` | `kenji.macapagal@piat.edu.ph`  | 3rd Year           |
| 4        | `STD2026-1988` | `rafael.dela.cruz@piat.edu.ph` | 4th Year           |

The configured context is 2025-2026 First Semester. The student profiles' academic-year/semester fields are not a substitute for that configured context; Francesca and Kenji's profile context is Second Semester 2025-2026, while Althea and Rafael's is First Semester 2024-2025.

## 3. Year-Level Computation Findings

- Current year level is stored on the student profile; the API does not derive it from the calendar year.
- `getProgramDurationYears` assigns Diploma programs a three-year duration, and `isValidYearLevel` accepts only 1st through 3rd Year for those programs.
- The student API returns a stored profile year level only if it is valid for the associated program. Therefore the API returns `null` for Rafael's stored `4th Year`.
- The dashboard prefers a valid student year level, then period-specific enrollment context. Historical enrollment/COR context comes from the selected section, not the current student profile.
- The authenticated API test confirmed that Francesca and Kenji's Second Semester 2025-2026 COR context is 1st Year, despite their stored current profile levels of 2nd and 3rd Year. The COR subject IDs matched the enrollment API rows for that period.
- No Registrar-approved progression history or authoritative curriculum sequence was available in the tested evidence. The test suite does not prove that the profile levels for Althea, Francesca, or Kenji reflect approved progression, nor that Rafael should be assigned 3rd Year.

**Rafael: BLOCKED pending Registrar review.** The stored fourth-year value conflicts with the program rule; API `yearLevel` and `studentYearLevel` are `null`. No automatic correction was made. The dashboard's mocked Rafael case exercises a 3rd-Year period-section fallback, but that mock is not proof of the authoritative current level.

## 4. Seeders, Fixtures, and Mock Data

- The Playwright suite uses synthetic API fixtures; it deliberately includes duplicate-offering and future-completed examples to exercise deduplication and review behavior. Those synthetic rows are not database evidence.
- The PE 102 regression verifies that the actual isolated API returns PE 102 for Francesca and Kenji in their selected Second Semester 2025-2026 COR, and that those COR subject IDs match their enrolled API rows.
- Seeders and production database records were not rerun or modified. The source of any future-period data could not be established from the focused test output.

**Seeder provenance: NOT TESTED.** No seed generator was changed.

## 5. Academic Years 2027-2029

The configured period is 2025-2026 First Semester. The dashboard code identifies completed enrollments after this period, excludes them from completed totals/history/GWA, and displays a review warning. COR period selection excludes future completed-only periods while retaining eligible `enrolled` records.

The API regression contains a conditional check for future completed rows if present, but does not publish an audited per-student count or establish whether 2027-2028/2028-2029 records were generated by a seed script, are valid, or have registrar approval. No future record was deleted or reclassified.

**Targeted 2027-2029 data provenance and offering/curriculum audit: NOT TESTED.** Do not treat the mock 2028-2029 example as an actual student record.

## 6. PE 102 Findings

For Francesca and Kenji, the authenticated API regression selected Second Semester 2025-2026, verified the COR year level as 1st Year, confirmed PE 102 appears in the enrollment rows, and compared the COR subject IDs exactly with the corresponding enrollment API rows. This supports that PE 102 is related to those period-specific enrollment/offering records; it does not establish that every PE 102 offering is valid or invalid.

The test did not independently verify the applicable program curriculum mapping for those offerings. No PE 102 record was modified.

**PE 102 offering-to-curriculum mapping: NOT TESTED.**

## 7. Enrollment and Evaluation Status Findings

- Enrollment status is persisted; the focused API test distinguishes `enrolled`, `completed`, and `dropped` records. It verified no `enrolled` rows for any target in the configured current period.
- Completed-record counts and units returned by the API were: Althea 8 / 23, Francesca 16 / 46, Kenji 30 / 88, Rafael 42 / 124. All corresponding grade rows returned by the API were `finalized`, `overall`, and `period=overall`.
- Current-period completed records were Althea 8 / 23 units, Francesca 0, Kenji 0, and Rafael 6 / 18 units. These rows remain completed; they are not counted as actively enrolled.
- The dashboard only uses finalized grades for final outcomes/GWA and leaves a missing final grade pending rather than converting it to zero. Future completed records are flagged and excluded from dashboard completed summaries pending Registrar review.
- The student dashboard uses **Not assessed** unless the profile explicitly says `graduated`; enrollment counts are not used to invent an academic-standing value.
- No separate authoritative evaluation-status value was verified for these profiles. The API evidence establishes the returned grade-record statuses, not a Registrar evaluation decision.
- The test did not assert individual numeric grade values or calculate the live database GWA. GWA values shown in the Playwright fixtures are synthetic test values and must not be read as verified student results.

## 8. COR Query and Historical Context

The COR API now:

1. Rejects a request that supplies only one of `academicYearId` and `semesterId`.
2. Joins enrollment to its offering and requires the selected section, academic year, and semester relationships to agree.
3. Uses the selected section's program and year level for the returned academic context.
4. Returns period-specific subject rows only; the focused API test checks COR subject IDs against the enrollment endpoint and checks for duplicates.
5. Allows `enrolled` records and completed records at or before the configured term; future completed-only periods have no eligible COR, while future `enrolled` records remain eligible.

The COR page obtains period choices from enrollment records plus academic metadata, defaults to the configured period when that student has eligible rows there, and sends both selected period IDs on each request. Changing the selected year reloads a semester from that year.

Observed from the isolated API test:

- Althea's configured-period COR returns the 8 completed subject records in that period (23 units).
- Francesca and Kenji have no eligible First Semester current-period COR; their Second Semester CORs return their period-specific enrollment rows, including PE 102, with 1st-Year section context.
- Rafael's configured-period COR returns 6 completed subject records in that period (18 units); its section context, not the invalid profile value, supplies the year level.

This confirms API-to-enrollment agreement for the tested periods. It does not establish that each completed current-period record is institutionally appropriate to display on a COR, or that the curriculum mapping was Registrar-approved.

## 9. Database vs API vs Dashboard Comparison

The API values below are from an authenticated backend test against an isolated snapshot of the active database. Dashboard values marked **fixture** come from mocked Playwright responses; actual institutional browser output was not tested.

| Student ID     | Stored / API year level                                   | API enrollment and grade evidence                                                                                                                          | API COR evidence                                                                                                                                      | Dashboard test / finding                                                                                                                                   |
| -------------- | --------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `STD2026-3548` | Stored 1st; API 1st                                       | 8 completed / 23 units overall; 8 completed / 23 units in configured period; no current `enrolled` rows; 8 finalized overall grades; no attendance rows    | Configured period: 8 subjects / 23 units, matching enrollment subject IDs                                                                             | Fixture checks 0 current enrolled, 8 completed / 23 units. GWA is fixture-only. Profile period is stale relative to configured period.                     |
| `STD2026-0159` | Stored 2nd; API 2nd                                       | 16 completed / 46 units overall; none completed or enrolled in configured period; 16 finalized overall grades; no attendance rows                          | Configured period: no eligible record. Second Semester 2025-2026 includes PE 102; COR subject IDs match enrolled rows and section context is 1st Year | Fixture checks 0 current enrolled, 16 completed / 46 units. GWA is fixture-only. Profile context points to Second Semester, not configured First Semester. |
| `STD2026-0203` | Stored 3rd; API 3rd                                       | 30 completed / 88 units overall; none completed or enrolled in configured period; 30 finalized overall grades; no attendance rows                          | Configured period: no eligible record. Second Semester 2025-2026 includes PE 102; COR subject IDs match enrolled rows and section context is 1st Year | Fixture checks 0 current enrolled, 30 completed / 88 units. GWA is fixture-only. Historical section context differs from current profile level.            |
| `STD2026-1988` | Stored 4th; API `null` because invalid under Diploma rule | 42 completed / 124 units overall; 6 completed / 18 units in configured period; no current `enrolled` rows; 42 finalized overall grades; no attendance rows | Configured period: 6 subjects / 18 units, matching enrollment subject IDs; section context provides period year level                                 | Fixture checks 0 current enrolled, 42 completed / 124 units, and a 3rd-Year section fallback. This does not resolve the Registrar year-level conflict.     |

Numeric live-dashboard GWA, live browser display, and full curriculum-to-offering lineage were not independently compared. The mocked GWA values are not reported as database/API results.

## 10. Root Cause for Each Student

- **Althea:** The prior dashboard could treat the older profile period or a non-current offering as current. The configured-period calculation now reports no actively enrolled subjects; the database-backed API still returns 8 completed subjects in the configured term. No record was removed.
- **Francesca:** Profile context refers to Second Semester 2025-2026, while the configured term is First Semester. PE 102 is present in the Second Semester enrollment/COR context and must not be counted as a current First Semester enrollment.
- **Kenji:** Same profile-period mismatch. The API keeps his Second Semester PE 102 in its own 1st-Year section context rather than applying his stored 3rd-Year profile level to the historical COR.
- **Rafael:** Stored 4th Year is invalid under the Diploma three-year rule. The API returns no canonical profile year level, and the tested term contains completed records in section context. Authoritative year-level resolution is blocked pending Registrar evidence.

For all four students, the main dashboard defect was using student/profile or latest-enrollment context instead of the configured academic period for current-period cards and COR selection.

## 11. Corrections Implemented

Code-level changes in the working tree:

- Dashboard current-period cards, offerings, and attendance use configured academic metadata.
- Completed totals, history, and GWA exclude completed enrollments after the configured period; such rows produce a Registrar-review warning.
- Dashboard completed-subject/unit counts deduplicate subjects; finalized grade rows are associated by internal student UUID.
- Missing final grades remain pending; academic standing is not inferred from counts or year level.
- COR period selection includes eligible historical completed rows, excludes dropped and future completed-only records, and requests the selected academic year and semester together.
- COR API context and subjects are tied to the selected offering/section period and section year level.
- The verified SQLite backup helper compares the copy's inventory with the source inventory rather than assuming an obsolete fixed table/column/row count.
- PostgreSQL DDL regression expectation was updated from 295 to 296 columns to match the current schema; its test passed.

**Database corrections: NONE.** No stored year level, enrollment status, grade, attendance, subject offering, or historical record was changed. No seeder was rerun.

## 12. Before-and-After Results

| Student ID     | Database-backed current `enrolled` subjects | Database-backed current completed subjects / units | COR result for configured period            | Year-level outcome                                                       |
| -------------- | ------------------------------------------: | -------------------------------------------------: | ------------------------------------------- | ------------------------------------------------------------------------ |
| `STD2026-3548` |                                           0 |                                             8 / 23 | 8 period-specific completed rows / 23 units | API 1st Year                                                             |
| `STD2026-0159` |                                           0 |                                              0 / 0 | No eligible current-period record           | API 2nd Year; historical Second Semester COR is 1st Year                 |
| `STD2026-0203` |                                           0 |                                              0 / 0 | No eligible current-period record           | API 3rd Year; historical Second Semester COR is 1st Year                 |
| `STD2026-1988` |                                           0 |                                             6 / 18 | 6 period-specific completed rows / 18 units | API profile year level `null`; stored 4th Year requires Registrar review |

These are API/database-backed values, not results from an institutional browser session. No before/after database record changes were made. Exact pre-change dashboard values were not captured; previously reported “before” card values were reconstructions and are not asserted here. GWA before/after values are **NOT TESTED** against the live grade rows.

## 13. Student Dashboard and COR Verification

- **Authenticated API against isolated database snapshot: PASS.** Checks account/profile mapping, configured period, enrollment status and units, finalized grade status, attendance, COR period filters, historical section year level, exact COR/enrollment subject-ID agreement, duplicate subject IDs, and PE 102 for Francesca/Kenji.
- **Mocked Playwright dashboard and COR: PASS (8/8).** Tests all four dashboard/COR flows, refresh, selected historical period, and synthetic duplicate/future-completed cases.
- **Institutional account browser login and live UI/API comparison: NOT TESTED.** Credentials were unavailable; Playwright used mocked API responses.
- **Full 2027-2029 per-student data/provenance review: NOT TESTED.**
- **Registrar-approved year-level progression and curriculum sequence: BLOCKED** pending authoritative records, especially for Rafael.

## 14. Regression Test Results

| Check                                                                     | Result                                                                                                                   |
| ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| Four-student authenticated dashboard/COR API test                         | PASS (1 test)                                                                                                            |
| Student, enrollment, Registrar, Faculty, and failing-grade targeted suite | PASS (35/35)                                                                                                             |
| Four-student dashboard/COR Playwright spec                                | PASS (8/8; mocked APIs)                                                                                                  |
| Frontend TypeScript check                                                 | PASS                                                                                                                     |
| Frontend production build                                                 | PASS; existing Vite/TanStack route warnings                                                                              |
| Focused ESLint with existing `no-explicit-any` rule disabled              | PASS                                                                                                                     |
| Standard ESLint                                                           | FAIL on pre-existing `no-explicit-any` findings in already-modified files                                                |
| PostgreSQL integration tests                                              | PASS (8/8 in the combined run)                                                                                           |
| SQLite-to-PostgreSQL migration tests                                      | FAIL (8 failures, 3 passes); failures report `SOURCE_SCHEMA_UNEXPECTED` or downstream assertions after preflight failure |
| Migration schema support for current active SQLite snapshot               | BLOCKED; active source has 32 tables / 296 columns and does not match the migration's accepted fingerprints/layouts      |

The migration limitation is reported rather than bypassed by weakening the source-schema preflight. It does not alter student records in this investigation.

## 15. Database Integrity and Checksum

- Verified online SQLite backup: `C:\Users\Lenovo\.copilot\session-state\4a4e1e2b-dcde-4828-ac12-5a78a9d4930a\files\PIAT_FOUR_STUDENTS_DASHBOARD_DATA_BACKUP_VERIFIED.sqlite`
- Active source SHA-256: `740d28aaa86e2f2bb4942d9e8e60b5853cc94648a51efc756dd6227b64474792`
- Source and copy inventory matched: **32 tables, 296 columns, 14,864 rows**.
- SQLite `integrity_check`: **ok**.
- `foreign_key_check`: **0 violations** (the backup helper fails verification if violations exist).
- The helper confirmed the source hash did not change during backup. The database was not modified by this session.

## 16. Remaining Issues and Limitations

1. **BLOCKED:** Registrar must resolve Rafael's stored 4th-Year value against the Diploma duration rule and approved academic records. Do not treat the dashboard's section fallback as an official promotion.
2. **NOT TESTED:** The exact student-level contents, provenance, curriculum mappings, and Registrar approval of 2027-2028/2028-2029 records.
3. **NOT TESTED:** Live institutional login, dashboard rendering with real credentials, and numeric GWA reconciliation against source grade values.
4. **NOT TESTED:** Full program-curriculum applicability for the tested PE 102 offerings; the API confirms period-specific offering/enrollment consistency only.
5. **BLOCKED:** The current 32-table/296-column SQLite source is outside the migration tool's accepted fingerprints/layouts. Migration tests fail at source preflight; this investigation did not expand migration support speculatively.
6. No attendance rows were returned for these four students; the dashboard correctly presents no records rather than inventing a rate.
7. No database or academic-record corrections were made without authoritative evidence. This report does not authorize enrollment, grade, status, or year-level changes.
