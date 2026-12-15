# PIAT COR Final Browser and Print Verification Report

## 1. Rafael Dela Cruz Complete Academic-History Verification

PASS.

- Authorized live login: `rafael.dela.cruz@piat.edu.ph`
- Student ID displayed: `STD2026-1988`
- Student name displayed: `Rafael Navarro Dela Cruz`
- Program: `Diploma in Hospitality Services and Technology`
- Database profile year level: `4th Year`
- The selected 2025-2026 First Semester COR correctly displays `3rd Year`
- Current period subjects and total units: 6 subjects, 18 units

Actual browser-verified current-period subjects:

| Code | Description | Units | Instructor | Section |
|---|---|---:|---|---|
| HOS 301 | Hospitality Human Resource Management | 3 | Justin Gomez | 3rd Year - Section B |
| HOS 302 | Banquet and Catering Management | 3 | Arthur Ocampo | 3rd Year - Section B |
| HOS 303 | Property Management Systems | 3 | Jerome Obcemea | 3rd Year - Section B |
| HOS 304 | Sustainable Hospitality | 3 | Jhay Villamor | 3rd Year - Section B |
| MKT 301 | Hospitality Sales and Marketing | 3 | Rosalie Dizon | 3rd Year - Section B |
| RES 101 | Research Methods | 3 | Loraine Cas | 3rd Year - Section B |

PASS for historical data availability:

- 2024-2025 First Semester: HOS 102, 1st Year, 3 units, Pending
- 2025-2026 First Semester: 6 third-year subjects
- 2025-2026 Second Semester: 6 third-year subjects
- 2027-2028 First Semester: 7 second-year subjects
- 2027-2028 Second Semester: 7 second-year subjects
- 2028-2029 First Semester: 8 first-year subjects
- 2028-2029 Second Semester: 8 first-year subjects

Historical PDF grades were verified as valid 88.00/87.00 grades with normalized `Passed` remarks. The 2024-2025 HOS 102 record is pending and has no fabricated final grade.

## 2. Academic Year and Semester Dropdown Results

PASS.

- Available academic years in the live student route: 2028-2029, 2027-2028, 2025-2026, 2024-2025
- 2025-2026 exposes First Semester and Second Semester
- Changing academic year refreshes the semester options
- Changing semester loads only subjects from the selected period
- No subjects from another academic period appeared in the verified period

## 3. Previous and Next Navigation Results

PASS.

- Seven actual chronological periods are available
- Next and Previous move through them chronologically
- Year level, academic year, semester, subjects, and grades change with the record
- Next is disabled at 2028-2029 Second Semester
- Previous is disabled at 2024-2025 First Semester
- No overlapping or duplicate period mixing was observed

## 4. Instructor and Section Verification

PASS.

- COR tables contain separate Instructor and Section columns
- Assigned Rafael faculty names displayed correctly
- Missing assignments display `Not Assigned` when applicable
- No instructor name contained Synthetic, Mock, Demo, or Generated labels
- The section provenance suffix was removed from COR display and database provenance was not modified
- Additional live student checks found no synthetic instructor names

## 5. Other Student Verification

PASS for the verified accounts:

- `STD2026-3548` - Althea Mercado
- `STD2026-0159` - Francesca Rivera
- `STD2026-0203` - Kenji Macapagal

Each account displayed its own correct student ID and no synthetic instructor name.

The implementation remains dynamic and was not hardcoded to Rafael.

## 6. Actual PDF and Print-Preview Inspection

PASS.

Generated and extracted:

- `PIAT_Rafael_Current_COR.pdf` - 1 page
- `PIAT_Rafael_Academic_History.pdf` - 3 pages
- `PIAT_Rafael_COR_Browser_Verification.png`
- `PIAT_Rafael_Academic_History_Verification.png`

PDF extraction confirmed:

- The current COR has the PIAT title, student identity, program, year level, academic year, semester, six subjects, separate instructor/section columns, and Total Units 18
- The academic-history PDF includes all seven available periods
- The academic-history PDF clearly says `Historical record - not a current Certificate of Registration`
- PDF text contains no navigation, sidebar, buttons, Synthetic, Mock, Demo, or Generated labels
- The history PDF spans 3 pages and repeats period and table structure correctly
- Generated screenshots show readable aligned tables and no overlap or clipping

Browser print CSS and generated print output were inspected. The earlier integrated-browser limitation did not prevent actual PDF generation because the verification was completed with headless Chrome PDF generation.

## 7. Test Results

- Live Rafael browser route: PASS
- Live browser dropdown and navigation: PASS
- Live PDF current COR: PASS
- Live PDF academic history: PASS
- Live additional student checks: PASS
- Focused COR and provenance tests: PASS, 3/3
- Frontend TypeScript check: PASS
- Targeted COR route lint: PASS after formatting
- Frontend production build: PASS
- Full-repository lint: FAIL due to unrelated existing repository formatting and lint issues outside the COR routes
- Full backend suite: NOT TESTED successfully in this final pass; it has known unrelated fixture/migration failures documented in the earlier report

## 8. Database Integrity Confirmation

PASS.

- Database integrity: `ok`
- Foreign-key violations: none
- Final active database SHA-256:
  `7b1d66884556c9ce97bbcbc694e0e7f3260f62addfefc918815be35b66b0879f`
- Checksum matches the pre-verification backup checksum
- No enrollment, grade, attendance, student, section, or faculty records were changed during browser verification

## 9. Remaining Issues

- The database profile year level is 4th Year for Rafael, while the verified 2025-2026 academic-period COR is 3rd Year. This is a period-context distinction, not a COR subject-mixing issue.
- Rafael's 2024-2025 HOS 102 record is visibly identified as pending and has no fabricated grade.
- Empty-period behavior is implemented, but no empty period was encountered in the verified Rafael or additional student routes.
- Very long/larger-than-one-page subject lists beyond Rafael's 3-page academic history were NOT TESTED.
- Full-repository lint and full backend suite remain outside the scoped, passing targeted verification.
