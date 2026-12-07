# PIAT Registrar Portal Comprehensive Improvement Report

## Executive summary

This work addresses a subset of the Registrar Portal improvement brief, prioritizing report correctness, academic-record clarity, safer re-enrollment, and several workflow usability issues. The implementation is local and is not deployed. The requested scope is **not fully complete**: bulk enrollment, reversible archiving, curriculum copy/import, and institution-approved GPA policy remain open.

The working tree contained unrelated modifications, including changes to the SQLite database and several faculty/student portal files. Those were preserved. No production database was accessed or changed.

## Improvements implemented

### Reports

- Faculty-load reporting can be filtered by academic year and semester and defaults to the configured current academic context.
- The backend counts distinct active offerings, sums their subject units, excludes inactive offerings and faculty, and returns active faculty with zero load.
- The Registrar reports page now presents loading, empty, and error states with retry controls instead of a generic report-selection prompt when a report is active.
- A faculty-load chart was added, and report results use the selected term.
- Dashboard activity entries use human-readable descriptions and resolved actor names where available. Raw activity details are not returned to the dashboard.

The reported hosted `Bad Gateway` could not be reproduced or investigated against the hosted service in this environment. The local query and UI behavior were improved, but the remote 502 root cause remains unverified.

### Academic records and grade finalization

- Enrollment units are derived from distinct non-dropped enrollment records; term and cumulative totals are shown separately. Academic-year and semester IDs prevent same-named terms from different years being conflated.
- The unsupported raw-grade-average GPA/standing presentation was removed. GPA remains Pending/N/A until PIAT's official grade-point conversion and rounding policy is provided.
- Finalization processes submitted grades and rejects invalid or out-of-range scores.
- Re-enrollment eligibility now requires finalized grades for each active enrollment in the current term. Each student's re-enrollment writes are transactional.

### Re-enrollment and dashboard

- Registrars can select students, select all, confirm bulk re-enrollment, and see per-student outcomes when some operations fail.
- Dashboard summary cards link to relevant destinations. Recent activities display safer descriptions rather than raw details.

### Faculty assignments and usability

- Faculty assignment loads can be filtered by academic year and semester.
- Assignment rows show a compact subject count with a “View List” dialog. The unassigned-only view reuses the existing assignment workflow and shows active offerings for the selected term.
- Registration date filters are behind an Advanced Filters control, and the redundant zero-results text was removed.
- Program names are truncated in the student list, and archive styling is neutralized without introducing unsupported archive semantics.
- Enrollment and offering labels were clarified; “Total Sections” counts distinct active section IDs.
- “Add Subject” appears within the expanded curriculum semester section.

## Not implemented / decisions required

- **Bulk enrollment:** No multi-student selection, preview, or per-student bulk-enrollment workflow was added. Existing enrollment flows remain in place.
- **Reversible archive:** The student status schema does not define an `archived` state. No schema change, destructive deletion, or unsupported status write was introduced. A supported archive/restore model needs a business-rule and schema decision.
- **Curriculum copy and CSV import:** These workflows remain unimplemented.
- **Additional charts and broader report coverage:** The faculty-load chart was added; the other proposed charts and broader reporting enhancements remain outstanding.
- **GPA:** PIAT's approved conversion table, rounding rules, and treatment of incomplete/retaken courses are needed before GPA can be calculated.
- **Re-enrollment policy:** The implementation interprets eligibility as finalized grades for every active current-term enrollment. Confirm that this matches the Registrar's official rule before production use.
- **Hosted service verification:** Hosted report endpoints and the reported 502 were not reachable for verification.
- **Broader regression/security coverage:** Focused coverage was added for report filtering, faculty load, activity descriptions, and grade-gated re-enrollment. Full Registrar workflow and production-like role/security regression coverage remain outstanding.

## Validation

| Check | Result |
|---|---|
| Root `npm run build` | Passed |
| Backend `node --test tests/registrar-enrollment-report.test.mjs tests/phase2.test.mjs` | Passed: 13/13 |
| Frontend `npx tsc --noEmit -p frontend/tsconfig.json` | Still reports three errors in the already-modified `frontend/src/routes/dashboard/faculty.grades.tsx` (lines 95, 159, and 715). No errors were reported in the edited Registrar routes. |
| Full backend `npm test` | Not clean: 57/67 passed. Three application list/sort/export tests failed on result expectations; seven SQLite-to-PostgreSQL migration tests failed source-fixture preflight or dependent CLI expectations. These failures are outside the focused Registrar test set and were not changed here. |

## Data and deployment

- No deployment was performed.
- No production database was accessed or modified.
- The pre-existing modified `database/piat.db` was preserved; no intentional database edit or migration was performed as part of this work.
- Tests that exercised temporary databases used isolated test data; the security regression suite confirmed cleanup of its disposable database.

## Files changed for this work

- Backend: `backend/index.js`, `backend/grades/finalization.js`
- Backend tests: `backend/tests/phase2.test.mjs`, `backend/tests/registrar-enrollment-report.test.mjs`
- API types: `frontend/src/lib/api.ts`
- Registrar routes: `frontend/src/routes/dashboard/registrar.curriculum.tsx`, `registrar.enrollment.tsx`, `registrar.faculty.tsx`, `registrar.index.tsx`, `registrar.records.tsx`, `registrar.reenrollment.tsx`, `registrar.registrations.tsx`, `registrar.reports.tsx`, `registrar.students.tsx`, and `registrar.subjects.tsx`
- Student re-enrollment response handling: `frontend/src/routes/dashboard/student.index.tsx`

Some listed files also contained pre-existing user changes; unrelated changes were retained.
