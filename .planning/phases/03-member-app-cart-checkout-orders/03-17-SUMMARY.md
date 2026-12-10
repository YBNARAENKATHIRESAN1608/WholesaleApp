---
phase: 03-member-app-cart-checkout-orders
plan: 17
subsystem: mobile
tags: [expo-notifications, push, expo-go, eas, readme, phase-gate]
status: complete

requires:
  - phase: 03-member-app-cart-checkout-orders
    provides: 03-04 PUT /me/device and POST /me/device/remove; 03-12 AuthProvider with registerSessionEndHook, apiFetch, chunkedSecureStorage; 03-15 order/[id] route; 03-16 root layout with OfflineFrame
provides:
  - src/notifications/register.ts (registerForPush, unregisterPush, attachNotificationTaps)
  - Push token registration after sign-in and removal as a session-end hook
  - Order notification taps open /order/{id}, also from a cold start
  - mobile/eas.json development profile, cli.version pinned to owner-run eas-cli 27.11.0
  - mobile/README.md owner run guide
  - Phase 3 gate results on the final tree
affects: [Phase 4 (development build needed for Razorpay; SDK 58 move and decode-uri-component re-check)]

actuals:
  tokens: 7800
  tasks: 3
  commits: 3
plan_head_before: e8df2ae1d4e485fa058c1e161e75cbed7e1f0422
plan_head_after: 60e2745544490011943dbb15532d7440c2a761cd

tech-stack:
  added: []
  patterns:
    - "Every expo-notifications call sits behind isRunningInExpoGo() and Device.isDevice, and the module is only loaded through one lazy loader after the guard"
    - "A tapped notification carries only an id; the id is checked against a strict pattern before it becomes part of a path, and a tap while signed out is held until sign-in"
    - "Session-end hooks run before the local sign-out and their failures are swallowed, so logging out never depends on the network"

key-files:
  created:
    - mobile/src/notifications/register.ts
    - mobile/src/notifications/register.test.ts
    - mobile/eas.json
    - mobile/README.md
  modified:
    - mobile/src/auth/AuthProvider.tsx
    - mobile/app/_layout.tsx
    - mobile/app.json
    - .planning/phases/03-member-app-cart-checkout-orders/03-APPROVALS.md

key-decisions:
  - "expo-notifications is loaded through a small replaceable loader that wraps the lazy import(), because Jest cannot run a native import(); production code still uses import(\"expo-notifications\") and the tests prove the module is never evaluated in Expo Go"
  - "eas-cli 27.11.0 (published 2026-11-19, inside the 14 day rule) is recorded as owner-run through npx only, and is not in package.json or the lockfile"
  - "The foreground handler shows the banner and list entry, plays no sound and changes no badge"

requirements-completed: [NTF-01, APP-01]

coverage:
  - id: D1
    description: "A development build registers its Expo push token with PUT /me/device after sign-in and removes it with POST /me/device/remove before the local sign-out"
    requirement: NTF-01
    verification:
      - kind: unit
        ref: "mobile/src/notifications/register.test.ts#registerForPush creates the channel, asks permission, then registers the token; unregisterPush removes the token"
        status: pass
    human_judgment: false
  - id: D2
    description: "In Expo Go push code does nothing and expo-notifications is never loaded"
    requirement: NTF-01
    verification:
      - kind: unit
        ref: "mobile/src/notifications/register.test.ts#in Expo Go does nothing; in Expo Go returns a no-op and loads nothing"
        status: pass
    human_judgment: false
  - id: D3
    description: "Tapping an order notification opens that order, also from a cold start, once"
    requirement: NTF-01
    verification:
      - kind: unit
        ref: "mobile/src/notifications/register.test.ts#attachNotificationTaps"
        status: pass
    human_judgment: false
  - id: D4
    description: "A real push on a real phone with an Expo development build opens the order"
    requirement: NTF-01
    verification: []
    human_judgment: true
    rationale: "Needs the owner's Expo account, EAS project id, Firebase key and the installed APK; cannot run here"
  - id: D5
    description: "Development build profile and plain-English run guide"
    requirement: APP-01
    verification:
      - kind: other
        ref: "grep gates on mobile/eas.json, mobile/README.md and 03-APPROVALS.md"
        status: pass
    human_judgment: false
  - id: D6
    description: "Whole-phase gate on one tree"
    verification:
      - kind: integration
        ref: "backend pytest --require-db, ruff, db_status, check_supabase, admin and mobile suites"
        status: pass
    human_judgment: false

duration: 75min
completed: 2026-12-10
---

# Phase 3 Plan 17: Push registration, notification taps, dev profile, README and phase gate Summary

**Guarded expo-notifications registration and order-tap navigation that stays silent in Expo Go, token removal on every session end, an EAS development profile pinned to eas-cli 27.11.0, an owner run guide, and a green whole-phase gate (1119 backend tests, live db at 0004).**

## Performance

- **Duration:** about 75 min (the backend suite took 19 min 26 s of it)
- **Completed:** 2026-12-10
- **Tasks:** 3
- **Files modified:** 8

## Accomplishments

- `registerForPush` returns `"unavailable"` in Expo Go or on a simulator before the notifications module is loaded, then in a dev build creates the Android channel "orders", asks permission (`"denied"` if refused), reads the EAS project id, gets the Expo push token, does `PUT /me/device` and stores the token under `wholesale.push.token`. It never throws and never logs the token.
- `AuthProvider` calls it once each time the status becomes `member`, and registers `unregisterPush` as a session-end hook, so logout, a revoked session and a deactivation all remove the token (3 s timeout, failure ignored) before the local sign-out.
- `attachNotificationTaps` opens `/order/{id}` for `{type: "order_status", orderId}` taps, also from a cold start (once, by notification identifier), ignores everything else and unsafe ids, and is a no-op in Expo Go. The root layout holds a tap that arrives before sign-in and opens it right after.
- `mobile/eas.json` has a `development` profile (development client, internal distribution, Android APK), `cli.version` "27.11.0", `appVersionSource` "local". `03-APPROVALS.md` has the "Addendum (plan 03-17)" for the owner-run `eas-cli@27.11.0`.
- `mobile/README.md` is the plain-English run guide: API on the LAN, env writer, firewall, phone check of `/health`, Expo Go SDK 57, what Expo Go cannot do, owner actions, the v5 deviations, checks.

## Task Commits

1. **Task 1: push registration and removal (tracer)** - `0a85175` (feat)
2. **Task 2: notification taps, eas.json, README, APPROVALS addendum** - `c8a944d` (feat)
3. **Task 3: phase gate and last-checked line** - `60e2745` (docs)

**Plan metadata:** the commit that adds this SUMMARY, STATE.md and ROADMAP.md (docs).

## Phase gate results (pass/fail lines only, no values)

| # | Command | Result |
|---|---------|--------|
| 1 | `pytest backend/tests --require-db -q` | PASS: 1119 passed, 3 warnings, 0 failed, 0 skipped (19 min 26 s) |
| 1 | `ruff check backend --no-cache` | PASS: All checks passed |
| 2 | `db_status.py --expect-head` | PASS: current=0004 head=0004 |
| 2 | `check_supabase.py` | PASS: ALL CHECKS PASSED |
| 3 | admin `lint` | PASS (exit 0; 2 existing React Compiler warnings in SettingsPage and ProductFormPage, no errors) |
| 3 | admin `build`, `test`, `check:secrets`, `check:approved` | PASS (no secrets found; approved: ok) |
| 4 | `write_mobile_env.py` | NOT RUN, by the orchestrator's instruction (see owner actions) |
| 5 | mobile `typecheck`, `lint`, `test` (230 tests), `bundle` | PASS |
| 5 | mobile `check:secrets`, `check:approved`, `doctor:deps` | PASS (no secrets found; approved: ok; Dependencies are up to date) |
| 5 | mobile `npm audit --audit-level=high` | EXPECTED EXIT 1: 3 high, all the accepted chain expo-router to query-string to decode-uri-component; 0 critical; no other high |
| 6 | `git ls-files -- ":(glob)mobile/**/.env*"` | PASS: prints only `mobile/.env.example`; `git status --porcelain` clean of env files |

Because step 4 was not run, `mobile/.env.local` does not exist and the secret scan covered a bundle built without the real public values. The earlier plans' `check:secrets` runs, the allow-list in `write_mobile_env.py` (03-07) and the fact that the app holds only three public values keep this low risk, but the real-values scan is still open (owner action 1).

## Files Created/Modified

- `mobile/src/notifications/register.ts` - registerForPush, unregisterPush, attachNotificationTaps, replaceable lazy loader
- `mobile/src/notifications/register.test.ts` - 14 tests (tracer, Expo Go, simulator, denied, no project id, offline, taps, cold start, unsafe ids, foreground handler, unsubscribe)
- `mobile/src/auth/AuthProvider.tsx` - registers push after sign-in, session-end hook
- `mobile/app/_layout.tsx` - tap to `/order/{id}`, pending tap until sign-in
- `mobile/app.json` - expo-notifications plugin, colour `#f26a1b`, no project id
- `mobile/eas.json` - development profile
- `mobile/README.md` - owner run guide and last-checked line
- `.planning/phases/03-member-app-cart-checkout-orders/03-APPROVALS.md` - eas-cli addendum

## Decisions Made

See key-decisions above. No package was added; `eas-cli` is not installed into the project.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] Jest cannot execute a native `import()`**
- **Found during:** Task 1
- **Issue:** the plan's lazy `await import("expo-notifications")` threw "A dynamic import callback was invoked without --experimental-vm-modules" under jest-expo, so the registration path could not be tested.
- **Fix:** the one lazy `import("expo-notifications")` lives in a module-level loader that tests replace (`setNotificationsLoaderForTests`) with a `require()` of the mock. The module is still only loaded after the Expo Go and device guards, and the Expo Go tests assert the mock factory was never evaluated. No babel config or package was added.
- **Files modified:** mobile/src/notifications/register.ts, register.test.ts
- **Committed in:** 0a85175

**2. [Plan instruction override] Task 3 step 4 (`write_mobile_env.py`) not run**
- The orchestrator's binding rules forbid running it for real. This is the plan's documented fallback: recorded as an owner action, README states it, and the bundle scan ran without the env file.

**3. [Rule 2 - Security] Notification id validated before use in a path**
- `orderId` must match `^[A-Za-z0-9-]{1,64}$` before navigation (T-03-86), so a crafted `../` value from a notification payload cannot choose another screen.

---

**Total deviations:** 2 auto-fixed (Rule 3, Rule 2) and 1 instruction-driven skip.
**Impact on plan:** none on scope; the first keeps the plan's guard and grep gates intact.

## Issues Encountered

- `jest.restoreAllMocks()` in the test cleanup wiped the `jest.fn` implementations inside the mock factory; replaced by restoring only the `Platform.OS` property.
- The root layout's cold-start tap happens before the navigator exists, so it is held and pushed on the next tick after the status becomes `member`. This path is covered by reasoning and the typecheck only; it needs the owner's phone test (human-check 4).

## Known Stubs

None. (The payment screen placeholder is intentional and documented, resolved in Phase 4.)

## Threat Flags

None. No new endpoint, auth path or storage beyond the planned `/me/device*` calls and the `wholesale.push.token` secure-store key.

## User Setup Required

Owner actions (none block the plans):

1. Run `backend\.venv\Scripts\python backend\scripts\write_mobile_env.py` once (writes the git-ignored `mobile/.env.local`; never commit it), then optionally re-run `npm --prefix mobile run bundle` and `check:secrets` for the real-values scan.
2. Phone test in Expo Go (SDK 57), same Wi-Fi, firewall allowed (steps in `mobile/README.md` and the plan's human-check 1). A free Expo account if Android Expo Go asks for sign-in.
3. E-mail: put `SMTP_*` in `backend/.env` yourself, set the alert e-mail in Admin, Settings, run `send_test_email.py --to <address>`.
4. Push: free Expo account, `npx eas-cli@27.11.0 login`, `init` (adds the project id), Firebase FCM V1 key uploaded to Expo, `build --profile development --platform android`, install the APK. Needed again for Phase 4 (Razorpay).
5. Confirm placeholders: app name "Wholesale", package id `com.wholesaleapp.member`, colour changes, "Browse" tab name, Settings GSTIN wording, no self-push on a member's own cancel.
6. Phase 4 follow-up: SDK 58 move and re-check of the accepted `decode-uri-component` audit exception.

## Next Phase Readiness

Phase 3 is complete on one tree and ready for verification and the owner's phone test. Real push is unproven until the owner's development build exists.

## Self-Check: PASSED

- Created files exist: register.ts, register.test.ts, eas.json, README.md
- Commits `0a85175`, `c8a944d`, `60e2745` are in the branch history
