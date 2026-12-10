---
phase: 03-member-app-cart-checkout-orders
plan: 06
subsystem: api
tags: [fastapi, admin, account-requests, supabase-admin, audit, device-tokens, members-guard]

requires:
  - phase: 03-member-app-cart-checkout-orders
    provides: AccountRequest rows and the public request routes (03-05), Notifier seam and AccountApprovedEvent (03-04), AccountRequest model (03-01)
provides:
  - GET /admin/account-requests (list), GET /admin/account-requests/{id}, POST .../approve, POST .../reject, the decision half of AUTH-08 (D-13, D-14)
  - approve_request, reject_request, get_request, list_requests in services/account_requests.py
  - Members API guard: pending-request profiles are hidden and immutable there (Pitfall 8)
  - Device-token deletion on deactivation (NTF-01, D-12)
affects: [03-10 admin Requests screen (uses the contract as written), 03-16 mobile status screen (reads the rejection reason)]

actuals:
  tokens: 21000
  tasks: 3
  commits: 5
plan_head_before: 6f70f21ea8a9e8a5d75f095084b637cafdf03ffd
plan_head_after: a13c085ef6afd536dc9fb5d17c2c35d88de2ba9d

tech-stack:
  added: []
  patterns:
    - "A decision calls Supabase first and changes the database only after it succeeds, in one commit under a row lock"
    - "A pending profile is excluded with one SQL EXISTS test shared by list, read and the target lock"

key-files:
  created:
    - backend/app/routers/admin_account_requests.py
    - backend/tests/test_admin_account_requests.py
  modified:
    - backend/app/services/account_requests.py
    - backend/app/services/accounts.py
    - backend/app/main.py
    - backend/tests/test_admin_members.py
    - backend/tests/test_deny_by_default.py

key-decisions:
  - "Reject only deletes the profile when it is still inactive and a member, so a request whose profile was somehow activated never takes a live account with it"
  - "A request whose profile row is gone is refused on approve with 409 profile_missing instead of unbanning a user with no profile"
  - "The acceptance e-mail is queued through run_safely, the same second line of defence the order push uses"

patterns-established:
  - "Admin list sorts map the public key requested_at to the created_at column"

requirements-completed: []
requirements-partial: [AUTH-08, NTF-01]  # AUTH-08 NOT ticked, as instructed; the Requests screen (03-10) and the app screens (03-16) remain

coverage:
  - id: D1
    description: "Accept: Supabase unban first, profile active, request approved with decided_by and decided_at, audit row, retailer signs in with the chosen password, e-mail event queued after commit with email_queued"
    requirement: "AUTH-08"
    verification:
      - kind: integration
        ref: "backend/tests/test_admin_account_requests.py::test_accepting_a_request_lets_the_retailer_sign_in_and_queues_the_email"
        status: pass
    human_judgment: false
  - id: D2
    description: "Reject with optional reason of at most 500 characters: auth user and inactive profile deleted, reason kept and shown by the app status call, username can apply again; blank is null, 501 and extra fields are 422"
    requirement: "AUTH-08"
    verification:
      - kind: integration
        ref: "backend/tests/test_admin_account_requests.py (reject tests)"
        status: pass
    human_judgment: false
  - id: D3
    description: "A decided request answers 409 not_pending for every approve/reject pair; a failed unban or auth delete is 502 auth_unavailable and leaves the request pending; each decision is audited once with the acting admin"
    requirement: "AUTH-08"
    verification:
      - kind: integration
        ref: "backend/tests/test_admin_account_requests.py (not_pending and 502 tests)"
        status: pass
    human_judgment: false
  - id: D4
    description: "List is 25 per page, pending oldest first by default, newest first otherwise, filter by status, literal search on business, contact and username, sort allow-list; detail shows every field and no key with password or token; member token 403 and no token 401 on all four routes"
    requirement: "AUTH-08"
    verification:
      - kind: integration
        ref: "backend/tests/test_admin_account_requests.py (list, search, detail and access tests)"
        status: pass
    human_judgment: false
  - id: D5
    description: "A pending-request profile is not on the Members list, its detail is 404, and activate, edit, reset-password and deactivate answer 409 pending_request with no Supabase call; after acceptance it behaves as a normal member"
    requirement: "AUTH-08"
    verification:
      - kind: integration
        ref: "backend/tests/test_admin_members.py::test_every_member_mutation_on_a_pending_profile_is_409_and_calls_nothing"
        status: pass
    human_judgment: false
  - id: D6
    description: "Deactivating a member deletes that member's device tokens in the same commit and leaves other members' tokens"
    requirement: "NTF-01"
    verification:
      - kind: integration
        ref: "backend/tests/test_admin_members.py::test_deactivating_a_member_deletes_their_device_tokens_only"
        status: pass
    human_judgment: false
  - id: D7
    description: "Acceptance against live Supabase (a real unban and a real sign-in) and a real SMTP e-mail"
    requirement: "AUTH-08"
    verification:
      - kind: manual
        ref: "Not run: no live Supabase or SMTP call is allowed here. The adapter is pinned by earlier plans over httpx.MockTransport; first real use is the end-of-phase owner test"
        status: not-run
    human_judgment: true

duration: 25min
completed: 2026-12-10
status: complete
---

# Phase 3 Plan 06: Admin accept and reject of account requests Summary

**The owner can accept or reject a retailer's account request from the server side: accepting unbans the Supabase user, activates the profile, audits the decision and queues an e-mail naming the username after commit; rejecting deletes the auth user and the inactive profile, keeps the reason for the app and frees the username, and the Members screen can no longer touch a profile that is still waiting on a request.**

## Performance

- **Duration:** about 25 min, of which the full backend suite was about 18 min
- **Completed:** 2026-12-10
- **Tasks:** 3 (1 tracer, 2 TDD)
- **Files:** 2 created, 5 modified (one more than the plan's list: `tests/test_deny_by_default.py`)

## Accomplishments

- `approve_request`: locks the request row (`with_for_update`), requires `pending` (409 `not_pending`), calls `set_banned(user_id, False)` FIRST (any `AuthAdminError` is 502 `auth_unavailable`, nothing changed), then activates the profile, marks the request approved with `decided_by` and `decided_at`, writes the `account_request.approve` audit row, one commit. The route queues `AccountApprovedEvent(email, username, business_name)` through `run_safely` after the commit and returns `email_queued` from `notifier.email_configured`.
- `reject_request`: same lock and pending check, then `delete_user` FIRST (502 on failure, request stays pending), then deletes the inactive profile, stores the reason (blank becomes null) and writes `account_request.reject` with `reason_given`. The pending partial unique index frees the username, so the same person can apply again; the app's status call answers `rejected` with the reason.
- `list_requests` and the list route: status `pending | approved | rejected | all` (default pending), pending oldest first and the rest newest first, sort allow-list `requested_at`, `-requested_at`, `business_name`, `q` up to 64 characters matched literally on business, contact and username, 25 per page. The detail adds GSTIN, address, state, reject reason and `decided_by_username`; the response models list their fields explicitly, so no password and no token or hash can appear.
- Members guard in `services/accounts.py`: one SQL EXISTS test for "waiting on a pending request" excludes those profiles from `list_accounts` and `get_account` (404) and makes `_lock_target` raise 409 `pending_request` before any Supabase call, which covers activate, update, reset-password and deactivate.
- `deactivate_account` deletes the member's `DeviceToken` rows in the same commit as the deactivation.

## Task Commits

1. **Task 1 (tracer): accept a request, the retailer signs in, the e-mail is queued** - `c656e82` (feat)
2. **Task 2: reject with a reason, list and read** - `77503d4` (feat). The behaviour tests were written first and the reject route was missing (RED), then implemented.
3. **Task 3: Members guard and device-token clean-up** - `5224e43` (feat). Tests first: 3 of the 6 new tests failed before the change.
4. Follow-ups: `df6e1f4` (test: pins the not_pending message, plan needed two mentions), `a13c085` (style: one wrapped long line).

**Plan metadata:** the docs commit that holds this SUMMARY, STATE.md, state.json and ROADMAP.md.

## Verification

- Task 1: `pytest test_admin_account_requests.py test_deny_by_default.py --require-db`: 62 passed, 0 skipped
- Task 2: `pytest test_admin_account_requests.py test_account_requests.py --require-db`: 89 passed then 1 test-side fix (the fixture rejects with a reason, the detail test had asserted none), re-run green
- Task 3: `pytest test_admin_members.py test_admin_account_requests.py --require-db`: 70 passed, 0 skipped; `ruff check backend --no-cache`: All checks passed
- Full suite `pytest backend/tests --require-db`: 1119 passed, 0 skipped, 0 failed (18 min 5 s)
- Acceptance greps: `admin_account_requests.router` in main.py 1; `def approve_request` 1; `email_queued` in the router 2; `def reject_request` 1; `not_pending` in the test file 2; `max_length=500` in the router 1; `pending_request` in accounts.py 3 and in test_admin_members.py 1 (the code is asserted in a loop); `DeviceToken` in accounts.py 2
- No migration, no live database change, no live Supabase call, no package added; backend/.env never read, printed or committed

## Decisions Made

See key-decisions above.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 2 - Missing critical functionality] Reject deletes only a profile that is still an inactive member; approve refuses a request whose profile is gone**
- **Found during:** Task 1 and Task 2
- **Issue:** the plan did not say what happens if the profile no longer matches the request. Unbanning a user with no profile, or deleting an already-activated profile, would be a wrong or destructive outcome.
- **Fix:** approve answers 409 `profile_missing` (before any Supabase call); reject only deletes a profile that is inactive and a member.
- **Files modified:** backend/app/services/account_requests.py
- **Committed in:** c656e82, 77503d4

**2. [Rule 1 - plan list] `tests/test_deny_by_default.py` was edited although it is not in `files_modified`**
- **Why:** its "sees every known route" list now also names the three new admin account-request routes, so a vacuous walk of the new router would be caught. No walker logic changed; the admin walkers cover the new routes automatically.
- **Committed in:** c656e82, 77503d4

---

**Total deviations:** 2 minor. No scope change, no new package, no migration.

## Authentication Gates

None.

## Known Stubs

None.

## Threat Flags

None. The four new routes are exactly the surface in the plan's threat model (T-03-36 to T-03-41): under `admin_only` with member-token and no-token tests (T-03-36), pending exclusion and 409 before any Supabase call (T-03-37), Supabase first with one commit, row lock and 409 `not_pending` (T-03-38), audit rows with the admin as actor plus `decided_by` and `decided_at` (T-03-39), explicit response models with a no "password" or "token" key test (T-03-40), device tokens deleted on deactivation (T-03-41).

## Issues Encountered

- The full backend suite takes about 18 minutes, so it ran in the background.
- Windows reports LF-to-CRLF warnings on new files (`core.autocrlf=true`); commits are unaffected.

## User Setup Required

None.

## Next Phase Readiness

- 03-10 (admin Requests screen) can use the contract as written: `GET /admin/account-requests` returns `Page[AccountRequestRow]`, the detail returns `AccountRequestOut`, approve returns `{request, email_queued}`, reject takes `{reason: string | null}`, and the error codes are `not_pending`, `auth_unavailable`, `profile_missing`, `not_found`.
- The Members screen (03-09/03-10) can rely on `pending_request` (409) and on pending profiles being absent from its list.
- AUTH-08 was NOT ticked in REQUIREMENTS.md, as instructed.

## Self-Check: PASSED

- FOUND: backend/app/routers/admin_account_requests.py, backend/tests/test_admin_account_requests.py, backend/app/services/account_requests.py, backend/app/services/accounts.py
- FOUND commits: c656e82, 77503d4, 5224e43, df6e1f4, a13c085
