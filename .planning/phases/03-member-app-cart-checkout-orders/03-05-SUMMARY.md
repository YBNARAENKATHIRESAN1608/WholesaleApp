---
phase: 03-member-app-cart-checkout-orders
plan: 05
subsystem: api
tags: [fastapi, public-routes, rate-limit, honeypot, supabase-admin, deny-by-default, account-requests]

requires:
  - phase: 03-member-app-cart-checkout-orders
    provides: AccountRequest model and Profile.email (03-01), GSTIN check digit in normalise_gstin (03-07), Notifier seam and AccountApprovedEvent (03-04)
provides:
  - POST /account-requests and GET /account-requests/status, the public request half of AUTH-08 (D-13)
  - AuthAdmin.create_user(..., banned=False) on the Protocol and both adapters (Supabase sends ban_duration in the same call)
  - KeyedRateLimiter plus two fail-closed public-route dependencies, three new settings
  - services/emailcheck.py (check_email), shared by the business settings and the request form
  - Deny-by-default walkers for four reviewed public routes, with a limiter walker, a no-authenticate walker and canaries
affects: [03-06 admin accept/reject (reads AccountRequest, token_hash, reject_reason), 03-16 mobile request and status screens]

actuals:
  tokens: 33000
  tasks: 3
  commits: 3
plan_head_before: eca645d2a8cabea9a2b8de39759c5c4b7ea7852a
plan_head_after: 50f05bc21a7601d14a9e77f51fc0c866771b3d36

tech-stack:
  added: []
  patterns:
    - "A public route lists its rate limiter as a route-level dependency, so it runs before the database and before any other dependency"
    - "Public-route walker takes the public set as a parameter, so a canary can widen it without touching PUBLIC_ROUTES"
    - "Tests build a fresh app per client so rate-limit buckets never leak between tests"

key-files:
  created:
    - backend/app/services/account_requests.py
    - backend/app/routers/account_requests.py
    - backend/app/services/emailcheck.py
    - backend/tests/test_account_requests.py
  modified:
    - backend/app/core/ratelimit.py
    - backend/app/core/config.py
    - backend/app/services/auth_admin.py
    - backend/app/routers/admin_settings.py
    - backend/app/main.py
    - backend/tests/test_deny_by_default.py
    - backend/tests/test_auth_admin.py
    - backend/.env.example

key-decisions:
  - "An orphaned auth user (no profile) is adopted banned-first: set_banned(True) and only then update_password, so it never holds the requester's password while unbanned (the plan said update then ban)"
  - "The honeypot tripped, the 429 and the cap all count the request against the per-address limiter, because the limiter is the first dependency"
  - "Both public routes send Cache-Control no-store (the plan required it on the 201; the status answer is just as private)"
  - "The 16 KiB cap uses FastAPI's route option max_body_size (as admin_csv and admin_images do); a chunked body over the cap is also 413, proven by a test"

patterns-established:
  - "No request body, password, token, e-mail or phone is logged; a caplog test exercises success, honeypot, 422, 502 and unknown-token paths"

requirements-completed: []
requirements-partial: [AUTH-08]  # request half only; accept/reject is 03-06 and the app screens are 03-16. NOT ticked, as instructed.

coverage:
  - id: D1
    description: "A public request creates a banned auth user, an inactive member profile and a pending row holding only the token hash; signing in with the chosen password is refused; status answers pending"
    requirement: "AUTH-08"
    verification:
      - kind: integration
        ref: "backend/tests/test_account_requests.py::test_a_request_is_pending_banned_and_inactive"
        status: pass
    human_judgment: false
  - id: D2
    description: "Spam guards: 5/hour submit and 30/minute status limits (fail closed), 16 KiB body cap (413, also chunked), honeypot creates nothing, 100-pending cap gives 503 requests_closed, taken username gives 409"
    requirement: "AUTH-08"
    verification:
      - kind: integration
        ref: "backend/tests/test_account_requests.py (rate limit, body cap, honeypot, pending cap and username tests)"
        status: pass
    human_judgment: false
  - id: D3
    description: "Strict validation: extra fields (role) refused with 422, e-mail required with provider-typo suggestion, GSTIN format, state prefix and check digit, password 10 to 72 bytes, username format"
    requirement: "AUTH-08"
    verification:
      - kind: integration
        ref: "backend/tests/test_account_requests.py (strict validation tests)"
        status: pass
    human_judgment: false
  - id: D4
    description: "Compensation and adoption: an auth failure or a database failure after create_user leaves no profile, request or auth user; a leftover auth user is adopted and stays banned"
    requirement: "AUTH-08"
    verification:
      - kind: integration
        ref: "backend/tests/test_account_requests.py::test_a_database_failure_after_the_auth_user_exists_deletes_it"
        status: pass
    human_judgment: false
  - id: D5
    description: "Status answers only status and reason (reason only when rejected); missing, malformed or unknown token is 401 invalid_status_token; a token opens only its own request; logs hold none of password, token, e-mail or phone"
    requirement: "AUTH-08"
    verification:
      - kind: integration
        ref: "backend/tests/test_account_requests.py (status and log hygiene tests)"
        status: pass
    human_judgment: false
  - id: D6
    description: "PUBLIC_ROUTES holds exactly four routes; walkers expect 200/401/401/503 on the public set, every account-request route depends first on its limiter, none depends on authenticate, canaries catch a limiter-less public route"
    requirement: "AUTH-08"
    verification:
      - kind: integration
        ref: "backend/tests/test_deny_by_default.py"
        status: pass
    human_judgment: false
  - id: D7
    description: "Supabase adapter creates the requester banned in one POST (ban_duration 876000h, email_confirm); local adapter stores banned and refuses sign-in until unbanned"
    requirement: "AUTH-08"
    verification:
      - kind: unit
        ref: "backend/tests/test_auth_admin.py::test_create_user_banned_is_one_call_with_a_ban_duration"
        status: pass
    human_judgment: false
  - id: D8
    description: "A real request against live Supabase (a banned user created by the real Admin API call)"
    requirement: "AUTH-08"
    verification:
      - kind: manual
        ref: "Not run: the plan forbids live Supabase calls here. The adapter is pinned over httpx.MockTransport; first real use is the end-of-phase owner test"
        status: not-run
    human_judgment: true

duration: 70min
completed: 2026-12-10
status: complete
---

# Phase 3 Plan 05: Public account requests Summary

**A new retailer can ask for an account with no login: the request creates a banned Supabase user, an inactive member profile and a pending row that holds only a hash of the status token, behind a per-address limiter, a 16 KiB body cap, a honeypot and a 100-request cap, and the deny-by-default walkers now pin exactly four reviewed public routes.**

## Performance

- **Duration:** about 70 min, of which the full backend suite was about 17 min
- **Completed:** 2026-12-10
- **Tasks:** 3 (1 tracer, 1 TDD, 1 auto)
- **Files:** 12 in `backend/` plus this SUMMARY (the plan's list; no extra file)

## Accomplishments

- `POST /account-requests` (public): limiter first, then body validation (`extra="forbid"`, no role field), then `get_db`; 201 `{status: "pending", token}` with `Cache-Control: no-store`. Phone, GSTIN (format, state prefix, check digit) and username reuse the `accounts.normalise_*` functions; the e-mail goes through the shared `check_email`; the password is 10 to 72 UTF-8 bytes.
- `GET /account-requests/status` (public): limiter, then the `X-Status-Token` dependency (20 to 128 characters of `[A-Za-z0-9_-]`, else 401 `invalid_status_token`), then the database. Only `{status, reason}` comes back, the reason only when rejected.
- `submit_request`: honeypot first (a fresh random token, nothing created, one fixed log line), then the pending cap (503 `requests_closed`), the `user:<name>` advisory lock, the taken-username check (profile or pending request, 409), `create_user(..., banned=True)`, orphan adoption, then the inactive member profile, the pending request and the audit row in one commit, with `delete_user` compensation on any failure.
- `AuthAdmin.create_user(email, password, *, banned=False)`: Supabase adds `"ban_duration": "876000h"` to the same POST; the local store keeps `"banned": true` so `verify_password` refuses the account.
- `KeyedRateLimiter`, `enforce_account_request_rate_limit`, `enforce_request_status_rate_limit` (fail closed with 503 `rate_limit_unavailable`, log the class name only); settings `RATE_LIMIT_ACCOUNT_REQUEST` (5/hour), `RATE_LIMIT_REQUEST_STATUS` (30/minute), `ACCOUNT_REQUEST_MAX_PENDING` (100, range 1 to 10000).
- `services/emailcheck.py`: the settings router's e-mail rules, moved (not copied); `admin_settings.py` now calls `check_email` and its tests pass unchanged.
- `PUBLIC_ROUTES` has four entries. `find_open_routes` uses the `PUBLIC_UNAUTHENTICATED_STATUS` map (health 200, webhook 401, status 401, submit 503). New walkers: every account-request route depends on its limiter and as its first dependency; no public route depends on `authenticate`; a public route without a limiter is reported (plus a canary where the only dependency is `get_current_user`). The "sees every known route" list gained GET /cart, POST /orders, GET /home, PUT /me/device, GET /admin/orders and the two new routes.

## Task Commits

1. **Task 1 (tracer): requests, banned create, keyed limiters, four-route walkers** - `63fc671` (feat)
2. **Task 2: guards and the shared e-mail check** - `f7fca80` (feat). The behaviour tests were written before `emailcheck.py` existed; the run before the refactor failed on the typo-suggestion test (the one behaviour that needed the shared check), and on a test of mine that used state code 99, which is a real GST code.
3. **Task 3: adapter tests and .env.example names** - `50f05bc` (feat)

**Plan metadata:** the docs commit that holds this SUMMARY, STATE.md, state.json and ROADMAP.md.

## Verification

- Task 1: `pytest test_account_requests.py test_deny_by_default.py --require-db`: 59 passed, 0 skipped
- Task 2: `pytest test_account_requests.py test_admin_settings.py --require-db`: 196 passed, 0 skipped
- Task 3: `pytest test_auth_admin.py`: 41 passed
- Plan acceptance set `pytest test_account_requests.py test_deny_by_default.py test_auth_admin.py test_admin_settings.py --require-db`: covered by the full run below
- Full suite `pytest backend/tests --require-db`: 1088 passed, 0 skipped, 0 failed (16 min 54 s)
- `ruff check backend --no-cache`: All checks passed
- Acceptance greps: `("POST", "/account-requests")` in main.py 1; old pinned-set test name 0; `PUBLIC_UNAUTHENTICATED_STATUS` 3; `banned: bool = False` in auth_admin.py 3; `class KeyedRateLimiter` 1; `def check_email` 1; `^COMMON_EMAIL_PROVIDERS` in admin_settings.py 0; `requests_closed` in the service 1; `honeypot` in the test file 4; `banned=True` in test_auth_admin.py 2; `^RATE_LIMIT_ACCOUNT_REQUEST=` in .env.example 1
- No live Supabase call, no migration, no live database change; backend/.env never read, printed or committed; no package added

## Decisions Made

See key-decisions above.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 2 - Missing critical functionality] Orphan adoption bans before it changes the password**
- **Found during:** Task 1 (writing `submit_request`)
- **Issue:** the plan says to adopt a leftover auth user with the requester's password and then ban it. Reusing `accounts._adopt_orphan` would leave that user unbanned with a known password for the gap between the two calls.
- **Fix:** a small `_adopt_orphan` in `services/account_requests.py` calls `set_banned(True)` first, then `update_password`. The test proves the account cannot sign in with either password until it is unbanned.
- **Files modified:** backend/app/services/account_requests.py, backend/tests/test_account_requests.py
- **Committed in:** 63fc671, f7fca80

**2. [Rule 1 - Bug, lint] Import ordering and two long lines**
- **Fix:** `ruff --fix` on the router imports; wrapped three over-long test lines.
- **Committed in:** 63fc671, f7fca80

---

**Total deviations:** 2 minor. No scope change, no new package, no migration.

**Additions beyond the plan text:** `Cache-Control: no-store` on the status answer too; extra tests for fail-closed limiting, the limiter running before body validation, a chunked 413, a token opening only its own request, and the stored hash not working as a token.

**Known limit of the body cap:** FastAPI reads and parses the JSON body before it solves the route dependencies, so an invalid-JSON body under the cap is answered 422 before the limiter runs. It is still bounded by the cap and by the app-wide 120/minute limit, and every well-formed request is limited first. No change made.

## Authentication Gates

None.

## Known Stubs

None.

## Threat Flags

None. The two new public routes are exactly the surface in the plan's threat model (T-03-27 to T-03-35): banned create and inactive profile (T-03-27), no role field and a literal "member" (T-03-28), limiter, body cap, honeypot and pending cap (T-03-29), token hash and `compare_digest` (T-03-30), caplog test (T-03-32), pinned public set with walkers and canaries (T-03-33), compensation and orphan adoption (T-03-34). Public sign-up in Supabase was not touched (T-03-35).

## Issues Encountered

- The full backend suite takes about 17 minutes, so it ran in the background.
- Windows reports LF-to-CRLF warnings on new files (`core.autocrlf=true`); commits are unaffected.

## User Setup Required

None. The three new settings have working defaults; `backend/.env.example` names them.

## Next Phase Readiness

- 03-06 can read `AccountRequest` rows created here (`status="pending"`, `user_id`, `token_hash`, `reject_reason`), approve by `set_banned(False)` plus `is_active=True`, and reject by deleting the auth user and the inactive profile (the pending-username unique index then frees the name). `account_requests.py` already holds `hash_token`, `submit_request`, `request_status`; 03-06 adds `list_requests`, `get_request`, `approve_request`, `reject_request` to the same file.
- 03-16 (mobile) can use the contract as written: POST body fields, 201 `{status, token}`, header `X-Status-Token`, error codes `username_taken`, `requests_closed`, `rate_limited`, `invalid_status_token`.
- AUTH-08 was NOT ticked in REQUIREMENTS.md, as instructed.
- Behind a reverse proxy every client shares one limiter bucket until the Phase 5 trusted-proxy setting (existing T-01-31 note); the 5/hour limit would then be shared by all retailers, so Phase 5 must set it before the app is public.

## Self-Check: PASSED

- FOUND: backend/app/services/account_requests.py, backend/app/routers/account_requests.py, backend/app/services/emailcheck.py, backend/tests/test_account_requests.py
- FOUND commits: 63fc671, f7fca80, 50f05bc
