# Phase 3 Approvals

Date: 2026-12-10
Recorded by: the orchestrator, under the owner-approved autonomy rules of 2026-12-10.
This is an orchestrator-authorised record. It is not a quote from the owner.

The autonomy rules say: the executor may install packages at the plan's exact pins, may apply the
planned migration to the live database, and must STOP and report on any failure. Nothing here
goes beyond those rules. No merge and no push.

## (a) Live migration 0004 (upgrade only)

Plan 03-01 applies revision 0004 (`account_requests`, `number_counters`, four order timeline
columns, `orders.idempotency_key`, the `orders.placed_at` index and `profiles.email`) to the live
Supabase `public` schema. Safeguards:

- Tested first on a throwaway `test_` schema, including the 0004 to 0003 round trip and the
  lock-down check (Task 1).
- `check_supabase.py` must print `ALL CHECKS PASSED` before and after the upgrade.
- `db_status.py` before and after, with the same `profiles_oid` (the profiles table is not
  rebuilt).
- Both new tables get `_lock_down` (row level security on, no API-role privileges).
- Revisions 0001-0003 are untouched (diff-checked against the phase-start commit).
- No downgrade against `public`, no manual SQL. Any failure means STOP and report.

## (b) Live demo GSTIN fix (D-23)

Plan 03-07 runs one guarded, idempotent script that changes the GSTIN of the demo member `ramesh`
from `33ABCDE1234F1Z5` to `33ABCDE1234F1Z7`, only while it still equals the seed value, writes an
audit row, and runs between two `check_supabase.py` runs.

## (c) Mobile npm pins for Expo SDK 57 (D-16)

Exact versions, all published on or before 2026-11-26 (at least 14 days old on 2026-12-10).

Runtime:

- expo@57.0.34
- react@19.2.3
- react-native@0.86.3
- expo-router@57.0.32
- expo-linking@57.0.14
- expo-constants@57.0.25
- expo-status-bar@57.0.1
- expo-linear-gradient@57.0.2
- expo-secure-store@57.0.4
- expo-image@57.0.5
- expo-notifications@57.0.26
- expo-device@57.0.2
- expo-crypto@57.0.4
- expo-splash-screen@57.0.12
- expo-font@57.0.4
- @expo/metro-runtime@57.0.19
- react-native-screens@4.26.2
- react-native-safe-area-context@5.7.0
- @tanstack/react-query@5.108.4
- @supabase/supabase-js@2.119.2

Dev:

- jest-expo@57.0.6
- typescript@6.0.3
- oxlint@1.95.0

## (d) Resolution rule for the dev, test and icon packages research did not pin

Not pinned for SDK 57: `@expo/vector-icons`, `jest`, `@testing-library/react-native`,
`@types/react`, `@types/jest`, and any package `jest-expo@57.0.6` declares as a required peer (for
example `react-test-renderer`, which must then equal react's version, or
`@react-native/jest-preset`).

Plan 03-11 picks, for each, the newest version that:

1. was published on or before 2026-11-26,
2. satisfies the range in `expo@57.0.34`'s `bundledNativeModules.json` or in
   `jest-expo@57.0.6`'s peerDependencies, and
3. passes the audit rule (f).

It appends the exact resolved versions to this file as an addendum before installing.

Not to be installed: react-native-reanimated, react-native-gesture-handler, async-storage,
url-polyfill, FlashList, NativeWind, any form library.

## (e) Install rules

`npm install --save-exact --ignore-scripts` only. The only install-script exceptions are:

- `@parcel/watcher` (the Jest file watcher; the prebuilt `@parcel/watcher-win32-x64` is used and
  the from-source script never runs), and
- `fsevents` (optional, macOS only).

Any other package in the lockfile with an install script means STOP and report.

## (f) Audit rule

`npm audit` on the real lockfile must show 0 critical and 0 high. Moderate findings are accepted
only in dev, test or CLI tooling that never ships in the app bundle (research found glob and
minimatch through Jest and `@expo/fingerprint`), and plan 03-11 lists them. Anything else means
STOP.

## (g) No new Python package

The phase uses the standard library (smtplib, hashlib, hmac, secrets) and the existing httpx.
`backend/approved-packages.txt`, `backend/constraints.txt` and the 21 admin pins stay unchanged.
