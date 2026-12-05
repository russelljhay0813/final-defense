# PIAT Attendance iOS Expo Go SDK 58 Compatibility Report

## Summary

The mobile app in `mobile_build/` resolves to Expo SDK 58.0.0. The SDK 57
incompatibility came from the root `mobile:start` script: it invoked Expo while
the current project directory was the repository root, which resolved the
root/web project's Expo SDK 57 configuration instead of the mobile app.

The startup script now runs the mobile package's own `start` script. Expo's
SDK compatibility fixer was also run in `mobile_build/` and updated its Expo
and Expo Router patch versions. No application, backend, database schema,
attendance data, API URL, or production environment configuration was changed.

## SDK and dependency changes

| Dependency | Before | Updated/resolved |
| --- | --- | --- |
| Mobile Expo SDK | 58.0.0 | 58.0.0 |
| `expo` | `^58.0.0` / installed 58.1.0 | `~58.1.1` / installed 58.1.1 |
| `expo-router` | `~58.0.33` / installed 58.0.33 | `~58.0.34` / installed 58.0.34 |
| `react` | 19.3.0 | 19.3.0 |
| `react-native` | 0.88.1 | 0.88.1 |
| `expo-sqlite` | 58.0.18 | 58.0.18 |
| `expo-secure-store` | 58.0.3 | 58.0.3 |
| `react-native-reanimated` | 4.7.1 | 4.7.1 |
| `react-native-worklets` | 0.13.0 | 0.13.0 |

`npx expo install --fix` also refreshed compatible transitive Expo/Metro
packages and the mobile lockfile. A subsequent `npx expo install --check`
reported that dependencies are up to date.

The SDK 58 app configuration continues to use Expo Go-compatible native
modules, including Expo SQLite, SecureStore, NetInfo, Screens, Gesture Handler,
Reanimated/Worklets, Safe Area Context, and SVG. Expo Doctor reported no
dependency or native-module compatibility issues. No native dependency was
removed.

## Preserved behavior

No mobile application logic was changed. Faculty login and token handling,
offerings/roster retrieval, local SQLite attendance storage and queue,
attendance synchronization, and PIAT API integration remain in place. The
backend URL resolution and authentication behavior were not modified. No
backend data or database schema was changed.

## Verification results

| Check | Result |
| --- | --- |
| `npx expo install --fix` (from `mobile_build/`) | Passed; updated Expo and Expo Router to SDK 58-compatible versions. |
| `npx expo install --check` | Passed; dependencies are up to date. |
| `npx expo-doctor` | Passed; 20/20 checks, no issues detected. |
| `npx tsc --noEmit` | Passed. |
| `npm run lint` | Passed. Node emitted a non-fatal module-type performance warning for `eslint.config.js`. |
| `npx expo export --platform ios` | Passed; iOS bundle exported successfully (1,419 modules). |
| Mobile Expo config | Passed; resolved app is `PIAT Attendance`, slug `piat-attendance-mobile`, SDK 58.0.0. |
| Root startup smoke test | `npm run mobile:start -- --port 8088` started Metro from `mobile_build/`; the local server returned HTTP 200. |
| Attendance/offline-sync integration | Passed: `node --test tests/phase2.test.mjs` in `backend/` (3/3 tests). The test uses an isolated temporary database. |
| Mobile-specific automated tests | No mobile test script or mobile attendance test files are present. The backend integration test covers authenticated attendance create/update, bulk offline sync/retry, authorization, idempotency, and conflicts. |

The package installation output also reported three moderate npm audit findings.
They were not automatically remediated because forced audit upgrades are
outside this SDK compatibility change.

## Remaining compatibility issues

- The repository root still has its own Expo 57 dependency/configuration for
  the web/root project. Do not start the mobile app with `npx expo start` from
  the repository root; the corrected `mobile:start` command selects the SDK 58
  app under `mobile_build/`.
- The app was not launched or tested on a physical iPhone. A successful export
  and development-server startup do not establish device verification.

## Start the app and generate a fresh QR code

From the repository root, run this command in an interactive terminal:

```powershell
npm run mobile:start -- --clear
```

Expo starts from `mobile_build/`, clears Metro's cache, and displays a fresh
development QR code. Scan it with Expo Go on an iPhone on the same network,
and ensure the configured API base URL is reachable from that phone.
