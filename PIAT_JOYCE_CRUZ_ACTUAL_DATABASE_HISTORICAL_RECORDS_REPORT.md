# PIAT Joyce Cruz Actual-Database Historical Records Report

Generated: 2026-12-09

## Status

The synthetic historical records are integrated in the SQLite database selected by the normal PIAT backend. They are linked to Joyce Cruz's existing faculty ID and are clearly marked as capstone demonstration data.

The final completion condition is **not fully verified**: Joyce's real password was not supplied, so password-based login and manual browser downloads could not be tested. No password was reset or changed. API checks used a short-lived, locally signed verification token for her existing user identity; that is not evidence of a real login.

## Active database and protection

- Runtime database selection in `backend/db.js` is `PIAT_DB_PATH`, otherwise an existing `backend/piat.db`, otherwise `database/piat.db`. At inspection, `PIAT_DB_PATH` and `DATABASE_URL` were unset and `backend/piat.db` did not exist.
- **Active application database:** `C:\capstone2-main\database\piat.db`
- **Pre-integration backup:** `C:\Users\Lenovo\.copilot\session-state\9ec4485c-c3dd-48af-ad41-df678ecd01db\files\piat-actual-before-joyce-20261209-081310.sqlite`
- **Backup SHA-256:** `C7FF4F6A23AF2B2281593BAC09CFE9B1EBF2F2863B554B5F8B04E67168CB9DBF`
- **Source SHA-256 before integration:** `0A3C715A831D05C751FD8FF59A0ACE471E037F94DFD59F6BDCD5A19F93CA424F`
- **Final source SHA-256 after integration and normal-backend verification:** `5F8C7979153A6885F3A7D99D6DD700C476FC1F5B1CD401588C0D1FB01EA51817`

The source checksum timeline is included to explain the normal backend's one-time initialization of a Summer Term reference after the new 2024–2025 year was created:

| Point in the work | Source SHA-256 | Explanation |
| --- | --- | --- |
| Before any integration | `0A3C715A831D05C751FD8FF59A0ACE471E037F94DFD59F6BDCD5A19F93CA424F` | Original active application database |
| After the transactional record insert | `64C14E1283258C61F31D519FBA1A53CCAD9BC596A06064331073AE9F6AA0A8CF` | Historical offerings and related records integrated |
| After first normal-backend initialization | `792FCD1AEA8BC8007C0D72B9F602A9605F081A38458749B3FAEC231D44797DD1` | Backend added an unassigned `Summer Term` reference for 2024–2025 |
| Final | `5F8C7979153A6885F3A7D99D6DD700C476FC1F5B1CD401588C0D1FB01EA51817` | The empty runtime-created semester was safely adopted, marked synthetic, and assigned a stable synthetic ID |

The Summer Term row had no section, subject-offering, registration-application, or other foreign-key references when adopted. It is now inactive and identified by the same synthetic marker as the Joyce history. It has no Joyce assignments. No other non-synthetic row differences from the protected pre-integration backup were found. The integration transaction and adoption both passed SQLite integrity and foreign-key validation.

The verified backup had `integrity_check = ok` and zero foreign-key violations before integration. The final active database also has `integrity_check = ok` and zero foreign-key violations.

## Original database inventory

The protected source backup contained these academic reference and record totals before integration:

| Table / reference | Existing count |
| --- | ---: |
| Academic years | 4 |
| Semesters | 12 |
| Programs | 6 |
| Subjects | 134 |
| Curriculum rows | 185 |
| Sections | 194 |
| Subject offerings | 1,135 |
| Enrollments | 4,339 |
| Grade records | 3,419 |
| Attendance records | 2,052 |

Existing academic years were 2025–2026, 2026–2027, 2027–2028, and 2028–2029. Each had First Semester, Second Semester, and Summer Term references. The six programs were Criminology; Diploma in Hospitality Services and Technology; Diploma in Industrial Education (Major in Hotel and Restaurant Services); Diploma in Industrial Education (Major in Multimedia Arts and Design); Diploma in Multimedia Arts and Design; and Diploma in Tourism and Travel Services.

The previous synthetic history database used different synthetic faculty identities, so its teaching assignments were not reassigned or copied as Joyce's history. Existing curriculum and reference data from the active database were reused instead.

## Joyce's original records and added synthetic history

Joyce's existing account remains active and linked to faculty ID `76e2dfd4-6049-43f5-9e26-bc6f2d7889ff`. Her account, faculty profile, faculty ID, password hash, and account relationships were preserved. The password hash is not included in this report.

Before integration, Joyce had eight offerings in 2025–2026 / First Semester, with 48 enrollments, 8 grade records, and 12 attendance records. The transactional integration tool snapshots and compares those original records before and after the write; all were preserved.

All rows in the following table are counts associated with Joyce's offerings. Existing records and newly generated records are separated:

| Academic year / semester | Existing offerings / enrollments / grades / attendance | Synthetic offerings / enrollments / grades / attendance |
| --- | --- | --- |
| 2024–2025 / First Semester | 0 / 0 / 0 / 0 | 2 / 45 / 176 / 135 |
| 2024–2025 / Second Semester | 0 / 0 / 0 / 0 | 2 / 55 / 216 / 165 |
| 2025–2026 / First Semester | 8 / 48 / 8 / 12 | 0 / 0 / 0 / 0 |
| 2025–2026 / Second Semester | 0 / 0 / 0 / 0 | 2 / 45 / 177 / 135 |
| 2026–2027 / First Semester | 0 / 0 / 0 / 0 | 2 / 45 / 177 / 135 |
| 2026–2027 / Second Semester | 0 / 0 / 0 / 0 | 2 / 35 / 137 / 105 |
| 2027–2028 / First Semester | 0 / 0 / 0 / 0 | 2 / 35 / 137 / 105 |
| 2027–2028 / Second Semester | 0 / 0 / 0 / 0 | 2 / 45 / 176 / 135 |
| **Totals** | **8 / 48 / 8 / 12** | **14 / 305 / 1,196 / 915** |

The additions comprise 30 fictional student profiles, 14 sections, 14 subject offerings, 305 enrollments, 1,196 grade rows, and 915 attendance rows. One synthetic academic-year reference and three semester references were added for 2024–2025. The final database contains 5 academic years and 15 semester references; the pre-existing 2028–2029 references remain unchanged.

Synthetic rows use `demo-joyce-` IDs, student IDs beginning `DEMO-JC-`, and `[SYNTHETIC-DEMO:JOYCE-HISTORY]` markers in generated section names and grade remarks. Student names are fictional Filipino names. Existing PIAT subjects, programs, curriculum mappings, sections/academic periods where available, and database relationships were reused. Generated classes have varied sizes, and the same synthetic student identity is reused consistently across the relevant periods.

Generated grades include passed and failed results and incomplete/missing components. The existing gradebook calculation remains in place: period weights are 30% prelim, 30% midterm, and 40% final; component weights are 30% activity, 30% quiz, and 40% exam; the passing threshold remains 75. A missing grade is returned as `null`/“Missing”, not as zero.

## Application, access-control, and export verification

- Started the normal backend without a demo database override. `/health` returned HTTP 200. Its configured database was the active `database\piat.db`.
- After the final integration, all eight normal `/api/faculty/offerings` year/semester filters returned HTTP 200 and non-empty assignment sets:
  - 2024–2025: 2 First Semester, 2 Second Semester offerings.
  - 2025–2026: 8 First Semester, 2 Second Semester offerings.
  - 2026–2027: 2 First Semester, 2 Second Semester offerings.
  - 2027–2028: 2 First Semester, 2 Second Semester offerings.
- Live requests to the normal backend returned actual roster, gradebook, and attendance data for Joyce's synthetic 2024–2025 history and her original 2025–2026 / First Semester records. The focused API suite also exercises assignment, roster, gradebook, and attendance APIs for every requested period using a disposable copy based on the active database.
- An unauthenticated Faculty Offerings request returned HTTP 401. A request using Joyce's authenticated test identity for an existing other-faculty gradebook returned HTTP 403. The regression suite also verifies cross-faculty offering, roster, and export denial.
- Automated export checks passed for PDF, DOCX, and XLSX generation from authorized historical gradebook API data. The frontend export implementation includes the selected year, semester, subject, section, faculty, student details, grades, and remarks. These checks do **not** substitute for a real password login or a manual browser download from the active database.
- The normal application remains configured to use its actual database; no special demo backend or demo login is required. Because the SQLite records are stored in `database\piat.db`, they persist across backend restarts.

## Integrity and automated tests

- Joyce's account and original 2025–2026 / First Semester assignments and related records: preserved by pre/post snapshots.
- Other faculty assignments and their related enrollment, grade, and attendance records: unchanged by pre/post snapshot comparison.
- Duplicate synthetic enrollments/attendance, invalid curriculum links, missing periods, and foreign-key violations: rejected by integration validation or absent in final checks.
- Dry-run rollback, transactional application, repeat-safe integration, and Summer-reference adoption: passed on disposable database copies.
- Joyce-focused fixture/API/security/export tests: **5/5 passed**.
- Full backend suite, including PGlite/PostgreSQL cases: **80/80 passed**.
- Frontend TypeScript check: passed.
- Targeted ESLint on the historical gradebook component: passed.
- Production frontend build: passed. Vite emitted existing `vite-tsconfig-paths` advisory messages, but the build exited successfully.
- Final SQLite `integrity_check`: `ok`; final `foreign_key_check`: 0 violations.

## Normal application startup

From `C:\capstone2-main`, use the normal backend and frontend commands; do not set a demo database override:

```powershell
npm run backend:start
```

In a second terminal:

```powershell
npm run dev
```

The Vite `/api` proxy targets the backend on port 4000, so the Faculty Portal and its API requests use the same backend instance and active database. The separate Joyce demo launcher is retained only for isolated fixture testing.

## Rollback

Stop the backend first and ensure there are no `piat.db-wal` or `piat.db-shm` sidecars. The migration tool validates both checksums before restoring and preserves the current integrated file beside the restored backup:

```powershell
node backend\migration\integrate-joyce-cruz-history-actual.mjs --restore-backup `
  --backup "C:\Users\Lenovo\.copilot\session-state\9ec4485c-c3dd-48af-ad41-df678ecd01db\files\piat-actual-before-joyce-20261209-081310.sqlite" `
  --backup-sha256 "c7ff4f6a23af2b2281593bac09cfe9b1ebf2f2863b554b5f8b04e67168cb9dbf" `
  --expected-current-sha256 "5f8c7979153a6885f3a7d99d6dd700c476fc1f5b1cd401588c0d1fb01ea51817"
```

Restoring this backup removes the newly integrated synthetic history and returns the original database state. Do not run restore while the backend is active.

## Remaining limitations

1. Password-based login using Joyce's existing credentials is **blocked** because no password was provided. Her password was neither reset nor changed.
2. No manual browser session was performed, and PDF/DOCX/XLSX downloads were not clicked and opened through a real Joyce login. The automated API and export-generation checks passed, but interactive export verification remains outstanding.
3. Newly generated records are synthetic capstone demonstration data, not authentic PIAT historical records.
