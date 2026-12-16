# PIAT COR and Academic History Final Verification Report

## Result

**PASS —** Student COR and academic-history selection, navigation, authorization, print previews, and PDF output were verified against actual enrollment records copied from the active database. The active database was not changed during verification.

## 1. COR Browser Verification

**PASS.** Authenticated as Xavier Aquino Domingo (`STD2026-4440`) in a browser using a disposable copy of the active database. The COR displayed the student's actual name and ID, Diploma in Tourism and Travel Services program, selected academic year and semester, subjects, schedules, instructors, sections, and total units.

- 2025–2026 First Semester displayed five subjects and 15 units.
- 2024–2025 First Semester displayed six subjects and 18 units.
- Changing the selected period changed the displayed rows; the COR for each selection contained only that year and semester.
- An API regression test also verified an actual 2024–2025 student in a different program (Industrial Education, Hotel and Restaurant Services).
- The COR query is period-scoped by academic year and semester, rather than incorrectly excluding a student's eligible enrollments based on a section filter.

## 2. Historical Academic Records

**PASS.** The academic history showed period-specific program and year level, course code and description, units, instructor, section, grade, remarks, and period unit totals. Historical year levels came from the corresponding enrollment/section context, rather than being suppressed by the student's current profile year level.

For Xavier's actual records:

| Academic period | Subjects | Units | Historical level |
|---|---:|---:|---|
| 2024–2025 First Semester | 6 | 18 | 2nd Year |
| 2024–2025 Second Semester | 6 | 18 | 2nd Year |
| 2025–2026 First Semester | 5 | 15 | 3rd Year |
| 2025–2026 Second Semester | 5 | 15 | 3rd Year |

Grades and remarks were present where recorded, including passed and failed grades; ungraded records were identified as “No Grade Recorded.” Actual subjects included long descriptions such as “Airline Ticketing and Reservation Systems” and “MICE (Meetings, Incentives, Conferences and Exhibitions).”

**PASS.** Regression coverage included actual records from both requested academic years and different programs. The active academic-year selector contained only **2024–2025** and **2025–2026**.

## 3. Semester Selection and Navigation

**PASS.** Both semesters were selectable where records existed. Live browser verification followed actual records chronologically:

`2024–2025 First → 2024–2025 Second → 2025–2026 First → 2025–2026 Second`

Previous/Next changed the displayed year, semester, and subjects. Navigation disabled at both ends. The 2025–2026 Second Semester list contained the five expected, non-duplicated subject codes: `FEAS 101`, `STAT 101`, `TOUR 305`, `TOUR 306`, and `TOUR 307`.

**PASS (automated empty-state test).** An empty-period response displayed the appropriate no-enrollment message in the browser regression test.

**NOT TESTED.** A genuinely empty active period for the live sample student was not available; the empty state was checked using the automated test fixture.

## 4. Instructor and Section

**PASS.** Instructor and Section remained separate columns in both COR and academic history. Displayed instructor names matched the faculty associated with the corresponding subject offerings. Regression checks rejected internal test-data markers and “Synthetic” in visible instructor information. Historical section labels matched their selected offerings.

## 5. Print Selection, Preview, and PDF

**PASS.** The student could print either the selected-period COR or the academic-history document. The selected-period documents did not combine unrelated semesters or academic years. Selecting academic history hid the COR in print output; selecting a COR hid academic history.

Actual PDFs were generated and inspected:

| Document | Selected contents | Pages | Result |
|---|---|---:|---|
| Current COR | 2025–2026 First Semester | 1 | PASS |
| Historical COR | 2024–2025 First Semester | 1 | PASS |
| Academic history | Student's period-by-period history | 4 | PASS |

**PASS.** Extracted PDF text confirmed student identity, period labels, rows, units, instructor and section columns, grades/remarks in academic history, and totals. Page labels were present (`Page 1 of 1` for the CORs and `Page n of 4` for history). Browser print previews for all three documents were visually inspected: tables aligned, long descriptions wrapped, totals remained visible, and no overlap or clipped content was observed. Dashboard/sidebar navigation was absent.

## 6. Authorization and Data Safety

**PASS.** The cross-student COR API request was denied with HTTP 403. The browser-generated documents contained only the authenticated student's records. Backend authorization/security regressions passed.

Verification used disposable database copies for API and browser tests; no academic records were generated or edited. No student population, program-change case, academic-transition case, finalized grade, or academic-year configuration was changed.

## 7. Database Checksum

| Check | SHA-256 |
|---|---|
| Before testing | `81820327d8cd4ea568da68fe10dd3eefa4782cd60798a86e276cb47d4d9c97f5` |
| After testing | `81820327d8cd4ea568da68fe10dd3eefa4782cd60798a86e276cb47d4d9c97f5` |

**PASS — unchanged.**

## 8. Regression Results

- **PASS:** Focused backend COR/history/security batch: 11/11 tests.
- **PASS:** Live-record browser verification, navigation, and PDF generation: 1/1 test.
- **PASS:** Student dashboard browser regression: 4/4 tests.
- **PASS:** Frontend TypeScript check, targeted lint, and frontend build (reported in the preceding verification run).
- **PASS (prior baseline):** The reference system regression report recorded 100/100 backend tests and database integrity/foreign-key checks. These broad checks were not rerun as part of this focused COR closeout.

## 9. Remaining Issues

- **NOT TESTED / data-owner confirmation:** The full academic-history archive for the live sample also contains stored 2027–2028 and 2028–2029 periods. They were not in the active-year selector and were not mixed into either selected COR. Their presence was preserved; confirm separately whether these existing archived periods are intentional.
- No other blocking COR or printing issue was observed.

Temporary browser PDFs, screenshots, the disposable database copy, and the temporary live-test file were removed after inspection.

## References

- [PIAT final system regression and browser verification report](./PIAT_FINAL_SYSTEM_REGRESSION_AND_BROWSER_VERIFICATION_REPORT.md)
- [Student COR implementation](./frontend/src/routes/dashboard/student.cor.tsx)
- [COR API and authorization](./backend/index.js)
- [COR/history regression tests](./backend/tests/student-dashboard-data.test.mjs)
- [Student dashboard browser tests](./e2e/student-dashboard-data.spec.ts)
