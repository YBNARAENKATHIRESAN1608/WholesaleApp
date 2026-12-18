---
phase: quick-261218-ins
plan: 01
type: execute
wave: 1
depends_on: []
files_modified:
  - mobile/package.json
  - mobile/package-lock.json
  - mobile/scripts/check-approved.mjs
  - mobile/scripts/doctor-deps.mjs
  - .planning/quick/261218-ins-upgrade-mobile-app-from-expo-sdk-57-to-s/261218-ins-APPROVALS.md
  - .planning/quick/261218-ins-upgrade-mobile-app-from-expo-sdk-57-to-s/rntl14-async.cjs
  - mobile/src/auth/requests.test.tsx
  - mobile/src/auth/screens.test.tsx
  - mobile/src/auth/session.test.tsx
  - mobile/src/components/catalogue.test.tsx
  - mobile/src/components/checkout.test.tsx
  - mobile/src/components/orders.test.tsx
  - mobile/src/components/payment.test.tsx
  - mobile/src/components/ui.test.tsx
  - mobile/src/components/catalogue.tsx
  - mobile/app/(app)/(tabs)/index.tsx
  - mobile/app/(app)/(tabs)/orders.tsx
  - mobile/app/(app)/products.tsx
  - mobile/src/lib/invoice.ts
  - mobile/app/(app)/checkout.tsx
  - mobile/app/(auth)/login.tsx
  - mobile/app/(auth)/request-account.tsx
  - mobile/src/components/ConfirmSheet.tsx
  - mobile/README.md
autonomous: true
requirements: [QUICK-261218-INS]

estimate:
  tokens: 170000
  raw_tokens: 170000
  tasks: 3
  confidence: low

must_haves:
  truths:
    - "The member app is on Expo SDK 58 (expo 58.1.1, react-native 0.88.1, react 19.3.0); every direct dependency is an exact pin published on or before 2026-12-04, and check:approved enforces exactly that list"
    - "npm --prefix mobile run bundle exports the Android app under SDK 58 and check:secrets prints 'no secrets found'"
    - "doctor:deps passes against the SDK 58 dependency map shipped inside the pinned expo package; the newer Expo online versions that are younger than 14 days are listed in the approvals record with the date each becomes eligible"
    - "npm --prefix mobile audit --audit-level=high exits 0 (0 high, 0 critical); the recorded decode-uri-component exception from 03-APPROVALS is closed"
    - "All mobile tests pass on Jest 30 and React Native Testing Library 14: 384 passed (383 existing + 1 new), none skipped, none deleted"
    - "Downloading an invoice waits until the PDF is fully written before the share sheet opens (SDK 58 made File.write asynchronous)"
    - "mobile/README.md tells the owner that Expo Go must show SDK 58"
  artifacts:
    - path: "mobile/package.json"
      provides: "SDK 58 exact pins and the doctor:deps script pointing at scripts/doctor-deps.mjs"
      contains: "\"expo\": \"58.1.1\""
    - path: "mobile/scripts/check-approved.mjs"
      provides: "APPROVED list equal to the SDK 58 pins"
      contains: "expo@58.1.1"
    - path: "mobile/scripts/doctor-deps.mjs"
      provides: "expo install --check run against the pinned expo package's own bundledNativeModules.json"
      contains: "EXPO_OFFLINE"
    - path: ".planning/quick/261218-ins-upgrade-mobile-app-from-expo-sdk-57-to-s/261218-ins-APPROVALS.md"
      provides: "Approvals record: pins, publish dates, ranges, legitimacy, online drift list, audit and install-script results"
      contains: "## Online drift"
    - path: "mobile/src/lib/invoice.ts"
      provides: "Invoice download that awaits the asynchronous File.write before sharing"
      contains: "await file.write"
    - path: "mobile/README.md"
      provides: "Owner instructions for Expo Go SDK 58 and the updated Checks section"
      contains: "SDK 58"
  key_links:
    - from: "mobile/package.json"
      to: "mobile/scripts/check-approved.mjs"
      via: "APPROVED array must equal every dependency and devDependency name@version"
      pattern: "expo@58\\.1\\.1"
    - from: "mobile/scripts/doctor-deps.mjs"
      to: "mobile/package.json"
      via: "doctor:deps script runs node scripts/doctor-deps.mjs, which spawns expo/bin/cli install --check with EXPO_OFFLINE=1"
      pattern: "doctor-deps\\.mjs"
    - from: "mobile/src/lib/invoice.ts"
      to: "mobile/src/components/orders.test.tsx"
      via: "regression test proves shareAsync waits for the pending File.write promise"
      pattern: "await file\\.write"
---

<objective>
Upgrade the member app in `mobile/` from Expo SDK 57 to Expo SDK 58. The owner's Android phone can only install the current Play Store Expo Go, which supports only SDK 58 (Expo's versions API lists SDK 58 Android Expo Go client 58.0.7, and SDK 59 is still beta). The owner approved this upgrade on 2026-12-18; the orchestrator relayed the approval.

Purpose: the owner can scan the QR code with the Play Store Expo Go and test the app on their phone again.

Output: SDK 58 exact pins, a clean lockfile, an updated approvals list and approvals record, test suite migrated to Jest 30 and React Native Testing Library (RNTL) 14, the SDK 58 source fixes (async File.write and React Native 0.88 strict ref types), and an updated mobile README. All seven mobile checks and the audit gate pass.

Scope fence: do NOT touch `backend/` or `admin/`. No database change. Never read `mobile/.env.local`, `backend/.env` or `admin/.env.local`, and never run `write_mobile_env.py`. Work on the existing branch `gsd/quick-261218-expo-sdk-58` (do not create another). No merge and no push.
</objective>

<execution_context>
@~/.claude/gsd-core/workflows/execute-plan.md
@~/.claude/gsd-core/templates/summary.md
</execution_context>

<context>
@.planning/STATE.md
@AGENTS.md
@mobile/README.md
@mobile/package.json
@mobile/scripts/check-approved.mjs
@.planning/phases/04-payments-gst-invoices-promotions-dashboard/04-APPROVALS.md
@.planning/phases/03-member-app-cart-checkout-orders/03-APPROVALS.md

<pins>
Resolution rule (same as 03-APPROVALS section d): for each package, take the newest version that
(1) was published on or before 2026-12-04, which is at least 14 days before 2026-12-18;
(2) satisfies the range in the `bundledNativeModules.json` inside the published `expo@58.1.1` tarball, or the ranges declared by `jest-expo@58.0.16`; and
(3) passes the audit rule.
`expo@58.1.1` (published 2026-12-02) is the newest expo 58 release that meets the date rule. 58.1.2 and later were published on 2026-12-08 or after, so they are too new.

The planner resolved these values on 2026-12-18 with read-only registry queries. A lockfile-only dry resolve in a scratch folder (`npm install --package-lock-only --ignore-scripts --before=2026-12-05`) succeeded with exactly this set. It produced 1179 packages; `npm audit` showed 0 critical, 0 high and 22 moderate findings (glob and minimatch in dev tooling only). The only packages with install scripts were @parcel/watcher and fsevents.

dependencies (old -> new, published, range source):
- expo 57.0.34 -> 58.1.1 (2026-12-02)
- react 19.2.3 -> 19.3.0 (2026-09-09, bundled exact)
- react-dom 19.2.3 -> 19.3.0 (2026-09-09, bundled exact)
- react-native 0.86.3 -> 0.88.1 (2026-10-27, bundled exact)
- expo-router 57.0.32 -> 58.0.34 (2026-12-02, ~58.0.34)
- expo-linking 57.0.14 -> 58.0.17 (2026-11-11, ~58.0.17)
- expo-constants 57.0.25 -> 58.0.16 (2026-11-11, ~58.0.16)
- expo-status-bar 57.0.1 -> 58.0.5 (2026-11-11, ~58.0.5)
- expo-linear-gradient 57.0.2 -> 58.0.4 (2026-11-11, ~58.0.4)
- expo-secure-store 57.0.4 -> 58.0.3 (2026-11-11, ~58.0.3)
- expo-image 57.0.5 -> 58.0.19 (2026-11-26, ~58.0.19)
- expo-notifications 57.0.26 -> 58.1.11 (2026-12-02, ~58.1.11)
- expo-device 57.0.2 -> 58.0.5 (2026-10-01, ~58.0.5)
- expo-crypto 57.0.4 -> 58.0.9 (2026-11-26, ~58.0.9)
- expo-splash-screen 57.0.12 -> 58.0.15 (2026-11-26, ~58.0.15)
- expo-font 57.0.4 -> 58.0.12 (2026-11-11, ~58.0.12)
- expo-asset 57.0.22 -> 58.0.21 (2026-11-11, ~58.0.21)
- expo-web-browser 57.0.3 -> 58.1.0 (2026-11-17, ~58.1.0)
- expo-file-system 57.0.7 -> 58.0.16 (2026-12-02, ~58.0.16)
- expo-sharing 57.0.27 -> 58.0.24 (2026-11-26, ~58.0.24)
- @expo/metro-runtime 57.0.19 -> 58.0.18 (2026-12-02, ~58.0.18)
- @expo/vector-icons 15.1.1 -> 15.1.1 (unchanged, ^15.0.2)
- react-native-screens 4.26.2 -> 4.30.1 (2026-10-28, ~4.30.1)
- react-native-safe-area-context 5.7.0 -> 5.11.1 (2026-11-03, ~5.11.1)
- react-native-reanimated 4.5.1 -> 4.7.1 (2026-10-02, bundled exact)
- react-native-worklets 0.10.1 -> 0.13.0 (2026-09-18, bundled exact)
- react-native-gesture-handler 2.32.0 -> 3.3.0 (2026-09-11, ~3.3.0)
- @supabase/supabase-js 2.119.2 and @tanstack/react-query 5.108.4: unchanged (not part of the Expo SDK)

devDependencies:
- jest-expo 57.0.6 -> 58.0.16 (2026-11-26, ~58.0.16)
- @react-native/jest-preset 0.86.3 -> 0.88.1 (2026-10-27, jest-expo@58.0.16 peer ^0.88.1; 0.88.2 is from 2026-12-07, too new)
- jest 29.7.0 -> 30.5.2 (2026-09-18; jest-expo@58.0.16 depends on babel-jest, @jest/globals and the jest environments at ^30, so mixing in Jest 29 is not allowed)
- @types/jest 29.5.14 -> 30.0.0 (2025-06-16, matches Jest 30)
- @types/react 19.2.18 -> 19.3.3 (2026-11-25; the jest-expo@58.0.16 dev range and the SDK 58 default template both use ~19.3.0)
- @testing-library/react-native 13.3.3 -> 14.1.1 (2026-12-01). Reason: expo-router@58.0.34 declares the optional peer @testing-library/react-native ">= 14.0.0". With 13.3.3 installed, npm stops with ERESOLVE (the planner reproduced this). RNTL 14 needs Node ^22.13 or >=24; this machine has Node 24.12.0.
- react-test-renderer 19.2.3 -> REMOVED, replaced by test-renderer 1.3.0 (2026-09-17). RNTL 14 requires the peer test-renderer ^1.0.0, and the RNTL v14 guide pairs React 19.3 with test-renderer 1.3. jest-expo@58.0.16 itself depends on exactly test-renderer 1.3.0.
- typescript 6.0.3 and oxlint 1.95.0: unchanged (the SDK 58 template uses typescript ~6.0.3)

Expected online drift: Expo's server list for SDK 58 (what an online `expo install --check` uses) names these versions, which are younger than 14 days on 2026-12-18. Each becomes eligible 14 days after it was published:
- expo ~58.1.4 (58.1.4 published 2026-12-16; eligible 2026-12-30)
- react-native 0.88.2 (published 2026-12-07; eligible 2026-12-21)
- expo-router ~58.1.1 (published 2026-12-16; eligible 2026-12-30)
- expo-notifications ~58.1.12 (published 2026-12-16; eligible 2026-12-30)
- jest-expo ~58.0.17 (published 2026-12-16; eligible 2026-12-30)
- react-native-worklets 0.13.3 (published 2026-12-15; eligible 2026-12-29)
- expo-file-system ~58.0.18 (published 2026-12-12; eligible 2026-12-26)
- expo-status-bar ~58.0.6, expo-secure-store ~58.0.4, @expo/metro-runtime ~58.0.19 (all published 2026-12-08; eligible 2026-12-22)
- react-native-screens ~4.31.0 (4.31.0 was published 2026-12-04, but it is outside expo@58.1.1's own bundled range ~4.30.1)

These patch differences do not stop the app from opening in Expo Go for two reasons. React Native's version check compares only the major and minor numbers. Worklets compares major.minor between its JavaScript and native parts.

Package legitimacy (planner-verified on the registry, 2026-12-18): every package name except one was already approved at SDK 57 and is published by the same owners (Expo, Meta, Software Mansion, th3rdwave, Callstack/Testing Library, Jest, DefinitelyTyped). The only new name is `test-renderer` [VERIFIED]: maintainer mdjastrzebski (an RNTL maintainer), repository github.com/mdjastrzebski/test-renderer, and an exact dependency of Expo's own jest-expo@58.0.16. No package is [ASSUMED], [SUS] or [SLOP], so no human legitimacy checkpoint is needed.
</pins>

<sdk58_breaking_changes>
These items come from https://expo.dev/changelog/sdk-58, checked against this codebase by the planner:
- expo-file-system: File.write() is now async and returns a Promise; File.writeSync() keeps the old behaviour. The app calls file.write(bytes) without await in mobile/src/lib/invoice.ts, which is a real bug under SDK 58 (the share sheet could open a half-written PDF).
- React Native 0.87+ strict TypeScript API: deep imports from the RN Libraries folder are type errors (grep found none), and refs now use instance types such as ViewInstance and TextInputInstance. Refs typed with the component class live in app/(app)/checkout.tsx (ScrollView), app/(auth)/login.tsx and app/(auth)/request-account.tsx (TextInput, ScrollView), and src/components/ConfirmSheet.tsx (View). The changelog offers a temporary tsconfig opt-out that is removed after RN 0.89. Do not use it; fix the types instead.
- RN API removals (InteractionManager, the Touchable root export, the Modal animated prop, some StatusBar props): grep found no usage.
- expo-router navigation core rewrite: the app uses only Stack, Tabs, Redirect, useRouter, useLocalSearchParams and useFocusEffect, and no React Navigation internals. The web output default changed to "server"; this matters only for web export, not for the Android `bundle` script.
- expo-notifications: foreground notifications now show by default. src/notifications/register.ts already sets an explicit handler, so nothing changes.
- Linking.parse no longer decodes twice: the app does not call Linking.parse.
- Node: SDK 58 requires Node 22.13+, 24.3+ or 26+. This machine has 24.12.0.
- jest-expo 58 moved to Jest 30 and test-renderer. RNTL 14 makes render, renderHook, fireEvent (and its helpers), act, rerender and unmount async, so every call must be awaited. RNTL 14 also removes the legacy by-type and by-props queries, enforces the rule that text strings must sit inside Text, and changes how accessible names are computed. The full guide is in the RNTL tarball at docs/guides/migration-v14.md (in the installed package after Task 1: mobile/node_modules/@testing-library/react-native/docs/guides/migration-v14.md).
</sdk58_breaking_changes>

<baselines>
Measured at dda8a06 on 2026-12-18:
- mobile tests: 11 suites, 383 tests, all passing
- npm --prefix mobile audit --audit-level=high: exit 1 (the recorded decode-uri-component chain, 3 high)
- doctor:deps (online, SDK 57): "Dependencies are up to date"
- A Metro dev server was listening on port 8081 (PID 19772) and the API on port 8000 when the plan was written
</baselines>
</context>

<tasks>

<task type="tracer">
  <name>Task 1 (tracer): SDK 58 pins installed end to end, proven by an Android export, secret scan, approved-list check, dependency check and audit</name>
  <files>mobile/package.json, mobile/package-lock.json, mobile/scripts/check-approved.mjs, mobile/scripts/doctor-deps.mjs, .planning/quick/261218-ins-upgrade-mobile-app-from-expo-sdk-57-to-s/261218-ins-APPROVALS.md</files>
  <precondition>No Metro or Expo dev server is running from mobile/. Check: `netstat -ano | grep -E ":8081 " | grep -i listen` prints nothing. When the plan was written, PID 19772 was listening on 8081. If it is still running, halt and ask the orchestrator to stop it. Never kill a process this executor did not start.</precondition>
  <read_first>mobile/package.json, mobile/scripts/check-approved.mjs, mobile/.npmrc, .planning/phases/03-member-app-cart-checkout-orders/03-APPROVALS.md (sections c to f and the 03-11 addendum), .planning/phases/04-payments-gst-invoices-promotions-dashboard/04-APPROVALS.md, the pins block in this plan's context</read_first>
  <action>
1. Edit mobile/package.json with the Edit tool and set every version exactly as listed in the pins block of this plan's context, as exact versions with no range characters. In devDependencies, delete the react-test-renderer entry and add "test-renderer": "1.3.0", keeping the keys in alphabetical order. Change only the doctor:deps script, to "node scripts/doctor-deps.mjs". Leave every other script, the jest block, "main" and all other fields unchanged.

2. Before installing, re-check each changed pin against the date rule with read-only queries (`npm view NAME time --json`, read the entry for the pinned version). Every pin must be dated 2026-12-04 or earlier. If any is newer, or the version does not exist, STOP and report.

3. Clean install for a reproducible tree, from the repo root: delete mobile/node_modules and mobile/package-lock.json, then run `npm --prefix mobile install --ignore-scripts --before=2026-12-05`. The before-date keeps every transitive package at 14 days or older too. mobile/.npmrc already sets save-exact and ignore-scripts; the explicit flag is a second guard. If npm reports ERESOLVE, ETARGET or any peer conflict, STOP and report the full conflict. Never use --force, --legacy-peer-deps, overrides, or a looser version.

4. Update mobile/scripts/check-approved.mjs. Replace every SDK 57 entry in APPROVED with the matching SDK 58 pin, and refresh the inline comments so they say SDK 58 and expo@58.1.1 bundledNativeModules. Replace the react-test-renderer entry with "test-renderer@1.3.0" and the comment "required peer of @testing-library/react-native 14; equals jest-expo@58.0.16's own dependency". Update the @testing-library/react-native comment to explain the ERESOLVE reason, and the jest and @types/jest comments to say Jest 30 because jest-expo 58 is built on Jest 30. Add the new approvals record path to the header "Source of truth" comment. Leave ALLOWED_INSTALL_SCRIPTS and all checking logic unchanged.

5. Create mobile/scripts/doctor-deps.mjs as an ES module.
   - Use createRequire(import.meta.url) to resolve "expo/bin/cli". The expo package exports ./bin/*.
   - Run spawnSync(process.execPath, [cliPath, "install", "--check"]) with cwd set to the mobile folder (one level above scripts/), stdio "inherit" and env set to the current environment plus EXPO_OFFLINE="1".
   - Exit with the child's status, or 1 when there is no status.
   - Add a short header comment explaining why. The check compares the pins with the SDK 58 map shipped inside the pinned expo package, which is the same source of truth as 03/04-APPROVALS. Expo's online list publishes newer patch versions faster than the project's 14-day rule allows, so an online check would demand packages that are not allowed yet. Point to the approvals record.
   - The script must pass `npm --prefix mobile run lint` (oxlint covers mobile/scripts).

6. Run `npm --prefix mobile run bundle`. Only if the export fails with an error about web output or server rendering (the SDK 58 default changed to "server"), add "web": {"output": "static"} under "expo" in mobile/app.json and write down the reason in the approvals record. Otherwise leave mobile/app.json untouched. After every Expo command, run `git diff --exit-code -- mobile/tsconfig.json`. If an Expo tool rewrote that file, restore it with `git checkout -- mobile/tsconfig.json` and note this in the approvals record. Its include list stays exactly as committed.

7. Run check:secrets, check:approved, doctor:deps and `npm --prefix mobile audit --audit-level=high`. The audit must exit 0 (0 high, 0 critical). Any high or critical finding means STOP and report; the old decode-uri-component exception does not cover anything new. Run `npm --prefix mobile audit --json` and keep the totals and root package names of any moderate findings for the record.

8. Capture the online drift list for information. Run `npx expo install --check` once with cwd set to mobile (a subshell cd is fine for this one informational command; it is not a gate) and copy the package and expected-version lines it prints. Do not act on them.

9. Write .planning/quick/261218-ins-upgrade-mobile-app-from-expo-sdk-57-to-s/261218-ins-APPROVALS.md in the style of 04-APPROVALS.md. Include these sections:
   - A header: date 2026-12-18; owner request "upgrade the app to SDK 58" as relayed by the orchestrator; an orchestrator-authorised record under the autonomy rules; not a quote taken directly from the owner.
   - "## Resolution rule"
   - "## Pins": a table of package, old pin, new pin, published date and range source, covering every changed dependency and devDependency, plus the removed package and its replacement.
   - "## Why RNTL 14, Jest 30 and test-renderer"
   - "## Package legitimacy"
   - "## doctor:deps": the offline check against the pinned SDK map and why.
   - "## Online drift": the live list from step 8, with the date each version turns 14 days old. Re-pin with `npx expo install --fix` plus this same rule after those dates.
   - "## Install scripts": the lockfile packages with hasInstallScript, expected to be only @parcel/watcher and fsevents.
   - "## Audit result": the totals; whether decode-uri-component and query-string are still in the lockfile; a statement that the 03-APPROVALS exception is CLOSED if they are gone; the moderate packages and why they are dev-only.
   - "## Install command": the exact command used.

typecheck, lint on test files, and test are EXPECTED to fail after this task. RNTL 14 makes the test calls async, and RN 0.88 strict ref types change. Tasks 2 and 3 fix them. Do not fix them here.

Commit with message "chore(mobile): upgrade to Expo SDK 58 with exact pins (quick 261218-ins)".
  </action>
  <verify>
    <automated>npm --prefix mobile run check:approved && npm --prefix mobile run doctor:deps && npm --prefix mobile run bundle && npm --prefix mobile run check:secrets && npm --prefix mobile audit --audit-level=high && git diff --exit-code -- mobile/tsconfig.json</automated>
  </verify>
  <acceptance_criteria>
- `grep -c '"expo": "58.1.1"' mobile/package.json` [HEAD=0 EXPECT==1 @dda8a06]
- `grep -cE '": "57\.' mobile/package.json` [HEAD=19 EXPECT==0 @dda8a06]
- `grep -c '"test-renderer": "1.3.0"' mobile/package.json` [HEAD=0 EXPECT==1 @dda8a06]
- `grep -c '"expo@58.1.1"' mobile/scripts/check-approved.mjs` [HEAD=0 EXPECT==1 @dda8a06]
- `grep -c 'EXPO_OFFLINE' mobile/scripts/doctor-deps.mjs` [HEAD=error:2 EXPECT>=1 @dda8a06]
- `grep -c 'scripts/doctor-deps.mjs' mobile/package.json` [HEAD=0 EXPECT==1 @dda8a06]
- `grep -c '^## Online drift' .planning/quick/261218-ins-upgrade-mobile-app-from-expo-sdk-57-to-s/261218-ins-APPROVALS.md` [HEAD=error:2 EXPECT==1 @dda8a06]
- npm audit --audit-level=high exits 0 (it exited 1 at dda8a06 because of the recorded chain)
- check:approved prints "approved: ok"; check:secrets prints "no secrets found"; doctor:deps prints "Dependencies are up to date"
  </acceptance_criteria>
  <done>The SDK 58 tree installs with exact pins that are all 14 days old or more. The Android export builds and contains no secrets. check:approved, doctor:deps and the high/critical audit gate pass. mobile/tsconfig.json is unchanged. The approvals record lists every pin, the online drift with eligibility dates, the install-script result and the audit result. One commit.</done>
</task>

<task type="auto">
  <name>Task 2: Migrate the mobile test suite to Jest 30 and RNTL 14 (async APIs, legacy by-type queries replaced) with all 383 tests passing</name>
  <files>.planning/quick/261218-ins-upgrade-mobile-app-from-expo-sdk-57-to-s/rntl14-async.cjs, mobile/src/auth/requests.test.tsx, mobile/src/auth/screens.test.tsx, mobile/src/auth/session.test.tsx, mobile/src/components/catalogue.test.tsx, mobile/src/components/checkout.test.tsx, mobile/src/components/orders.test.tsx, mobile/src/components/payment.test.tsx, mobile/src/components/ui.test.tsx, mobile/src/components/catalogue.tsx, mobile/app/(app)/(tabs)/index.tsx, mobile/app/(app)/(tabs)/orders.tsx, mobile/app/(app)/products.tsx, mobile/package.json (only if a Jest setupFiles entry is needed)</files>
  <read_first>mobile/node_modules/@testing-library/react-native/docs/guides/migration-v14.md, mobile/node_modules/@testing-library/react-native/docs/api/fire-event.md (handler lookup: fireEvent walks up from a host element and reaches composite handlers such as FlatList onEndReached), the sdk58_breaking_changes block in this plan's context</read_first>
  <action>
This task touches 13 files, but almost every edit is mechanical and made by one script. Hand edits are limited to the 8 legacy query sites and to whatever the test run reports.

1. Write the transform script .planning/quick/261218-ins-upgrade-mobile-app-from-expo-sdk-57-to-s/rntl14-async.cjs (CommonJS). Do NOT run the official RNTL codemod through `npx codemod@latest`: it downloads unpinned, unapproved remote code, which breaks the package rules in AGENTS.md section 4. Instead, load the already-approved TypeScript compiler from mobile/node_modules: createRequire anchored at the absolute path of mobile/package.json, which is resolved from the repo root through process.cwd(), then require("typescript").
   The script takes test file paths as arguments. For each file:
   (a) Parse it with ts.createSourceFile using ScriptKind.TSX and setParentNodes true.
   (b) Target calls are calls to render, renderHook, act and fireEvent imported from "@testing-library/react-native"; any fireEvent.NAME(...) call; any call whose callee is the identifier, or a property, named unmount or rerender; and calls to local helper functions that the script has made async.
   (c) For each target call whose parent is not already an AwaitExpression, insert "await " at the start of the call.
   (d) Find the nearest enclosing function-like node (arrow function, function expression, function declaration or method). If it has no async modifier, insert "async " at its start: before the parameter list for arrows, and before the function keyword otherwise. When that function has a name (a function declaration, or a const initialised with an arrow or function expression), add the name to the helper set.
   (e) Repeat (b) to (d) until a full pass adds nothing new, with a cap of 10 passes.
   (f) Apply all text insertions from the end of the file to the start, so positions stay valid, then write the file. Print a per-file count of awaits and asyncs added.
   (g) Report, and do not change, any target call at module top level.

2. Run it from the repo root on the 8 RNTL test files: mobile/src/auth/requests.test.tsx, screens.test.tsx and session.test.tsx, and mobile/src/components/catalogue.test.tsx, checkout.test.tsx, orders.test.tsx, payment.test.tsx and ui.test.tsx. The three pure-logic test files (formChecks, lib, notifications/register) do not use RNTL; leave them alone. Check `git diff --stat` to confirm the edits are limited to those files.

3. Replace the 8 legacy by-type query sites. RNTL 14 removed these queries; find them with the grep in this task's acceptance criteria. Give each list a stable testID in production code. This is a test hook only, with no visible change.
   - The banner FlatList in mobile/src/components/catalogue.tsx: testID "banner-list".
   - The paged FlatList in mobile/app/(app)/products.tsx (the one with onEndReached): testID "product-list-items".
   - The FlatList in mobile/app/(app)/(tabs)/orders.tsx: testID "order-list-items".
   - The RefreshControl in mobile/app/(app)/(tabs)/index.tsx: testID "home-refresh".
   Then query each one with screen.getByTestId and trigger events with an awaited fireEvent(element, "endReached" | "refresh" | "momentumScrollEnd", ...). For the banner assertions (snapToInterval, decelerationRate, horizontal and the "Banner N of M" accessibility value), read the props from the host element returned by getByTestId. If a prop is not forwarded to the host element, assert the same intent through a public matcher, such as toHaveAccessibilityValue, or through visible behaviour. Never drop an assertion.

4. Run `npm --prefix mobile run test` and fix what is left, one file at a time, reading only the failing regions.
   (a) A role query fails because RNTL 14 computes accessible names differently: query by the element's computed accessible name, or query the descendant directly. Change a production accessibility label only if it is genuinely wrong, and record it in the SUMMARY.
   (b) An assertion on a short transient state fails because awaited act now flushes everything: hold the state open with a deferred promise that the test resolves after the assertion.
   (c) "Text strings must be rendered within a Text component": this is a real component bug. Wrap the string in Text in the component and record it.
   (d) Helpers the script could not see (namespace imports, or callbacks passed into other helpers): add the missing awaits by hand.
   (e) A suite fails because a native module (react-native-worklets, reanimated or gesture-handler, which are pulled in through expo-router) cannot load under Jest: add the library's own Jest setup or mock module that ships inside the installed package as a "setupFiles" entry in the jest block of mobile/package.json. Add no new package.

Rules: delete no test, and add no skipped or focused tests. Do not weaken any expectation or remove any assertion. The test count stays exactly 383. Do not edit pins.

Commit with message "test(mobile): migrate tests to Jest 30 and RNTL 14 for SDK 58 (quick 261218-ins)".
  </action>
  <verify>
    <automated>npm --prefix mobile run test</automated>
  </verify>
  <acceptance_criteria>
- `npm --prefix mobile run test -- --silent 2>&1 | grep -cE "^Tests: +383 passed, 383 total"` [HEAD=1 EXPECT==1 @dda8a06 GUARD MUTATION: deleting, skipping or failing any test after the RNTL 14 upgrade]
- `grep -rn 'UNSAFE_' mobile/app mobile/src | wc -l` [HEAD=8 EXPECT==0 @dda8a06]
- `grep -rnE '\b(it|test|describe)\.(skip|only)\(|\bx(it|describe)\(' mobile/app mobile/src | wc -l` [HEAD=0 EXPECT==0 @dda8a06 GUARD MUTATION: a skipped or focused test added to get green]
- `grep -rnE 'testID="(banner-list|product-list-items|order-list-items|home-refresh)"' mobile/app mobile/src | wc -l` [HEAD=0 EXPECT==4 @dda8a06]
- `test -f .planning/quick/261218-ins-upgrade-mobile-app-from-expo-sdk-57-to-s/rntl14-async.cjs` [HEAD=absent EXPECT==present @dda8a06]
  </acceptance_criteria>
  <done>All 11 suites and 383 tests pass on Jest 30 and RNTL 14, with no deleted, skipped or weakened tests. The legacy by-type queries are replaced by testID queries. The transform script is committed in the quick folder as a record. One commit.</done>
</task>

<task type="auto" tdd="true">
  <name>Task 3: SDK 58 source fixes (awaited invoice write, RN 0.88 ref types), README for Expo Go SDK 58, full seven-check gate</name>
  <files>mobile/src/components/orders.test.tsx, mobile/src/lib/invoice.ts, mobile/app/(app)/checkout.tsx, mobile/app/(auth)/login.tsx, mobile/app/(auth)/request-account.tsx, mobile/src/components/ConfirmSheet.tsx, mobile/README.md, .planning/quick/261218-ins-upgrade-mobile-app-from-expo-sdk-57-to-s/261218-ins-APPROVALS.md</files>
  <read_first>mobile/src/lib/invoice.ts, the expo-file-system mock and the invoice tests in mobile/src/components/orders.test.tsx (lines 60-90 and the "Download invoice" tests), the File class typings in mobile/node_modules/expo-file-system/build (grep for "write(" and "create("), mobile/README.md</read_first>
  <behavior>
    - New test (exactly one new test, in the invoice block of mobile/src/components/orders.test.tsx): the expo-file-system mock's write returns the promise from mockWrite. The test makes mockWrite return a deferred promise and presses "Download invoice". While the write is pending, the share mock must not be called. After the test resolves the write, the share mock is called once with the file uri and mimeType "application/pdf".
    - All existing invoice tests (file name, 404, 409 business_details_missing, offline, sharing unavailable) keep passing unchanged.
  </behavior>
  <action>
1. RED: in the expo-file-system mock in mobile/src/components/orders.test.tsx, make the mocked File method write return the result of mockWrite. Keep mockWrite's default as a resolved promise, so the existing tests still work. Add the single new test from the behavior block. Run `npm --prefix mobile run test -- src/components/orders.test.tsx` and confirm the new test FAILS on the current code, which shares before the write settles. Commit: "test(mobile): invoice share must wait for the async file write (quick 261218-ins)".

2. GREEN: in mobile/src/lib/invoice.ts, await the file write; SDK 58 made File.write return a Promise. Check the installed File typings for create as well: if create now returns a Promise, await it too, and update the mock to match. Keep the order create, write, availability check, share. Run the same test command: all orders tests pass. Commit: "fix(mobile): await the SDK 58 async invoice file write (quick 261218-ins)".

3. Run `npm --prefix mobile run typecheck` and fix every error properly.
   - Refs typed with the component class (ScrollView, TextInput, View) in mobile/app/(app)/checkout.tsx, mobile/app/(auth)/login.tsx, mobile/app/(auth)/request-account.tsx and mobile/src/components/ConfirmSheet.tsx: type them as ComponentRef of typeof the component, importing the type ComponentRef from "react". Alternatively use the instance type that react-native 0.88 exports for it, if it exists in the installed typings.
   - Any other RN 0.88, React 19.3, expo-router 58, expo-web-browser 58, expo-sharing 58 or RNTL 14 typing error (for example, test code that names the old test instance type) must be fixed in the code.
   - Forbidden: `any`, TypeScript suppression comments, non-null assertions added only to silence errors, and any change to mobile/tsconfig.json, including the temporary legacy deep-import opt-out condition from the SDK 58 changelog.
   - If an error points to a file outside this task's list, fix it there and record the path in the SUMMARY.

4. Run `npm --prefix mobile run lint` and fix any finding.

5. Update mobile/README.md.
   - Step 6 of "Run it on your phone with Expo Go": Expo Go must show **SDK 58**, and the project uses SDK 58. Install or update Expo Go from the Play Store, where the SDK 58 Android build is Expo Go 58.0.7 or newer. An Expo Go that shows a different SDK says "incompatible". Remove the line that names the old SDK.
   - Add one plain-English sentence for the owner after step 5. When the app server starts it may print a yellow list of "expected version" packages. This is expected: those versions are younger than the project's 14-day safety rule and are taken after the dates in the quick-task approvals record. It does not stop the app.
   - In "Checks", explain that doctor:deps compares against the SDK 58 list inside the installed expo package. Replace the audit paragraph: the old decode-uri-component exception is closed by SDK 58, and the audit must show 0 high and 0 critical. Moderate findings are accepted only in dev tooling (glob, minimatch), as listed in the approvals record.
   - In "Adding a package", also point to .planning/quick/261218-ins-upgrade-mobile-app-from-expo-sdk-57-to-s/261218-ins-APPROVALS.md.
   - Set "Last checked" to 2026-12-18, all checks passed, SDK 58.

6. Append a "## Final gate (2026-12-18)" section to the approvals record. Include the result line of each of the seven checks, the test totals (384 passed), the audit totals, and the list of production files changed for testIDs or type fixes.

7. Run the full gate (the automated command below). Every command must exit 0.

Commit the README, approvals and type fixes with message "docs(mobile): Expo Go SDK 58 instructions and final gate (quick 261218-ins)". Do not edit AGENTS.md or STATE.md; the orchestrator updates them at the end of the session.
  </action>
  <verify>
    <automated>npm --prefix mobile run typecheck && npm --prefix mobile run lint && npm --prefix mobile run test && npm --prefix mobile run bundle && npm --prefix mobile run check:secrets && npm --prefix mobile run check:approved && npm --prefix mobile run doctor:deps && npm --prefix mobile audit --audit-level=high && git diff --exit-code -- mobile/tsconfig.json</automated>
    <human-check>Owner phone test, end of task:
1. Stop any old app server.
2. Start the API (README step 1) and run `npm --prefix mobile start`.
3. On the Android phone, install or update Expo Go from the Play Store; it must show SDK 58.
4. Scan the QR code. The app opens to the sign-in screen with no "incompatible" or red error screen.
5. Sign in as a member, open a category, add a product to the cart, and open an order with an invoice: "Download invoice" opens the share sheet with the PDF.</human-check>
  </verify>
  <acceptance_criteria>
- `grep -c 'await file.write' mobile/src/lib/invoice.ts` [HEAD=0 EXPECT==1 @dda8a06]
- `npm --prefix mobile run test -- --silent 2>&1 | grep -cE "^Tests: +384 passed, 384 total"` [HEAD=0 EXPECT==1 @dda8a06]
- `grep -c 'SDK 58' mobile/README.md` [HEAD=0 EXPECT>=2 @dda8a06]
- `grep -c 'show \*\*SDK 57\*\*' mobile/README.md` [HEAD=1 EXPECT==0 @dda8a06]
- `grep -c 'react-native-legacy-deep-imports' mobile/tsconfig.json` [HEAD=0 EXPECT==0 @dda8a06 GUARD MUTATION: adding the temporary RN deep-import opt-out to tsconfig]
- `grep -rnE '@ts-(ignore|expect-error|nocheck)' mobile/app mobile/src | wc -l` [HEAD=1 EXPECT<=1 @dda8a06 GUARD MUTATION: a new TypeScript suppression comment added to silence an upgrade error]
- `grep -c '^## Final gate' .planning/quick/261218-ins-upgrade-mobile-app-from-expo-sdk-57-to-s/261218-ins-APPROVALS.md` [HEAD=error:2 EXPECT==1 @dda8a06]
- All seven mobile checks plus the high/critical audit gate exit 0 in one run (automated command above)
  </acceptance_criteria>
  <done>The invoice share waits for the asynchronous write, proven by one new test (384 tests pass). typecheck and lint are clean with no suppressions and an unchanged tsconfig. The README tells the owner to use Expo Go for SDK 58. The approvals record has the final gate. All seven checks and the audit gate pass together. Three commits (RED test, GREEN fix, docs and types).</done>
</task>

</tasks>

<threat_model>
## Trust Boundaries

| Boundary | Description |
|----------|-------------|
| npm registry -> developer PC | About 1,180 third-party packages enter mobile/node_modules and the lockfile |
| app bundle -> phone (Expo Go) | Everything in the exported JavaScript bundle is readable by anyone who has the app |
| Expo online version service -> doctor:deps | A remote list that decides which versions count as correct |
| test tooling -> repository | A transform script rewrites 8 test files |

## STRIDE Threat Register

| Threat ID | Category | Component | Severity | Disposition | Mitigation Plan |
|-----------|----------|-----------|----------|-------------|-----------------|
| T-261218-SC | Tampering | npm install of the SDK 58 tree | high | mitigate | Exact pins; every pin re-checked as published on or before 2026-12-04; clean install with --ignore-scripts and --before=2026-12-05, so transitive packages are also 14 days old or more; check:approved enforces the exact direct list and the install-script allowlist (@parcel/watcher, fsevents only); registry legitimacy verified for the one new name (test-renderer); npm audit high/critical gate must exit 0 |
| T-261218-01 | Tampering | RNTL v14 migration tooling | high | mitigate | The official codemod (`npx codemod@latest`, unpinned remote code) is forbidden; the executor writes a local transform that uses only the already-approved typescript package, and the script is committed for review |
| T-261218-02 | Information disclosure | Exported Android bundle (mobile/dist) | high | mitigate | check:secrets must print "no secrets found" on the SDK 58 export; the executor never reads mobile/.env.local, backend/.env or admin/.env.local and never runs write_mobile_env.py |
| T-261218-03 | Denial of service | decode-uri-component through query-string through expo-router (03-APPROVALS exception) | medium | mitigate | SDK 58 removes the chain (query-string is gone from the dry-resolved tree); the audit gate exits 0 and the approvals record marks the exception closed |
| T-261218-04 | Tampering | Invoice PDF handed to the share sheet before the async write finishes | medium | mitigate | await file.write in mobile/src/lib/invoice.ts, plus a regression test that fails if sharing starts before the write settles |
| T-261218-05 | Elevation of privilege | doctor:deps switched to the offline (pinned-SDK) map | low | accept | The check still validates every SDK package against the SDK 58 map inside the pinned expo tarball (the same source of truth as 03/04-APPROVALS); the online drift is recorded with eligibility dates and the README tells the owner the start-up warning is expected |
| T-261218-06 | Tampering | Expo tooling rewriting mobile/tsconfig.json | low | mitigate | `git diff --exit-code -- mobile/tsconfig.json` is part of the Task 1 and Task 3 gates; a rewrite is restored from git |
</threat_model>

<source_audit>
| Source | Item | Covered by |
|--------|------|------------|
| GOAL | App opens in the current Play Store Expo Go (SDK 58) | Task 1 (pins, bundle), Task 3 (README, owner human-check) |
| CONTEXT (orchestrator facts) | Exact pins, 14-day rule, npm audit with no new high/critical | Task 1 steps 2, 3, 7 |
| CONTEXT | New approvals record and check-approved list | Task 1 steps 4, 9 |
| CONTEXT | tsconfig kept as committed | Task 1 step 6 and Task 3 gate |
| CONTEXT | Secrets never read; write_mobile_env.py not run | objective scope fence, T-261218-02 |
| CONTEXT | SDK 58 breaking changes for expo-router, expo-notifications, expo-file-system, expo-sharing, expo-web-browser, reanimated/worklets, jest-expo | context block sdk58_breaking_changes; Task 2 (jest-expo, RNTL), Task 3 (file-system, typings) |
| CONTEXT | No backend/admin changes, no database changes, existing branch only | objective scope fence |
| CONSTRAINT | All seven mobile checks and the audit gate pass | Task 3 automated verify |
| REQ | No phase requirement IDs (quick task); tracked as QUICK-261218-INS | frontmatter |
</source_audit>

<verification>
- Full gate from the repo root (Task 3 automated command): typecheck, lint, test, bundle, check:secrets, check:approved and doctor:deps all exit 0; `npm --prefix mobile audit --audit-level=high` exits 0; mobile/tsconfig.json is unchanged.
- `git diff --stat dda8a06 -- backend admin` prints nothing (no backend or admin change).
- `git log --oneline dda8a06..HEAD` shows the Task 1, Task 2 and Task 3 commits on gsd/quick-261218-expo-sdk-58.
</verification>

<success_criteria>
- mobile/package.json is on Expo SDK 58 with exact pins that are all 14 days old or more, recorded in 261218-ins-APPROVALS.md and enforced by check:approved.
- 384 mobile tests pass on Jest 30 and RNTL 14; none skipped or deleted.
- The audit shows 0 high and 0 critical; the old exception is closed.
- The README tells the owner to use Play Store Expo Go for SDK 58.
- Owner phone test: QR scan opens the app in Expo Go SDK 58 (human-check at the end).
</success_criteria>

<output>
Create `.planning/quick/261218-ins-upgrade-mobile-app-from-expo-sdk-57-to-s/261218-ins-SUMMARY.md` when done
</output>
