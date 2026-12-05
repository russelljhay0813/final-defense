# PIAT Local Mobile Attendance Setup Report

## Status summary

- **PASS** — Local Express backend used the isolated SQLite copy; it listened on `0.0.0.0:4000`.
- **PASS** — The active Expo Go development configuration resolves to the current Wi-Fi IPv4 address, `http://192.168.0.23:4000`.
- **PASS** — Local backend health, faculty login/token issuance, empty subject lists, and denial of an unassigned roster request were verified over the LAN IP from this computer.
- **BLOCKED** — iPhone-to-computer access is not verified. A scoped Windows Firewall rule is needed; the current session is not elevated and the user has not applied the provided rules yet.
- **BLOCKED** — The existing test faculty account has no assigned subjects, so a valid roster, attendance submission, or attendance retrieval cannot be tested without changing existing faculty assignments.
- **NOT TESTED** — Actual iPhone/Expo Go interaction and physical-device attendance/offline synchronization.
- The temporary backend and Expo listeners were stopped after local verification because the required scoped firewall rules are still pending. No listeners remain on ports 4000 or 8081.

## Local environment

- Isolated test database: `C:\Users\Lenovo\.copilot\session-state\88804cc4-6ad2-4b10-903d-f4963ad98eed\files\piat-mobile-attendance-local-test.db`
- Source workspace database checked read-only: `C:\capstone2-main\database\piat.db`
- **PASS** — The existing faculty account is present in the isolated copy and absent from the source database:
  - Account ID: `bb00fed1-73e9-4af7-8952-170223a65fd6`
  - Staff ID: `2026-6525`
  - Email: `mobileattendancetest.faculty@piat.edu.ph`
  - Role/status: active `faculty`
- **PASS** — The login password remains in the ACL-restricted credentials file outside the repository. It is not reproduced here.
- **PASS** — The computer's Wi-Fi IPv4 address is `192.168.0.23`; its network profile is Private.

## Backend and API results

| Check | Result | Details |
|---|---|---|
| Database selection | **PASS** | Backend launched with `PIAT_DB_PATH` set to the isolated copy and `DATABASE_URL` empty. No hosted database was used. |
| Bind address | **PASS** | Listener verified on `0.0.0.0:4000`. |
| Health via LAN IP | **PASS** | `http://192.168.0.23:4000/health` returned `status: ok` from this computer. This is not a test from the iPhone. |
| Faculty login | **PASS** | Local API returned HTTP 200 for the existing account and issued a faculty token. Password/token were not logged. |
| Assigned offerings / subjects | **PASS** | `GET /api/faculty/offerings` and `GET /api/faculty/subjects` returned empty arrays, matching the account's zero assignments. |
| Unauthorized roster access | **PASS** | Request for an existing offering assigned to another faculty member returned HTTP 403. No roster data was exposed. |
| Valid roster retrieval | **BLOCKED** | The account owns no offering. |
| Valid attendance submission/retrieval | **BLOCKED** | There is no assigned offering/student roster on which to perform a permitted attendance operation. No attendance record was intentionally written. |
| Physical-device login and attendance | **NOT TESTED** | No iPhone request was made. |

The database contains 891 assigned offerings; the existing test faculty account owns zero. No assignment was changed, no account was recreated, and no student or enrollment record was modified. Attendance row counts were 2,040 in both the isolated copy and source database at verification.

## Mobile configuration and Expo compatibility

- The active local development value in `mobile_build/.env` is `EXPO_PUBLIC_API_BASE=http://192.168.0.23:4000`.
- Expo's resolved public configuration reported `sdkVersion: 58.0.0` and the same LAN API base. Installed versions include `expo@58.1.1`, `react-native@0.88.1`, `expo-router@58.0.34`, and `expo-sqlite@58.0.18`.
- **PASS** — The project is already on SDK 58; no SDK migration or dependency changes were needed for Expo Go SDK 58.
- **PASS** — `npx tsc --noEmit` completed successfully.
- **PASS** — `node --check backend\index.js` completed successfully.
- **PASS** — Expo was restarted with cache clearing (`npx expo start --lan --clear`); Metro returned `packager-status:running` through port 8081.
- **NOT TESTED** — Scanning a QR code with the physical iPhone. To generate a fresh QR after the firewall rules below are applied, start Expo interactively with the command in the next section and scan the displayed QR with Expo Go on the same Wi-Fi.

No Render request or deployment was made. The active Expo Go development configuration (`mobile_build/.env`, `app.config.js`, and `src/lib/api.ts`) resolves to the local LAN endpoint and has no Render fallback. **Important:** `mobile_build/eas.json` still contains old hosted URLs in EAS build profiles. It was left unchanged because those build/deployment profiles were explicitly out of scope; `expo start` does not use those EAS profile values. Do not select an EAS build profile for this local test.

## Start commands

Run the backend in PowerShell from the repository. Generate a fresh local-only JWT signing secret each time; do not reuse it for a deployment:

```powershell
$env:PIAT_DB_PATH = 'C:\Users\Lenovo\.copilot\session-state\88804cc4-6ad2-4b10-903d-f4963ad98eed\files\piat-mobile-attendance-local-test.db'
$env:DATABASE_URL = ''
$env:HOST = '0.0.0.0'
$env:PORT = '4000'
$bytes = New-Object byte[] 32
$rng = [Security.Cryptography.RandomNumberGenerator]::Create()
$rng.GetBytes($bytes)
$env:JWT_SECRET = [Convert]::ToBase64String($bytes)
$rng.Dispose()
Set-Location 'C:\capstone2-main\backend'
node index.js
```

In a second PowerShell window, generate the fresh Expo QR:

```powershell
Set-Location 'C:\capstone2-main\mobile_build'
$env:EXPO_OFFLINE = '1'
Remove-Item Env:\EXPO_PUBLIC_API_BASE -ErrorAction SilentlyContinue
npx expo start --lan --clear
```

After applying the firewall rules below, start both processes using the commands above. Keep them running during testing. The iPhone must be on the same Wi-Fi and use Expo Go SDK 58. If the LAN address changes, update the local development configuration and restart Expo with `--clear`.

## Firewall prerequisite for iPhone access

- **BLOCKED** — Windows Firewall had no private-profile inbound Node rule. The existing Node application rules inspected apply to the Public profile and allow any port. The user confirmed they can run elevated commands but had not applied the scoped rules at report time.
- Before testing from the iPhone, open **PowerShell as Administrator** and run:

```powershell
New-NetFirewallRule -DisplayName 'PIAT local dev allow Private Wi-Fi' -Direction Inbound -Action Allow -Protocol TCP -LocalPort 4000,8081 -RemoteAddress 192.168.0.0/24 -Profile Private
New-NetFirewallRule -DisplayName 'PIAT local dev block Public' -Direction Inbound -Action Block -Protocol TCP -LocalPort 4000,8081 -Profile Public
```

These rules allow only the current Wi-Fi subnet to reach the local API and Expo Metro, and block those ports under the Public profile. Re-check the computer's IP/subnet before using the rules if the Wi-Fi network changes. iPhone access remains unverified until the rules are applied and tested from the device.

## Changes and safety

- Files changed: `backend/index.js` (honor the `HOST` environment variable for writable local service startup); `mobile_build/.env` (local LAN API base); this report.
- `mobile_build/.env` was already tracked in the repository before this task; it was not staged or committed. No commit was created.
- **PASS** — No Render connection, production database access, deployment, database reset, destructive seeding, account recreation, offering reassignment, or student/enrollment modification occurred.
- **PASS** — No attendance count change was observed: 2,040 rows remained in the isolated copy and source database.
