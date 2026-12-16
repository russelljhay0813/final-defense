# PIAT Archived Academic-Year Data-Owner Review

**Audit date:** 2026-12-16  
**Scope:** Read-only review of 2027–2028 and 2028–2029 records and application behavior. No academic records or settings were changed.

## Status key

- **PASS** — directly checked or supported by a focused test.
- **FAIL** — observed behavior does not meet the stated expectation.
- **NOT TESTED** — evidence was unavailable or a live check was not performed.
- **BLOCKED** — a conclusion depends on a Registrar/data-owner decision.

## Executive decision

**BLOCKED — Registrar confirmation is required for both years.** Neither year is an unused configuration: each is linked to sections, offerings, completed enrollments, finalized grades, and academic summaries. Both years are future-dated relative to this audit and include mock/demo indicators. The audit cannot certify any of these rows as official institutional history.

**Interim recommendation for both years: keep archived and hidden from active operations; preserve all rows pending Registrar review.** Do not remove either academic-year row or its related data. No deletion, reassignment, reseeding, grade/attendance change, or active-period setting change was performed.

## Database identity and safety

**PASS — source database:** `database/piat.db`, the active SQLite database identified by the project’s database-selection logic. The requested expected SHA-256 matched at audit start:

`81820327d8cd4ea568da68fe10dd3eefa4782cd60798a86e276cb47d4d9c97f5`

The database was queried through read-only SQLite connections. The focused API tests used an isolated/disposable database; the source database was not used as a writable test database. Git status already showed `database/piat.db` modified before this audit began; this audit did not create that pre-existing worktree change.

| Checkpoint | SHA-256 |
|---|---|
| Before audit | `81820327d8cd4ea568da68fe10dd3eefa4782cd60798a86e276cb47d4d9c97f5` |
| After audit and report creation | `81820327d8cd4ea568da68fe10dd3eefa4782cd60798a86e276cb47d4d9c97f5` |

**PASS — unchanged**, matching the expected checksum. SQLite integrity and foreign-key pragmas were **NOT TESTED** in this audit; a prior verification report for this exact checksum recorded `integrity_check = ok` and zero foreign-key violations.

## Current configuration

**PASS — direct database read:** the five stored year rows have these statuses:

| Academic year | Database status | Semesters |
|---|---|---|
| 2024–2025 | active | — |
| 2025–2026 | active | — |
| 2026–2027 | inactive | — |
| 2027–2028 | inactive | First, Second, Summer — all inactive |
| 2028–2029 | inactive | First, Second, Summer — all inactive |

The configured current period is **2025–2026 / First Semester**. The requested archived years are not the current default.

## Record inventory and dependencies

Counts below are from `database/piat.db`. “Students” means distinct student IDs appearing in year-linked enrollments, not a count of student profiles. Grade rows were grouped by their offering’s academic year.

| Record type | 2027–2028 | 2028–2029 |
|---|---:|---:|
| Academic-year configurations | 1 | 1 |
| Semester rows | 3 | 3 |
| Programs linked through sections | 5 | 5 |
| Sections | 35 | 30 |
| Subject offerings | 188 | 216 |
| Offerings with faculty assigned | 184 (20 distinct faculty) | 216 (19 distinct faculty) |
| Distinct enrolled students | 116 | 128 |
| Enrollments | 1,116; all `completed` | 1,845; all `completed` |
| Grade rows | 1,349; all finalized | 1,845; all finalized |
| Attendance rows | 240 | 0 |
| Academic-summary (`academicRecords`) rows | 1,036 | 1,845 |
| Registration applications | 0 | 0 |
| Faculty evaluations | 0 | 0 |
| Student requests tagged with either year | 0 | 0 |

2027–2028 has 1,116 finalized overall-grade rows plus 233 component-grade rows (73 prelim, 80 midterm, 80 final). 2028–2029 has 1,845 finalized overall-grade rows and no prelim/midterm/final component rows in the queried grade breakdown.

### Related records and provenance

- **Programs and curriculum:** each year’s sections reference five programs. The shared `curriculum` table has no academic-year field; a program/year-level/subject crosswalk found 64 distinct curriculum rows matching 2027–2028 offerings and 72 matching 2028–2029 offerings. Curriculum entries are shared catalog data, not year-owned history.
- **Sections and mock markers:** 2027–2028 has 30 section codes beginning `MOCK-`, four Joyce-demo section codes beginning `DEMO-JC-` and carrying `[SYNTHETIC-DEMO:JOYCE-HISTORY]`, and one section without either marker. All 30 sections in 2028–2029 have `MOCK-` codes. Examples: `MOCK-2027-2028-2e33e2-2-1-A`, `DEMO-JC-2027-2028-1-1`, and `MOCK-2028-2029-2e33e2-1-1-A`.
- **Verified Joyce demonstration subset in 2027–2028:** the existing actual-database provenance report documents four offerings, 80 enrollments, 313 grade rows, and 240 attendance rows associated with Joyce’s explicitly synthetic demonstration. It documents 30 fictional student profiles reused across multiple periods. The 240 year-linked attendance rows match this subset’s documented count.
- **Other 2027–2028 rows:** after separating the documented Joyce subset, 1,036 enrollments and 1,036 overall-grade rows remain; there are also 1,036 academic summaries. Their individual institutional source is not established by this audit. One section has no explicit mock/demo code marker.
- **2028–2029:** the 30/30 `MOCK-` section identifiers and an earlier report’s sampled “Completed mock record” are evidence of mock/test context. They do not prove that every student/grade row is synthetic or settle whether any row must be retained as institutional history.
- **Reports and historical records:** no persisted report table was found in the application schema; reports are computed from academic records. The two years do have the academic-summary rows listed above. Their enrollment, grade, attendance, and academic-summary links make them dependency-bearing records.

### Classification

These categories can overlap; in particular, mock provenance does not authorize deletion.

| Category | Classification and count |
|---|---|
| Valid historical data | **0 confirmed.** The academic years are future-dated as of this audit; no Registrar source-of-truth attestation was available. This is not a finding that every row is false. |
| Unused academic-year configuration | **0.** Both year configurations have extensive dependent records. |
| Test/mock data with verified provenance | **2027–2028:** at least the documented Joyce subset (4 offerings, 80 enrollments, 313 grades, 240 attendance) plus 30 `MOCK-`-coded sections. **2028–2029:** 30/30 sections are `MOCK-`-coded; sampled history was previously labeled “Completed mock record.” |
| Incomplete or partial coverage | **Both years.** 2027–2028 has 240 attendance rows for 1,116 enrollments and 1,036 academic summaries; component-grade rows are present for only a subset. 2028–2029 has no attendance or component-grade rows despite 1,845 enrollments and overall grades. These gaps are observations, not proof that every row is erroneous. |
| Dependencies requiring preservation | **Both years.** Each has sections, offerings, enrollments, grades, and academic summaries; 2027–2028 also has attendance. These are not safe candidates for configuration-only removal. |
| Uncertain / Registrar confirmation required | **Both years.** The official status, student-level provenance, expected completeness, and transcript treatment of the mock-marked and unmarked records are not settled. For 2027–2028 this includes the 1,036-row residual population and unmarked section; for 2028–2029 it includes the full year-linked record population. |

## Application behavior

### Selectors, defaults, and new operations

- **PASS — active selectors:** `/api/meta/academic-structure` returns only active academic years and semesters. The isolated `authenticated dashboard APIs agree with the four student records` test passed and asserts the exact active-year list is `2024–2025` and `2025–2026`. Admin settings consume this metadata and fall back only to the latest returned active year. References: [backend/index.js](./backend/index.js#L6031), [frontend/src/routes/dashboard/admin.settings.tsx](./frontend/src/routes/dashboard/admin.settings.tsx#L36), [backend/tests/student-dashboard-data.test.mjs](./backend/tests/student-dashboard-data.test.mjs#L319).
- **PASS — default period:** stored settings select 2025–2026 / First Semester; the backend current-context resolver requires active year and semester rows. Neither archived year can become the current default while inactive.
- **PASS — write protection:** settings, enrollment/registration, offering/section, grade, and attendance write paths validate active academic periods. The targeted `inactive academic periods reject new grade and attendance entries` test passed against a disposable test database and cleaned it up. References: [backend/index.js](./backend/index.js#L5973), [backend/index.js](./backend/index.js#L3867), [backend/index.js](./backend/index.js#L1043), [backend/tests/security-regression.test.mjs](./backend/tests/security-regression.test.mjs#L1156).
- **PASS with scope:** current-period dashboard counts use the configured current academic year; the Admin/Registrar current-term academic performance counts are semester-scoped. The annual analytics comparison explicitly filters to active years. Global profile/faculty/program counters are not academic-year counters, so an exact counterfactual contribution by student profile was **NOT TESTED**. References: [backend/index.js](./backend/index.js#L6101), [backend/index.js](./backend/index.js#L6457), [backend/analytics.js](./backend/analytics.js#L492).
- **Caveat — explicit read filters:** authorized report/analytics APIs accept an explicit academic-year ID without requiring that year to be active. Thus an authorized explicit historical query can read an archived year; the default current-period queries and active-year selectors do not select it automatically. This is historical read access, not permission to create new academic operations.

### COR and student academic history

- **PASS — selected COR scoping:** the selector is built from active metadata and the selected COR request is scoped to one academic year and semester. Focused API regression passed; prior COR verification reports document that archived years were absent from the active selector and were not mixed into selected-period COR documents. Those prior reports used the same database SHA-256 as this audit.
- **NOT TESTED — live browser recheck:** the supplied local page was unavailable during this audit; opening `http://127.0.0.1:5186/dashboard/student/cor` returned connection refused. The focused regression was API-level, not a new live browser/PDF walkthrough.
- **FAIL — separate Academic History document includes archived periods:** the Student COR component computes `allPeriods` from all enrollments, filters a separate `periods` list for active selectors, but renders the Academic History document by iterating `allPeriods`. Consequently, inactive 2027–2028/2028–2029 enrollment periods can appear in the printed academic history even though they are not selectable for the current COR. The grade-remark formatter also strips phrases such as “Completed mock record” and mock/demo markers. A prior reconciliation report independently observed a 2028–2029 “Completed mock record” in a student’s history. References: [frontend/src/routes/dashboard/student.cor.tsx](./frontend/src/routes/dashboard/student.cor.tsx#L47), [frontend/src/routes/dashboard/student.cor.tsx](./frontend/src/routes/dashboard/student.cor.tsx#L350), [PIAT_REMAINING_ENROLLMENT_RECONCILIATION_REPORT.md](./PIAT_REMAINING_ENROLLMENT_RECONCILIATION_REPORT.md#L83).

**BLOCKED — transcript disposition:** until the Registrar confirms which archived rows are official, the audit cannot decide whether those periods should be included in an authoritative transcript. The current view’s inclusion and marker-scrubbing mean the archived records may affect displayed student history; do not treat that output as verified official history.

### Analytics and enrollment reports

- **PASS — default analytics:** the annual comparison includes only years whose status is active, and default dashboard/report requests resolve to the active current context. Archived-year rows therefore do not enter those default annual comparisons.
- **Caveat:** an authorized report/analytics request that explicitly supplies an archived year ID can return records for that year. The UI’s active metadata does not offer these IDs, but server-side historical reads are not globally disabled.

## Data-owner recommendations and required decisions

| Year | Recommendation | Interim handling |
|---|---|---|
| 2027–2028 | **Request Registrar confirmation.** Confirm the documented Joyce demonstration subset, the 30 `MOCK-` sections, the remaining 1,036 enrollment/overall-grade/summary rows, and the unmarked section. Determine whether any of these rows represent official student history. | Keep archived and hidden from active operations; preserve all related rows. Do not remove the academic-year configuration. |
| 2028–2029 | **Request Registrar confirmation.** Confirm whether the 30 `MOCK-` sections and 1,845 completed enrollment/overall-grade/academic-summary rows are entirely test data or include any official records. Confirm whether they belong in student transcripts. | Keep archived and hidden from active operations; preserve all related rows. Do not remove the academic-year configuration. |

Registrar/data-owner decisions still required:

1. Are any student/enrollment/grade/summary rows for either year official PIAT records, and what authoritative source verifies them?
2. Are all `MOCK-` and `DEMO-JC-`-marked sections and linked records disposable capstone fixtures, or must any be retained?
3. Should archived-year records appear in the student Academic History document, or should the transcript be limited to Registrar-approved historical periods?
4. If any mock-only rows are approved for removal later, what backup, dependency review, and record-level disposition are required?

No ownership decision is made on behalf of the Registrar. Removal of an “unused configuration” is **not recommended** for either year because neither is unused and dependencies have not been resolved.

## Verification summary

| Check | Result |
|---|---|
| Expected database SHA-256 before audit | **PASS** — matched exactly |
| Database SHA-256 after inspection and focused checks | **PASS** — unchanged |
| Read-only audit; no seeder or data mutation | **PASS** |
| Active selector years and current default | **PASS** — 2024–2025 and 2025–2026; default 2025–2026 / First Semester |
| Focused dashboard/COR API regression | **PASS** — 1/1 |
| Inactive-year grade/attendance write test (disposable DB) | **PASS** — 1/1 |
| Live browser walkthrough in this audit | **NOT TESTED** — local page unavailable |
| Student Academic History excludes unverified mock periods | **FAIL** — the history document iterates all enrollment periods |
| Final ownership/disposition | **BLOCKED** — Registrar confirmation required |
