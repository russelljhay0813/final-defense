# PIAT STEP 5 - Security, Data Integrity, and Final Regression Report

## 1. Initial Security Audit Findings

**PASS** - The backend uses signed JWT authentication and database-backed role/status validation in `requireRole`.

**PASS** - SQL queries use parameter binding in the audited API routes; no confirmed SQL-injection sink was found.

**PASS** - Student and faculty ownership checks exist for academic records, gradebooks, attendance, requests, and exports.

**PASS** - JWT and database secrets remain server-side environment configuration. `JWT_SECRET` is required at startup with a minimum length of 32 characters.

**FIXED** - `/api/email-exists` publicly disclosed whether an email was associated with a student account. The route and public frontend helper were removed to prevent account enumeration.

**FIXED** - The re-enrollment checkbox in the registrar page contained the `disabled` attribute twice, causing a TypeScript/JSX syntax error. The duplicate attribute was removed.

## 2. Authentication and Authorization Results

| Area | Result | Evidence |
|---|---|---|
| Missing JWT | PASS | Protected routes returned 401. |
| Invalid or expired JWT | PASS | Protected routes returned 401. |
| Inactive accounts | PASS | Middleware rejected inactive users and students. |
| Role escalation | PASS | Registrar and faculty tokens could not create admin accounts or access admin-only operations. |
| Admin operations | PASS | Existing admin-only route tests passed. |
| Registrar operations | PASS | Existing registrar application, enrollment-report, and application tests passed. |
| Faculty operations | PASS | Assigned-offering and faculty ownership tests passed. |
| Student operations | PASS | Student self-access tests passed. |

## 3. IDOR Testing Results

**PASS** - Student grade, attendance, enrollment, profile, COR, and request ownership are enforced in backend routes.

**PASS** - Cross-faculty grade and attendance access is denied.

**PASS** - Cross-faculty gradebook export access returns 403.

**PASS** - Cross-student grade and enrollment access returns no unrelated rows or is denied.

**PASS** - Student request detail access is denied for another student's request.

**PASS** - Re-enrollment processing is restricted to registrar/admin routes.

The disposable security suite added an explicit check that the removed email-existence endpoint does not expose account enumeration.

## 4. Student Ownership Verification

**PASS** - `/api/students/:studentId`, `/api/cor/:studentId`, grades, attendance, enrollment, and request routes use student identity or role checks.

**PASS** - A student cannot change protected academic/profile fields through the profile update route.

**PASS** - Student profile update validates allowed fields, types, lengths, dates, email format, phone format, ZIP format, and duplicate email.

## 5. Faculty Ownership Verification

**PASS** - Faculty subject and roster retrieval is restricted to assigned offerings.

**PASS** - Faculty grade creation/update/deletion is restricted to owned offerings.

**PASS** - Faculty attendance submission is restricted to owned and active enrollments.

**PASS** - Faculty gradebook export is restricted to owned offerings.

**PASS** - Historical faculty term filters continue to scope offerings and records.

## 6. Academic Data Integrity Results

**PASS** - Enrollment duplicate prevention and status transitions passed existing suites.

**PASS** - Grade calculations, missing-grade handling, invalid percentages, and finalized-grade protection passed security and export suites.

**PASS** - Attendance duplicate synchronization, completed-enrollment restrictions, and cross-faculty denial passed.

**PASS** - Re-enrollment eligibility and bulk processing duplicate protection passed.

**PASS** - Registrar report distinct-count and term-filter tests passed.

**PASS** - Gradebook export ownership tests passed.

**PASS** - PostgreSQL/PGlite data adapter and transaction tests passed.

**NOT TESTED** - A complete live, cross-module demonstration workflow was not executed against a hosted or original academic database.

## 7. Cross-Module Workflow Results

| Workflow | Result | Evidence |
|---|---|---|
| Student registration | PASS | Registration validation and isolated account creation tests passed. |
| Curriculum and enrollment | PASS | Enrollment, curriculum, conflict, and duplicate tests passed. |
| Re-enrollment | PASS | Re-enrollment and bulk application suites passed. |
| Faculty grading | PASS | Grade, finalization, ownership, and export suites passed. |
| Attendance | PASS | Attendance, synchronization, roster, and ownership suites passed. |
| Student requests | PASS | Student request and registrar application suites passed. |
| Historical academic terms | NOT TESTED | No dedicated full live-term browser workflow was executed. |

## 8. Security Vulnerabilities Discovered

| Finding | Severity | Result |
|---|---|---|
| Public email-account enumeration | Medium | FIXED by removing the public endpoint and frontend helper. |
| Duplicate JSX attribute | Low | FIXED. |
| Public catalog routes expose academic catalog data | Low | Not classified as a vulnerability; catalog data is non-personal. |

## 9. Security Fixes Implemented

- Removed `GET /api/email-exists`.
- Removed `emailExists` from the registration store and removed its call from the registration page.
- Added an assertion that direct requests to the removed email-existence endpoint receive 404.
- Removed the duplicate `disabled` attribute from the registrar re-enrollment checkbox.

## 10. Files Modified

- `backend/index.js`
- `backend/tests/security-regression.test.mjs`
- `frontend/src/lib/registrations-store.ts`
- `frontend/src/routes/register.tsx`
- `frontend/src/routes/dashboard/registrar.reenrollment.tsx`

No database schema or migration files were changed for Step 5.

## 11. Database Changes

**PASS** - No database schema, production records, or original academic records were changed.

## 12. Complete Backend Test Results

Command:

```powershell
Set-Location C:\capstone2-main\backend
$env:DATABASE_URL=""
npm test
```

**PASS** - 73 tests passed, 0 failed, 0 skipped.

Focused security command:

```powershell
Set-Location C:\capstone2-main\backend
node --test tests/security-regression.test.mjs
```

**PASS** - 3 tests passed, 0 failed.

## 13. PostgreSQL/PGlite Results

Command:

```powershell
Set-Location C:\capstone2-main\backend
npm run test:postgres
```

**PASS** - 8 PostgreSQL/PGlite tests passed, 0 failed.

The PostgreSQL suites use PGlite or local isolated PostgreSQL test setup and did not contact hosted databases.

## 14. Migration Test Results

**PASS** - Migration tests are included in the complete backend suite. They passed as part of the 73-test result.

## 15. TypeScript Results

Command:

```powershell
Set-Location C:\capstone2-main\frontend
npx tsc --noEmit
```

**PASS** - Frontend TypeScript check completed with no errors after fixing the duplicate JSX attribute.

## 16. Lint Results

Commands:

```powershell
Set-Location C:\capstone2-main
npm run lint
```

Full-project lint was **FAIL** with existing Prettier and rule violations across many repository files.

```powershell
npx eslint backend/index.js backend/tests/security-regression.test.mjs frontend/src/routes/register.tsx frontend/src/routes/dashboard/registrar.reenrollment.tsx frontend/src/lib/registrations-store.ts
```

Modified-file lint was **FAIL** with 44 reported issues, mainly existing formatting violations in touched frontend files plus the new security test formatting initially reported and subsequently corrected. The remaining result should be treated as a cleanup limitation rather than a confirmed runtime defect.

## 17. Frontend Build Results

Command:

```powershell
Set-Location C:\capstone2-main
npm run build
```

**PASS** - Vite build completed successfully.

## 18. Playwright E2E Results

Command:

```powershell
Set-Location C:\capstone2-main
npm run test:e2e
```

**FAIL** - 3 failed, 1 passed, 1 skipped.

- Analytics tests could not reach `/api/analytics` because the backend was not running on the Vite proxy target, producing `ECONNREFUSED` and `Bad Gateway`.
- The registrar non-admin navigation test expected no Analytics link, but the registrar role currently has a registrar Analytics link and route. This is not evidence of an admin dashboard authorization bypass because the direct test route has its own administrator guard.
- The live admin student-data test was skipped by test configuration.

The E2E run did not provide evidence of full demonstration readiness.

## 19. Demonstration Readiness Findings

**PASS** - Backend role authorization and ownership tests pass.

**PASS** - Frontend TypeScript and production build pass.

**BLOCKED** - Full browser demonstration was blocked by the unavailable backend during E2E execution.

**BLOCKED** - Automatic end-to-end verification of all four roles was not completed in this run.

**NOT TESTED** - Historical-term browser workflow was not tested end to end.

**NOT TESTED** - Live PDF and Excel browser download workflows were not exercised in this run, although backend export ownership tests passed.

## 20. Known Issues and Limitations

- Full-project lint has unresolved existing formatting and lint violations.
- Playwright E2E requires an explicitly running backend and isolated test environment.
- The E2E suite contains an analytics navigation expectation that conflicts with the current registrar Analytics route.
- This report does not claim hosted, production, or original-database readiness.

## 21. Database Safety Confirmation

**PASS** - No hosted database or deployed environment was contacted.

**PASS** - Backend and security suites used temporary SQLite or isolated PGlite/PostgreSQL test databases.

**PASS** - Disposable security database cleanup was confirmed.

**PASS** - The original local academic database was not used as a write target.

**PASS** - No real grade, attendance, enrollment, or faculty assignment was modified.
