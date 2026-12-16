# PIAT Academic History Archived-Period Filtering Fix Report

**Verification date:** 2026-12-16  
**Database changes:** None

## Summary

The Academic History page previously included every enrollment period returned by the generic enrollment API, even though its selector/navigation list was restricted to active metadata. The page also stripped mock/synthetic phrases and bracketed markers from remarks. Both issues are fixed with a student-owned, backend-filtered Academic History API and an unmodified-remarks document renderer.

No archived records were deleted, reassigned, or edited. No academic rules, thresholds, enrollments, grades, attendance, or academic-year assignments were changed.

## Root causes

1. **Archived periods:** `student.cor.tsx` calculated a filtered `periods` list for selection and navigation but rendered the document by iterating `allPeriods`, which came from all student enrollments. Archived periods could therefore be printed even when they were not selectable.
2. **Provenance removal:** the page's `displayGradeRemark` removed phrases such as “Completed mock record” and bracketed mock/demo markers. It also fetched grades from `/api/grades`, whose generic public-row formatter removes recognized synthetic markers and the separate marker field. As a result, document output concealed provenance.

## Changes and endpoints

- [`backend/index.js`](./backend/index.js): added `GET /api/academic-history/:studentId`, protected by the existing `requireSelfOrRole("studentId", "admin", "registrar")` ownership/role check.
- [`frontend/src/lib/api.ts`](./frontend/src/lib/api.ts): added Academic History response types and `fetchAcademicHistory`.
- [`frontend/src/routes/dashboard/student.cor.tsx`](./frontend/src/routes/dashboard/student.cor.tsx): loads history through the dedicated endpoint, displays raw remarks and provenance, and renders only metadata-approved periods for the page and print view.
- [`backend/tests/student-dashboard-data.test.mjs`](./backend/tests/student-dashboard-data.test.mjs): added archived-year, provenance, unauthenticated, and cross-student API regressions.
- [`e2e/student-dashboard-data.spec.ts`](./e2e/student-dashboard-data.spec.ts): added browser assertions for archive exclusion, provenance display, and generated PDFs.

The existing `GET /api/cor/:studentId` endpoint was not changed; active current and historical COR behavior remains covered by regression tests.

## Filtering and record rules

The backend Academic History API returns an enrollment only when:

- The enrollment is not dropped.
- Its `academicYears` row has `status = 'active'`.
- Its matching `semesters` row has `status = 'active'` and belongs to that academic year.
- Its section matches the offering's academic year and semester.

The page and printable document additionally render only periods whose academic-year and semester IDs are present in active academic metadata. This is defense in depth; archived periods are excluded by the backend, not merely by frontend filtering. No institutional exception currently permits archived years in Academic History.

For grade display, the endpoint selects non-draft final/overall grade entries, preferring finalized grades and then the final/overall period and latest submission. It returns grade values and context fields without changing stored records.

## Provenance handling

Academic History now receives `remarks` exactly as stored and a separate `provenanceMarker` field when one exists. The document prints the original remark unchanged and displays the separate marker in the Remarks cell when it is not already part of the remark. It no longer strips provenance phrases or markers. Student and faculty/section display names are sanitized separately so technical markers are not rendered as names. The database values are untouched.

## Verification results

### Backend and COR

| Command | Result |
|---|---|
| `node --test --test-concurrency=1 backend/tests/student-dashboard-data.test.mjs` | **PASS — 4/4.** Active metadata, archived 2027–2028 and 2028–2029 exclusion, source-record preservation, raw remarks/provenance, unauthorized access, cross-student denial, and 2024–2025 COR records. |
| `node --test --test-concurrency=1 backend/tests/phase2.test.mjs` | **PASS — 4/4**, including current-period COR subject/unit totals and authorization regressions. |
| `node --test --test-concurrency=1 backend/tests/academic-remarks-provenance.test.mjs` | **PASS — 2/2.** Existing provenance parsing/cleanup regressions. |

Focused history API tests used an isolated snapshot. They confirmed the generic enrollment API still exposes the preserved archived rows while the Academic History API excludes them.

### TypeScript, build, lint

| Command | Result |
|---|---|
| `npx tsc --noEmit -p frontend/tsconfig.json` | **PASS.** |
| `npm run build` | **PASS.** |
| `npx eslint frontend/src/routes/dashboard/student.cor.tsx e2e/student-dashboard-data.spec.ts backend/index.js backend/tests/student-dashboard-data.test.mjs` | **PASS.** |
| `npx eslint frontend/src/lib/api.ts --rule '@typescript-eslint/no-explicit-any: off'` | **PASS** for the changed API client file with its existing `no-explicit-any` findings suppressed. |

The normal `no-explicit-any` rule reports 12 findings elsewhere in `frontend/src/lib/api.ts` (around lines 1533–1534 and 2206–2232), outside this change. Those existing findings were not changed.

### Browser and generated output

| Check | Result |
|---|---|
| `npx playwright test e2e/student-dashboard-data.spec.ts` | **PASS — 8/8.** Student dashboard, active/historical COR selection, Academic History, archive exclusion, provenance display, and print/PDF generation. |
| Final targeted run: `npx playwright test e2e/student-dashboard-data.spec.ts -g "student COR uses eligible enrollment periods for STD2026-0159"` | **PASS — 1/1** after the final frontend filtering refinement. |
| Playwright-generated Academic History PDF inspection with `pypdf` | **PASS.** 3 pages; extracted text retained “Completed mock record” and `[SYNTHETIC-DEMO:E2E]`; 2027–2028, 2028–2029, and the archived test subject were absent. |
| Playwright-generated COR PDF inspection with `pypdf` | **PASS.** 2 pages; student ID and active historical period were present; archived 2028–2029 was absent. |
| DOCX output | **NOT APPLICABLE.** No Academic History DOCX generator or endpoint was found; this page provides browser print/PDF output. |
| Live browser page and print-view walkthrough against a disposable copy of the active database | **PASS.** The active selector contained 2024–2025 and 2025–2026; history showed those years only; real student subjects, grades, instructors, sections, and remarks were visible. Print media showed Academic History while hiding COR and navigation. |
| PDF export from the live integrated-browser session | **BLOCKED / NOT TESTED.** The integrated browser reported `Page.printToPDF` unavailable; a standalone live-export attempt did not complete. This is not counted as a live PDF pass. Automated Playwright PDF generation and content inspection passed separately against its isolated test fixture. |

## Database safety

Application database selection was verified in `backend/db.js`: absent an explicit `PIAT_DB_PATH`, the active SQLite database resolves to `database/piat.db` (no legacy `backend/piat.db` selected). The backend and live-browser checks used disposable snapshots.

**Database path:** `C:\capstone2-main\database\piat.db`  
**SHA-256 before:** `81820327d8cd4ea568da68fe10dd3eefa4782cd60798a86e276cb47d4d9c97f5`  
**SHA-256 after:** `81820327d8cd4ea568da68fe10dd3eefa4782cd60798a86e276cb47d4d9c97f5`  
**Result:** **PASS — unchanged.** The database was already shown as modified in the worktree before this task; its checksum matched before and after.

## Classification and remaining decisions

| Area | Classification |
|---|---|
| Backend archived-period filtering for Academic History | **PASS** |
| Frontend, print view, and automated PDF archive filtering | **PASS** |
| Mock-data provenance retained in Academic History output | **PASS** |
| Active 2024–2025 and 2025–2026 selectors and historical/current COR regressions | **PASS** |
| Unauthorized and cross-student Academic History access | **PASS** |
| Source database unchanged | **PASS** |
| TypeScript and production build | **PASS** |
| Applicable lint checks | **PASS**, with the noted pre-existing `no-explicit-any` findings in `api.ts` |
| Live browser PDF export from the real-data snapshot | **BLOCKED / NOT TESTED** |
| DOCX Academic History output | **NOT APPLICABLE** — unsupported |
| Official transcript treatment of archived records | **BLOCKED — Registrar confirmation required** |

The archived records remain preserved. The Registrar/data owner must confirm whether any 2027–2028 or 2028–2029 rows are official and whether an institutional rule should ever authorize their inclusion in Academic History. Until that decision is recorded, these periods remain excluded from the student document.
