---
phase: 01-foundation-secure-api-core
plan: 03
subsystem: api
tags: [fastapi, jwt, rate-limit, slowapi, cors, logging, hmac, webhook, pytest]
status: complete

requires:
  - phase: 01-01
    provides: create_app, TokenVerifier, auth dependencies, auth-admin adapters, test harness
  - phase: 01-02
    provides: full schema at migration head 0002, seeded accounts (ramesh must change password)
provides:
  - Forced password change (AUTH-03) - must-change gate and POST /me/password
  - require_admin and GET /admin/session
  - Deny-by-default proof - route walkers, structural checks, canaries, PUBLIC_ROUTES pinned
  - HMAC-verified Razorpay webhook stub with a 1 MiB cap enforced while streaming
  - Rate limiting, fail-closed docs, generic errors, log redaction, admin-only CORS
affects: [phase-02, phase-03, phase-04, phase-05]

plan_head_before: 994e491a0842e326bd97121ba36bfaf09cabf68f
plan_head_after: a2376a9a7769218c0267f9e84a3eb9dc52da9f23

actuals:
  tokens: 18100
  tasks: 3
  commits: 6

tech-stack:
  added: []
  patterns:
    - Route walkers use fastapi.routing.iter_route_contexts (FastAPI 0.165 keeps included routers lazy)
    - Application-wide per-client rate limit through a SlowAPIMiddleware subclass
    - Redaction applied to the fully formatted log record, traceback included
    - Offline security tests over an in-memory ProfileRepository and the local RSA auth mode

key-files:
  created:
    - backend/app/routers/admin.py
    - backend/app/routers/webhooks.py
    - backend/app/core/ratelimit.py
    - backend/app/core/logging.py
    - backend/tests/fakes.py
    - backend/tests/test_password_change.py
    - backend/tests/test_deny_by_default.py
    - backend/tests/test_tokens.py
    - backend/tests/test_hardening.py
  modified:
    - backend/app/core/auth.py
    - backend/app/core/errors.py
    - backend/app/services/profiles.py
    - backend/app/routers/me.py
    - backend/app/main.py

key-decisions:
  - "POST /me/password lives on its own router outside the must-change gate but behind authenticate; the password is changed in the auth backend first and the flag cleared only afterwards"
  - "The default rate limit is one bucket per client across all routes (slowapi application_limits), not per URL"
  - "Rate limiting runs through AppWideSlowAPIMiddleware because the stock middleware exempts every route added through include_router on FastAPI 0.165"
  - "Webhook fails closed: no secret configured, no signature header or a wrong signature all give 401 invalid_signature"
  - "Validation errors expose only loc, msg and type; HTTP errors become {detail, code: http_<status>}; anything unhandled is a fixed 500 body"

requirements-completed: [AUTH-03, SEC-01, SEC-02, SEC-05, SEC-08]

coverage:
  - id: D1
    description: "must_change_password member gets 403 password_change_required everywhere except POST /me/password; 10 to 72 byte password gives 204, clears the flag, kills the old password; 502 on auth backend failure leaves the flag"
    requirement: AUTH-03
    verification:
      - kind: integration
        ref: "backend/tests/test_password_change.py (13 tests incl. one real Postgres write in a test_ schema)"
        status: pass
  - id: D2
    description: "No route answers without a token except GET /health and POST /webhooks/razorpay; PUBLIC_ROUTES pinned; canaries prove the walkers are not vacuous"
    requirement: SEC-01
    verification:
      - kind: integration
        ref: "backend/tests/test_deny_by_default.py (no-token walker, authenticate structural check, canary A, mounted-app report)"
        status: pass
  - id: D3
    description: "Every /admin route has require_admin in its dependency tree and returns 403 admin_required to a member; canary B (authenticated, not admin) is caught"
    requirement: SEC-01
    verification:
      - kind: integration
        ref: "backend/tests/test_deny_by_default.py (require_admin structural check, member-token admin walker, canaries A and B, admin session tests)"
        status: pass
  - id: D4
    description: "Forged, expired, wrong-iss, wrong-aud, unknown/no kid, alg none, HS256 key confusion, anonymous, missing/non-UUID sub tokens all 401; ES256 accepted; JWKS outage is 503"
    requirement: SEC-02
    verification:
      - kind: integration
        ref: "backend/tests/test_tokens.py (25 tests)"
        status: pass
  - id: D5
    description: "Webhook: HMAC compare_digest, fail closed without secret, Content-Length above 1 MiB rejected before reading, streamed body cut off at 1 MiB"
    requirement: SEC-01
    verification:
      - kind: integration
        ref: "backend/tests/test_deny_by_default.py (webhook tests, including ASGI-level no-read and stop-reading tests)"
        status: pass
  - id: D6
    description: "Docs 404 in production and with ENV unset; 429 rate_limited on default and password limits; generic 500 and non-echoing 422; redacted logs; CORS only for ADMIN_ORIGIN"
    requirement: SEC-05
    verification:
      - kind: integration
        ref: "backend/tests/test_hardening.py (37 tests)"
        status: pass
---

# Phase 1 Plan 03: Forced password change and API hardening Summary

**Temporary-password members can only change their password; every route is proven closed without a token and every /admin route admin-only (with canaries that fail on new mistakes); the production surface has no docs, 429 throttling, generic errors, redacted logs and admin-only CORS.**

## Performance

- **Duration:** about 1 session (clock time not recorded)
- **Tasks:** 3 of 3
- **Commits:** 6 task commits (each task as a RED test commit followed by a GREEN commit) plus the docs commit

## Accomplishments

- `get_current_user` now refuses a member whose `must_change_password` is true (403 `password_change_required`). `POST /me/password` sits on a separate router that still requires `authenticate`; it calls the auth-admin adapter first, then `mark_password_changed` (flag false, `password_changed_at` and `updated_at` set). Passwords are 10 to 72 characters and at most 72 UTF-8 bytes (the bcrypt limit).
- `require_admin`, `GET /admin/session`, and the admin router mounted inside the protected router with `Depends(require_admin)`.
- `PUBLIC_ROUTES` is exactly `GET /health` and `POST /webhooks/razorpay`. The tests walk every route of a freshly built app in development and production settings: no-token walker, `authenticate` and `require_admin` structural checks, a member-token walker over every `/admin` route, and a walker-sees-known-routes guard. Canary A (open `/admin` route) and canary B (authenticated-only `/admin` route) prove each check fails on the mistake it guards.
- Webhook stub with HMAC-SHA256 and `hmac.compare_digest`, fail-closed when the secret is unset, a Content-Length check before reading, and a streamed-body cut-off at 1 MiB (tested at ASGI level: zero `receive` calls for an oversized header, exactly three for a stream).
- Token matrix of 25 cases plus ES256 and the JWKS outage (503).
- Rate limits, fail-closed docs, error handlers, `RedactingFormatter` on the root and uvicorn handlers, CORS for `ADMIN_ORIGIN` only (outermost middleware, no credentials).

## Verification (all run)

| Command | Result |
|---|---|
| `pytest backend/tests/test_password_change.py --require-db` | 13 passed, 0 skipped |
| `pytest backend/tests -q --require-db` (whole suite) | 181 passed, 0 skipped |
| `pytest backend/tests -q --no-db -m "not db"` | 145 passed (36 db tests deselected by the marker) |
| `pytest test_deny_by_default.py test_tokens.py test_hardening.py --no-db` | 98 passed, 0 skipped |
| `ruff check backend` | clean |
| `check_supabase.py` | ALL CHECKS PASSED |
| In-process boot with the real settings (statuses only) | `/health` 200; `/me`, `/admin/session`, unsigned webhook 401 |

## Task Commits

1. Task 1 RED, fakes and password-change tests: `438d080`
2. Task 1 GREEN, must-change gate and POST /me/password: `40f1d35`
3. Task 2 RED, walkers, webhook and token tests: `6eee4e0`
4. Task 2 GREEN, admin router, webhook, PUBLIC_ROUTES: `e11af06`
5. Task 3 RED, hardening tests: `d4e68d5`
6. Task 3 GREEN, ratelimit, logging, errors, CORS wiring: `a2376a9`

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] Route walkers saw no included routers (FastAPI 0.165)**
- **Found during:** Task 2
- **Issue:** `app.routes` now holds lazy `_IncludedRouter` objects for everything added with `include_router`, so the plan's "iterate `create_app().routes`" walk reported them as unknown route types and, for a naive fix, would have walked nothing.
- **Fix:** the walkers use the public `fastapi.routing.iter_route_contexts`, which yields effective path, methods and dependant (including router-level dependencies). A guard test asserts the walkers see the five known routes so a vacuous walk cannot pass.
- **Files modified:** backend/tests/test_deny_by_default.py
- **Commit:** e11af06

**2. [Rule 1 - Bug] slowapi's stock middleware never rate-limits routers added through include_router**
- **Found during:** Task 3
- **Issue:** `SlowAPIMiddleware` looks the endpoint up in `app.routes`; with lazy included routers it finds none and exempts the request. Verified against the stock configuration: six requests to `/health` with a `3/minute` limit all returned 200. As planned, rate limiting would have been silently off for every route.
- **Fix:** `AppWideSlowAPIMiddleware` (a `SlowAPIMiddleware` subclass in `app/core/ratelimit.py`) checks every request itself. The limiter uses `application_limits` with `key_style="url"`, which also makes the limit one bucket per client across all routes instead of per URL (a per-URL bucket would hand an attacker a fresh budget for every path-parameter value). Tests cover `/health`, `/me` (included router) and a many-paths case.
- **Files modified:** backend/app/core/ratelimit.py, backend/app/main.py
- **Commit:** a2376a9

### Plan-adjacent choices (not behaviour deviations)

- The plan's `default_limits=[...]` became `application_limits=[...]` for the reason above; the behaviour the plan specifies (the 4th request beyond `3/minute` is a 429 `rate_limited`) holds.
- The plan was written for migration head 0001; the database test runs at head 0002 (migrated once per session by the existing harness), so no code change was needed.
- Commits are RED then GREEN per task (6 commits for 3 tasks), as in plan 01-02.
- `configure_logging` uses a handler that follows `sys.stderr` dynamically and lets a later call re-point it at another stream (used by the log-capture tests); calling it again never adds a second handler.
- `RedactingFormatter` can wrap an existing formatter (`inner=`), which is how the uvicorn handlers keep their own format.
- Extra tests beyond the plan: per-user password-limit isolation, malformed JSON 422, 404/405 bodies, CORS headers on 401 responses, key-name prefixes in redaction (`SUPABASE_SERVICE_ROLE_KEY=`), passwords containing `@` in database URLs.

**Total deviations:** 2 auto-fixed bugs. **Impact:** none on later plans; interfaces match the plan.

## Authentication Gates

None. The live Supabase password-change path was not exercised against the seeded accounts (their passwords were left unchanged on purpose); the adapter call is covered by `test_auth_admin.py` from plan 01-01 and by the local auth mode here.

## Known Stubs

None. `POST /webhooks/razorpay` is a deliberate stub (acknowledges signed requests only); Phase 4 fills in the event handling.

## Threat Flags

None beyond the plan's threat model (the webhook and `/admin/session` are listed there).

## Notes for later plans

- Rate-limit keys use the socket peer address. Behind Caddy every client would share one bucket until trusted proxy headers are configured (Phase 5). With the default `120/minute` per client, shared shop NAT addresses may need a higher value then.
- Any new route must be added under the `protected` router in `create_app` (or, for `/admin`, `admin.router`); the walkers fail the suite otherwise. A new public route needs a deliberate edit to `PUBLIC_ROUTES` and the tests.
- If FastAPI is upgraded, rerun `test_the_walkers_see_every_known_route` first: it fails when the route-walking helper stops resolving included routers.
- `check_supabase.py` `seed_present` requires ramesh's `must_change_password` to be true (see 01-02); it will report a failure once ramesh really changes his password.

## Contract change after code review (CR-01, WR-01, WR-06)

`POST /me/password` changed after the phase code review (`01-REVIEW.md`). The mobile app and admin panel must use this contract (the full table is in `backend/README.md`, "Changing a password"):

- The body is `{"current_password": "...", "new_password": "..."}`. `current_password` is required. It is checked with a real Supabase password sign-in (anon key) for the caller's own account before anything changes. In local mode it is checked against the local store.
- Status codes: 204 when changed; 403 `invalid_current_password` when the current password is wrong; 422 `password_unchanged` when the new password equals the current one; 422 `weak_password` when Supabase's password policy refuses it; 422 `validation_error` for a missing field or bad length; 429 `rate_limited`; 502 `password_update_failed` when the auth service fails (nothing changed).
- After a successful change, every other session of the account is signed out (`POST /auth/v1/logout?scope=others` with the caller's token). The calling session stays signed in. Access tokens already issued elsewhere stay valid until they expire (at most the JWT expiry, 1 hour by default), because Supabase access tokens are stateless.
- `AUTH_MODE=supabase` now needs `SUPABASE_ANON_KEY` at startup.

## Self-Check: PASSED

- All created files exist: admin.py, webhooks.py, ratelimit.py, logging.py, fakes.py and four test modules.
- Commits `438d080`, `40f1d35`, `6eee4e0`, `e11af06`, `d4e68d5`, `a2376a9` are ancestors of HEAD.
- `git status --short` was clean after the last task commit; `backend/.env` was never read, printed or staged.
