# Joyce Cruz Synthetic Student Assignment and Name Update Report

## Result

All eight active subject offerings assigned to Joyce Cruz (`2026-0803`) now have five active synthetic students. The five students share the same verified academic context, so their enrollment across these offerings is legitimate:

- Program: Diploma in Hospitality Services and Technology
- Year: 1st Year
- Section: `SEC-60C3D6-1-01-26`
- Academic year: 2025–2026
- Semester: First Semester

Each offering already had one completed enrollment and no active enrollments. The completed enrollments were preserved. No existing student was re-enrolled, and no offering, section, faculty assignment, attendance, grade, or academic record was changed.

## Database safety

- Target: `C:\capstone2-main\database\piat.db`
- Verified pre-change backup: [piat-joyce-cruz-pre-assignment-20261206-013839.sqlite](./database/backups/piat-joyce-cruz-pre-assignment-20261206-013839.sqlite)
- Name-update pre-change backup: [piat-joyce-cruz-pre-name-change-20261206-020939.sqlite](./database/backups/piat-joyce-cruz-pre-name-change-20261206-020939.sqlite)
- Both timestamped backups passed SQLite integrity checks; the name-update backup's baseline counts matched the target before the rename.
- The fixture was originally applied in one SQLite transaction. The later name-only update was also applied transactionally after matching the five manifest IDs to their linked account/profile records and verifying the new backup.
- The registration and attendance API tests ran on a disposable copy. The actual target was verified afterward through a local read-only API process with `PIAT_DB_PATH` explicitly set to the target, `DATABASE_URL` empty, and the server bound to `127.0.0.1`.
- No hosted database or production service was accessed.

## Faculty and eligibility findings

Joyce Cruz was verified as active with employee ID `2026-0803`. Her eight active offerings all belong to the same section, program, year level, academic year, and semester.

Before enrollment:

- Eligible active students in that section: **0**
- Existing completed enrollment per Joyce offering: **1**
- Curriculum subjects for the matching academic context: **8**
- Matching subject offerings already present: **8**
- Missing offerings that automatic enrollment could create: **0**

The completed students were not changed or used for new active enrollments. The same five new students are academically eligible for all eight subjects because their approved registration context matches the section and curriculum.

## Name update scope

The CSV and target database identify **five distinct synthetic accounts**, not 40. Those five students account for the 40 active enrollment links (five students in each of eight offerings). On clarification, the authorized scope was to rename these five existing accounts. No accounts or enrollment records were added or removed.

Exactly five linked user accounts and five student profiles were renamed. Each new name is unique. The multiword given name is stored in `firstName` so the existing roster API's `firstName` + `lastName` display includes the complete name. User and profile name fields match; IDs and all non-name fields were preserved.

## Synthetic students

The IDs use the existing PIAT format `STD{year}-{four digits}`. Their registration review note identifies the data as synthetic test data. There is no dedicated mock-data flag in the student schema, so the complete student-ID manifest is also provided in [JOYCE_CRUZ_GENERATED_TEST_STUDENTS.csv](./JOYCE_CRUZ_GENERATED_TEST_STUDENTS.csv).

| Student ID | Synthetic name |
|---|---|
| `STD2026-1760` | Matteo Luis Villareal |
| `STD2026-9442` | Isabel Grace Manalo |
| `STD2026-0447` | Rafael Andres Soriano |
| `STD2026-6356` | Bianca Elise Marquez |
| `STD2026-1718` | Lorenzo Paolo Santiago |

The updated names are also in [JOYCE_CRUZ_GENERATED_TEST_STUDENTS.csv](./JOYCE_CRUZ_GENERATED_TEST_STUDENTS.csv). Student IDs, account IDs, usernames, email addresses, passwords, synthetic markers, and all other manifest fields were preserved. No passwords or contact details are included in the manifest or this report.

## Joyce offerings and final roster counts

Every listed offering had zero active enrollments before the change, retained its one completed enrollment, and now has five active synthetic enrollments (six total enrollment rows).

| Subject | Offering ID | Eligible existing students | Generated students | Final active | Completed preserved | Total |
|---|---|---:|---:|---:|---:|---:|
| COM 101 — Purposive Communication | `d8fb6c07-02f9-4a5c-9946-be0711beae88` | 0 | 5 | 5 | 1 | 6 |
| CS 101 — Computer Fundamentals | `50fd1280-b9a3-463e-8a2e-339f6195a69f` | 0 | 5 | 5 | 1 | 6 |
| HOS 101 — Introduction to Hospitality Industry | `162fdf89-d290-4a10-b5c1-99302fd7371b` | 0 | 5 | 5 | 1 | 6 |
| HOS 102 — Fundamentals of Food Service Operations | `5a23ef48-35b8-4d09-aee0-f51b62cda678` | 0 | 5 | 5 | 1 | 6 |
| HOS 103 — Basic Housekeeping Procedures | `20292061-8810-460c-ae6a-cfcd7f0f66e1` | 0 | 5 | 5 | 1 | 6 |
| MATH 101 — Mathematics in the Modern World | `9045dbd8-c76a-49cd-9d3c-5551129b3ec0` | 0 | 5 | 5 | 1 | 6 |
| NSTP 101 — National Service Training Program 1 | `70b47e0c-9fb4-4b76-9bf5-46735b15667d` | 0 | 5 | 5 | 1 | 6 |
| PE 101 — Physical Fitness 1 | `03b8dd6c-f0fe-4108-bbd8-96f7d6a15546` | 0 | 5 | 5 | 1 | 6 |

## API verification

Student creation, login, registration submission, and approval were exercised through the existing API routes against the disposable SQLite copy. Only the resulting verified user, student, registration application, and enrollment rows were transferred to the target. The target itself was not opened by a writable API process.

The disposable-copy API run passed **37 requests**:

- Five account creations: HTTP `201`
- Five student logins: HTTP `200`
- Five registration submissions: HTTP `200`
- Five registration approvals: HTTP `200`
- Joyce's offerings and refreshed offering counts: HTTP `200`
- Roster retrieval for each of the eight offerings and a refresh: HTTP `200`; each roster contained all five generated students
- Another active faculty member's request for Joyce's roster: HTTP `403`, with no student data returned
- Attendance for an enrolled synthetic student: HTTP `201`; retrieval: HTTP `200`
- Repeating the same attendance submission: HTTP `200`, resolving to the same attendance record; exactly one matching row remained
- Attendance submission for a completed enrollment: HTTP `403`
- Duplicate enrollment request: HTTP `201` with an empty result; no enrollment was added

A separate rejection check confirmed the completed-enrollment attendance request left the disposable database unchanged: HTTP `403`, matching attendance rows `0` before and after, and total attendance rows `2041` before and after.

After transfer, a read-only API process against the actual target returned all eight offerings with an active count of five. Each of the eight target rosters returned all five synthetic students (HTTP `200`). A different faculty member was denied access (HTTP `403`). The read-only API checks left the target row counts unchanged.

The disposable API database contained one attendance record created for the successful attendance test. That test record was not transferred to the target.

### Post-rename roster verification

After updating the names, the existing target was checked through the faculty offerings and roster API routes in read-only mode. The offerings endpoint returned HTTP `200`; all eight roster endpoints returned HTTP `200` and displayed the updated full names matching the manifest. An unrelated active faculty account received HTTP `403`. Row counts remained unchanged during these checks.

## Name-update verification

- Accounts renamed: **5**
- Student profiles updated: **5**
- Unique synthetic full names: **5**
- Account/profile first and last name fields: matched for all five
- Usernames, email addresses, password hashes, student IDs, account IDs, mock markers, and registration data: unchanged
- Enrollment records/statuses, faculty assignments, attendance, grades, and academic history: unchanged
- New accounts created: **0**

## Database integrity and preservation

The first table records the original fixture assignment. The second records the name-only update; its pre-change counts were taken from the new timestamped backup.

| Table | Before fixture | After fixture |
|---|---:|---:|
| users | 206 | 211 |
| students | 180 | 185 |
| studentRegistrationApplications | 0 | 5 |
| enrollments | 4,294 | 4,334 |
| subjectOfferings | 1,130 | 1,130 |
| attendance | 2,040 | 2,040 |
| grades | 3,419 | 3,419 |
| academicRecords | 3,345 | 3,345 |
| faculty | 22 | 22 |
| sections | 193 | 193 |
| curriculum | 223 | 223 |

| Table | Before name update | After name update |
|---|---:|---:|
| users | 211 | 211 |
| students | 185 | 185 |
| enrollments | 4,334 | 4,334 |
| subjectOfferings | 1,130 | 1,130 |
| attendance | 2,050 | 2,050 |
| grades | 3,419 | 3,419 |
| academicRecords | 3,345 | 3,345 |
| faculty | 22 | 22 |

The name-update transaction confirmed the target matched the new backup before editing. All user and student rows were then compared with that backup, allowing only the five specified accounts' name fields to differ. Enrollment, attendance, grade, academic-history, offering, faculty, section, and registration-application records matched the backup exactly. Final `PRAGMA integrity_check` returned `ok`; `PRAGMA foreign_key_check` returned zero violations. No duplicate student/offering enrollment pairs were found in Joyce's offerings.

The name-update backup contained 2,050 attendance rows, ten more than the count recorded in the earlier fixture-assignment report. The target still contains 2,050 after the rename; this operation did not add or change attendance.

## Remaining limitations

- Verification used the backend API on a disposable clone for write operations, and a read-only local API process for the populated target. No physical iPhone or Expo Go session was run as part of this database assignment.
- Faculty authorization was verified with a short-lived local test-signed token bound to Joyce's existing active account; Joyce's password-based login was not tested.
- Synthetic student passwords are not provided. The records are prepared for faculty roster and attendance testing, not student sign-in.
- No attendance test record was left in the target database; attendance persistence and duplicate handling were verified on the disposable copy.
