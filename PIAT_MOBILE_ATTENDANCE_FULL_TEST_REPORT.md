# PIAT Mobile Attendance Full Test Report

**Test date:** 2026-12-05  
**Overall result:** **BLOCKED** for a safe shared-database test roster, account-specific attendance, and physical iPhone testing. Local account authentication and safe RBAC checks passed.

**Follow-up inspection:** 2026-12-05 09:52 +08:00. No offering, enrollment, assignment, or attendance record was changed during this follow-up.

## Environment and data safety

| Check | Result | Evidence |
|---|---|---|
| Isolated SQLite database | **PASS** | `C:\Users\Lenovo\.copilot\session-state\88804cc4-6ad2-4b10-903d-f4963ad98eed\files\piat-mobile-attendance-local-test.db` |
| Local Express database selection | **PASS** | Backend ran with `PIAT_DB_PATH` set to the path above and `DATABASE_URL` empty; health returned HTTP 200. |
| Hosted service / Render | **PASS** | No Render request, hosted database connection, or deployment was made. |
| Production records | **PASS** | No production database records were queried or modified. |
| Changes to this checkout | **PASS** | Only this requested report was updated. Pre-existing application/configuration changes were preserved. |

The local API was bound to `0.0.0.0:4000` for verification and then stopped. Health checks from this computer to both `127.0.0.1:4000` and `192.168.0.23:4000` returned HTTP 200. These checks do not prove access from an iPhone.

## Faculty test account

**PASS — Reused the one existing valid, active dedicated account; no duplicate was created.**

| Field | Value |
|---|---|
| Name | Mobile Attendance Test Faculty |
| Role / status | `faculty` / `active` |
| Account ID | `bb00fed1-73e9-4af7-8952-170223a65fd6` |
| Staff ID | `2026-6525` |
| Email | `mobileattendancetest.faculty@piat.edu.ph` |
| Password storage | Existing backend `scrypt` password hash |

The temporary password is **not included in this report or chat**. The pre-existing credential file is outside the repository and has a Windows ACL granting Full Control only to `RUSSELL\Lenovo`:

`C:\Users\Lenovo\.copilot\session-state\88804cc4-6ad2-4b10-903d-f4963ad98eed\files\piat-mobile-attendance-test-credentials.txt`

The authorized tester should open that file locally under the permitted Windows account and use the password only with the local API at `http://192.168.0.23:4000`. Do not copy it into source files, commits, screenshots, logs, or this report.

## Offerings and student rosters

**BLOCKED — No section-correct offering with mock students is safely assignable.**

The existing schema stores one `facultyId` per offering. In **2026–2027 / First Semester**, read-only inspection found 336 offerings with confirmed mock student enrollments; **0** of these are unassigned. All 170 confirmed mock students with enrollments in this term are therefore associated only with already-assigned offerings.

The 8 active unassigned offerings are all in the existing non-mock section `SEC-60C3D6-1-1-27` (Diploma in Hospitality Services and Technology, 1st Year, First Semester). They have no enrollments, and no confirmed mock student is enrolled in another offering in that same section. Enrolling students from another section would create an incorrect section relationship. Reassigning an enrolled mock offering would replace its existing faculty. For these reasons, neither route is safe.

No dedicated offering was created: no suitable existing mock-section offering is unassigned, and creating a new academic offering/enrollment without a verified curriculum gap would alter shared academic history. No offering, curriculum, student, section, enrollment, faculty assignment, or attendance record was created or modified.

| Test-account subject | Offering ID | Academic year / semester | Roster count |
|---|---|---|---:|
| None assigned | — | — | 0 accessible students |

The database contains 1,130 offerings and 949 enrolled records. No enrolled student was selected for this account, and no student roster was disclosed. **Subject and roster retrieval for an assigned class is BLOCKED** because there is no assigned offering.

## Local API results

| Check | Result | Details |
|---|---|---|
| Faculty login | **PASS** | `POST /api/users/login` returned HTTP 200 using the restricted local credential file. |
| Authentication token | **PASS** | A faculty JWT was issued; its value was not logged or recorded. |
| Assigned offerings | **PASS** | `GET /api/faculty/offerings` returned HTTP 200 with 0 offerings, consistent with the database. |
| Faculty subjects | **PASS** | `GET /api/faculty/subjects` returned HTTP 200 with 0 subjects. |
| Assigned roster retrieval | **BLOCKED** | No safe test offering is assigned to this account. |
| Unrelated roster access | **PASS** | Requesting the roster of an existing offering assigned to another faculty member returned HTTP 403. |
| Unrelated attendance retrieval | **PASS** | Requesting attendance for that unassigned offering returned HTTP 403. |
| Faculty attendance creation / retrieval | **BLOCKED** | No section-correct offering and roster are available for this account; no attendance record was written. |
| Attendance date reserved for this attempt | **NOT TESTED** | `2099-12-31` was designated as a non-historical test date; it was not submitted and has 0 existing rows. |
| Attendance row faculty field | **BLOCKED** | The current attendance schema stores student and offering IDs, but has no direct faculty-ID column. Faculty ownership is represented through the offering assignment. No schema change was made. |

### Automated backend integration coverage

**PASS —** `node --test tests/phase2.test.mjs` completed with 3/3 tests passing in the backend's isolated temporary test database. The suite exercised attendance creation/update, persisted IDs, repeated bulk-sync submissions and idempotency, conflict handling, invalid statuses, and authorization denials. This is automated fixture coverage, **not** attendance recorded for the dedicated account or the isolated database path listed above.

The suite did not establish a successful `GET /api/attendance` for this account. That check remains **BLOCKED** for the same missing-assignment reason; direct unauthorized retrieval returned 403 as expected.

## Offline behavior

| Check | Result | Details |
|---|---|---|
| Backend bulk attendance sync / retry idempotency | **PASS** | Covered by the automated backend integration suite against its temporary test database. |
| Mobile local SQLite queue while offline | **NOT TESTED** | No running mobile client or physical device was available for an offline session. |
| Restore connectivity and synchronize the device queue | **NOT TESTED** | No device queue was created or synchronized. |
| Duplicate-free synchronization on the device | **NOT TESTED** | Server-side idempotent retry behavior passed in automated tests; device synchronization was not exercised. |

The mobile offline queue and synchronization implementation were not modified.

## iPhone, network, and Expo Go

| Check | Result | Details |
|---|---|---|
| Backend LAN bind | **PASS (prior API check)** | The previous local API test bound to `0.0.0.0:4000` and this computer reached `192.168.0.23:4000`. The backend is currently stopped; there is no active listener. |
| Active computer Wi-Fi address | **PASS** | Wi-Fi IPv4 is `192.168.0.23/24`; the active network profile is Private. |
| Private inbound TCP 4000 permission | **BLOCKED** | Windows Firewall is enabled with `BlockInbound`; no inbound rule matching TCP 4000 or the scoped PIAT rule was found. Firewall local-rule storage is GPO-managed. |
| iPhone on the same Wi-Fi | **NOT TESTED** | The iPhone's network was not verified. |
| Physical iPhone / Expo Go login and attendance | **BLOCKED** | No physical-device request was made, and the required Private-network firewall access is not configured. |
| Active local mobile API URL | **PASS** | `mobile_build/.env` and resolved Expo public config use `http://192.168.0.23:4000`; no Render fallback was used by local Expo configuration. |
| Expo Go SDK compatibility | **PASS** | Resolved SDK `58.0.0`; installed Expo `58.1.1`, React Native `0.88.1`, and Expo SQLite `58.0.18`. |
| Render URLs in EAS profiles | **NOT USED** | `mobile_build/eas.json` contains hosted profile values, but no EAS profile/build was selected or invoked. Local Expo Go resolved to the LAN URL above. |

No QR code was scanned and no physical iPhone test is claimed.

## Follow-up disposition and safe fixture proposal

**BLOCKED — Shared isolated database setup stopped before any academic-data mutation.** No test students or offerings were selected for attendance, and no attendance submission or retrieval was attempted.

To complete API workflow coverage without changing existing assignments or shared mock academic history, use a **disposable SQLite fixture database** following the existing backend test pattern. Populate it with a test faculty identity, a curriculum-consistent test offering, and synthetic test students/enrollments in the same fixture section; run login, roster, attendance create/read, and duplicate-submission checks against that fixture, then discard the fixture. Do not copy or modify existing shared academic records. A separate device test would additionally require an approved inbound Private-profile firewall policy and a successful connection from the iPhone before it can be marked verified.

## Final database and file state

Final read-only counts in the isolated database:

| Record set | Count |
|---|---:|
| Faculty users | 22 |
| Faculty profiles | 22 |
| Subject offerings | 1,130 |
| Assigned offerings | 891 |
| Enrolled records | 949 |
| Attendance rows | 2,040 |
| Offerings assigned to the test faculty | 0 |

These counts match the pre-test inspection. No attendance write, account creation, offering reassignment, student/enrollment update, or schema change was made. The reused account and restricted credential file existed before this test. The backend is stopped; no listener is active.

**Completion summary:** Account login and RBAC checks passed. Assignment and account-specific attendance remain blocked because every section-correct enrolled offering already has a faculty assignment; the unassigned offerings have no section-matched mock roster. A disposable fixture is the safe next step. Physical iPhone and device-offline tests remain blocked/not tested because inbound TCP 4000 access and device verification are unavailable.
