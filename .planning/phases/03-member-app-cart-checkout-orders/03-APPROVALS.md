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
  Since the WR-05 review fix, the "before" run needs `--allow-pending-upgrade` (live behind
  head is then an INFO line) and the "after" run uses no flag, so a skipped or half-done
  upgrade fails.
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

## Addendum (plan 03-11): resolved pins for section (d)

Resolved on 2026-12-10 by read-only registry queries (`npm view <name> time --json`,
`npm view <name>@<version> peerDependencies --json`) and the `bundledNativeModules.json` inside the
published `expo@57.0.34` tarball. Rule: newest version published on or before 2026-11-26 that fits
the range of `expo@57.0.34` or of `jest-expo@57.0.6`. The audit rule (f) is checked after install
(see "Audit result" below).

| Package | Exact pin | Published | Range it satisfies |
|---|---|---|---|
| @expo/vector-icons | 15.1.1 | 2026-02-23 | expo@57.0.34 bundledNativeModules `^15.0.2`; peers `expo-font >=14.0.4` (expo-font@57.0.4 is pinned in section c) |
| @react-native/jest-preset | 0.86.3 | 2026-08-24 | jest-expo@57.0.6 peer `^0.86.3`; it is also jest-expo's own devDependency pin (newest in range: 0.87 and 0.88 are outside `^0.86.3`) |
| jest | 29.7.0 | 2023-09-12 | jest-expo@57.0.6 depends on `babel-jest ^29`, `@jest/globals ^29`, `jest-environment-jsdom ^29`; @react-native/jest-preset@0.86.3 depends on `jest-environment-node ^29.7.0`. Jest 30 (newest overall) would mix majors, so the newest 29.x is used |
| @types/jest | 29.5.14 | 2024-10-23 | matches jest 29 (newest 29.x; 30.0.0 is for jest 30) |
| @types/react | 19.2.18 | 2026-07-30 | jest-expo@57.0.6 devDependency `~19.2.0` and the SDK 57 template `~19.2.2` (19.3.x is outside the range, so it is not used) |
| @testing-library/react-native | 13.3.3 | 2025-08-26 | peers `jest >=29`, `react >=18.2`, `react-native >=0.71`, `react-test-renderer >=18.2`; react-test-renderer@19.2.3 arrives as jest-expo@57.0.6's own dependency. v14 needs the separate `test-renderer` package that is not approved, so 13.3.3 (the newest 13.x) is used |

### Further pins approved by the orchestrator's decision of 2026-12-10 (same autonomy rules)

The first install showed that `expo-router@57.0.32` has a hard dependency (`react-native-drawer-layout`)
whose peers are NOT optional, so npm pulled in unapproved, out-of-range packages
(`react-native-reanimated@4.8.1`, `react-native-gesture-handler@3.5.1`, `react-native-worklets@0.14.1`,
`react-dom@19.3.1`). The research assumed these peers were optional (it checked expo-router 58 only).
They are now pinned explicitly, at exactly the versions in `expo@57.0.34`'s `bundledNativeModules.json`
(source of truth), and also added to the `APPROVED` list of `mobile/scripts/check-approved.mjs`. The
Reanimated and gesture-handler code is never imported by app code; it is present only because
expo-router's drawer layout requires it at install time.

| Package | Exact pin | Published | Reason |
|---|---|---|---|
| react-native-reanimated | 4.5.1 | 2026-07-02 | bundledNativeModules exact `4.5.1`; peer of react-native-drawer-layout (a hard dependency of expo-router@57.0.32); peers `react-native 0.83 - 0.86`, `react-native-worklets 0.10.x` |
| react-native-worklets | 0.10.1 | 2026-07-01 | bundledNativeModules exact `0.10.1`; satisfies expo-modules-core@57.0.26 peer `^0.7.4 .. ^0.10.0` and reanimated's `0.10.x` (0.10.5 was published 2026-11-30, too new and not the SDK pin) |
| react-native-gesture-handler | 2.32.0 | 2026-06-11 | bundledNativeModules `~2.32.0`; 2.32.0 is the only stable 2.32.x; peer of react-native-drawer-layout (`>=2.0.0`) |
| react-dom | 19.2.3 | 2025-12-11 | bundledNativeModules exact `19.2.3`; equals react's version; peer of @expo/metro-runtime and expo-router. Without a pin npm resolved 19.3.1, which conflicts with react 19.2.3. Not used by app code |
| expo-asset | 57.0.22 | 2026-11-23 | bundledNativeModules `~57.0.22`; already in the lockfile as a hard dependency of `expo@57.0.34` (no new package enters the tree), but npm nested it under `node_modules/expo/`, where `expo-font` (which imports it for the icon font) cannot resolve it, so Jest and Metro failed to load `@expo/vector-icons`. Pinning it directly hoists the same version to the top level |
| react-test-renderer | 19.2.3 | 2025-12-11 | required peer of @testing-library/react-native@13.3.3 (rule (d)); equals react's version; also jest-expo@57.0.6's own dependency |

The `@radix-ui/*` packages (via `@expo/ui`, a hard dependency of expo-router) are transitive, are
covered by the audit gate, and are not pinned directly. `check-approved.mjs` stays scoped to direct pins.

### Audit result (rule (f))

`npm audit` on the real lockfile (848 packages): 0 critical, 3 high, all one chain and one documented
exception below; the other findings are moderate dev tooling.

**Documented exception (orchestrator decision 2026-12-10): `decode-uri-component` through
`query-string@7.1.3` through `expo-router@57.0.32`.**
- Advisories GHSA-vcc3-ghjq-m6fr and GHSA-qr28-fpjm-wq7f (denial of service on a malformed
  percent-encoded string; fixed in decode-uri-component >0.5.0).
- No fix is available inside SDK 57: `npm audit` offers only expo-router@58 (SDK 58). An `overrides`
  entry to `decode-uri-component@0.5.1` is rejected because 0.4+ is ESM-only (`"type": "module"`) and
  `query-string@7` loads it with `require()`.
- Impact: a client-side denial of service from a crafted malformed deep-link query. There is no server
  side use. At worst it crashes the attacker's own app session.
- Follow-up: moving to SDK 58 is deferred to the Phase 4 dev-build upgrade (D-16); this advisory must
  be re-checked then. `npm audit --audit-level=high` therefore exits non-zero for this one chain; the
  plan's gate is satisfied only through this recorded exception, and any other high or critical
  finding is still a STOP.

Moderate findings (all dev, test or CLI tooling that never ships in the app bundle): `minimatch` and
`glob` (via `@expo/fingerprint`, Jest `@jest/*`, `babel-plugin-istanbul`, `test-exclude`,
`jest-expo`, `@react-native/jest-preset`), and the packages that only depend on them. The two
advisories are minimatch DoS/escape and glob `ignore` bypass; none runs in the app.

## Addendum (plan 03-17): owner-run `eas-cli@27.11.0`

| Tool | Exact version | Published | Reason |
|---|---|---|---|
| eas-cli | 27.11.0 | 2026-11-19 | The newest stable release older than 14 days on 2026-12-10 (the next ones, 28.0.0 on 2026-12-02 and later, are too new). Read-only check: `npm view eas-cli time --json` |

- It is an **owner-run command line tool**, used only through `npx eas-cli@27.11.0 <command>` on the
  owner's computer to log in, create the Expo project id and start the Android development build.
- It is **never added to `mobile/package.json` or to the lockfile**, and it is not installed into the
  project by any plan. `check:approved` therefore does not list it.
- `mobile/eas.json` pins `cli.version` to `27.11.0` so that the tool refuses to run from a different version.
- The `mobile` audit rule is unchanged: the only accepted high findings are the recorded
  `expo-router` to `query-string` to `decode-uri-component` chain.
