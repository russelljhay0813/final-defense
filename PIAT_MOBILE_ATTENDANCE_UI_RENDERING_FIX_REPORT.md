# PIAT Mobile Attendance — UI Rendering Fix Report

## Summary

The empty icon squares were caused by React Native Paper's fallback icon renderer: no supported icon library was installed in the mobile app, so Paper rendered a square glyph instead of the requested icon. The installed Expo SDK already included `expo-font`; no Expo SDK or React Native upgrade was needed.

The app now includes Expo SDK-compatible Material Community icons, waits for their font before mounting icon-bearing screens, and shows a non-icon loading/error state while the font is unavailable. Roster screens distinguish a current empty roster from an unverified/missing cache and a failed request. Failed sync retries, date filtering, and safe-area handling were also improved.

## Changes

### Icons and font loading

- Added `@expo/vector-icons` `^15.0.2`, installed by `npx expo install` for the existing Expo SDK 58 project.
- Verified React Native Paper's icon resolver supports `@expo/vector-icons/MaterialCommunityIcons`; without a supported package its fallback explicitly renders `□`.
- Root layout loads `MaterialCommunityIcons.font` with Expo Font before mounting the app. It keeps the splash visible while loading and shows a plain-text fallback if loading fails.
- Added an asset regression test that checks the MDI font file exists and every icon name used by the app is in the installed glyph map. All 16 checked names exist.
- The final iOS development bundle included `MaterialCommunityIcons.ttf`.

### Header, profile, and safe areas

- Removed the header gear action that occupied space beside the connection badge. The Profile tab remains the route to the profile/settings destination; the Profile screen now contains the existing account information and explanatory offline/sync settings.
- Applied the existing `react-native-safe-area-context` `SafeAreaView` to the shared shell (top and bottom) and the standalone attendance screen (top and bottom). This keeps the header and attendance title clear of the status bar/notch and protects bottom navigation/actions.
- Profile content now scrolls on shorter screens.

### Roster loading and empty states

- Attendance fetches the actual faculty roster endpoint when online and displays the saved local roster while refreshing.
- Added local `offering_roster_cache` metadata with successful-refresh time and count. A successful empty API response is distinguishable from no cached result; failures leave existing roster membership and metadata untouched.
- The attendance screen shows:
  - a loading indicator while the roster is being retrieved;
  - “No students are currently enrolled in this subject.” and a Refresh Roster action for a verified empty response;
  - an error and Retry action when no valid cached or current roster is available;
  - current/cached status and a refresh action when roster data is available offline.
- Dashboard count reconciliation prefers a successful roster snapshot or saved roster membership, so a valid cached roster remains usable offline. Take Attendance is disabled only for a verified zero count and its disabled label explains why.
- Subjects supports pull-to-refresh, per-subject Refresh Roster, and clear saved/current roster status. Open roster remains a prominent outlined action.

### Sync retry and history filters

- Dashboard Failed count continues to open Attendance History filtered to Failed.
- Added an immediate retry-in-progress state and a shared in-flight retry promise to prevent duplicate taps starting concurrent retry flows. Existing server-confirmation, idempotency, and stale-response rules remain unchanged.
- Retry feedback reports successful synchronization or explains offline/no-retryable/already-syncing outcomes. Failed records remain in the local queue unless a successful server response confirms synchronization.
- Attendance History now has separate All, Failed, and Synced status chips and a Date button that opens a calendar modal. Date and status filters combine, search remains available, and the selected date can be cleared.
- Attendance dates are matched against the stored record date; no sample data or new backend route was added.

## Files modified

- `mobile_build/package.json`
- `mobile_build/package-lock.json`
- `mobile_build/app/_layout.tsx`
- `mobile_build/app/history.tsx`
- `mobile_build/app/profile.tsx`
- `mobile_build/app/subjects.tsx`
- `mobile_build/src/components/MobileShell.tsx`
- `mobile_build/src/lib/db.ts`
- `mobile_build/src/lib/native-icon-assets.test.mjs` (new)
- `mobile_build/src/lib/refresh-faculty-cache.ts` (new)
- `mobile_build/src/lib/sync-store.ts`
- `mobile_build/src/screens/attendance.tsx`
- `mobile_build/src/screens/dashboard.tsx`

No backend route, server database, enrollment, or shared academic record was changed.

## Validation and actual results

- `Set-Location C:\capstone2-main\mobile_build; npm run lint` — **passed**. ESLint emitted only its existing Node warning about the module type of `eslint.config.js`.
- `Set-Location C:\capstone2-main\mobile_build; npx tsc --noEmit` — **passed**.
- `Set-Location C:\capstone2-main\mobile_build; npx expo config --type public --json ...` — **passed**. Config resolves to Expo SDK `58.0.0` and iOS, Android, and web platforms; output was limited to non-secret config fields.
- `Set-Location C:\capstone2-main\mobile_build; npm run test:queue` — **4 passed, 0 failed**: existing queue retry/stale-acknowledgment tests plus the icon font/glyph regression.
- `Set-Location C:\capstone2-main\backend; node --test tests/security-regression.test.mjs` — **3 passed, 0 failed**. The suite used a newly created disposable SQLite database, explicitly passed with `PIAT_DB_PATH`, and confirmed temp-directory cleanup. It did not use the repository default or a hosted database.
- `Set-Location C:\capstone2-main\mobile_build; npx expo export --platform ios --dev --output-dir <temporary-directory>` — **passed**. Metro bundled the iOS development JavaScript for 1,657 modules and included the MDI font asset. Temporary export output was removed.
- `git diff --check` — **passed**.

The package install reported 3 moderate audit findings across the dependency tree. No forced or unrelated dependency updates were applied.

## Native device verification

**Not performed.** The iOS development bundle is a JavaScript/asset bundle check, not an iPhone or Expo Go visual test. No physical iPhone was available in this environment, so rendering around actual notches/status bars, modal placement, touch targets, and platform-specific font behavior still needs confirmation in Expo Go on a device.

## Remaining limitations

- Visual contrast and layout have not been measured on a physical iPhone or across real device sizes.
- The local roster freshness table is created by the mobile app's SQLite initialization; existing installations acquire it the next time the updated app initializes local storage.
- The moderate dependency audit findings were not investigated or fixed because doing so could introduce unrelated dependency changes.
- No production build or deployment was created.
