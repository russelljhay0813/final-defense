# PIAT Joyce Cruz Historical Demonstration Data Report

> Superseded for the normal PIAT application by [PIAT_JOYCE_CRUZ_ACTUAL_DATABASE_HISTORICAL_RECORDS_REPORT.md](./PIAT_JOYCE_CRUZ_ACTUAL_DATABASE_HISTORICAL_RECORDS_REPORT.md). This earlier report documents the isolated fixture only.

Generated: 2026-12-08

## Database identification and preservation

- The backend selects its SQLite database in `backend/db.js`: `PIAT_DB_PATH`, otherwise an existing `backend/piat.db`, otherwise `database/piat.db`. The backend environment had no database override, no `backend/piat.db` was present, and no `DATABASE_URL` was configured.
- Actual source database: `C:\capstone2-main\database\piat.db`
- Source SHA-256 before seeding: `0A3C715A831D05C751FD8FF59A0ACE471E037F94DFD59F6BDCD5A19F93CA424F`
- Source SHA-256 after seeding and final verification: `0A3C715A831D05C751FD8FF59A0ACE471E037F94DFD59F6BDCD5A19F93CA424F`
- Isolated demonstration database: `C:\capstone2-main\database\piat-joyce-cruz-teaching-history-demo.sqlite`
- Joyce's existing faculty ID is `76e2dfd4-6049-43f5-9e26-bc6f2d7889ff`. Her existing active faculty account was joined through its current user relationship; the password hash and account data are copied unchanged and no credentials are included here.
- Her original eight 2025–2026 / First Semester offerings, 48 enrollments, and 8 grade records are preserved. Automated checks compare the original offering records and associated source-period records against the demo copy.
- The source database was already marked modified in the working tree before this work. It was not intentionally edited; its checksum remained unchanged.

## Historical demonstration records

Added 14 synthetic offerings for Joyce across the requested years, using existing PIAT subjects, programs, curriculum, and academic references. First and Second Semester records are present in each requested year. The 2024–2025 academic year and its semester references were added only to the isolated copy; existing academic reference records were reused for later years.

| Academic year | Semester coverage | Joyce offerings | Enrollments | Grade records | Attendance records |
| --- | --- | ---: | ---: | ---: | ---: |
| 2024–2025 | First and Second | 4 | 100 | 392 | 300 |
| 2025–2026 | First (8 original), Second (2 synthetic) | 10 | 93 | 185 | 147 |
| 2026–2027 | First and Second | 4 | 80 | 314 | 240 |
| 2027–2028 | First and Second | 4 | 80 | 313 | 240 |

The fixture contains 30 fictional student profiles reused consistently across offerings. Synthetic records are identifiable through `demo-joyce-` IDs, `DEMO-JC-` student IDs, and `[SYNTHETIC-DEMO:JOYCE-HISTORY]` markers in generated section names and grade remarks. They are demonstration data, not institutional history. Generated classes use varied sizes. Grade periods that are absent remain missing rather than being represented as zero; the existing gradebook API supplies the passing threshold and grade remarks.

## Verification results

- The Joyce-specific backend suite passed **5/5** tests. It covers the four academic years, both semesters, assignment/roster/grade/attendance API data, preservation of original records and credentials, foreign-key integrity, repeat seeding, and blocked access to another faculty member's offering, roster, and gradebook export.
- The full backend suite passed **78/78** tests.
- Frontend TypeScript check, production build, and ESLint on the changed gradebook export component passed.
- The isolated demo backend was started with the new launcher and returned HTTP 200 from `/health`.
- PDF, DOCX, and XLSX package generation was exercised against authorized historical gradebook API data. Export output includes academic year, semester, subject, section, faculty, student identifiers/details, grades, and remarks where available. The DOCX browser-global shadowing bug was fixed, and the XLSX autofilter now covers the gradebook data rows.
- Integrity, source-preservation, and rerun checks passed in the automated tests. The original source checksum still matches the value above.

### Login and interactive export limitation

The automated API tests authenticate with a locally signed test token for Joyce's existing user ID; they do not perform password-based login. Joyce's existing password hash was preserved, but no password was available for an actual credential login. Similarly, export formats were verified by automated generation and frontend build, not by manually signing into a browser and clicking each download. Therefore, a real Joyce password login and interactive download have **not** been verified.

## Running the isolated demonstration

From `C:\capstone2-main`, with backend dependencies and the normal backend `.env` (including its configured JWT secret) already set up:

1. Stop the regular backend if it is using port 4000.
2. To rebuild the isolated copy from the currently configured local source database:
   ```powershell
   npm run seed:joyce-history
   ```
   Reseeding backs up the existing demo copy and rebuilds it from the source. It does not change `PIAT_DB_PATH` or otherwise persistently switch the regular backend database configuration.
3. Start the backend against the isolated copy:
   ```powershell
   npm run backend:start:joyce-history-demo
   ```
4. In a second terminal, start the frontend:
   ```powershell
   npm run dev
   ```

The frontend's `/api` proxy targets the backend on port 4000, so login and API requests go to that same backend instance and isolated database. The generated SQLite file persists across backend restarts.

## Remaining limitations

- Actual password-based Joyce login and interactive PDF/DOCX/XLSX download remain unverified until an authorized user signs in and exercises them in the running app.
- All added historical records are synthetic demonstration data and must not be presented as real PIAT history.
- The demo launcher is intended for local demonstration. No hosted database or production configuration was changed.
