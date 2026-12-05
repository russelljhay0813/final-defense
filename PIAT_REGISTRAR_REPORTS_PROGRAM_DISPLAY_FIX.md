# PIAT Registrar Reports Program Display Fix

## Root Cause

The enrollment report's `byProgram` aggregation started with matching enrollment rows and grouped their joined program names. Programs without an enrollment in the selected year, semester, and status therefore had no grouped row, so the API omitted them and the Reports table/chart could not display them.

The frontend chart was already driven by the API's `byProgram` response. Its data transformation was not dropping programs; it simply never received programs with zero counts.

## Files Changed

- `backend/index.js`
- `backend/tests/registrar-enrollment-report.test.mjs`
- `frontend/src/routes/dashboard/registrar.reports.tsx`

## SQL and API Changes

- The program distribution aggregation now starts from `programs` and left-joins a distinct-student aggregation scoped by the selected report filters.
- All active programs are returned, including zero-count programs. A selected program filter returns only that active program; archived programs remain excluded.
- Existing academic year, semester, enrollment status, user status, and student status filters are preserved.
- The report's totals, year and semester breakdowns now also limit their enrollment dataset to active programs.
- `totalEnrolled` remains a distinct-student count; `subjectEnrollments` remains a distinct enrollment-record count.
- The API response shape and registrar/admin authorization are unchanged.

## Frontend Consistency

- The program table and chart share the same transformed `byProgram` dataset.
- The program chart is now a horizontal bar chart with labels and values, so zero-enrollment programs remain visible rather than disappearing as zero-sized pie slices.
- Program names and counts are rendered directly from the API; no names or counts are hardcoded.

## Before and After

- **Before:** Only programs with matching enrollment rows were returned, and the chart/table omitted programs with zero matching enrollments.
- **After:** Every active program in the selected scope appears once with its distinct-student count, including zero. A specific program filter narrows the result to that program.

## Test Results

Executed from `backend`:

```text
node --test tests/registrar-enrollment-report.test.mjs
```

Result: 8 tests passed, 0 failed. Coverage includes active programs with enrollments, an active zero-enrollment program, archived-program exclusion, academic-year/semester filters, specific-program filtering, no matching records, distinct students versus subject enrollments, and registrar authorization. The suite compares API program names against the active programs in its disposable database.

## Data Integrity

- Tests use a temporary copy of the database and clean it up after execution.
- No production program, enrollment, student, grade, or faculty-assignment records were inserted, deleted, or modified by this fix.
- No database reset or migration was performed.
