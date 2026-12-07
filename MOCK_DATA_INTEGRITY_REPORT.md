# Mock Data Integrity Report

- Audit date: 2026-12-07T14:03:40.096Z
- Dataset marker: `[MOCK-DATA:PIAT-SYSTEM-TEST]`
- Scope: marked mock students and their related mock sections/offerings

## Counts

- Students: 180
- Student accounts: 180
- Curriculum records: 223
- Subject offerings: 891
- Enrollments: 4299
- Grades: 3419
- Attendance: 2040
- Academic records: 3345

## Subject Offering Calculation

Expected offerings from actual curriculum-to-section matches: 891.
The expected value is computed as the count of each section's program/year/semester curriculum subjects, across the existing academic-year and semester-linked sections. Duplicate offering groups: 0. Invalid offering-to-curriculum links: 0.

## Integrity Checks

- [PASS] Duplicate subject offerings: 0
- [PASS] Invalid offering curriculum links: 0
- [PASS] Duplicate enrollments: 0
- [PASS] Invalid enrollments: 0
- [PASS] Invalid grades: 0
- [PASS] Grades without enrollment: 0
- [PASS] Duplicate grades: 0
- [PASS] Invalid attendance: 0
- [PASS] Duplicate attendance: 0
- [PASS] Orphan academic records: 0
- [PASS] Unassigned offerings: 0
- [PASS] Offerings without students: 0
- [PASS] Students without subjects: 0

Faculty without mock assignments: 3
Students with no grades: 1
Pending incomplete students without subjects (expected scenario): 10

## Application and UI Findings

## Application and UI Findings

- [PASS] Backend startup: helper imports resolve and the Express API starts on port 4000.
- [PASS] API smoke tests: programs, students, academic structure, offerings, enrollments, grades, attendance, faculty assignments, and faculty class lists returned responses.
- [ISSUE UI-001] Student dashboard subject summary displays 0 offerings / 0 units for a valid approved enrolled student. Direct SQLite shows 8 current enrollments for the tested student, while the frontend requests the default paginated subject-offerings response and does not filter it to the student's current term. This is an application/frontend data-loading issue, not a seed relationship issue.
- [PASS] After clearing stale browser storage and logging in again, the approved mock student reached /dashboard/student.


## Grade Workflow

- draft: 16
- finalized: 3379
- submitted: 24

## Breakdown

| Program | Year level | Semester | Section | Students | Average subjects/student | Enrollments |
|---|---|---|---|---:|---:|---:|
| Diploma in Hospitality Services and Technology | 1st Year | First Semester | A | 2 | 8.00 | 16 |
| Diploma in Hospitality Services and Technology | 1st Year | First Semester | A | 9 | 8.00 | 72 |
| Diploma in Hospitality Services and Technology | 1st Year | First Semester | B | 3 | 8.00 | 24 |
| Diploma in Hospitality Services and Technology | 1st Year | First Semester | B | 9 | 8.00 | 72 |
| Diploma in Hospitality Services and Technology | 1st Year | First Semester | C | 8 | 8.00 | 64 |
| Diploma in Hospitality Services and Technology | 1st Year | First Semester | C | 3 | 8.00 | 24 |
| Diploma in Hospitality Services and Technology | 1st Year | First Semester | r | 1 | 8.00 | 8 |
| Diploma in Hospitality Services and Technology | 1st Year | Second Semester | A | 9 | 8.00 | 72 |
| Diploma in Hospitality Services and Technology | 1st Year | Second Semester | B | 9 | 8.00 | 72 |
| Diploma in Hospitality Services and Technology | 1st Year | Second Semester | C | 8 | 8.00 | 64 |
| Diploma in Hospitality Services and Technology | 2nd Year | First Semester | A | 3 | 7.00 | 21 |
| Diploma in Hospitality Services and Technology | 2nd Year | First Semester | A | 6 | 7.00 | 42 |
| Diploma in Hospitality Services and Technology | 2nd Year | First Semester | B | 3 | 7.00 | 21 |
| Diploma in Hospitality Services and Technology | 2nd Year | First Semester | B | 6 | 7.00 | 42 |
| Diploma in Hospitality Services and Technology | 2nd Year | First Semester | C | 6 | 7.00 | 42 |
| Diploma in Hospitality Services and Technology | 2nd Year | First Semester | C | 2 | 7.00 | 14 |
| Diploma in Hospitality Services and Technology | 2nd Year | Second Semester | A | 6 | 7.00 | 42 |
| Diploma in Hospitality Services and Technology | 2nd Year | Second Semester | B | 6 | 7.00 | 42 |
| Diploma in Hospitality Services and Technology | 2nd Year | Second Semester | C | 6 | 7.00 | 42 |
| Diploma in Hospitality Services and Technology | 3rd Year | First Semester | A | 3 | 6.00 | 18 |
| Diploma in Hospitality Services and Technology | 3rd Year | First Semester | A | 3 | 6.00 | 18 |
| Diploma in Hospitality Services and Technology | 3rd Year | First Semester | B | 3 | 6.00 | 18 |
| Diploma in Hospitality Services and Technology | 3rd Year | First Semester | B | 3 | 6.00 | 18 |
| Diploma in Hospitality Services and Technology | 3rd Year | First Semester | C | 3 | 6.00 | 18 |
| Diploma in Hospitality Services and Technology | 3rd Year | First Semester | C | 3 | 6.00 | 18 |
| Diploma in Hospitality Services and Technology | 3rd Year | Second Semester | A | 3 | 6.00 | 18 |
| Diploma in Hospitality Services and Technology | 3rd Year | Second Semester | B | 3 | 6.00 | 18 |
| Diploma in Hospitality Services and Technology | 3rd Year | Second Semester | C | 3 | 6.00 | 18 |
| Diploma in Hospitality Services and Technology | 4th Year | First Semester | A | 3 | 4.00 | 12 |
| Diploma in Hospitality Services and Technology | 4th Year | First Semester | B | 3 | 4.00 | 12 |
| Diploma in Hospitality Services and Technology | 4th Year | First Semester | C | 3 | 4.00 | 12 |
| Diploma in Industrial Education (Major in Hotel and Restaurant Services) | 1st Year | First Semester | A | 3 | 7.00 | 21 |
| Diploma in Industrial Education (Major in Hotel and Restaurant Services) | 1st Year | First Semester | A | 8 | 7.00 | 56 |
| Diploma in Industrial Education (Major in Hotel and Restaurant Services) | 1st Year | First Semester | B | 8 | 7.00 | 56 |
| Diploma in Industrial Education (Major in Hotel and Restaurant Services) | 1st Year | First Semester | B | 3 | 7.00 | 21 |
| Diploma in Industrial Education (Major in Hotel and Restaurant Services) | 1st Year | First Semester | C | 9 | 7.00 | 63 |
| Diploma in Industrial Education (Major in Hotel and Restaurant Services) | 1st Year | First Semester | C | 3 | 7.00 | 21 |
| Diploma in Industrial Education (Major in Hotel and Restaurant Services) | 1st Year | Second Semester | A | 8 | 7.00 | 56 |
| Diploma in Industrial Education (Major in Hotel and Restaurant Services) | 1st Year | Second Semester | B | 8 | 7.00 | 56 |
| Diploma in Industrial Education (Major in Hotel and Restaurant Services) | 1st Year | Second Semester | C | 9 | 7.00 | 63 |
| Diploma in Industrial Education (Major in Hotel and Restaurant Services) | 2nd Year | First Semester | A | 5 | 6.00 | 30 |
| Diploma in Industrial Education (Major in Hotel and Restaurant Services) | 2nd Year | First Semester | A | 3 | 6.00 | 18 |
| Diploma in Industrial Education (Major in Hotel and Restaurant Services) | 2nd Year | First Semester | B | 2 | 6.00 | 12 |
| Diploma in Industrial Education (Major in Hotel and Restaurant Services) | 2nd Year | First Semester | B | 6 | 6.00 | 36 |
| Diploma in Industrial Education (Major in Hotel and Restaurant Services) | 2nd Year | First Semester | C | 3 | 6.00 | 18 |
| Diploma in Industrial Education (Major in Hotel and Restaurant Services) | 2nd Year | First Semester | C | 6 | 6.00 | 36 |
| Diploma in Industrial Education (Major in Hotel and Restaurant Services) | 2nd Year | Second Semester | A | 5 | 6.00 | 30 |
| Diploma in Industrial Education (Major in Hotel and Restaurant Services) | 2nd Year | Second Semester | B | 6 | 6.00 | 36 |
| Diploma in Industrial Education (Major in Hotel and Restaurant Services) | 2nd Year | Second Semester | C | 6 | 6.00 | 36 |
| Diploma in Industrial Education (Major in Hotel and Restaurant Services) | 3rd Year | First Semester | A | 3 | 5.00 | 15 |
| Diploma in Industrial Education (Major in Hotel and Restaurant Services) | 3rd Year | First Semester | A | 2 | 5.00 | 10 |
| Diploma in Industrial Education (Major in Hotel and Restaurant Services) | 3rd Year | First Semester | B | 3 | 5.00 | 15 |
| Diploma in Industrial Education (Major in Hotel and Restaurant Services) | 3rd Year | First Semester | B | 3 | 5.00 | 15 |
| Diploma in Industrial Education (Major in Hotel and Restaurant Services) | 3rd Year | First Semester | C | 3 | 5.00 | 15 |
| Diploma in Industrial Education (Major in Hotel and Restaurant Services) | 3rd Year | First Semester | C | 3 | 5.00 | 15 |
| Diploma in Industrial Education (Major in Hotel and Restaurant Services) | 3rd Year | Second Semester | A | 3 | 5.00 | 15 |
| Diploma in Industrial Education (Major in Hotel and Restaurant Services) | 3rd Year | Second Semester | B | 3 | 5.00 | 15 |
| Diploma in Industrial Education (Major in Hotel and Restaurant Services) | 3rd Year | Second Semester | C | 3 | 5.00 | 15 |
| Diploma in Industrial Education (Major in Hotel and Restaurant Services) | 3rd Year | Second Semester | r | 1 | 5.00 | 5 |
| Diploma in Industrial Education (Major in Hotel and Restaurant Services) | 4th Year | First Semester | A | 3 | 4.00 | 12 |
| Diploma in Industrial Education (Major in Hotel and Restaurant Services) | 4th Year | First Semester | B | 3 | 4.00 | 12 |
| Diploma in Industrial Education (Major in Hotel and Restaurant Services) | 4th Year | First Semester | C | 3 | 4.00 | 12 |
| Diploma in Industrial Education (Major in Multimedia Arts and Design) | 1st Year | First Semester | A | 9 | 7.00 | 63 |
| Diploma in Industrial Education (Major in Multimedia Arts and Design) | 1st Year | First Semester | A | 3 | 7.00 | 21 |
| Diploma in Industrial Education (Major in Multimedia Arts and Design) | 1st Year | First Semester | B | 3 | 7.00 | 21 |
| Diploma in Industrial Education (Major in Multimedia Arts and Design) | 1st Year | First Semester | B | 8 | 7.00 | 56 |
| Diploma in Industrial Education (Major in Multimedia Arts and Design) | 1st Year | First Semester | C | 3 | 7.00 | 21 |
| Diploma in Industrial Education (Major in Multimedia Arts and Design) | 1st Year | First Semester | C | 8 | 7.00 | 56 |
| Diploma in Industrial Education (Major in Multimedia Arts and Design) | 1st Year | Second Semester | A | 9 | 6.00 | 54 |
| Diploma in Industrial Education (Major in Multimedia Arts and Design) | 1st Year | Second Semester | B | 8 | 6.00 | 48 |
| Diploma in Industrial Education (Major in Multimedia Arts and Design) | 1st Year | Second Semester | C | 8 | 6.00 | 48 |
| Diploma in Industrial Education (Major in Multimedia Arts and Design) | 2nd Year | First Semester | A | 3 | 5.00 | 15 |
| Diploma in Industrial Education (Major in Multimedia Arts and Design) | 2nd Year | First Semester | A | 6 | 5.00 | 30 |
| Diploma in Industrial Education (Major in Multimedia Arts and Design) | 2nd Year | First Semester | B | 5 | 5.00 | 25 |
| Diploma in Industrial Education (Major in Multimedia Arts and Design) | 2nd Year | First Semester | B | 3 | 5.00 | 15 |
| Diploma in Industrial Education (Major in Multimedia Arts and Design) | 2nd Year | First Semester | C | 3 | 5.00 | 15 |
| Diploma in Industrial Education (Major in Multimedia Arts and Design) | 2nd Year | First Semester | C | 5 | 5.00 | 25 |
| Diploma in Industrial Education (Major in Multimedia Arts and Design) | 2nd Year | Second Semester | A | 6 | 5.00 | 30 |
| Diploma in Industrial Education (Major in Multimedia Arts and Design) | 2nd Year | Second Semester | B | 5 | 5.00 | 25 |
| Diploma in Industrial Education (Major in Multimedia Arts and Design) | 2nd Year | Second Semester | C | 5 | 5.00 | 25 |
| Diploma in Industrial Education (Major in Multimedia Arts and Design) | 3rd Year | First Semester | A | 3 | 5.00 | 15 |
| Diploma in Industrial Education (Major in Multimedia Arts and Design) | 3rd Year | First Semester | A | 3 | 5.00 | 15 |
| Diploma in Industrial Education (Major in Multimedia Arts and Design) | 3rd Year | First Semester | B | 3 | 5.00 | 15 |
| Diploma in Industrial Education (Major in Multimedia Arts and Design) | 3rd Year | First Semester | B | 2 | 5.00 | 10 |
| Diploma in Industrial Education (Major in Multimedia Arts and Design) | 3rd Year | First Semester | C | 2 | 5.00 | 10 |
| Diploma in Industrial Education (Major in Multimedia Arts and Design) | 3rd Year | First Semester | C | 3 | 5.00 | 15 |
| Diploma in Industrial Education (Major in Multimedia Arts and Design) | 3rd Year | Second Semester | A | 3 | 5.00 | 15 |
| Diploma in Industrial Education (Major in Multimedia Arts and Design) | 3rd Year | Second Semester | B | 2 | 5.00 | 10 |
| Diploma in Industrial Education (Major in Multimedia Arts and Design) | 3rd Year | Second Semester | C | 3 | 5.00 | 15 |
| Diploma in Industrial Education (Major in Multimedia Arts and Design) | 4th Year | First Semester | A | 3 | 4.00 | 12 |
| Diploma in Industrial Education (Major in Multimedia Arts and Design) | 4th Year | First Semester | B | 2 | 4.00 | 8 |
| Diploma in Industrial Education (Major in Multimedia Arts and Design) | 4th Year | First Semester | C | 3 | 4.00 | 12 |
| Diploma in Multimedia Arts and Design | 1st Year | First Semester | A | 8 | 8.00 | 64 |
| Diploma in Multimedia Arts and Design | 1st Year | First Semester | A | 3 | 8.00 | 24 |
| Diploma in Multimedia Arts and Design | 1st Year | First Semester | B | 3 | 8.00 | 24 |
| Diploma in Multimedia Arts and Design | 1st Year | First Semester | B | 9 | 8.00 | 72 |
| Diploma in Multimedia Arts and Design | 1st Year | First Semester | C | 2 | 8.00 | 16 |
| Diploma in Multimedia Arts and Design | 1st Year | First Semester | C | 9 | 8.00 | 72 |
| Diploma in Multimedia Arts and Design | 1st Year | Second Semester | A | 8 | 7.00 | 56 |
| Diploma in Multimedia Arts and Design | 1st Year | Second Semester | B | 9 | 7.00 | 63 |
| Diploma in Multimedia Arts and Design | 1st Year | Second Semester | C | 9 | 7.00 | 63 |
| Diploma in Multimedia Arts and Design | 2nd Year | First Semester | A | 3 | 6.00 | 18 |
| Diploma in Multimedia Arts and Design | 2nd Year | First Semester | A | 5 | 6.00 | 30 |
| Diploma in Multimedia Arts and Design | 2nd Year | First Semester | B | 6 | 6.00 | 36 |
| Diploma in Multimedia Arts and Design | 2nd Year | First Semester | B | 3 | 6.00 | 18 |
| Diploma in Multimedia Arts and Design | 2nd Year | First Semester | C | 3 | 6.00 | 18 |
| Diploma in Multimedia Arts and Design | 2nd Year | First Semester | C | 6 | 6.00 | 36 |
| Diploma in Multimedia Arts and Design | 2nd Year | Second Semester | A | 5 | 6.00 | 30 |
| Diploma in Multimedia Arts and Design | 2nd Year | Second Semester | B | 6 | 6.00 | 36 |
| Diploma in Multimedia Arts and Design | 2nd Year | Second Semester | C | 6 | 6.00 | 36 |
| Diploma in Multimedia Arts and Design | 3rd Year | First Semester | A | 2 | 6.00 | 12 |
| Diploma in Multimedia Arts and Design | 3rd Year | First Semester | A | 3 | 6.00 | 18 |
| Diploma in Multimedia Arts and Design | 3rd Year | First Semester | B | 3 | 6.00 | 18 |
| Diploma in Multimedia Arts and Design | 3rd Year | First Semester | B | 3 | 6.00 | 18 |
| Diploma in Multimedia Arts and Design | 3rd Year | First Semester | C | 3 | 6.00 | 18 |
| Diploma in Multimedia Arts and Design | 3rd Year | First Semester | C | 3 | 6.00 | 18 |
| Diploma in Multimedia Arts and Design | 3rd Year | Second Semester | A | 2 | 5.00 | 10 |
| Diploma in Multimedia Arts and Design | 3rd Year | Second Semester | B | 3 | 5.00 | 15 |
| Diploma in Multimedia Arts and Design | 3rd Year | Second Semester | C | 3 | 5.00 | 15 |
| Diploma in Multimedia Arts and Design | 4th Year | First Semester | A | 2 | 3.00 | 6 |
| Diploma in Multimedia Arts and Design | 4th Year | First Semester | B | 3 | 3.00 | 9 |
| Diploma in Multimedia Arts and Design | 4th Year | First Semester | C | 3 | 3.00 | 9 |
| Diploma in Tourism and Travel Services | 1st Year | First Semester | A | 8 | 7.00 | 56 |
| Diploma in Tourism and Travel Services | 1st Year | First Semester | A | 3 | 7.00 | 21 |
| Diploma in Tourism and Travel Services | 1st Year | First Semester | B | 2 | 7.00 | 14 |
| Diploma in Tourism and Travel Services | 1st Year | First Semester | B | 9 | 7.00 | 63 |
| Diploma in Tourism and Travel Services | 1st Year | First Semester | C | 3 | 7.00 | 21 |
| Diploma in Tourism and Travel Services | 1st Year | First Semester | C | 9 | 7.00 | 63 |
| Diploma in Tourism and Travel Services | 1st Year | Second Semester | A | 8 | 7.00 | 56 |
| Diploma in Tourism and Travel Services | 1st Year | Second Semester | B | 9 | 7.00 | 63 |
| Diploma in Tourism and Travel Services | 1st Year | Second Semester | C | 9 | 7.00 | 63 |
| Diploma in Tourism and Travel Services | 2nd Year | First Semester | A | 6 | 6.00 | 36 |
| Diploma in Tourism and Travel Services | 2nd Year | First Semester | A | 2 | 6.00 | 12 |
| Diploma in Tourism and Travel Services | 2nd Year | First Semester | B | 6 | 6.00 | 36 |
| Diploma in Tourism and Travel Services | 2nd Year | First Semester | B | 3 | 6.00 | 18 |
| Diploma in Tourism and Travel Services | 2nd Year | First Semester | C | 3 | 6.00 | 18 |
| Diploma in Tourism and Travel Services | 2nd Year | First Semester | C | 6 | 6.00 | 36 |
| Diploma in Tourism and Travel Services | 2nd Year | Second Semester | A | 6 | 6.00 | 36 |
| Diploma in Tourism and Travel Services | 2nd Year | Second Semester | B | 6 | 6.00 | 36 |
| Diploma in Tourism and Travel Services | 2nd Year | Second Semester | C | 6 | 6.00 | 36 |
| Diploma in Tourism and Travel Services | 3rd Year | First Semester | A | 3 | 5.00 | 15 |
| Diploma in Tourism and Travel Services | 3rd Year | First Semester | A | 3 | 5.00 | 15 |
| Diploma in Tourism and Travel Services | 3rd Year | First Semester | B | 3 | 5.00 | 15 |
| Diploma in Tourism and Travel Services | 3rd Year | First Semester | B | 3 | 5.00 | 15 |
| Diploma in Tourism and Travel Services | 3rd Year | First Semester | C | 3 | 5.00 | 15 |
| Diploma in Tourism and Travel Services | 3rd Year | First Semester | C | 3 | 5.00 | 15 |
| Diploma in Tourism and Travel Services | 3rd Year | Second Semester | A | 3 | 5.00 | 15 |
| Diploma in Tourism and Travel Services | 3rd Year | Second Semester | B | 3 | 5.00 | 15 |
| Diploma in Tourism and Travel Services | 3rd Year | Second Semester | C | 3 | 5.00 | 15 |
| Diploma in Tourism and Travel Services | 4th Year | First Semester | A | 3 | 3.00 | 9 |
| Diploma in Tourism and Travel Services | 4th Year | First Semester | B | 3 | 3.00 | 9 |
| Diploma in Tourism and Travel Services | 4th Year | First Semester | C | 3 | 3.00 | 9 |

## Faculty Relationship Check

| Faculty | Assigned mock offerings | Enrolled students | Grades | Attendance |
|---|---:|---:|---:|---:|
| Ana Bautista | 47 | 118 | 178 | 100 |
| Arthur Ocampo | 47 | 104 | 174 | 124 |
| Benjamin Salazar | 47 | 109 | 176 | 104 |
| Daniel Tan | 47 | 116 | 179 | 64 |
| Grace Navarro | 47 | 109 | 181 | 128 |
| Jennifer Lim | 47 | 112 | 169 | 124 |
| Jerome Obcemea | 46 | 115 | 182 | 84 |
| Jhay Villamor | 46 | 104 | 183 | 100 |
| Jose Reyes | 47 | 112 | 183 | 96 |
| Joyce Cruz | 0 | 0 | 0 | 0 |
| Justin Gomez | 47 | 115 | 188 | 112 |
| Katrina Mendoza | 47 | 118 | 205 | 92 |
| Loraine Cas | 47 | 113 | 177 | 116 |
| Maria Santos | 47 | 115 | 183 | 160 |
| Mark Reyes | 0 | 0 | 0 | 0 |
| Mary Rivera | 47 | 109 | 175 | 136 |
| Michael Villanueva | 47 | 108 | 182 | 72 |
| Paolo Mercado | 47 | 107 | 167 | 92 |
| Ramon Garcia | 47 | 119 | 177 | 120 |
| Rosalie Dizon | 47 | 105 | 175 | 112 |
| Sam Basares | 0 | 0 | 0 | 0 |
| Sophia Garcia | 47 | 112 | 177 | 104 |

## Interpretation

A non-zero integrity issue is a seed/data problem and should be fixed in the seed. Pending students without subjects are intentional incomplete-registration edge cases. Backend startup or route failures are application/backend problems. Browser rendering or interaction failures are frontend/UI problems. This report does not hide failures behind dashboard values; all counts come from direct SQLite joins.
