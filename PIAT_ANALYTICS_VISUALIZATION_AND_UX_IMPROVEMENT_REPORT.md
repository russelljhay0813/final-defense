# PIAT Analytics Visualization and UX Improvement Report

## Summary

The shared Admin/Registrar analytics dashboard now presents the available analytics in focused tabs, improves readability for high-cardinality charts, and clarifies the populations behind academic and attendance metrics. Existing backend authorization, selected-period aggregation, and PIAT grade calculations were preserved. A shared dashboard flex-width issue discovered during mobile visual QA was corrected.

All values shown in the screenshots below come from a disposable browser-only synthetic fixture. They are visual QA evidence, not institutional analytics or database records.

## Issues and Root Causes

- Section and other categorical charts could become crowded and difficult to scan.
- Long labels competed with chart plotting space.
- Single-point time series could be mistaken for meaningful trends.
- Class average and passing rate did not make their eligible grade denominator sufficiently clear when most enrollments had no valid grade.
- Attendance cards did not prominently pair the rate with its denominator and exclusion rule.
- Faculty unit totals could be misread as an institutional workload limit.
- Unsupported metrics and filtered-empty application results needed clearer unavailable/empty states.
- At a 390px viewport, the shared dashboard flex child retained its min-content width and expanded the document to 721px. This originated in the portal shell's default flex minimum width, not in the chart itself.

## Changes Implemented

### Charts and time series

- Categorical bar charts show the Top 10 by default and offer Top 10/Bottom 10 ranking where the comparison is meaningful.
- Charts state how many categories are omitted and retain access to every category in an expandable detail table; API data and KPI aggregations are not truncated.
- Horizontal bars are used for category-heavy charts, with full category labels retained in chart tooltips/details.
- Donut charts use distinguishable colors and legends.
- Time-series observations are ordered chronologically. A single observation is shown with an explicit note that it is insufficient to imply a trend; missing dates are not fabricated.

### Academic performance and attendance

- Academic averages, distributions, and passing/failing rates use the same valid, finalized student/offering grade population. The existing PIAT grading weights and passing threshold are preserved.
- Missing grade periods are not converted to zero. Enrollments without valid finalized grades are counted separately from graded records.
- Passing rate is labeled **Passing Rate Among Graded Records** and includes its graded-record denominator. Passing/failing record counts are kept separate from student counts.
- Attendance remains `(Present + Late) / (Present + Late + Absent) × 100`; excused records are excluded. The denominator and exclusion definition are shown, and a zero denominator remains unavailable rather than becoming 0%.

### Faculty, applications, and unavailable data

- Faculty workload distinguishes distinct assigned offerings from subject teaching units, includes active assignments for the selected period, and flags unusually high values for investigation without imposing an assumed maximum.
- Aggregated workload remains in Analytics; detailed faculty-load information remains accessible through the existing Faculty Load Report.
- Unsupported metrics are omitted or described as not yet available. Applications with no records in the selected filters receive an explicit empty state rather than empty axes or legends.

### Navigation, filters, and responsive layout

- Added Overview, Students, Enrollment, Academics, Attendance, Faculty, and Applications tabs. Only the active section's detail charts render.
- Shared academic-year, semester, program, year-level, section, and date filters remain in the dashboard parent state when changing tabs. Clear Filters restores the configured current-period defaults.
- Filters are sticky on desktop and collapsible on narrow screens. Tabs support arrow-key navigation and are horizontally scrollable on narrow screens.
- Added `min-w-0` at the shared dashboard flex boundary so the page can shrink to the viewport without horizontal document overflow.

## Visual QA Screenshots

The synthetic fixture intentionally contains 14 section categories so the Top 10/omitted-category treatment is visible.

### Desktop — 1366 × 768 viewport

![Synthetic dashboard screenshot at desktop size](./PIAT_ANALYTICS_DESKTOP.png)

### Mobile — 390 × 844 viewport

![Synthetic dashboard screenshot at mobile size](./PIAT_ANALYTICS_MOBILE.png)

The screenshot files are full-page captures. In browser checks, the desktop document width remained 1366px and the mobile document width remained 390px. The tab strip itself scrolls horizontally on mobile by design.

## Validation Results

| Validation | Result |
|---|---|
| Analytics and PostgreSQL test files, latest combined run | **8/8 passed** (3 analytics, 5 PostgreSQL; 12.19s) |
| Full backend suite from the preceding regression validation | **70/70 passed**; not rerun after the subsequent CSS-only portal-shell adjustment |
| Frontend TypeScript (`npx tsc --noEmit -p frontend\\tsconfig.json`) | Passed |
| Targeted ESLint on AnalyticsDashboard, dashboard layout, analytics backend, and analytics tests | Passed |
| Production build (`npm run build`) | Passed; client and server bundles completed |
| Visual QA at 1366px | Passed; desktop filters shown and document width matched viewport |
| Visual QA at 390px | Passed; collapsible filters and single-column charts shown; document width matched viewport |
| Top 10 / Bottom 10 control | Passed in synthetic browser fixture; default Top 10 and omitted count are visible in screenshots |

The synthetic browser run exercised chart ranking and responsive layout. A separate scripted attempt to automate filter persistence across tab clicks timed out in the browser harness, so that specific interaction is not claimed as browser-verified here. The shared filter state implementation itself remains in the dashboard parent component; backend period/filter behavior was covered by the preceding analytics regression tests.

## Remaining Data Limitations

- Incomplete-grade, at-risk-student, and frequent-absence classifications lack authoritative rules in the available schema.
- Faculty evaluation averages require evaluation-response data.
- Application archive counts and processing-time averages are only reliable when the corresponding statuses and timestamps are present.
- Trend displays need multiple source observations before they can communicate a trend.

Unavailable source data is not replaced with fabricated values.

## Files and Data Protection

Modified:

- `backend/analytics.js`
- `backend/tests/admin-student-analytics.test.mjs`
- `frontend/src/components/AnalyticsDashboard.tsx`
- `frontend/src/lib/api.ts`
- `frontend/src/routes/dashboard.tsx`

Deliverables:

- `PIAT_ANALYTICS_DESKTOP.png`
- `PIAT_ANALYTICS_MOBILE.png`
- `PIAT_ANALYTICS_VISUALIZATION_AND_UX_IMPROVEMENT_REPORT.md`

The browser fixture was synthetic and existed only for visual QA. Automated write tests used disposable data as previously validated. No genuine student, faculty, enrollment, grade, attendance, or application records were modified. No deployment was performed.
