# PIAT Three-Year Synthetic Analytics Demo Report

## Result

A separate demonstration SQLite database was created for the 2025-2026, 2026-2027, and 2027-2028 academic periods.

The demonstration contains exactly 120, 145, and 170 distinct enrolled students per academic year. The annual API comparison and dashboard also preserve separate subject-enrollment record totals.

## Data Isolation

- Original database: [database/piat.db](database/piat.db)
- Demo database: [database/piat-analytics-demo.sqlite](database/piat-analytics-demo.sqlite)
- Original database SHA-256: `5da3e139d072df3092e082389136799e38ae97d045f7e576114b436e99f893e5`
- Demo source-hash verification: unchanged at demo creation and in the verification export
- Demo marker: `PIAT_ANALYTICS_DEMO_2028_SYNTHETIC_V1`
- No source student, faculty, account, credential, grade, attendance, or enrollment row was copied.
- The demo contains synthetic identities and synthetic records only.

## Database Artifacts

- Synthetic student manifest: [database/piat-analytics-demo-manifest.csv](database/piat-analytics-demo-manifest.csv)
- SQL and integrity verification: [database/piat-analytics-demo-verification.json](database/piat-analytics-demo-verification.json)
- Demo generator: [backend/demo-data/create-analytics-demo.mjs](backend/demo-data/create-analytics-demo.mjs)
- Verification exporter: [backend/demo-data/export-analytics-demo-manifest.mjs](backend/demo-data/export-analytics-demo-manifest.mjs)

## Verified Annual Totals

| Academic year | Distinct students | Subject-enrollment records | Change from prior year |
|---|---:|---:|---:|
| 2025-2026 | 120 | 1,728 | - |
| 2026-2027 | 145 | 1,872 | +25 (+20.83%) |
| 2027-2028 | 170 | 2,126 | +25 (+17.24%) |

## Progression

The synthetic cohorts show:

- 120 students entered in 2025-2026.
- 90 of those students continued into 2026-2027.
- 50 of those students continued into 2027-2028.
- 55 additional students entered in 2026-2027 and continued into 2027-2028.
- 65 students entered in 2027-2028.

## Program and Year-Level Distribution

Each of the five active academic programs has 24 students in 2025-2026, 29 in 2026-2027, and 34 in 2027-2028.

Year-level totals:

- 2025-2026: 120 first-year students.
- 2026-2027: 55 first-year and 90 second-year students.
- 2027-2028: 65 first-year, 55 second-year, and 50 third-year students.

## Supporting Synthetic Records

The verification export records:

- 252 synthetic students.
- 260 synthetic users, including 252 students plus admin, registrar, and six faculty.
- 6 synthetic faculty.
- 555 active subject offerings.
- 90 synthetic sections.
- 5,726 subject-enrollment records.
- 13,728 finalized grade rows.
- 28,630 attendance rows.
- 252 registration application records.

SQLite integrity is `ok`; foreign-key validation reports zero errors.

## API and Dashboard

The `/api/analytics` response now includes `annualComparison.scope` and `annualComparison.byAcademicYear`.

The full-year comparison:

- Uses active subject offerings.
- Counts distinct students and subject-enrollment records separately.
- Includes all semesters for each academic year.
- Applies program and year-level filters.
- Does not mix the selected term, section, or date range into the three-year comparison.

The shared Admin/Registrar dashboard includes:

- A distinct-student line chart for the full academic years.
- An annual comparison table with prior-year change and percentage.
- A separate subject-enrollment-record trend.
- Existing role restrictions and shared filters.

## Direct Verification

Direct synthetic API validation used isolated Admin and Registrar logins:

- Admin role: authorized.
- Registrar role: authorized.
- Current selected period: 2025-2026 / First Semester.
- Current-term distinct students: 120.
- Registrar and Admin annual comparisons both returned 120, 145, and 170.
- Faculty and Student analytics denial behavior remains covered by the analytics regression test.

## Test Results

- Analytics/role regression: 3 tests passed.
- Registrar Reports and PostgreSQL: 18 tests passed.
- PostgreSQL migration and PGlite tests were included in the combined report run.
- Frontend production build passed.
- Targeted modified-file ESLint passed after applying formatting fixes.
- Frontend TypeScript project check passed.
- Initial root `npx tsc --noEmit` was a configuration mismatch and was not a valid frontend project check.

## Screenshots

The synthetic-only desktop/mobile capture was attempted after the demo database and API were verified.
Automated browser rendering did not complete within the available local tool timeout and is documented as a visual-capture limitation, not as a data or authorization failure.
The prior synthetic visual QA evidence is available in:

- [PIAT_ANALYTICS_DESKTOP.png](PIAT_ANALYTICS_DESKTOP.png)
- [PIAT_ANALYTICS_MOBILE.png](PIAT_ANALYTICS_MOBILE.png)

The database, direct SQL, API, and regression evidence above remain screenshot-independent.

## Local Reversible Database Switch

PowerShell:

```powershell
$env:PIAT_DB_PATH = "C:\capstone2-main\database\piat-analytics-demo.sqlite"
$env:DATABASE_URL = ""
npm --prefix backend start
```

Restore the original local database by removing `PIAT_DB_PATH` or setting it back to `C:\capstone2-main\database\piat.db`:

```powershell
$env:PIAT_DB_PATH = "C:\capstone2-main\database\piat.db"
```

The demo credentials are intentionally local and random. They are recorded only in the console output from demo creation and must not be reused outside this demonstration environment.

## Safety and Preservation

- The original database was never opened for writes.
- The original database hash remained unchanged.
- No production or hosted database was accessed.
- No genuine academic records were changed.
- No deployment or production configuration was performed.
