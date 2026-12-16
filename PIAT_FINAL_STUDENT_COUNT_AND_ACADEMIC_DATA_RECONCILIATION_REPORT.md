# PIAT Final Student Count and Academic Data Reconciliation Report

## Status Key

- **PASS** — directly verified.
- **FAIL** — a verification result failed.
- **NOT TESTED** — no browser/manual verification was performed.
- **BLOCKED** — the requested correction could not be completed safely without altering valid or finalized records.

## 1. Exact Distinct Student Counts

**PASS**

The active database is `database/piat.db`. Participation is counted from valid
`enrolled` or `completed` enrollment records. Dropped and cancelled records are excluded.

| Academic year | Distinct students | Enrollment records | Distinct programs | Distinct year levels | Distinct sections | Distinct offerings | Semesters |
|---|---:|---:|---:|---:|---:|---:|---:|
| 2024–2025 | 100 | 1,014 | 5 | 3 | 34 | 189 | 2 |
| 2025–2026 | 150 | 1,045 | 5 | 4 | 45 | 211 | 2 |

The 2025–2026 offering count is the number of offerings with active/completed participation,
not the total 384-offering catalog.

## 2. Correct Program Distribution

**PASS**

Each student is assigned once per academic year using the latest valid enrollment
context, ranked by semester sequence, enrollment timestamp, and enrollment ID.

| Academic year | Program | Distinct students |
|---|---|---:|
| 2024–2025 | Diploma in Hospitality Services and Technology | 44 |
| 2024–2025 | Diploma in Industrial Education (Major in Hotel and Restaurant Services) | 14 |
| 2024–2025 | Diploma in Industrial Education (Major in Multimedia Arts and Design) | 14 |
| 2024–2025 | Diploma in Multimedia Arts and Design | 14 |
| 2024–2025 | Diploma in Tourism and Travel Services | 14 |
| 2025–2026 | Diploma in Hospitality Services and Technology | 92 |
| 2025–2026 | Diploma in Industrial Education (Major in Hotel and Restaurant Services) | 33 |
| 2025–2026 | Diploma in Industrial Education (Major in Multimedia Arts and Design) | 8 |
| 2025–2026 | Diploma in Multimedia Arts and Design | 7 |
| 2025–2026 | Diploma in Tourism and Travel Services | 10 |

Totals:

- 2024–2025: **100**
- 2025–2026: **150**

The previous 2025–2026 raw program table totaled 165 because 15 students had
records in more than one program. Those records were not deleted or overwritten.
The canonical distribution selects one historical context per student.

## 3. Correct Year-Level Distribution

**PASS**

| Academic year | Year level | Distinct students |
|---|---|---:|
| 2024–2025 | 1st Year | 40 |
| 2024–2025 | 2nd Year | 16 |
| 2024–2025 | 3rd Year | 44 |
| 2025–2026 | 1st Year | 64 |
| 2025–2026 | 2nd Year | 31 |
| 2025–2026 | 3rd Year | 54 |
| 2025–2026 | 4th Year | 1 |

Totals:

- 2024–2025: **100**
- 2025–2026: **150**

The previous raw tables totaled 150 and 165 because students appeared in multiple
semester or section year levels. The canonical table uses the latest valid
historical enrollment context and does not infer progression from the calendar.

## 4. Section Distribution

**PASS**

| Academic year | Year level | Distinct sections | Distinct students |
|---|---|---:|---:|
| 2024–2025 | 1st Year | 12 | 65 |
| 2024–2025 | 2nd Year | 11 | 41 |
| 2024–2025 | 3rd Year | 11 | 44 |
| 2025–2026 | 1st Year | 7 | 65 |
| 2025–2026 | 2nd Year | 4 | 45 |
| 2025–2026 | 3rd Year | 33 | 54 |
| 2025–2026 | 4th Year | 1 | 1 |

The 2024–2025 total is 34 distinct sections. The 2025–2026 total is 45 distinct sections.

## 5. Semester Distribution

**PASS**

| Academic year | Semester | Distinct students | Enrollment records |
|---|---|---:|---:|
| 2024–2025 | First Semester | 100 | 511 |
| 2024–2025 | Second Semester | 100 | 503 |
| 2025–2026 | First Semester | 81 | 368 |
| 2025–2026 | Second Semester | 106 | 677 |

Semester totals are intentionally not added to the distinct annual population because
many students participate in both semesters.

## 6. Student Continuity Analysis

**PASS for population continuity; BLOCKED for automatic correction**

- Continued from 2024–2025 to 2025–2026: **100**
- Entered for the first time in 2025–2026: **50**
- Did not continue: **0**
- Students with multiple program assignments in one year: **15** in 2025–2026
- Students with multiple year levels in one year: **30** in 2024–2025 and **15** in 2025–2026

Canonical progression among the 100 continuing students:

| Classification | Students |
|---|---:|
| Advanced one year level | 1 |
| Stayed at the same level | 12 |
| Changed program | 68 |
| Other inconsistent transition | 19 |

No accounts were duplicated and no automatic promotion or demotion was performed.
The 68 program changes and 19 inconsistent transitions are retained because changing
them would overwrite valid historical relationships or finalized academic records.
This continuity inconsistency is therefore **BLOCKED** pending institutional review.

## 7. Academic Data Completeness

**PASS for relationship integrity; LIMITATION for 2025–2026 optional detail**

### Profiles and core relationships

| Academic year | Profiles | Missing profiles | Missing programs | Missing year levels | Missing sections | Missing offerings |
|---|---:|---:|---:|---:|---:|---:|
| 2024–2025 | 100 | 0 | 0 | 0 | 0 | 0 |
| 2025–2026 | 150 | 0 | 0 | 0 | 0 | 0 |

### Curriculum and faculty

| Academic year | Offerings | Unassigned faculty | Offerings without a matching curriculum entry |
|---|---:|---:|---:|
| 2024–2025 | 189 | 0 | 0 |
| 2025–2026 | 384 | 0 | 38 |

The 38 2025–2026 curriculum mismatches are preserved because no safe institutional
mapping was established. They are not silently corrected.

### Enrollment, grades, and attendance

| Academic year | Enrollment records | Finalized grades | Draft grades | Attendance records |
|---|---:|---:|---:|---:|
| 2024–2025 | 1,014 completed | 1,242 | 64 | 5,784 |
| 2025–2026 | 448 completed / 597 enrolled | 580 | 0 | 152 |

- Grade records without a matching enrollment: **0** in both years.
- Attendance records without a matching enrollment: **0** in both years.
- 2024–2025 academic summaries: 70 records for 70 students.
- 2025–2026 academic summaries: 403 records for 38 students.
- 2024–2025 schedules: 0 missing/TBA.
- 2025–2026 schedules: 223 missing/TBA.

The 2025–2026 missing schedule and grade/attendance coverage are existing data
limitations. No grades, attendance, or academic results were fabricated for genuine
students.

## 8. Dashboard and Analytics Consistency

**PASS**

The following queries now use distinct valid enrollment participation and a canonical
program/year-level context:

- Admin dashboard
- Registrar dashboard
- Student analytics
- Enrollment reports
- Academic-year reports
- Program distribution
- Year-level distribution
- Re-enrollment summary

Verified API results:

- Dashboard analytics: **150** students for 2025–2026.
- 2025–2026 enrollment report: **150** students.
- 2024–2025 enrollment report: **100** students.
- 2025–2026 program distribution total: **150**.
- 2025–2026 year-level distribution total: **150**.
- 2024–2025 program distribution total: **100**.
- 2024–2025 year-level distribution total: **100**.

The frontend does not hardcode these counts.

## 9. Re-enrollment Test Failure Investigation

**PASS**

The failed assertion was caused by the test fixture not containing a legitimate
historical retake offering. The application logic was not regressed.

The fixture now creates a valid prior-year offering for the target subject using an
existing program/year-level section or a valid historical section when necessary.
The assertion remains unchanged and now passes.

Focused test result:

- 11 passed
- 0 failed

## 10. Database Integrity

**PASS**

- Fresh verified backup: `C:\Users\Lenovo\.copilot\session-state\4aab05a9-5e61-4ded-8d2f-feeed4949837\files\piat-pre-final-count-reconciliation.db`
- Backup SHA-256: `09f7a289008be2ab7394dab440ad2a85591e54f5528473036e835026d223538b`
- Final database SHA-256: `81820327d8cd4ea568da68fe10dd3eefa4782cd60798a86e276cb47d4d9c97f5`
- SQLite `PRAGMA integrity_check`: `ok`
- Foreign-key violations: **0**
- Duplicate enrollment pairs: **0**

## 11. Test Results

- Focused analytics, enrollment, and re-enrollment tests: **11 passed, 0 failed**
- Frontend TypeScript check: **PASS**
- Frontend production build: **PASS**
- Targeted backend ESLint: **PASS**
- Backend formatting check: **PASS**
- Full backend suite: **66 passed, 34 failed**

The full-suite failures are concentrated in existing Joyce actual-database,
Joyce fixture, migration-baseline, export, and schedule-conflict tests. The
task-specific focused suite passes. The full-suite failures were not hidden or
resolved by weakening tests.

## 12. Remaining Limitations

- **NOT TESTED:** authenticated browser verification of Admin analytics, Registrar
  records/re-enrollment, Faculty rosters, Student COR, and Student academic history.
- **BLOCKED:** 68 program changes and 19 inconsistent transitions among continuing
  students were not rewritten because they may reflect valid historical records or
  finalized academic results.
- **BLOCKED:** 38 2025–2026 offerings without matching curriculum entries were not
  reassigned because no safe institutional mapping was established.
- **LIMITATION:** 223 2025–2026 offerings have missing/TBA schedules.
- **LIMITATION:** 2025–2026 grade and attendance coverage is incomplete for some
  legitimate enrollments and was not fabricated.
- **FAIL:** the full backend suite remains at 66 passed / 34 failed; the focused
  reconciliation and re-enrollment suite passes completely.
