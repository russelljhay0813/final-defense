# PIAT Mobile Attendance — Final RBAC and Enrollment Regression Test Report

## Result

Both outstanding regression coverage gaps are now covered by automated backend integration tests. Completed enrollments are excluded from the roster and cannot create attendance. Faculty roster access is restricted to the assigned faculty member, with cross-faculty requests returning HTTP 403 without disclosing student details or changing database contents.

No application behavior or backend route code was changed for this task.

## Test database and safety

- Database: `C:\Users\Lenovo\AppData\Local\Temp\piat-security-regression-E8rx2g\security-test.db`
- Identification: newly created temporary SQLite database under a unique operating-system temp directory.
- The backend test process received this path explicitly through `PIAT_DB_PATH`; it did not use the repository default `database\piat.db`.
- Requests targeted only the test backend bound to `127.0.0.1` on a dynamically assigned port. No hosted service was contacted.
- The existing backend test setup initializes its academic catalog in the disposable database. Test-specific accounts, sections, offerings, and enrollments were created only in that fixture.
- Teardown closed database handles, removed the temp directory, and asserted that the directory no longer exists. Test output confirmed cleanup.

## Synthetic fixture structure

### Completed-enrollment scenario

- One active faculty account and one offering assigned to that faculty.
- One active synthetic student and one synthetic student initially enrolled in the same offering.
- A valid section was connected to the fixture's program, curriculum year level, academic year, and semester.
- The completed student's enrollment status was changed to `completed` inside the disposable fixture only.

### Faculty roster authorization scenario

- Faculty A and Faculty B, each with a separate assigned offering and valid section.
- One synthetic enrolled student per offering.
- Students, faculty, offerings, and enrollment relationships were created through the test account/enrollment APIs or directly in the disposable fixture where necessary to construct the offering relationship.

## Scenarios and results

| Scenario | Actual result |
|---|---|
| Active enrollment appears on its faculty roster | `GET /api/faculty/subjects/:subjectId/students` returned **200** and only the active student's synthetic ID. |
| Completed enrollment is excluded from active roster | Roster returned **200**; the completed student was absent. |
| Attendance for the active student | `POST /api/attendance` returned **201**. Exactly **1** attendance row existed for that student/offering/date. |
| Attendance for the completed student | `POST /api/attendance` returned **403** with the expected not-enrolled error. Exactly **0** attendance rows existed for that student/offering/date. |
| Faculty A retrieves their offering and roster | Both requests returned **200**; the assigned offering and its student were present. |
| Faculty B retrieves their offering and roster | Both requests returned **200**; the assigned offering and its student were present. |
| Faculty A requests Faculty B's roster | Returned **403**. Response did not contain either student's ID or name. |
| Faculty B requests Faculty A's roster | Returned **403**. Response did not contain either student's ID or name. |
| Database integrity across unauthorized roster requests | Full table-content snapshots taken immediately before and after the unauthorized requests were identical. |

## Commands and actual validation results

- `Set-Location C:\capstone2-main\backend; node --test tests/security-regression.test.mjs` — **passed**: 3 tests, 0 failures. This includes the existing attendance/security integration scenario and both new scenarios.
- `npm exec -- eslint backend/tests/security-regression.test.mjs` — **passed**.
- `node --check backend/index.js` — **passed**.
- `node --check backend/tests/security-regression.test.mjs` — **passed**.
- `git diff --check -- backend/tests/security-regression.test.mjs` — **passed**.
- `npm exec -- eslint backend/index.js` — **one existing formatting error** at `backend/index.js:819` (`prettier/prettier`, expected line break). The backend route file was not changed to avoid unrelated formatting edits.
- Backend type check — **not configured**: the backend is JavaScript and has no backend `tsconfig` or `lint/typecheck` script in `backend/package.json`.

The integration runner reported:

```text
✔ sensitive role and resource boundaries reject unauthorized access without mutation
✔ completed enrollments are excluded from roster and attendance submission
✔ faculty roster access is limited to their assigned offerings
tests 3
pass 3
fail 0
Disposable test database cleanup: confirmed
```

## Database integrity and cleanup

- Successful attendance submission created one row for the active student.
- Rejected completed-enrollment submission created zero rows.
- Unauthorized roster requests did not change any rows in any table.
- The temporary test database directory was removed successfully after tests.
- No persistent academic records or default/hosted databases were opened or modified.

## Remaining limitations

- The backend has no separate TypeScript type-check configuration; JavaScript syntax validation was used.
- The backend route lint command reports the unrelated existing formatting issue at line 819 noted above. The new regression test itself passes lint.
- These are local integration tests against synthetic identities and a disposable SQLite database; they do not establish the state of any real academic records.
