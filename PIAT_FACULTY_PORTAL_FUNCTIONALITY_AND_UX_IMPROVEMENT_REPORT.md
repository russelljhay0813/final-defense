# PIAT Faculty Portal Functionality and UX Improvement Report

## 1. Class List blank-page root cause and fix

The Class List route did not select an initial subject, and roster loading, error, and stale-response states were not separated. It could also leave old students visible while changing subjects.

The route now:

- Loads subject offerings with a loading state.
- Selects an offering explicitly and clears the previous roster.
- Uses request sequencing to ignore stale roster responses.
- Shows loading skeleton rows.
- Shows a clear retryable API error.
- Shows "No students are currently enrolled in this subject." for an empty authorized roster.
- Shows "No students match your search." for search misses.
- Uses subject tabs as keyboard-accessible buttons with an active state.

## 2. Dashboard schedule logic findings

The dashboard now parses real offering schedule text and uses the local device date/day rather than UTC. It supports MWF, TTH, MW, TF, and named or abbreviated weekday patterns. Today's offerings are sorted by the first displayed start time.

The schedule card distinguishes:

- A genuine empty day.
- Offerings with missing schedule text.
- Multiple classes meeting on the same day.

Missing schedule text is not treated as a match for today.

## 3. Synthetic data changes and record counts

The isolated synthetic database was recreated at:

`database/piat-analytics-demo.sqlite`

The isolated regeneration reported:

- 252 synthetic students
- 252 synthetic student accounts
- 555 synthetic subject offerings
- 3,713 synthetic enrollments
- 8,901 synthetic grades
- 18,565 synthetic attendance records
- 32,594 total generated records
- Zero foreign-key errors and integrity status `ok`

The existing source database was not modified. All synthetic records remain tagged and isolated in the demo database.

The demo generation script now applies varied disposable roster targets of 2, 15, or 40 students per offering instead of one uniform size.

## 4. Subject schedule improvements

Synthetic offerings now use realistic MWF, TTH, MW, and TF schedules, rooms, and meeting times:

- MWF, 08:00-09:00, Room 302
- TTH, 09:00-10:30, Room 204
- MW, 13:00-14:30, Room 305
- TF, 10:00-11:30, Room 201

My Subjects cards now expose code, title, section, schedule, room, student count, and a readable units pill. Cards are keyboard-accessible links with hover elevation and a visible View Details action.

## 5. Grade display improvements

The dashboard retains backend-calculated grade status and finalization behavior. Synthetic finalized grade timestamps now vary by student and subject so different recent updates can appear instead of a repeated timestamp pattern.

## 6. UI/UX changes

Faculty Dashboard now includes:

- Quick Actions for Attendance, Grades, and Class Lists.
- A green "All caught up!" pending-grade state at zero.
- Local-date Today's Schedule.
- Chronological schedule cards.

Attendance now uses a responsive subject dropdown instead of overflowing tabs. Status controls use green, amber, red, and blue semantic states with visible labels and active rings. Save feedback distinguishes Saving, Attendance Saved, and failed writes.

## 7. Attendance auto-save and undo behavior

Single-student writes confirm success only after the backend write completes. Bulk writes expose Saving and Saved states and capture previous statuses for an Undo Mark All action. Undo restores prior statuses through valid attendance update requests. Failed saves retain an error state and clear Retry/reload action.

The existing mobile SQLite queue, conflict handling, offline synchronization, and backend bulk synchronization code were not modified.

## 8. Security and authorization test results

The backend faculty roster endpoint remains ownership-protected. Unauthorized offering rosters return `403` and no student data. Existing attendance authorization, enrollment eligibility, conflict checks, and finalization rules remain unchanged.

Backend validation passed 70 tests, including faculty roster ownership, unauthorized access, attendance enrollment authorization, idempotency, conflict handling, and isolated database behavior.

## 9. Backend and frontend validation results

- Backend test suite: 70/70 passed.
- Frontend production build: passed.
- Targeted ESLint: passed for the modified faculty routes.
- Frontend TypeScript check: passed.
- Synthetic database integrity: passed.
- Foreign-key validation: passed with zero violations.
- Test-data audit: 0 invalid enrollments, grades, or attendance records.

## 10. Remaining limitations

- Before-and-after browser screenshots could not be added in this turn because no browser automation session was available.
- Existing academic and genuine records were not changed.
- The implementation does not add a real separate database switch to runtime configuration.
- Screenshot-based visual sign-off remains a manual QA step.

## Validation evidence

The existing isolated demo database and updated demo-data generator provide reproducible synthetic records for the Dashboard, My Subjects, Class List, Student Performance, and Attendance demonstration surfaces.
