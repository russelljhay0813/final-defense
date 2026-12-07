# PIAT Analytics Final Regression Audit

## Summary

The shared Admin/Registrar analytics dashboard was validated against disposable SQLite test fixtures, direct SQL aggregates, and PostgreSQL/PGlite tests. The audit found and fixed a grade reconciliation defect: computed grade groups did not retain their subject-offering ID, so valid graded enrollments were also counted as ungraded. The focused analytics, Registrar Reports, and PostgreSQL suites pass after the fix.

The application is **not deployment-ready** based on this audit. The complete backend suite still has 10 unrelated failures, the frontend TypeScript check has three diagnostics in the faculty grades page, and full lint has not completed. The production frontend build succeeds.

No deployment was performed. Write tests used disposable fixtures; no real academic records were changed.

## Data Accuracy and Filters

- Enrollment analytics keep `COUNT(DISTINCT studentId)` separate from distinct enrollment-row counts. Current-term enrollment totals use enrolled records; historical period analytics retain their selected period.
- SQL comparisons cover student status counts, enrollment totals, application statuses, attendance statuses and rate, filtered program/year-level/section charts, historical academic periods, and active programs with zero enrollments.
- Academic year, semester, program, year level, section, and date-range filters were checked. Invalid period IDs return an error; an empty date range produces no attendance denominator and a `null` rate.
- The analytics API and charts consume the same filtered aggregation results. Current-term defaults and historical period selection are covered by analytics and report tests.
- Attendance de-duplicates attendance records and uses present + late + absent as its rate denominator; excused records are excluded. A zero denominator returns N/A (`null`).
- Synthetic finalized grades validate the existing PIAT weighting: a prelim grade of 79 and midterm grade of 80 produce 79.5 overall; no final grade is treated as zero. The configured passing threshold is 75. The test verifies 100% passing, 0% failing, and the 75–79 distribution bin.
- An enrollment with no valid computed grade is counted separately as ungraded. Incomplete-student counts remain N/A because the available schema does not distinguish an incomplete grade from a grade period that is not yet due.
- Direct SQL comparison caught the ungraded-count bug. Retaining `subjectOfferingId` in each computed grade group now reconciles the synthetic enrollment to its valid grade; the expected ungraded count is zero.

### Source-data limitations

The schema does not provide authoritative criteria for incomplete-grade or at-risk-student classification, so those metrics remain N/A. It also does not support a reliable archived-application category or frequent-absence threshold; archived status and frequent absences are reported unavailable rather than inferred. Faculty evaluation averages are only available where evaluation-response data exists. Processing-time averages require valid submitted and decision timestamps.

## Role Access

- Admin and Registrar direct requests to `/api/analytics` are accepted.
- Faculty and Student direct requests to `/api/analytics` are rejected with HTTP 403 by backend authorization.
- The Admin and Registrar routes select their respective allowed role, and the shared dashboard checks the authenticated role before loading or rendering analytics.
- These checks are covered by the analytics endpoint tests. No separate browser-driven route-protection test was run.

## Regression Findings

| Area | Result |
|---|---|
| Analytics tests | Passed: 3/3 |
| Registrar Reports tests | Passed: 10/10 |
| PostgreSQL tests | Passed: 8/8 |
| Full backend suite | 58/68 passed; 10 failures remain |
| Frontend TypeScript | Failed with 3 existing diagnostics in [faculty.grades.tsx](./frontend/src/routes/dashboard/faculty.grades.tsx) |
| Targeted analytics lint | Passed for analytics logic, tests, and dashboard |
| Production build | Passed |
| Full lint | Did not complete; see investigation below |

### Remaining backend failures

**Registrar applications (3 failures): pre-existing fixture mismatch.** The fixture copies the local database and adds 105 applications without removing five existing applications. Consequently, assertions expecting 105 observe 110. One sort assertion is also displaced by a pre-existing application timestamp later than the synthetic timestamps. The analytics change does not modify these application tests or their source data.

**SQLite-to-PostgreSQL migration tests (7 failures): pre-existing source-schema mismatch.** Migration preflight in [sqlite-to-postgres.mjs](./backend/migration/sqlite-to-postgres.mjs) expects 29 tables and 259 columns, but the current local fixture has 29 tables and 260 columns because `grades.maxPoints` is present. The first failures report `SOURCE_SCHEMA_UNEXPECTED`; later CLI, rollback, and timestamp failures cascade from the same preflight rejection. No migration tests or migration logic were changed for this audit.

### TypeScript, lint, and build

- The correct frontend project check (`npx tsc --noEmit -p frontend\\tsconfig.json`) reports three diagnostics in the existing [faculty grades page](./frontend/src/routes/dashboard/faculty.grades.tsx): nested score indexing conflicts with a flat record type; `GradeEntry` is unresolved; and a nested score map is passed where a flat record is expected. They are unrelated to analytics and were not changed.
- Targeted lint passed for [analytics.js](./backend/analytics.js), its [analytics regression test](./backend/tests/admin-student-analytics.test.mjs), and [AnalyticsDashboard.tsx](./frontend/src/components/AnalyticsDashboard.tsx). Including [api.ts](./frontend/src/lib/api.ts) reports existing `no-explicit-any` violations outside the analytics type change; those unrelated violations were not modified.
- Full `npm run lint` did not complete in prior audit attempts (including an extended run). The [ESLint configuration](./eslint.config.js) ignores only `dist`, `.output`, and `.vinxi`, while the workspace contains large hidden/state folders such as `.venv`, `.git`, `.expo`, `.idea`, and `.tanstack`. This is a lint traversal/configuration performance issue, not an analytics lint failure.
- `npm run build` completed successfully for both client and server bundles.

## Endpoint and Aggregation Notes

`GET /api/analytics` returns the shared filtered dashboard aggregates. Its SQL uses parameterized values, distinct IDs for student/record counts, grouped data for program/year-level/section/period charts, and de-duplicated attendance rows. Grades are restricted to submitted/finalized valid values and use the PIAT component and period weights; absent periods are omitted rather than assigned zero. Authorization is enforced by the backend route.

## Files

Audit correction and regression coverage:

- [backend/analytics.js](./backend/analytics.js) — retained the subject-offering key in grade groups so valid grades reconcile with enrollments.
- [backend/tests/admin-student-analytics.test.mjs](./backend/tests/admin-student-analytics.test.mjs) — direct SQL assertions for ungraded enrollments and synthetic PIAT grade distribution.
- `PIAT_ANALYTICS_FINAL_REGRESSION_AUDIT_REPORT.md` — this audit report.

The shared dashboard implementation and related API/route files are [AnalyticsDashboard.tsx](./frontend/src/components/AnalyticsDashboard.tsx), [api.ts](./frontend/src/lib/api.ts), [admin.analytics.tsx](./frontend/src/routes/dashboard/admin.analytics.tsx), and [registrar.analytics.tsx](./frontend/src/routes/dashboard/registrar.analytics.tsx).

## Deployment Readiness

**Not ready for deployment approval.** Analytics accuracy checks, role/API checks, related reports, PostgreSQL tests, and production build pass, but the full backend suite remains red, TypeScript validation fails on unrelated faculty-page diagnostics, and full lint remains unverified due to workspace traversal. Resolve or formally accept those existing issues and rerun full validation before release.
