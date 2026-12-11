---
phase: 03-member-app-cart-checkout-orders
plan: 16
subsystem: mobile
tags: [expo-router, secure-store, account-request, gstin, offline, accessibility]
status: complete

requires:
  - phase: 03-member-app-cart-checkout-orders
    provides: 03-05 public /account-requests endpoints; 03-12 Login, secure storage, api client, toast; 03-14 offline state and OfflineFrame; 03-15 router.dismissTo pattern
provides:
  - Request account and Request status screens in the signed-out stack
  - src/api/requests.ts (submitRequest, fetchRequestStatus, getSavedToken, getSavedForm, clearRequest)
  - src/lib/gstStates.ts (38 states, GSTIN pattern and check letter) and SelectField with OptionSheet
  - Login request entry, waiting-request Callout and banned-sign-in redirect
  - OfflineFrame mounted once in the root layout (covers signed-out screens)
affects: [03-17 phone test (AUTH-08 end to end on the owner's phone)]

actuals:
  tokens: 21900
  tasks: 2
  commits: 2
plan_head_before: a4ad1b01b52a60a213e7b3362b3dc9411fa0a4e2
plan_head_after: eafd9ed42b233ce1f5f2fdff5e3a7ad5fa35a356

tech-stack:
  added: []
  patterns:
    - "Public (signed-out) calls go through their own small fetch that never adds the bearer credential header, but share the offline bookkeeping of the signed-in client"
    - "Polling only while a screen is in front: useFocusEffect plus setInterval, quiet polls never replace good content with an error"
    - "A form keeps a ref and a y-position per field so the first invalid field is focused and scrolled to"

key-files:
  created:
    - mobile/app/(auth)/_layout.tsx
    - mobile/app/(auth)/request-account.tsx
    - mobile/app/(auth)/request-status.tsx
    - mobile/src/api/requests.ts
    - mobile/src/lib/gstStates.ts
    - mobile/src/components/SelectField.tsx
    - mobile/src/auth/requests.test.tsx
  modified:
    - mobile/app/(auth)/login.tsx
    - mobile/app/_layout.tsx
    - mobile/app/(app)/_layout.tsx
    - mobile/src/components/ui.tsx
    - mobile/src/auth/screens.test.tsx
    - mobile/src/components/checkout.test.tsx

key-decisions:
  - "Log in now and Back to log in use router.dismissTo('/login'), so Login is reused from the stack and the username reaches it as a param; Login also reacts to a changed param"
  - "Apply again and Request an account (unknown token) use router.replace, so the stack never grows a second status screen"
  - "clearRequest removes both the token and the saved form: after approval or an unknown token the personal details have no further use on the phone"
  - "One GSTIN message (the check-letter text) covers a bad shape, a wrong state prefix and a wrong check letter, as the plan lists a single GSTIN message"
  - "The root layout starts the offline recovery loop only while nobody is a member; the member loop (with the refetch) stays in (app)/_layout so it never runs twice"

patterns-established:
  - "TextField takes an optional inputRef so a form can move focus with the keyboard's Next key"

requirements-completed: [AUTH-08, APP-01]

duration: 1 session
completed: 2026-12-10
---

# Phase 3 Plan 16: App account request and request status Summary

**A new retailer asks for an account from the phone with the username and password they chose, watches the request move from Pending to "Your account is ready" (or reads the shop's reason and applies again), and nothing in the app grants access until the shop accepts.**

## Performance

- **Tasks:** 2 (tracer, then one TDD task)
- **Commits:** 2 (`7518a3d`, `eafd9ed`)
- **Mobile tests:** 216 passing (187 before, 29 new in `requests.test.tsx`)

## Accomplishments

- **Request account (AUTH-08, D-13).** Header "Request an account" with "Back to log in", the intro, "* Required", then Business name, Contact person, Phone (phone-pad, "+91 98400 00001" accepted and sent as 10 digits), E-mail (hint), GSTIN (optional, upper-cased, hint), Address (multiline, 500 with a counter from 400), State (`SelectField`, 38 states, search box), Username, Password and Confirm password. "Send request" ("Sending request…") is the only primary. The honeypot `website` exists only in state: never drawn, never focusable, sent as "".
- **Client checks mirror the server** and name the first invalid field and scroll to it: "Enter business name.", "Choose state.", "Enter a 10-digit mobile number.", "Enter an e-mail address like name@example.com.", the GSTIN check-letter text (bad shape, state prefix that is not the chosen state, wrong check letter), "At least 10 characters.", the 72-byte limit, "The two passwords do not match." The server stays the authority: 409 puts "That username is already taken. Choose another." on Username; a 422 is mapped to its field from the end of `loc`, keeping the server's "Did you mean ...?" e-mail suggestion; 503, 429, network and 5xx show a Callout; offline shows the offline toast. Values stay in every case.
- **Secure storage (T-03-81, T-03-82).** After a 201 the status token is stored first, then the form without passwords, both through `chunkedSecureStorage`. The test asserts no stored value contains the password and the saved form has no password keys.
- **Request status (A4).** Asks on open, every 60 seconds while in front (`useFocusEffect`, stops on leaving), and on "Check status again". Pending ("Request sent" with the Pending chip), Approved ("Your account is ready", "Log in now" clears the token and opens Login with the username filled), Rejected ("Reason from the shop" card, "No reason was given." for a null reason, "Apply again" opens the form filled from the phone with both passwords blank), unknown token (401: cleared, "Request an account"), network or server error (ErrorState "We could not check your request"). A failed 60-second poll never replaces good content. With no saved token it goes to Login without any call. A long reason wraps in its card and the screen scrolls.
- **Login.** "New shop? Ask for an account here." and an outline "Request an account"; the warning Callout "You have an account request waiting." with "Check request status" only while a token is on the phone (read again whenever Login comes back in front); a not-active sign-in with a saved token opens Request status; a `username` param pre-fills the field; Next moves from Username to Password.
- **Offline banner at the root (T-03-83 side effect, UI-12).** `OfflineFrame` now wraps the root stack, so Login, Request account and Request status show it. The recovery loop (GET /health every 10 s) also runs while signed out; the member loop stays in `(app)/_layout`.
- **No bearer credential header.** `requests.ts` has its own small fetch; `grep -ci Authorization` is 0 and the test asserts no such header on either call (T-03-83).

## Task Commits

1. **Task 1 (tracer): request from Login, follow it to acceptance** - `7518a3d` (feat)
2. **Task 2: offline banner covers the signed-out screens** - `eafd9ed` (feat)

## Verification

From `mobile/`: `typecheck`, `lint`, `test` (216 passing, 8 suites), `bundle` (Android export), `check:secrets` ("no secrets found") and `check:approved` ("approved: ok") exit 0. Acceptance greps: `X-Status-Token` 1, `Authorization` 0, "Request an account" in login 1, two-digit state codes 39 (the 38 state pairs plus the example "33" in a comment), "No reason was given." 1, the 409 sentence 1, `OfflineBanner` in the root layout 1 (the import). No package was added, so `npm audit` was not re-run and the accepted `decode-uri-component` exception is unchanged. Nothing was exercised against the live API: no `.env.local` exists and `write_mobile_env.py` was not run.

## Deviations from Plan

### 1. [Process] Task boundaries are not file-exact and Task 2 had no RED step
I wrote the screens and the validation in Task 1, because the form, its checks and the status states are the same files. The whole test file (tracer plus every Task 2 behaviour) went into the Task 1 commit and passed on first run, so there was never a red run. Task 2's commit holds only the layout move and the one test it changed. As a consequence the Task 1 commit alone contains one test (the root-layout offline banner) that needs the Task 2 commit to pass; the tree at HEAD passes everything.

### 2. [Rule 3 - Blocking] A 14th file, `mobile/app/(auth)/_layout.tsx`
Without a layout the signed-out group has no stack of its own, so Android back and the swipe gesture would not step Login, Request account and Request status. A 9-line `Stack` layout fixes that. The expo-router navigation itself cannot run in Jest, so the routing is reasoned and covered only against a mock router; it is on the phone-test list.

### 3. [Rule 3 - Blocking] `ui.tsx` gained two additive optional props (not in the plan's file list)
`TextField` takes `inputRef` so Next can move focus to the next field (03-12 noted this gap); `ErrorState` takes `title` because the plan's heading "We could not check your request" cannot be built from "We could not load {things}". Nothing else in `ui.tsx` changed.

### 4. [Rule 3 - Blocking] Two earlier tests were adjusted
`screens.test.tsx` now mocks `useLocalSearchParams`, `useFocusEffect` and `getSavedToken` (Login uses them now). `checkout.test.tsx`'s member-layout polling test wraps `AppLayout` in `OfflineFrame`, because the frame moved to the root layout and the test still needs the banner to prove the polling clears it.

### 5. [Process] Request chip kept local
The Pending chip is drawn inside `request-status.tsx` with the existing warning chip colours rather than adding a request chip to `status.tsx`, which is not in this plan's file list.

### 6. [Process] Commit trailer
The orchestrator's rules file asks for `Claude Opus 5.5`; the model actually running is Sonnet 5.5, as in 03-13 to 03-15. The commits first carried the Opus line and were rewritten (local, unpushed, before anything depended on them) to the Sonnet line plus the `Claude-Session` line.

## Auth Gates

None.

## Known Stubs

None. No entry added to `.planning/WINDOWS.md`.

## Threat Flags

None new. T-03-81 (token only in secure storage, cleared on approve-and-log-in and on 401), T-03-82 (saved form excludes passwords, asserted), T-03-83 (no bearer credential header, grep gate and test) and T-03-85 (60 s interval only while focused, stopped on leaving, terminal states stop asking) are mitigated and tested. T-03-84 accepted as planned. T-03-SC: no package added.

## Human check (end of phase, owner phone test)

Request an account with a new username, accept it on the admin Requests screen, see "Your account is ready", and log in with the chosen password; request another and reject it with a reason, read the reason and use "Apply again". Backstops no test can prove: on a small phone with the keyboard open the focused field scrolls into view, Next moves field to field and Go on Confirm password sends; the State sheet opens and closes with Android back; the swipe or back button steps Request status to Login; `router.dismissTo("/login")` brings Login back with the username filled (only tested against a mock router); an offline phone shows the banner on Login and the banner clears when the connection returns.

## Self-Check: PASSED

- Files exist: request-account.tsx, request-status.tsx, (auth)/_layout.tsx, requests.ts, gstStates.ts, SelectField.tsx, requests.test.tsx (created) and the six modified files.
- Commits `7518a3d` and `eafd9ed` are ancestors of HEAD; `git rev-list --count a4ad1b0..HEAD` was 2 before this SUMMARY.
