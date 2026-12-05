# PIAT Mobile Attendance Test Students Report

## Summary

The Dashboard zero-roster card now distinguishes a verified empty roster from a roster that has not been loaded on the device. A verified empty roster shows the centered message **“No students enrolled in this section yet.”** and no redundant disabled attendance button or repeated zero count. An unverified roster shows **“Roster not loaded on this device.”** with an **Open roster** action. Populated rosters keep their student count and **Take attendance** action. The Subjects screen continues to provide **Refresh Roster**.

The synthetic data and API checks use only the disposable local SQLite database below. The mobile app's offline SQLite database was not opened or changed.

## Database isolation

- Database: [piat-mobile-attendance-test.db](./backend/test-data/piat-mobile-attendance-test.db)
- Absolute path: `C:\capstone2-main\backend\test-data\piat-mobile-attendance-test.db`
- Backend was explicitly configured with `PIAT_DB_PATH` pointing to this file and `DATABASE_URL` set to an empty value. Demo accounts were disabled.
- The target path was confirmed absent before creation. The file is covered by the repository's `*.db` ignore rule.
- No default academic database, hosted database, or production service was accessed. The backend's catalog bootstrap ran only against this newly created SQLite file.
- No shared academic records, faculty assignments, or pre-existing records were edited. The fixture creation helper refuses to overwrite an existing database.

The helper is [create-mobile-attendance-fixture.mjs](./backend/tests/create-mobile-attendance-fixture.mjs). It requires the exact test-database path, an empty `DATABASE_URL`, disabled demo accounts, and a test-only faculty password supplied through the environment. It does not print that password.

## Synthetic fixture

| Entity | Created records |
|---|---:|
| Faculty user accounts | 2 |
| Faculty profiles | 2 |
| Student user accounts and profiles | 5 |
| Synthetic program | 1 |
| Academic year / semester | 2028–2029 / First Semester |
| Synthetic section | `SYN-MOB-SECTION-001` |
| Synthetic subjects and assigned offerings | 2 |
| Active enrollments | 6 |
| Attendance rows before API verification | 0 |

The primary faculty account is `faculty.mobiletest@piat.test` (`SYN-FAC-MOB-001`), assigned to `MOBTEST-101`. The second synthetic faculty account, `faculty.mobiletest2@piat.test` (`SYN-FAC-MOB-002`), owns `MOBTEST-102` and exists solely to verify faculty isolation. Both offerings use the synthetic section and valid academic-year, semester, program, curriculum, subject, faculty, and enrollment foreign-key relationships.

The primary offering has five active synthetic enrollments: `SYN-MOB-001` through `SYN-MOB-005`. `SYN-MOB-001` is also actively enrolled in the second offering, allowing that roster to be tested. The other four students are not enrolled in the second offering and were used to verify rejection.

## API verification results

The backend was started with the disposable SQLite path, demo accounts disabled, a process-local test signing secret, and a local development bind. The API verification helper is [verify-mobile-attendance-fixture.mjs](./backend/tests/verify-mobile-attendance-fixture.mjs); it refuses non-loopback API URLs and any non-empty `DATABASE_URL`.

| Scenario | HTTP result | Verified outcome |
|---|---:|---|
| Primary and secondary faculty login | 200 / 200 | Both synthetic faculty accounts authenticated |
| Assigned offerings for each faculty | 200 / 200 | Each faculty saw only their assigned offering |
| Primary offering student count | 200 | 5 students |
| Primary roster and repeated roster refresh | 200 / 200 | Five active students returned consistently |
| Secondary faculty roster | 200 | Only `SYN-MOB-001` returned |
| First attendance bulk sync | 200 | Record result `created` |
| Repeated identical sync | 200 | Record result `updated`; still one database row |
| Attendance history readback | 200 | The saved record was returned by the API |
| Non-enrolled student submission | 200 outer response | Record result `failed` with the enrollment rejection; no attendance row created |
| Faculty A requesting Faculty B's roster | 403 | `Forbidden`; no student data returned |
| Faculty B requesting Faculty A's roster | 403 | `Forbidden`; no student data returned |

The bulk endpoint reports per-record validation failures in its response body while returning HTTP 200 for the batch. The invalid enrollment was not inserted. Database counts for users, students, faculty, sections, offerings, enrollments, and attendance were unchanged across the two unauthorized roster requests. Final verification found one attendance row, no duplicate attendance keys, and zero foreign-key errors.

The valid test attendance was for synthetic student `SYN-MOB-001`, `MOBTEST-101`, with status `present`. No attendance was submitted for any real or shared academic record.

## Mobile API configuration and iPhone startup

The machine's current Wi-Fi IPv4 address was `192.168.0.23`. Expo configuration was verified with the environment override resolving to `http://192.168.0.23:4000`. The checked-in mobile `.env` had a non-loopback URL; its value was not disclosed or used.

Start the backend from a PowerShell window:

```powershell
Set-Location 'C:\capstone2-main\backend'
$env:PIAT_DB_PATH = Join-Path (Get-Location).Path 'test-data\piat-mobile-attendance-test.db'
$env:DATABASE_URL = ''
$env:PIAT_ALLOW_DEMO_ACCOUNTS = 'false'
$env:HOST = '0.0.0.0'
$env:PORT = '4000'
$bytes = New-Object byte[] 32
[System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
$env:JWT_SECRET = [Convert]::ToBase64String($bytes)
npm start
```

In a second PowerShell window, start Expo Go's development server with the local API override:

```powershell
Set-Location 'C:\capstone2-main\mobile_build'
$env:EXPO_PUBLIC_API_BASE = 'http://192.168.0.23:4000'
npx expo start --lan
```

The iPhone and development PC need to be on a network that permits the iPhone to reach the PC at `192.168.0.23:4000` and the Expo development server. No firewall rules were changed. If Windows Firewall or a managed network blocks this connection, have the authorized administrator permit the development traffic; do not bypass managed policy. The backend used for verification has been stopped.

## Commands and actual results

| Command | Result |
|---|---|
| `node tests\create-mobile-attendance-fixture.mjs` with explicit fixture-only environment | Passed; created the isolated fixture and confirmed initial counts |
| `node tests\verify-mobile-attendance-fixture.mjs` with loopback API and explicit fixture path | Passed; login, counts, roster, retry/idempotency, invalid enrollment, and cross-faculty checks |
| `node --test tests\security-regression.test.mjs` | Passed: 3 tests, 0 failures; disposable test directory cleanup confirmed |
| `node --check tests\create-mobile-attendance-fixture.mjs` | Passed |
| `node --check tests\verify-mobile-attendance-fixture.mjs` | Passed |
| `npm run lint` (mobile) | Passed |
| `npx tsc --noEmit` (mobile) | Passed |
| `npm run test:queue` (mobile) | Passed: 4 tests, 0 failures |
| `npx expo config --json` with the LAN API override | Passed; resolved API target was the local URL above |
| `npx expo export --platform ios --dev` with the LAN API override | Passed; iOS development bundle exported (1,658 modules) |

The mobile lint/test commands emitted existing Node module-type and experimental SQLite warnings, but exited successfully. The backend package does not define lint or TypeScript-check scripts; the fixture scripts passed Node syntax checks.

## Cleanup and limitations

- The temporary backend process was stopped after API verification. No server is running from this task.
- The disposable SQLite database is intentionally retained for physical iPhone testing; it contains the one synthetic attendance row created by the API test. Remove only this exact database file after testing is complete.
- No physical iPhone or Expo Go visual test was performed. The successful iOS development export is not native-device verification.
- The local API address can change if the PC joins a different network. Recheck the authorized Wi-Fi IPv4 address and update `EXPO_PUBLIC_API_BASE` before testing in that case.
- No production build or deployment was created.
