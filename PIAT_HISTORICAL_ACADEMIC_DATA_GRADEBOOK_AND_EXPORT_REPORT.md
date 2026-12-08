# PIAT Historical Academic Data, Gradebook, and Export Report

## Root cause of missing historical data

The original isolated fixture previously contained a hard-coded three-year list:

- 2024-2025
- 2025-2026
- 2026-2027

It did not create 2027-2028. Its resolver also depended on source academic-year records existing for older years. In addition, the fixture marked historical enrollments as `completed`, but faculty roster and gradebook export queries only selected `enrolled` records. As a result, valid historical assignments could contain students and grades but still appear empty or incomplete to the UI. The current period and historical period now use separate enrollment-status behavior.

## Fixture population

The isolated fixture is:

`database/piat-faculty-teaching-history-demo.sqlite`

The fixture is synthetic and marked with `[MOCK-DATA:FACULTY-TEACHING-HISTORY]`. The original `database/piat.db` was not modified.

The seed script creates timestamped backups of the isolated fixture before modifying it. Example backup files:

- `database/piat-faculty-teaching-history-demo.backup-2026-12-08T14-10-15-635Z.sqlite`
- `database/piat-faculty-teaching-history-demo.backup-2026-12-08T14-12-12-670Z.sqlite`

Commands:

- `npm run seed:faculty-history`
- `npm run seed:faculty-history -- --reset`

Repeated runs cleaned only synthetic records and recreated identical record counts.

## Academic years and semesters

Verified populated academic years:

- 2024-2025
- 2025-2026
- 2026-2027
- 2027-2028

Each year contains both First Semester and Second Semester records, with 8 subject offerings distributed across 4 teaching assignments per semester pattern.

## Verified fixture counts

Global counts after repeat seeding:

- Synthetic faculty accounts: 5
- Synthetic students: 60
- Subject offerings: 32
- Historical teaching assignments: 32
- Historical enrollments: 720
- Historical grade records: 2,808
- Historical attendance records: 2,160
- Subjects: 8

## Per-academic-year verified counts

| Academic year | Offerings | Faculty assignments | Enrollments | Grade records | Attendance records |
|---|---:|---:|---:|---:|---:|
| 2024-2025 | 8 | 4 | 180 | 702 | 540 |
| 2025-2026 | 8 | 4 | 180 | 702 | 540 |
| 2026-2027 | 8 | 4 | 180 | 702 | 540 |
| 2027-2028 | 8 | 4 | 180 | 702 | 540 |

Grade counts vary because missing prelim grade entries are represented as missing data rather than a zero score.

## Faculty Teaching History

The Faculty Portal now provides:

- Academic year selection
- Semester selection
- Program selection
- Subject selection
- Section selection
- Text search
- Historical subject cards
- Selected year and semester information
- Read-only historical indicators
- Loading, error, and empty states

Historical roster queries preserve current-roster behavior while allowing completed enrollments explicitly when an assigned historical offering is opened.

## Historical gradebook

The subject-details page now displays:

- Student ID
- Student name
- Attendance status
- Prelim grade
- Midterm grade
- Final grade
- Overall grade
- Passed, Failed, Missing, or incomplete status
- Finalized or incomplete indicator

Grade data is sourced only from the authorized subject offering and uses the existing 75 passing threshold. Missing grades are not converted to zero.

## Exports

The historical subject page provides PDF, Word/DOCX, and Excel/XLSX exports. Export data comes from the server-authorized `/api/gradebook/:offeringId/export` endpoint.

- PDF: maroon header, subject and academic-period metadata, grade table, repeated page numbering, and missing-grade handling
- DOCX: structured Word document with PIAT title, metadata, and grade table
- XLSX: summary information, numeric grade cells, frozen-header setup, filters, and readable widths

Live isolated-demo smoke testing verified:

- Faculty login
- 1 offering for the selected 2024-2025 First Semester period
- 20 historical roster students
- 20 historical gradebook rows
- Correct 2024-2025 academic year and First Semester metadata

The DOCX package was added to the project dependencies.

## Security and IDOR

Server-authorized export and roster behavior remains bound to the logged-in faculty account and verified `subjectOfferings.facultyId` relationship.

Verified:

- Cross-faculty offering access is denied
- Cross-faculty roster access is denied
- Historical export data is limited to the selected offering
- Current rosters continue excluding completed enrollments by default
- Completed enrollments are included only through an explicit historical roster request
- Admin and Registrar existing gradebook export access remains available

## Database integrity

- The isolated fixture passed `PRAGMA foreign_key_check`
- Repeat seeding produced unchanged global counts
- Synthetic cleanup targeted only records marked with `demo-history-%`
- The original `database/piat.db` was not modified

## Test results

- Complete backend suite: 73 passed, 0 failed
- Security regression suite: 3 passed
- Targeted Joyce roster tests: passed
- Vite frontend production build: passed
- Targeted frontend lint: passed
- Isolated fixture foreign-key check: passed
- Live demo API smoke test: passed

PostgreSQL/PGlite coverage is included in the complete backend suite and passed.

## Files changed

- `frontend/src/components/AppSidebar.tsx`
- `frontend/src/lib/api.ts`
- `frontend/src/routeTree.gen.ts`
- `frontend/src/routes/dashboard/faculty.teaching-history.tsx`
- `frontend/src/routes/dashboard/faculty.subject-details.tsx`
- `backend/index.js`
- `backend/package.json`
- `backend/demo-data/create-faculty-teaching-history-demo.mjs`
- `package.json`
- `package-lock.json`
- `database/piat-faculty-teaching-history-demo.sqlite`
- `PIAT_HISTORICAL_ACADEMIC_DATA_GRADEBOOK_AND_EXPORT_REPORT.md`

## Remaining limitations

- Actual browser download dialogs and every generated DOCX/PDF/XLSX file were not visually inspected; generation logic and server-authorized data were verified.
- The exporter uses the project browser dependencies for PDF, XLSX, and DOCX rather than server-side binary endpoints.
- No mobile UI changes were made.
