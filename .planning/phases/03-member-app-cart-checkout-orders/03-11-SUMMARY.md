---
phase: 03-member-app-cart-checkout-orders
plan: 11
subsystem: mobile
tags: [expo, sdk-57, expo-router, jest-expo, design-tokens, ui-kit, accessibility, npm-pins]
status: complete

requires:
  - phase: 03-member-app-cart-checkout-orders
    provides: 03-APPROVALS.md section (c) exact pins and section (d) resolution rule (plan 03-01)
provides:
  - mobile/ Expo SDK 57 + Expo Router + TypeScript app on exact approved pins, lockfile committed, install scripts off
  - Working toolchain - typecheck, oxlint, Jest (jest-expo + Testing Library), Android Metro bundle, secret scan, expo install --check
  - check-approved.mjs (direct pins, exact-version rule, install-script exceptions) and check-secrets.mjs (bundle and app.json scan)
  - Design tokens (colors, space, radius, type, shadow, chip) with the accessible v5 shades
  - UI kit - Text, Button, TextField, PasswordField, Callout, ScreenHeader, KeyValueRow, EmptyState, ErrorState, Skeleton
  - Root layout (QueryClientProvider, Stack) and not-found screen
  - 03-APPROVALS.md addendum - resolved pins, expo-router peer pins, documented audit exception
affects: [03-12 login and session, 03-13 and later mobile screens (all use tokens and ui.tsx)]

actuals:
  tokens: 60000
  tasks: 2
  commits: 2
plan_head_before: 9f3084c0906384838f7ff12e7973e247c3b65e44
plan_head_after: 7b83c335f899b4258f9b5a5065a4db087e071bf6

tech-stack:
  added:
    - "expo 57.0.34, react 19.2.3, react-native 0.86.3, expo-router 57.0.32 and the other section (c) pins"
    - "jest 29.7.0, jest-expo 57.0.6, @testing-library/react-native 13.3.3 (dev)"
  patterns:
    - "Every colour, size and radius comes from src/theme/tokens.ts; components never read data"
    - "Decorative icons sit in a wrapper View with the testID, and the icon itself is hidden from TalkBack"
    - "Field invalid state is passed as accessibilityState.invalid (not in RN's type, so it is typed locally)"

key-files:
  created:
    - mobile/package.json
    - mobile/package-lock.json
    - mobile/.npmrc
    - mobile/.gitignore
    - mobile/app.json
    - mobile/tsconfig.json
    - mobile/scripts/check-approved.mjs
    - mobile/scripts/check-secrets.mjs
    - mobile/app/_layout.tsx
    - mobile/app/+not-found.tsx
    - mobile/src/theme/tokens.ts
    - mobile/src/components/ui.tsx
    - mobile/src/components/ui.test.tsx
  modified:
    - .planning/phases/03-member-app-cart-checkout-orders/03-APPROVALS.md

key-decisions:
  - "jest 29.7.0 and @types/jest 29.5.14, not Jest 30, because jest-expo 57 and @react-native/jest-preset 0.86.3 are built on Jest 29"
  - "@testing-library/react-native 13.3.3, not 14, because v14 needs the unapproved test-renderer package; react-test-renderer 19.2.3 is pinned directly"
  - "expo-router 57.0.32's hard dependency react-native-drawer-layout has non-optional peers, so reanimated 4.5.1, worklets 0.10.1, gesture-handler 2.32.0 and react-dom 19.2.3 are pinned at the bundledNativeModules versions (orchestrator decision); app code never imports them"
  - "expo-asset 57.0.22 pinned directly (already a hard dependency of expo, nested where expo-font could not resolve it)"
  - "The decode-uri-component high advisory is a documented exception, not a fix (orchestrator decision, see Deviations)"
  - "check-approved.mjs stays scoped to direct pins; transitive packages are covered by the audit gate"

patterns-established:
  - "Test files mock @expo/vector-icons with a plain Text, because the real icon font updates state outside act()"
  - "Button renders the pending label (the -ing form) as both text and accessibility label while pending"

requirements-completed: []

duration: 2 sessions
completed: 2026-12-10
---

# Phase 3 Plan 11: Mobile toolchain on the SDK 57 pins, and the UI kit Summary

**Expo SDK 57 member app scaffolded from exact approved pins, with type-check, lint, 24 Jest tests, an Android bundle and a clean secret scan all passing, plus the shared design tokens and ten-component UI kit.**

## Performance

- **Tasks:** 2 (tracer toolchain task, then the TDD UI kit task)
- **Commits:** 2 (`350d2f7`, `7b83c33`)
- **Files:** 13 created, 1 modified (03-APPROVALS.md)

## Accomplishments

- `mobile/` installs from exact pins only (`--save-exact --ignore-scripts`, `.npmrc` repeats both). The lockfile has exactly one package with an install script, `fsevents` (macOS only, never run). `@parcel/watcher` is allowed by name but declares none in this lockfile.
- Toolchain proven end to end: `typecheck`, `lint`, `test` (24 passing), `bundle` (Android, no bytecode), `check:secrets` ("no secrets found"), `check:approved` ("approved: ok"), `doctor:deps` ("Dependencies are up to date").
- Tokens equal the UI-SPEC values: accent `#c2410c`, cart green `#117a55`, muted `#5f6b76`, cream `#fbf5ef`, header gradient `#ff9a3c`/`#f26a1b`/`#e2491a`, plus status chip pairs.
- UI kit: Text (6 roles, font cap 1.3, overridable to 1.15), Button (6 variants, 52 high, radius 16, pending shows the -ing label and busy state), TextField and PasswordField (label above, hint, error with icon, "required" in the label, star hidden from TalkBack, Show/Hide password at 48dp), Callout (error is an alert, other tones polite), ScreenHeader ("Back to {name}"), KeyValueRow, EmptyState, ErrorState ("Try loading again"), Skeleton (static under reduce motion).
- `app.json`: name "Wholesale", `com.wholesaleapp.member`, portrait, light only, cream splash.

## Task Commits

1. **Task 1: pins installed, toolchain proven end to end** - `350d2f7` (feat)
2. **Task 2: shared UI kit, tests first** - `7b83c33` (feat)

TDD for Task 2: the 24-test file was written first and run red (15 failed, 8 passed, missing exports), then the kit was written and run green. There was no separate RED commit; the plan puts both in one task commit.

## Deviations from Plan

### 1. [Rule 3 - Blocking] Peers that npm auto-installed under expo-router, pinned explicitly (orchestrator-approved)
- **Found during:** Task 1 install
- **Issue:** `expo-router@57.0.32` depends on `react-native-drawer-layout`, whose peers (reanimated, gesture-handler) are required, not optional. npm auto-installed out-of-range versions plus `react-dom@19.3.1`, and the dev install then failed with ERESOLVE. Research had checked expo-router 58 only.
- **Fix:** The orchestrator approved pinning them at the `bundledNativeModules.json` versions: `react-native-reanimated@4.5.1`, `react-native-worklets@0.10.1`, `react-native-gesture-handler@2.32.0`, `react-dom@19.2.3`, and `react-test-renderer@19.2.3` directly. All are in the addendum and in the `APPROVED` list.
- **Files:** mobile/package.json, mobile/package-lock.json, mobile/scripts/check-approved.mjs, 03-APPROVALS.md
- **Commit:** 350d2f7

### 2. [Documented exception] `npm audit --audit-level=high` exits non-zero (3 high, one chain)
- **Found during:** Task 1 audit gate
- **Issue:** `expo-router@57.0.32` -> `query-string@7.1.3` -> `decode-uri-component@0.2.2` (GHSA-vcc3-ghjq-m6fr, GHSA-qr28-fpjm-wq7f). The plan's acceptance criterion `npm --prefix mobile audit --audit-level=high` exiting 0 is therefore NOT met.
- **Resolution:** Accepted as a documented exception by the orchestrator, recorded in the 03-APPROVALS.md addendum. No fix exists inside SDK 57. An `overrides` entry to 0.5.1 would break `query-string@7`'s `require()`, because 0.4 and later are ESM-only. The impact is a client-side crash from a crafted malformed deep link. The advisory must be re-checked at the SDK 58 upgrade in Phase 4 (D-16).
- **Current audit:** 0 critical, 3 high (this one chain), 27 moderate. The moderates are all glob/minimatch via Jest, `jest-expo`, `@react-native/jest-preset` and `@expo/fingerprint`, which are tooling that does not ship in the bundle.

### 3. [Rule 3 - Blocking] expo-asset pinned directly
- **Found during:** Task 2 (first Jest run that imported `@expo/vector-icons`)
- **Issue:** `expo-font` imports `expo-asset`, which is a hard dependency of `expo` but npm nested it under `node_modules/expo/`, so it could not resolve it (`Cannot find module 'expo-asset'`; Metro would fail the same way). `npm dedupe` did not hoist it.
- **Fix:** Pinned `expo-asset@57.0.22` (the version already in the lockfile, in `bundledNativeModules.json`, published 2026-11-23) as a direct dependency. No new package entered the tree. Recorded in the addendum and `APPROVED`. **This one was my own call, made without a fresh orchestrator decision; the orchestrator may reverse it.**
- **Commit:** 7b83c33

### 4. [Rule 1 - Bug] Callout role test
- The plan says Callout error has `accessibilityRole` alert. Testing Library's `getByRole` needs an accessible element, and making the container accessible would swallow the action button's TalkBack focus. The test checks the `accessibilityRole` prop on the container instead, and the error tone also sets `accessibilityLiveRegion="assertive"`.

### 5. Plan text corrections that did not change scope
- `jest` is 29.7.0 (plan said only "resolved per APPROVALS"), see key decisions.
- `tsconfig.json` sets `"types": ["jest"]`; without it `tsc` could not see the test globals.
- `_layout.tsx` uses `<StatusBar style="dark" />` only; `backgroundColor` is not a valid prop in this version.

## Issues Encountered

- The first run stopped at the audit gate and reported to the orchestrator; this run continued after its decisions.
- git prints CRLF warnings on the new files (Windows autocrlf). They are harmless.

## Known Stubs

None. The not-found screen and UI kit are complete; `Button` and the fields have no data source by design.

## Threat Flags

None new. No secret exists under `mobile/`; `check:secrets` scanned the exported bundle and `app.json`.

## Self-Check: PASSED

- Files exist: mobile/package.json, mobile/package-lock.json, mobile/.npmrc, mobile/.gitignore, mobile/app.json, mobile/tsconfig.json, mobile/scripts/check-approved.mjs, mobile/scripts/check-secrets.mjs, mobile/app/_layout.tsx, mobile/app/+not-found.tsx, mobile/src/theme/tokens.ts, mobile/src/components/ui.tsx, mobile/src/components/ui.test.tsx.
- Commits `350d2f7` and `7b83c33` are ancestors of HEAD.
- Acceptance greps: `"expo": "57.0.34"` x1, "Addendum (plan 03-11)" x1, `com.wholesaleapp.member` x2, `export function` x10, "Try loading again" x1, "Show password" x1. `git check-ignore` passes for `mobile/node_modules`, `mobile/dist` and `mobile/.env.local` (matched by `mobile/.gitignore`).
