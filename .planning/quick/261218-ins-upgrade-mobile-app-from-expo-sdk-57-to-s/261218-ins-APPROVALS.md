# Quick 261218-ins Approvals: Expo SDK 57 to SDK 58

Date: 2026-12-18
Request: the owner asked to "upgrade the app to SDK 58" so the Play Store Expo Go can open the app.
The request was relayed by the orchestrator.
Recorded by: the plan executor, under the owner-approved autonomy rules (decide technical things alone;
ask the owner only for money, changing an owner decision, or a safety block). This is an
orchestrator-authorised record. It is not a quote taken directly from the owner.

No merge and no push. Only `mobile/` is changed. No database change.

## Resolution rule

Same as `03-APPROVALS.md` section (d). For each package, take the newest version that:

1. was published on or before 2026-12-04 (at least 14 days before 2026-12-18);
2. satisfies the range in `bundledNativeModules.json` inside the published `expo@58.1.1` tarball, or the
   ranges declared by `jest-expo@58.0.16`; and
3. passes the audit rule (0 high, 0 critical).

`expo@58.1.1` (published 2026-12-02) is the newest expo 58 release that meets the date rule. Every pin
below was re-checked against `npm view <name> time` on 2026-12-18; all are dated 2026-12-04 or earlier.

## Pins

Direct dependencies (exact pins, no range characters).

| Package | Old pin | New pin | Published | Range source |
|---|---|---|---|---|
| expo | 57.0.34 | 58.1.1 | 2026-12-02 | newest meeting the date rule |
| react | 19.2.3 | 19.3.0 | 2026-09-09 | bundled exact |
| react-dom | 19.2.3 | 19.3.0 | 2026-09-09 | bundled exact |
| react-native | 0.86.3 | 0.88.1 | 2026-10-27 | bundled exact |
| expo-router | 57.0.32 | 58.0.34 | 2026-12-02 | ~58.0.34 |
| expo-linking | 57.0.14 | 58.0.17 | 2026-11-11 | ~58.0.17 |
| expo-constants | 57.0.25 | 58.0.16 | 2026-11-11 | ~58.0.16 |
| expo-status-bar | 57.0.1 | 58.0.5 | 2026-11-11 | ~58.0.5 |
| expo-linear-gradient | 57.0.2 | 58.0.4 | 2026-11-11 | ~58.0.4 |
| expo-secure-store | 57.0.4 | 58.0.3 | 2026-11-11 | ~58.0.3 |
| expo-image | 57.0.5 | 58.0.19 | 2026-11-26 | ~58.0.19 |
| expo-notifications | 57.0.26 | 58.1.11 | 2026-12-02 | ~58.1.11 |
| expo-device | 57.0.2 | 58.0.5 | 2026-10-01 | ~58.0.5 |
| expo-crypto | 57.0.4 | 58.0.9 | 2026-11-26 | ~58.0.9 |
| expo-splash-screen | 57.0.12 | 58.0.15 | 2026-11-26 | ~58.0.15 |
| expo-font | 57.0.4 | 58.0.12 | 2026-11-11 | ~58.0.12 |
| expo-asset | 57.0.22 | 58.0.21 | 2026-11-11 | ~58.0.21 |
| expo-web-browser | 57.0.3 | 58.1.0 | 2026-11-17 | ~58.1.0 |
| expo-file-system | 57.0.7 | 58.0.16 | 2026-12-02 | ~58.0.16 |
| expo-sharing | 57.0.27 | 58.0.24 | 2026-11-26 | ~58.0.24 |
| @expo/metro-runtime | 57.0.19 | 58.0.18 | 2026-12-02 | ~58.0.18 |
| @expo/vector-icons | 15.1.1 | 15.1.1 | unchanged | ^15.0.2 |
| react-native-screens | 4.26.2 | 4.30.1 | 2026-10-28 | ~4.30.1 |
| react-native-safe-area-context | 5.7.0 | 5.11.1 | 2026-11-03 | ~5.11.1 |
| react-native-reanimated | 4.5.1 | 4.7.1 | 2026-10-02 | bundled exact |
| react-native-worklets | 0.10.1 | 0.13.0 | 2026-09-18 | bundled exact |
| react-native-gesture-handler | 2.32.0 | 3.3.0 | 2026-09-11 | ~3.3.0 |
| @supabase/supabase-js | 2.119.2 | 2.119.2 | unchanged | not part of the Expo SDK |
| @tanstack/react-query | 5.108.4 | 5.108.4 | unchanged | not part of the Expo SDK |

Dev dependencies.

| Package | Old pin | New pin | Published | Range source |
|---|---|---|---|---|
| jest-expo | 57.0.6 | 58.0.16 | 2026-11-26 | ~58.0.16 |
| @react-native/jest-preset | 0.86.3 | 0.88.1 | 2026-10-27 | peer of jest-expo@58.0.16 (^0.88.1); 0.88.2 is from 2026-12-07, too new |
| jest | 29.7.0 | 30.5.2 | 2026-09-18 | jest-expo@58.0.16 depends on Jest 30 packages |
| @types/jest | 29.5.14 | 30.0.0 | 2025-06-16 | matches Jest 30 |
| @types/react | 19.2.18 | 19.3.3 | 2026-11-25 | jest-expo@58.0.16 dev range ~19.3.0 |
| @testing-library/react-native | 13.3.3 | 14.1.1 | 2026-12-01 | see next section |
| react-test-renderer | 19.2.3 | REMOVED | n/a | replaced by test-renderer |
| test-renderer | (new) | 1.3.0 | 2026-09-17 | peer ^1.0.0 of RNTL 14; exact dependency of jest-expo@58.0.16 |
| typescript | 6.0.3 | 6.0.3 | unchanged | SDK 58 template uses ~6.0.3 |
| oxlint | 1.95.0 | 1.95.0 | unchanged | not part of the Expo SDK |

## Why RNTL 14, Jest 30 and test-renderer

- `expo-router@58.0.34` declares the optional peer `@testing-library/react-native >= 14.0.0`. With
  13.3.3 installed, npm stops with ERESOLVE. RNTL 14 needs Node ^22.13 or >=24; this machine has Node
  24.12.0.
- `jest-expo@58.0.16` is built on Jest 30 (`babel-jest`, `@jest/globals` and the jest environments at
  ^30), so Jest 29 cannot be mixed in. `@types/jest` follows.
- RNTL 14 requires the peer `test-renderer` ^1.0.0 instead of `react-test-renderer`;
  `jest-expo@58.0.16` itself depends on exactly `test-renderer@1.3.0`.

## Package legitimacy

Every package name except one was already approved at SDK 57 and is published by the same owners (Expo,
Meta, Software Mansion, th3rdwave, Callstack/Testing Library, Jest, DefinitelyTyped). The only new name is
`test-renderer` [VERIFIED]: maintainer mdjastrzebski (an RNTL maintainer), repository
github.com/mdjastrzebski/test-renderer, and an exact dependency of Expo's own `jest-expo@58.0.16`. No
package is [ASSUMED], [SUS] or [SLOP].

## doctor:deps

`doctor:deps` now runs `node scripts/doctor-deps.mjs`, which spawns `expo install --check` with
`EXPO_OFFLINE=1`. The check compares every SDK package with the SDK 58 map shipped inside the pinned
`expo@58.1.1` package (`bundledNativeModules.json`), the same source of truth as 03/04-APPROVALS. Expo's
online list publishes newer patch versions faster than the project's 14-day rule allows, so an online
check would demand packages that are not allowed yet. Result: "Dependencies are up to date" (Expo prints
"Dependency validation is unreliable in offline-mode" before it; that is expected).

## Online drift

For information only, not a gate. `npx expo install --check` (online) on 2026-12-18 listed these. Publish
dates checked on the registry. Each becomes eligible 14 days after it was published. After those dates,
re-pin with `npx expo install --fix` plus this same rule (and re-run `check:approved` after updating the
approved list).

| Package | Installed | Expected online | Published | Eligible |
|---|---|---|---|---|
| expo | 58.1.1 | ~58.1.4 | 2026-12-16 | 2026-12-30 |
| react-native | 0.88.1 | 0.88.2 | 2026-12-07 | 2026-12-21 |
| expo-router | 58.0.34 | ~58.1.1 | 2026-12-16 | 2026-12-30 |
| expo-notifications | 58.1.11 | ~58.1.12 | 2026-12-16 | 2026-12-30 |
| jest-expo | 58.0.16 | ~58.0.17 | 2026-12-16 | 2026-12-30 |
| react-native-worklets | 0.13.0 | 0.13.3 | 2026-12-15 | 2026-12-29 |
| expo-file-system | 58.0.16 | ~58.0.18 | 2026-12-12 | 2026-12-26 |
| expo-status-bar | 58.0.5 | ~58.0.6 | 2026-12-08 | 2026-12-22 |
| expo-secure-store | 58.0.3 | ~58.0.4 | 2026-12-08 | 2026-12-22 |
| @expo/metro-runtime | 58.0.18 | ~58.0.19 | 2026-12-08 | 2026-12-22 |
| react-native-screens | 4.30.1 | ~4.31.0 | 2026-12-04 | already 14 days old, but outside expo@58.1.1's own bundled range ~4.30.1; take it together with the next expo patch |

These patch differences do not stop the app from opening in Expo Go. React Native's version check
compares only the major and minor numbers, and Worklets compares major.minor between its JavaScript and
native parts.

## Install scripts

Lockfile packages with `hasInstallScript`: `node_modules/@parcel/watcher` and `node_modules/fsevents`
only, both already named in `ALLOWED_INSTALL_SCRIPTS` in `check-approved.mjs`. Nothing ran: installs use
`--ignore-scripts`. The lockfile has 1179 packages.

## Audit result

`npm --prefix mobile audit --audit-level=high` exits 0. Totals: 0 critical, 0 high, 22 moderate, 0 low.

- `decode-uri-component` and `query-string` are no longer in the lockfile. The exception recorded in
  `03-APPROVALS.md` (expo-router to query-string to decode-uri-component) is CLOSED.
- The 22 moderate findings all come from `glob` and `minimatch` inside dev tooling: the Jest packages
  (`jest`, `jest-expo`, `@react-native/jest-preset`, `babel-jest`, `babel-plugin-istanbul`,
  `test-exclude` and the `@jest/*` and `jest-*` packages) and the Expo CLI fingerprint tool
  (`@expo/fingerprint`, which makes `expo` show as a root package). None of it is in the app bundle that
  runs on the phone. Accepted as dev-only moderate findings.

## Install command

Run from the repo root after deleting `mobile/node_modules` and `mobile/package-lock.json`:

```
npm --prefix mobile install --ignore-scripts --before=2026-12-05
```

`mobile/.npmrc` already sets `save-exact=true` and `ignore-scripts=true`. The before-date keeps every
transitive package at 14 days old or more too. No `--force`, no `--legacy-peer-deps`, no overrides.
`mobile/tsconfig.json` was not rewritten by any Expo command (checked with `git diff --exit-code`).
`mobile/app.json` is unchanged: the Android export succeeded without a web output setting.

## Final gate (2026-12-18)

All run from the repo root on branch `gsd/quick-261218-expo-sdk-58`:

| Check | Result |
|---|---|
| `npm --prefix mobile run typecheck` | exit 0, no errors, no suppression comments added, `tsconfig.json` unchanged |
| `npm --prefix mobile run lint` | exit 0, no findings |
| `npm --prefix mobile run test` | 11 suites passed; 384 passed, 384 total (383 existing + 1 new invoice test), none skipped or deleted |
| `npm --prefix mobile run bundle` | exit 0, `Exported: dist` (Android, 1 bundle) |
| `npm --prefix mobile run check:secrets` | `no secrets found` |
| `npm --prefix mobile run check:approved` | `approved: ok` |
| `npm --prefix mobile run doctor:deps` | `Dependencies are up to date` (offline SDK 58 map) |
| `npm --prefix mobile audit --audit-level=high` | exit 0: 0 critical, 0 high, 22 moderate (dev tooling only) |

Production files changed for test hooks (testID only, no visible change): `mobile/src/components/catalogue.tsx`
(`banner-list`), `mobile/app/(app)/products.tsx` (`product-list-items`), `mobile/app/(app)/(tabs)/orders.tsx`
(`order-list-items`), `mobile/app/(app)/(tabs)/index.tsx` (`home-refresh`, on the scroll view because the
Jest RefreshControl mock drops its props), `mobile/app/(app)/product/[id].tsx` (`photo-list`).

Production files changed for SDK 58 fixes: `mobile/src/lib/invoice.ts` (await the async `File.write`);
RN 0.88 instance types in `mobile/app/(app)/checkout.tsx`, `mobile/app/(auth)/login.tsx`,
`mobile/app/(auth)/request-account.tsx`, `mobile/src/components/ConfirmSheet.tsx` and
`mobile/src/components/ui.tsx` (`ScrollViewInstance`, `TextInputInstance`, `ViewInstance`);
`mobile/app/(app)/(tabs)/orders.tsx` (list footer `null` became `undefined`);
`mobile/app/(app)/(tabs)/_layout.tsx` (tab icon colour now comes from the same tokens as the tab label).
