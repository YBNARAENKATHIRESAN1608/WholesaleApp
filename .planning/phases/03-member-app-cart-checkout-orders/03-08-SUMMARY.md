---
phase: 03-member-app-cart-checkout-orders
plan: 08
subsystem: admin
tags: [react, tanstack-query, supabase-auth, gstin, vitest]

requires:
  - phase: 02-catalogue-stock-admin-panel
    provides: AuthProvider, Members form, gstStates helpers (carry-overs AR-09, IN-02, member GSTIN check digit)
provides:
  - One endSession helper in AuthProvider; every admin session end empties the query cache
  - Member form check-digit validation with the UI-SPEC B5 message and a valid example hint
affects: [admin screens added in later Phase 3 plans]

actuals:
  tokens: 9000
  tasks: 2
  commits: 2
plan_head_before: fb2bca3ea25e5a0f6ea1ee1a5eae5f86546dc1bb
plan_head_after: f4382334b7970af9105229983ab6d9902dac23b3

tech-stack:
  added: []
  patterns:
    - "Session end = queryClient.clear() then setState, in one callback (endSession) that accepts a state or an updater"

key-files:
  created:
    - admin/src/auth/AuthProvider.test.tsx
  modified:
    - admin/src/auth/AuthProvider.tsx
    - admin/src/lib/gstStates.ts
    - admin/src/pages/members/MemberFormPage.tsx
    - admin/src/pages/members/MemberFormPage.test.tsx

key-decisions:
  - "Settings page keeps its owner-accepted GSTIN messages (02-UAT-FIX item 1); only the Members form uses the B5 wording"
  - "endSession also takes an updater function so the SIGNED_OUT listener keeps any notice already on screen"

requirements-completed: [AUTH-08]
status: complete
---

# Phase 3 Plan 08: Admin carry-overs Summary

**Every admin session end now empties the in-memory query cache through one `endSession` helper, and the Members form refuses a GSTIN whose check letter is wrong.**

## Accomplishments

- `AuthProvider.endSession` clears the query cache and then sets the signed-out state. It is used by the SIGNED_OUT listener, the expired-session path with no unsaved form, the start-up check (no session, 403, 401), sign-in failures, `recheck`, `signOut` and `reauthLogout`. A small `applyOutcome` routes any signed-out answer from `checkAdminSession` through it. The dirty-form re-auth behaviour and the notices are unchanged.
- `AuthProvider.test.tsx` holds five tests, one per path: SIGNED_OUT, 401 after refresh, start-up 403, start-up 401, and explicit log out. The first four failed before the change (cache still held the seeded query).
- `GSTIN_CHECK_MESSAGE` exported from `gstStates.ts` (same text as the backend). The member form checks the shape first, then `gstinChecksumOk`. Hint now reads "Leave blank if the shop is not GST registered. Example: 33ABCDE1234F1Z7." The test fixture GSTIN is `33ABCDE1234F1Z7`; a new test covers the hint and a blank GSTIN.

## Task Commits

1. Task 1 (tracer): `998e5d4` feat(03-08): clear the query cache on every admin session end
2. Task 2: `f438233` feat(03-08): member form checks the GSTIN check digit

## Deviations from Plan

- The tracer feedback gate: the run is a sequential auto-chain executor; the Task 1 tests were re-run end to end (src/auth, 47 tests pass) before Task 2 and again in the full suite (441 pass).
- Task 2 is marked tdd, but the new tests and the implementation were written in the same step, so there is no separate failing-test commit. The check-digit test would fail without the change (the old form accepted `...Z5`).
- The SIGNED_OUT listener goes through `endSession` with an updater function, not a plain state, so the existing notice is preserved. A first attempt using a ref read during render raised a React lint warning and was replaced.

Otherwise, the plan was executed as written.

## Deliberate choice

`SettingsPage.tsx` is untouched (`git diff` against the plan base is empty). Its GSTIN messages were requested and accepted by the owner in 02-UAT-FIX item 1, so GSTIN wording differs between Settings and the Members form on purpose (T-03-50, accepted).

## Verification

- `npm --prefix admin run test`: 25 files, 441 tests pass
- `npm --prefix admin run lint`: no errors (only the warnings that were already there, none in AuthProvider)
- `npm --prefix admin run build`: exit 0
- `npm --prefix admin run check:approved`: approved: ok
- Acceptance greps: `endSession` in AuthProvider.tsx (15), `SIGNED_OUT` in the test (several), `gstinChecksumOk` in the member form (2), fixture `gstin: "33ABCDE1234F1Z7"` (1)

## Known Stubs

None.

## Threat Flags

None. No new endpoints or trust boundaries.

## Self-Check: PASSED

- `admin/src/auth/AuthProvider.test.tsx` found; commits `998e5d4` and `f438233` are on the branch.
