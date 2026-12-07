# PIAT Comprehensive Analytics Enhancement Report

## Summary

The admin analytics page now presents seven data-backed sections, and a matching registrar analytics page is available. The dashboards use a new parameterized aggregation endpoint and the existing SQLite/PostgreSQL adapter. The prior admin dashboard endpoint remains unchanged for existing callers.

## Analytics Sections

1. **Institutional overview** — registered, active, pending, inactive, and other-status students; active faculty; distinct enrolled students; subject-enrollment records; active offerings.
2. **Student analytics** — enrollment distribution by program, year level, and section; student status distribution; new versus returning students when one academic term is selected.
3. **Enrollment analytics** — distinct students kept separate from subject-enrollment records; program/year/section and academic-period groupings; historical academic-year trend; new/returning split; offering capacity, full offerings, available seats, and unknown capacity.
4. **Academic performance** — class and program averages, grade bands, passing/failing rates, term averages, incomplete enrollment-grade pairs, and top-performing students.
5. **Attendance analytics** — recorded present, late, absent, and excused counts; attendance rate and its denominator; program/year/subject counts; weekly and monthly recorded-attendance trends.
6. **Faculty analytics** — active faculty, department distribution, assigned offering totals, units and offering workload per faculty, average workload, unassigned offerings, and evaluation rating average when available.
7. **Registration and applications** — total and mutually exclusive status counts, monthly submissions and decisions/approvals, and processing time when timestamp pairs are valid.

Responsive charts use Recharts with empty states. Sections can be collapsed, and the same filter area is available to admin and registrar.

## Backend and Data Sources

- `GET /api/analytics` is protected by `requireJwtRole("admin", "registrar")`. Existing `/api/dashboard/analytics` remains admin-only and backward-compatible.
- Data sources: `students`, `users`, `studentRegistrationApplications`, `programs`, `sections`, `academicYears`, `semesters`, `subjectOfferings`, `enrollments`, `subjects`, `grades`, `attendance`, `faculty`, `faculty_evaluations`, `evaluation_responses`, and `evaluation_answers`.
- Query values are bound through the database adapter's parameter placeholders. Filter SQL is assembled only from fixed column predicates; user values are never interpolated into SQL.
- Database reads are batched with a six-query concurrency limit, avoiding N+1 access and supporting both the SQLite and PostgreSQL adapters.
- Enrollment KPIs count distinct student IDs separately from distinct enrollment-row IDs. Current enrollment totals use `enrolled` records; historical enrollment trends include completed enrollment records. Capacity calculations count each enrolled student once per offering.
- Grades are limited to records in submitted/finalized status with numeric values in the 0–100 range and a valid enrollment/offering relationship. Calculations follow the existing PIAT performance formula: activity/quiz/exam weights of 30/30/40 per period and prelim/midterm/final weights of 30/30/40 overall, with missing components omitted rather than scored as zero. The existing PIAT passing threshold is 75.
- Incomplete grades count selected-period enrolled/completed student-offering pairs that do not yield a grade from the valid records above.
- Attendance rows must match an enrolled or completed student-offering relationship. Rate denominator is present + late + absent; excused entries are counted but excluded. This is a rate over recorded attendance statuses, not over scheduled class meetings.
- Faculty workload aggregates active offerings after filtering and sums each offering's subject units once. Assignments to inactive faculty accounts are excluded from assigned load and treated as unassigned. Evaluation averages use recorded 1–5 answer ratings for active/closed evaluation periods.
- Applications use each row in `studentRegistrationApplications`, joined to the current student status. Processing time averages only nonnegative differences between submission and review timestamps.

## Filter Behavior

- Filters: academic year, semester, program, year level, section, and optional date range.
- An unfiltered request defaults to the academic year and semester in the existing settings when resolvable. Historical periods and all-period selections are supported.
- A selected semester is validated against its academic year. Invalid IDs, invalid dates, reversed date ranges, and inconsistent program/section filters return HTTP 400.
- Academic filters scope enrollment, grades, attendance, offerings, faculty workload, evaluation averages, and applications where their schema provides those relationships. Date range scopes attendance dates and application submissions.
- Clear Filters removes all overrides and returns to the configured current academic period. The selected reporting period is shown above the dashboard.

## Role-Based Authorization

- Admin and registrar are the only roles allowed by the analytics API.
- Backend tests cover authorized admin and registrar requests, plus forbidden student and faculty requests. The existing student and faculty portals continue using their existing self/assigned-offering endpoints; they do not receive institutional analytics.

## Empty States and Known Data Gaps

- Charts show an explicit no-records state. Averages and rates with no qualifying data show `N/A`; the backend returns `null`, not zero. KPI counts of zero reflect actual empty query results.
- The application table has one row per student and no explicit archived field. Archived counts therefore display `N/A`; the status distribution includes the actual profile status and an “Other” bucket.
- There is no stored, institution-configured at-risk academic criterion or frequent-absence threshold. These indicators display as unavailable rather than applying an invented cutoff.
- There is no scheduled-class/meeting table. Attendance rate is therefore based only on valid attendance records, not on all expected meetings; missing attendance submissions cannot be interpreted as absences.
- The application table's student primary key means it does not preserve multiple historical submissions per student. Monthly application trends reflect records currently retained in that table, not a complete application audit history.
- Student program/year/section distributions are based on enrollment in the selected academic context. They are not a historical census of all profiles without enrollment records.
- Faculty evaluation averages are unavailable until evaluations and rated answers exist. Processing-time averages are unavailable when valid submission/review timestamp pairs do not exist.

## Validation Results

- Analytics HTTP integration test: **3 passed**, including administrator/registrar authorization, filter combinations, invalid filters, empty date ranges, and status totals.
- PostgreSQL integration suite: **8 passed**, including the analytics endpoint against a disposable PGlite database with no enrollment, grade, attendance, or application records.
- Production frontend build: **passed**.
- Targeted TypeScript check of the analytics component, API types, and sidebar: **passed**.
- Full TypeScript check: **not clean** due to three existing diagnostics in `frontend/src/routes/dashboard/faculty.grades.tsx` (lines 95, 159, and 715); that unrelated file was already modified in the worktree.
- Full backend suite: **57 passed, 10 failed**. Failures were in the pre-existing registrar-application pagination/sort/CSV expectations and SQLite-to-PostgreSQL migration source-schema/CLI cases, not the analytics tests. The relevant analytics integration tests pass.
- Targeted lint for the new analytics component, routes, aggregation module, and analytics tests: **passed**. A broader lint attempt did not finish after more than eight minutes and was stopped. Targeted linting that also included already-modified `backend/index.js` and `frontend/src/lib/api.ts` reported existing formatting issues in unrelated portions of `backend/index.js` and `no-explicit-any` findings elsewhere in `frontend/src/lib/api.ts`; no findings were reported in the new analytics code.

## Files Changed for This Enhancement

- `backend/analytics.js` — aggregation, filtering, grade calculations, query concurrency limit.
- `backend/index.js` — protected analytics route.
- `backend/tests/admin-student-analytics.test.mjs` — SQLite analytics filters, counts, and role coverage.
- `backend/tests/postgres-integration.test.mjs` — PostgreSQL analytics and empty-state coverage.
- `frontend/src/components/AnalyticsDashboard.tsx` — shared charts, KPIs, filters, and empty states.
- `frontend/src/routes/dashboard/admin.analytics.tsx` — admin analytics page.
- `frontend/src/routes/dashboard/registrar.analytics.tsx` — registrar analytics page.
- `frontend/src/components/AppSidebar.tsx` — registrar analytics navigation.
- `frontend/src/lib/api.ts` — analytics response/filter types and API client.
- `frontend/src/routeTree.gen.ts` — generated registrar analytics route registration.
