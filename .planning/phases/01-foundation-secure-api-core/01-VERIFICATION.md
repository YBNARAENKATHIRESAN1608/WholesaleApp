---
phase: 01-foundation-secure-api-core
verified: 2026-12-08T00:00:00Z
status: human_needed
score: 5/5 roadmap success criteria verified (all plan must-have truths verified)
covered_files:
  - .planning/phases/01-foundation-secure-api-core/01-01-PLAN.md
  - .planning/phases/01-foundation-secure-api-core/01-01-SUMMARY.md
  - .planning/phases/01-foundation-secure-api-core/01-02-PLAN.md
  - .planning/phases/01-foundation-secure-api-core/01-02-SUMMARY.md
  - .planning/phases/01-foundation-secure-api-core/01-03-PLAN.md
  - .planning/phases/01-foundation-secure-api-core/01-03-SUMMARY.md
  - backend/alembic/versions/0001_initial_schema.py
  - backend/alembic/versions/0002_catalogue_orders_settings.py
  - backend/app/core/auth.py
  - backend/app/core/logging.py
  - backend/app/core/ratelimit.py
  - backend/app/core/tokens.py
  - backend/app/main.py
  - backend/app/routers/admin.py
  - backend/app/routers/health.py
  - backend/app/routers/me.py
  - backend/app/routers/webhooks.py
  - backend/app/seed/__init__.py
  - backend/tests/test_deny_by_default.py
  - backend/tests/test_hardening.py
covered_digest: "v4:sha256:d60ff284b8324e283f292dc5eba43e4661f6a12845a50c288915982eba338bd4"
behavior_unverified: 0
overrides_applied: 0
gaps: []
human_verification:
  - test: "Open the Supabase dashboard for project wholesale-app: Table Editor, then Authentication > Users."
    expected: "All 17 tables are listed in the public schema and each shows 'RLS enabled'; Users lists ramesh@members.invalid and admin@members.invalid."
    why_human: "Dashboard view is a visual check owned by the owner. (Automated equivalent already passes: 17 tables, RLS on, 0 policies, both profiles present.)"
  - test: "Open %USERPROFILE%\\.wholesale-app\\initial-passwords.txt, save the ramesh and admin passwords in a password manager, then delete the file."
    expected: "PENDING then CREATED line per account; passwords saved in a password manager; file deleted afterwards."
    why_human: "Password custody belongs to the owner; the verifier must not read the file. The file currently exists (existence only was checked), so the custody step is still outstanding."
---

# Phase 1: Foundation & Secure API Core Verification Report

**Phase Goal:** A running backend where no API works without a valid login, with the full database schema and demo data in place, and tests that prove it.
**Verified:** 2026-12-08
**Status:** human_needed (all automated checks pass; two owner-only items remain)
**Re-verification:** No, initial verification

## Commands Run (by the verifier, not taken from SUMMARY)

| Command | Result |
|---|---|
| `backend/.venv/Scripts/python -m pytest backend/tests --require-db -q` | `181 passed, 2 warnings in 75.35s`, 0 skipped, 0 failed (warnings are third-party deprecations) |
| `backend/.venv/Scripts/python -m pytest backend/tests --no-db -q` | `155 passed, 26 skipped` (offline security suite; skips are the DB-marked tests, as designed) |
| `backend/.venv/Scripts/ruff check backend` | `All checks passed!` |
| `backend/.venv/Scripts/python backend/scripts/check_supabase.py` | PASS config, jwks, signup_disabled, anonymous_signin_disabled, admin_api, real_token, postgrest_locked, db_lockdown, seed_present; `ALL CHECKS PASSED` |
| `backend/.venv/Scripts/python backend/scripts/db_status.py --expect-head` | `schema=public current=0002 head=0002 profiles_oid=17706`, exit 0 |
| Read-only SQL on live `public` (through app settings; `.env` never opened) | 17 tables (audit_log, business_settings, cart_items, carts, categories, device_tokens, featured_products, invoices, member_prices, order_items, orders, payments, product_images, products, profiles, promotions, stock_movements); 11 categories; 16 products; profiles = admin (role admin) + ramesh (role member), both `must_change_password=true`, `credit_allowed=false`; 0 tables with RLS off; 0 policies; 0 leftover `test_*` schemas |
| Secret scan of tracked files | `backend/.env` is git-ignored (`.gitignore:12`) and not tracked; no JWTs, `sb_secret_` keys or DB URLs with passwords committed (only a fake JWT fixture in `test_hardening.py:209`) |

## Success Criteria (ROADMAP contract)

| # | Criterion | Status | Evidence |
|---|---|---|---|
| 1 | Any route without a token returns 401 except `GET /health` and signature-verified webhook; a test walks every registered route | VERIFIED | `app/main.py:35` `PUBLIC_ROUTES` = exactly `{GET /health, POST /webhooks/razorpay}`; member routers mount under `APIRouter(dependencies=[Depends(get_current_user)])` (`main.py:77`); only `/me/password` sits outside it but depends on `authenticate` (`routers/me.py:23`). `tests/test_deny_by_default.py`: `find_open_routes` walks every route via `iter_route_contexts` in development and production settings; `test_the_open_set_of_a_real_app_equals_public_routes`; structural check that every non-public route depends on `authenticate`; canary tests prove the walker fails on an open `/admin` route, an open non-admin route and a mounted sub-app; a guard test proves the walk is not vacuous (sees all 5 known routes). Webhook: 401 without or with wrong signature, fail-closed when secret unset, 413 on >1 MiB (declared and streamed). All pass against the real suite. |
| 2 | Forged/expired/wrong-iss/wrong-aud tokens refused; member token on `/admin/*` is 403; admin token accepted | VERIFIED | `tokens.py:238-242` pins `algorithms=[alg]` from the JWKS key, checks `audience`, `issuer`, `require` claims; `is_anonymous` refused (`tokens.py:253`). `tests/test_tokens.py`: expired, wrong issuer, wrong audience, same-kid-different-key, unknown kid, no kid, alg=none, HS256 key-confusion, missing sub/exp/iat, non-UUID sub, anon role, anonymous user, garbage, Basic scheme all 401; RS256 and ES256 valid tokens accepted. `require_admin` (`core/auth.py:50`) -> 403 `admin_required`; `test_a_member_token_is_refused_on_every_admin_route` walks all `/admin` routes; `test_admin_reads_the_admin_session` returns 200 for an admin; canary B proves an authenticated-but-not-admin `/admin` route is caught. |
| 3 | Temp-password member refused everywhere except change-password; new password >= 10 chars clears flag; shorter rejected | VERIFIED | `core/auth.py:41-45` `get_current_user` raises 403 `password_change_required`; `/me/password` bypasses only that gate (still needs `authenticate`, so inactive/unknown users are refused). `PasswordChangeIn` `min_length=10`, 72-byte cap (`me.py:46-53`). `tests/test_password_change.py`: 9-char, 73-byte and empty passwords all 422 with flag unchanged; 204 clears flag, old temp password no longer verifies, `/me` then 200; 502 on auth backend failure keeps flag set and leaks no upstream detail. `test_password_change_writes_the_real_database_row` is a real-Postgres write (flag false, `password_changed_at` set). |
| 4 | Prod: no `/docs`/`/openapi.json`; 429 rate limit; no stack traces/internals; no secrets in logs; no CORS for other origins | VERIFIED | `ENV` defaults to production (`config.py:62`); `main.py:50-57` sets `docs_url/redoc_url/openapi_url=None`. Tests: 404 for `/docs`, `/redoc`, `/openapi.json` in production and with `ENV` unset. Rate limit: app-wide per-client limit via `AppWideSlowAPIMiddleware` (`ratelimit.py:46-62`, a fix for FastAPI 0.165 lazy routers, with a test that routes under included routers are limited and that the budget is per client not per path) plus per-user limit on `/me/password`; 429 `rate_limited` tested. Errors: unhandled 500 returns `{"detail":"Internal server error","code":"internal_error"}`, 422 never echoes input, uniform 404/405 (`test_unhandled_error_is_generic` etc.). Logs: `RedactingFormatter` on root and uvicorn handlers; tests cover JWT, Bearer, password, service key, `sb_*` keys, DB URL passwords, tracebacks, and a full password-change request leaves no token or password in the log. CORS: `allow_origins=[ADMIN_ORIGIN]`, wildcard rejected by validator; tests show no `access-control-allow-origin` for `https://evil.example` on preflight and simple requests, and no credentials header. |
| 5 | Migrations create every table on Supabase Postgres (separate test schema), seed loads demo catalogue and `ramesh`; `pytest` green on the real DB | VERIFIED | Commands above: 181 passed with `--require-db` (no skips); tests run in a throwaway `test_<ts>_<hex>` schema and none were left behind. Live: head `0002`, 17 tables, RLS on every table, 0 policies, `lockdown_violations` empty via `check_supabase`, 11 categories + 16 products, `ramesh` and `admin` seeded. `test_seed.py` asserts 11 categories / 16 products / 16 stock movements and the 24 Tea + 24 Rice = 4680.00 + 234.00 = 4914.00 Decimal example; `test_schema.py` asserts numeric(12,2) money, UUID ids, timestamps, trigram indexes and that `basmti` ranks Basmati Rice first. |

**Score: 5/5 criteria verified.**

## Must-Have Truths from the Plans

| Plan | Truth | Status | Evidence |
|---|---|---|---|
| 01-01 | Settings fail closed (ENV defaults to production; local auth refused in production) | VERIFIED | `config.py:62,169-176`; `test_migrations.py::test_env_defaults_to_production`, `test_production_refuses_local_auth_mode` |
| 01-01 | Migration 0001 applied; profiles/alembic_version RLS on, no grants, default privileges revoked | VERIFIED | `db_status` head=0002; `check_supabase db_lockdown`; live query: 0 tables without RLS, 0 policies |
| 01-01 | Alembic refuses downgrade on non-`test_` schemas, tables stay | VERIFIED | `test_migrations.py::test_refused_downgrade_leaves_tables_in_place`, `test_downgrade_guard_without_database`; live public still at head 0002 with identical oid across the upgrade |
| 01-01 | `/health` 200 no token; `/me` no token 401 `not_authenticated` | VERIFIED | `test_tracer.py`, `routers/health.py` |
| 01-01 | `/me` with valid token reads username from Supabase Postgres | VERIFIED | `test_tracer.py::test_member_reads_own_profile_from_postgres` (real DB, passes under `--require-db`) |
| 01-01 | JWKS: signature/exp/iat/sub/iss/aud checked; 600 s cache bound, 60 s unknown-kid cooldown, 503 fast-fail on outage, single-flight | VERIFIED | `tokens.py`; `test_jwks_provider.py`; `test_tokens.py::test_unreachable_jwks_is_auth_unavailable`; live `check_supabase real_token` round trip passes against the real JWKS |
| 01-01 | DB tests use random `test_` schema, swept when stale, `public` never touched | VERIFIED | `test_migrations.py::test_sweep_removes_only_stale_test_schemas`, `test_assert_test_schema_refuses_other_names`; no leftover schemas after the run |
| 01-02 | Migration 0002 creates remaining 16 tables with RLS lock-down and pg_trgm | VERIFIED | Live 17-table list; `test_schema.py` |
| 01-02 | Seed creates ramesh/admin; passwords go to a file outside the repo before the auth user exists; re-run never regenerates; `--reset-password` | VERIFIED | `test_seed.py` (PENDING-before-create ordering, crash recovery, idempotence, reset, production refusal); `test_migrations.py::test_seed_passwords_file_must_be_outside_repo` |
| 01-02 | Live DB upgraded 0001 -> 0002 by upgrade only; `check_supabase` passes | VERIFIED | `profiles_oid=17706` consistent with the SUMMARY record; `ALL CHECKS PASSED` re-run today |
| 01-03 | Every `/admin` route has `require_admin` in its tree and returns 403 to a member | VERIFIED | `test_every_admin_route_depends_on_require_admin`, `test_a_member_token_is_refused_on_every_admin_route`, plus canaries |
| 01-03 | Webhook: HMAC-SHA256 with `compare_digest`, 1 MiB cap before and while reading | VERIFIED | `routers/webhooks.py:29-62`; ASGI-level tests show zero `receive` calls for an oversized header and exactly 3 for a stream |
| 01-03 | Password limit is per user and stricter; unauthenticated attempts do not consume a user's budget | VERIFIED | `test_password_limit_is_per_user`, `test_password_attempts_without_a_token_do_not_consume_a_users_budget` |

## Stub / Fake-Test Review

- No `skip`, `xfail`, `assert True` or placeholder tests in `backend/tests`. The only skip logic is the DB-marker fixture, which `--require-db` converts to a failure (`conftest.py:54-57`); the full run shows 0 skipped.
- Canary tests exist for the route walkers, so a vacuous walk would fail.
- `POST /webhooks/razorpay` is an intentional stub (acknowledges signed requests only); Phase 4 owns event handling. Declared in 01-03-SUMMARY "Known Stubs" and in the roadmap. Not a gap.
- No routes exist outside the protected parent except `/health`, `/webhooks/razorpay` and `/me/password` (authenticated).
- No debt markers (TBD/FIXME/XXX) found in the files covered.

## Requirements Coverage

| Requirement | Status | Evidence |
|---|---|---|
| AUTH-03 forced password change | SATISFIED | Criterion 3 |
| SEC-01 every route needs a valid JWT except health and webhook, test fails otherwise | SATISFIED | Criterion 1 |
| SEC-02 `/admin/*` 403 for non-admins | SATISFIED | Criterion 2 |
| SEC-05 rate limit, docs off in production, no leaked internals, no secrets in logs | SATISFIED for the backend API (Criterion 4). Note: the backend has no login endpoint; username/password login is performed by Supabase Auth, whose own rate limits apply. Client login flows arrive in Phases 2 and 3. |
| SEC-08 CORS only for the admin origin | SATISFIED | Criterion 4 |

No orphaned requirements: REQUIREMENTS.md maps exactly these five to Phase 1.

## Advisories (non-blocking)

1. **Roadmap goal is not in user-story form.** ROADMAP marks Phase 1 `Mode: mvp` but the goal is not "As a ..., I want ..., so that ...". The plans acknowledged this and no story was invented. Verification was done against the written goal and the 5 success criteria. Consider `/gsd-mvp-phase 1` if a story is wanted for record.
2. **Rate-limit key is the socket peer address**, so behind Caddy all clients share one bucket until trusted-proxy headers are configured. This is documented in `core/ratelimit.py` and scheduled for Phase 5 (deployment). The in-memory limiter is per process, which is fine for the single-worker target.
3. **Bookkeeping:** ROADMAP Phase 1 box and progress row still read "In Progress / [ ]" while 3/3 plans are executed. The orchestrator should tick them after the human items are accepted.
4. **If FastAPI is upgraded**, rerun `test_the_walkers_see_every_known_route` first (the walkers depend on `iter_route_contexts` and the rate limiter works around lazy included routers); the 01-03 SUMMARY records this.

## Human Verification Required

### 1. Supabase dashboard visual check

**Test:** Open the Supabase dashboard for project `wholesale-app`: Table Editor, then Authentication > Users.
**Expected:** 17 tables in `public`, each showing "RLS enabled"; Users lists `ramesh@members.invalid` and `admin@members.invalid`.
**Why human:** Dashboard visual check. Automated equivalent already confirmed (17 tables, RLS on, 0 policies, both profiles present, `check_supabase` passes).

### 2. Initial passwords custody

**Test:** Open `%USERPROFILE%\.wholesale-app\initial-passwords.txt`. Save the `ramesh` and `admin` passwords in a password manager, then delete the file.
**Expected:** A PENDING line (with password) followed by a CREATED line per account; after saving, the file is deleted.
**Why human:** Password custody belongs to the owner and the verifier did not read the file. The file still exists (existence only checked), so this is outstanding. Both seeded accounts still have `must_change_password=true`.

## Gaps Summary

No gaps. Every roadmap success criterion and every plan must-have truth is backed by code and by tests that I re-ran against the live Supabase database (181 passed, 0 skipped), with ruff clean, live Supabase checks passing and the database at migration head. The only open items are the two owner-only checks above.

---

_Verified: 2026-12-08_
_Verifier: Claude (gsd-verifier)_
