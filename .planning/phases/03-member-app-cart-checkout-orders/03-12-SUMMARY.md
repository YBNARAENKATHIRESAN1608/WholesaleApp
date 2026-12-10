---
phase: 03-member-app-cart-checkout-orders
plan: 12
subsystem: mobile
tags: [expo, expo-router, supabase-auth, secure-store, session, react-query, toast, accessibility]
status: complete

requires:
  - phase: 03-member-app-cart-checkout-orders
    provides: 03-11 toolchain, tokens and UI kit (Text, Button, TextField, PasswordField, Callout, ScreenHeader, KeyValueRow)
provides:
  - chunkedSecureStorage (expo-secure-store session adapter) and the Supabase client with foreground-only auto refresh
  - API client (ApiError, apiFetch with one refresh and retry, apiJson, errorMessage, apiBaseUrl, onSessionEnded)
  - AuthProvider with the four-state status, SignInError, registerSessionEndHook and the single endSession
  - Toast queue (ToastProvider, useToast, setToastOffset)
  - Routes - (auth)/login, change-password (forced and voluntary), (app) layout, (tabs) layout, Account tab
affects: [03-13 and later mobile plans (all use api.ts, useAuth, useToast, the tabs layout), 03-16 request account (adds to Login), push token plan (registerSessionEndHook)]

actuals:
  tokens: 20600
  tasks: 3
  commits: 3
plan_head_before: c434b8b8af3fb22692d8a159c77e69e106977a58
plan_head_after: d41cb3b

tech-stack:
  added: []
  patterns:
    - "Session state lives in AuthProvider; every way out of it goes through one idempotent endSession"
    - "Query data is memory-only; endSession empties it and both expo-image caches"
    - "API client notifies listeners (onSessionEnded) instead of knowing about the UI"
    - "Test doubles of the supabase client keep the session in the REAL chunk adapter"

key-files:
  created:
    - mobile/.env.example
    - mobile/src/lib/secureStorage.ts
    - mobile/src/lib/supabase.ts
    - mobile/src/lib/api.ts
    - mobile/src/auth/AuthProvider.tsx
    - mobile/src/auth/session.test.tsx
    - mobile/src/auth/screens.test.tsx
    - mobile/src/components/Toast.tsx
    - mobile/app/(auth)/login.tsx
    - mobile/app/change-password.tsx
    - mobile/app/(app)/_layout.tsx
    - mobile/app/(app)/(tabs)/_layout.tsx
    - mobile/app/(app)/(tabs)/account.tsx
    - mobile/app/(app)/(tabs)/index.tsx
  modified:
    - mobile/app/_layout.tsx

key-decisions:
  - "A transient failure (offline, 5xx) while checking the saved session shows Login with a notice but does NOT wipe the stored session; only a real refusal (401, 403, non-member) runs endSession"
  - "A non-member role gets its own notice, 'This account cannot use this app. Please call the shop.' (the plan lists only the session-ended and deactivated notices)"
  - "Root Stack.Protected order is (auth), (app), change-password so a member lands in the app and only needs-password-change lands on the forced screen; change-password stays reachable for a member (voluntary change)"
  - "The forced/voluntary mode of change-password is fixed on arrival, because the status flips to member while the screen is still closing"
  - "Chunks are split by code point (u flag) so an emoji is never cut between two stored values"

patterns-established:
  - "jest.mock factories cannot hold type aliases or named function-type params; use inline types without reusable names"
  - "Screens are tested by mocking useAuth and expo-router; the auth state machine is tested separately through the real AuthProvider"

requirements-completed: [AUTH-02, AUTH-06]

duration: 1 session
completed: 2026-12-10
---

# Phase 3 Plan 12: App login, secure session, forced password change and Account Summary

**A member logs in on the phone with username and password, keeps the session in expo-secure-store across restarts, is forced through a real password change on first login, and every way out of the session wipes the query cache and photo caches before showing Login with the right notice.**

## Performance

- **Tasks:** 3 (tracer, then two TDD tasks)
- **Commits:** 3 (`a3b58fb`, `d67b7d2`, `d41cb3b`)
- **Files:** 14 created, 1 modified (`mobile/app/_layout.tsx`); 15 in total, see Deviation 1
- **Mobile tests:** 61 passing (24 from 03-11, 37 new)

## Accomplishments

- **Secure session (AUTH-06, T-03-62, T-03-68).** `chunkedSecureStorage` stores the Supabase session in 1,500-character parts, writes the count last, deletes leftover parts, reads any missing part as signed out, and uses `WHEN_UNLOCKED_THIS_DEVICE_ONLY`. No AsyncStorage anywhere (grep gate is 0). Proven with a 10 KB non-ASCII session round trip and a reopen test that reaches "member" from storage without signing in again.
- **Login (AUTH-02).** " Ramesh " becomes `ramesh@members.invalid`; `GET /me` decides the landing: member, forced password change, or session end. Errors appear in a Callout, never a toast; the password is cleared and the username kept; one neutral message for wrong username or password; `user_banned` and network get their own wording.
- **Forced and voluntary password change (D-04).** One screen, two modes. Forced: "Set your password", live checklist, 72-byte limit counted in UTF-8, the three error mappings, all fields emptied after any server failure, Android back does nothing, "Log out of the app" is the only exit. Voluntary (from Account): header "Change password", "Back to Account", its own wrong-password wording, returns to Account.
- **One `endSession` (AR-09 / IN-03 for the app, T-03-63/64/65).** Explicit log out, the `SIGNED_OUT` event, a 401 that survives one refresh, 403 `account_inactive` (from `/me` or any later call) and a non-member role all run: registered hooks (each wrapped), `supabase.auth.signOut({scope:"local"})`, `queryClient.clear()`, `Image.clearMemoryCache()`, `Image.clearDiskCache()`, then Login with the notice. Idempotent. A 401 followed by a good refresh retries once and keeps the session.
- **Account tab (APP-01).** Avatar with two initials, business name, @username, Contact, Phone, GSTIN ("Not provided" when empty), Address, State, the call-the-shop note, Change password, Log out of the app, "Version x.y.z".
- **Toast queue.** One at a time, two lines, 4 s for success and info, 8 s for errors, "Close message", tap-to-dismiss, optional action, live region polite or assertive, slide skipped under reduce motion, raised above the tab bar via `setToastOffset`.
- **Cold start.** The splash screen is held until the saved session is read; the navigator renders nothing while status is "checking", so there is no flash of the wrong screen.

## Task Commits

1. **Task 1 (tracer): login, secure session, Account tab** - `a3b58fb` (feat)
2. **Task 2: password change, login errors, toasts** - `d67b7d2` (feat)
3. **Task 3: endSession proven path by path** - `d41cb3b` (test)

## Verification

All run from the repo root against `mobile/`: `typecheck`, `lint` (0 warnings), `test` (61 passing), `bundle` (Android export), `check:secrets` ("no secrets found"), `check:approved` ("approved: ok") exit 0. No package was added, so the accepted `decode-uri-component` audit exception from 03-11 is unchanged and `npm audit` was not re-run. `write_mobile_env.py` was never run; no `.env.local` exists, so nothing could be exercised against the live API from here.

## Deviations from Plan

### 1. [Rule 3 - Blocking] A 15th file, `mobile/app/(app)/(tabs)/index.tsx`
- **Issue:** The app opens at the URL "/". With no `index` route anywhere, Expo Router shows its unmatched-route screen on cold start, so the tracer would not reach Login or Account. The plan's 14-file budget has no index.
- **Fix:** A 5-line `index.tsx` in the tabs group redirects to `/account`, plus a hidden `Tabs.Screen name="index" options={{href: null}}` entry. Plan 03-13 replaces `index.tsx` with Home and adds Home to the `TABS` list.
- **Caveat:** I could not run the router in Jest (expo-router's testing library needs extra `transformIgnorePatterns` in `package.json`, outside this plan), so the "/" behaviour is reasoned, not executed. It is on the phone-test list below.
- **Commit:** a3b58fb

### 2. [Rule 2 - Missing critical] Transient failure does not destroy the saved session
- **Issue:** The admin precedent signs out locally on any failed check, including "offline". On a phone that would log a member out just for opening the app in a lift.
- **Fix:** Offline and 5xx while checking show Login with the network or server notice and keep the stored session; only a real refusal ends the session. Covered by the status mapping; refusals are tested.

### 3. [Rule 2 - Missing critical] Notice for a non-member role
- The plan names two notices; a non-member role needed some wording, so it gets "This account cannot use this app. Please call the shop." (tested).

### 4. [Process] Task 3 was test-only
- `endSession`, the API client's listener and the `SIGNED_OUT` handler were written complete in Task 1 (the plan says Task 3 "completes" it, but a half `endSession` would have made Task 1's code untestable). The Task 3 tests therefore passed on first run; there was no red step for them. Task 2's tests did run red first (module missing), then green.

### 5. Smaller points
- Username and password fields have no "Next" key behaviour: the 03-11 `TextField` does not forward a ref, so focus cannot move between fields from code. Password has the Go key and Enter submits. Fixing it means touching `ui.tsx`, which this plan does not list.
- Login shows the "Request an account" area only when 03-16 adds it (as the plan says).
- Toasts sit above the tab bar (offset 64) for as long as the tabs layout is mounted, including on stack screens above it; 03-14 and later can refine with `setToastOffset`.

## Auth Gates

None. No live Supabase call was made.

## Issues Encountered

- Fake JWT in a test contained non-Latin-1 characters and the header builder rejected it; the non-ASCII payload now sits in user metadata (real tokens are ASCII). The first run only showed "Something went wrong on our side", which is what a non-API error maps to.
- git prints CRLF warnings on new files (Windows autocrlf), harmless.

## Known Stubs

- `mobile/app/(app)/(tabs)/index.tsx` redirects to Account until Home exists. Intentional and resolved by plan 03-13.

## Threat Flags

None new. Only `EXPO_PUBLIC_*` names appear in `.env.example`; `check:secrets` scanned the bundle.

## Human check (end of phase, owner phone test)

Sign in as ramesh in Expo Go, set a new password, close and reopen (still signed in), log out (back to Login). Also confirm: the app opens on Account (not an "unmatched route" page), and that supabase-js works in Expo Go without a URL polyfill (`react-native-url-polyfill` is not an approved package). Requires `backend/scripts/write_mobile_env.py` to be run by the owner first.

## Self-Check: PASSED

- Files exist: all 14 created files and `mobile/app/_layout.tsx`.
- Commits `a3b58fb`, `d67b7d2`, `d41cb3b` are ancestors of HEAD; `git rev-list --count c434b8b..HEAD` was 3 before this SUMMARY.
- Acceptance greps: `WHEN_UNLOCKED_THIS_DEVICE_ONLY` 1, `process.env.EXPO_PUBLIC_SUPABASE_URL` 1, `Stack.Protected` present, `AsyncStorage` in supabase.ts 0, "Password changed. You are all set." 1, `BackHandler` 2, "Close message" 1, `clearDiskCache` 1, `queryClient.clear()` 1, deactivated message 1.
