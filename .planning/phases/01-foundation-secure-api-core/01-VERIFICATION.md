---
phase: 01-foundation-secure-api-core
verified: 2026-12-09T00:06:05Z
status: passed
score: 5/5 must-haves verified (roadmap success criteria; all 25 plan must-have truths also verified)
covered_files:
  - .planning/phases/01-foundation-secure-api-core/01-01-PLAN.md
  - .planning/phases/01-foundation-secure-api-core/01-01-SUMMARY.md
  - .planning/phases/01-foundation-secure-api-core/01-02-PLAN.md
  - .planning/phases/01-foundation-secure-api-core/01-02-SUMMARY.md
  - .planning/phases/01-foundation-secure-api-core/01-03-PLAN.md
  - .planning/phases/01-foundation-secure-api-core/01-03-SUMMARY.md
  - backend/.env.example
  - backend/README.md
  - backend/alembic.ini
  - backend/alembic/env.py
  - backend/alembic/script.py.mako
  - backend/alembic/versions/0001_initial_schema.py
  - backend/alembic/versions/0002_catalogue_orders_settings.py
  - backend/app/__init__.py
  - backend/app/core/__init__.py
  - backend/app/core/auth.py
  - backend/app/core/config.py
  - backend/app/core/db.py
  - backend/app/core/dbsecurity.py
  - backend/app/core/errors.py
  - backend/app/core/logging.py
  - backend/app/core/ratelimit.py
  - backend/app/core/tokens.py
  - backend/app/main.py
  - backend/app/models/__init__.py
  - backend/app/models/base.py
  - backend/app/models/catalogue.py
  - backend/app/models/commerce.py
  - backend/app/models/engagement.py
  - backend/app/models/profile.py
  - backend/app/routers/__init__.py
  - backend/app/routers/admin.py
  - backend/app/routers/health.py
  - backend/app/routers/me.py
  - backend/app/routers/webhooks.py
  - backend/app/seed/__init__.py
  - backend/app/seed/__main__.py
  - backend/app/seed/data.py
  - backend/app/services/__init__.py
  - backend/app/services/auth_admin.py
  - backend/app/services/profiles.py
  - backend/approved-packages.txt
  - backend/constraints.txt
  - backend/pyproject.toml
  - backend/requirements-dev.txt
  - backend/requirements.txt
  - backend/scripts/check_supabase.py
  - backend/scripts/db_status.py
  - backend/scripts/local_auth.py
  - backend/scripts/seed.py
  - backend/tests/__init__.py
  - backend/tests/conftest.py
  - backend/tests/dbutil.py
  - backend/tests/fakes.py
  - backend/tests/test_auth_admin.py
  - backend/tests/test_auth_flow.py
  - backend/tests/test_check_supabase.py
  - backend/tests/test_deny_by_default.py
  - backend/tests/test_hardening.py
  - backend/tests/test_jwks_provider.py
  - backend/tests/test_migrations.py
  - backend/tests/test_password_change.py
  - backend/tests/test_schema.py
  - backend/tests/test_seed.py
  - backend/tests/test_tokens.py
  - backend/tests/test_tracer.py
covered_digest: "v4:sha256:5830f7ef0f968524154d040f380189ba38da0fb829eb208e9d30aebbdbcbe928"
behavior_unverified: 0
overrides_applied: 0
re_verification:
  previous_status: human_needed
  previous_score: 5/5
  reason: "Previous report went stale after code-review fix commits 9dc157a..cc393e7 (01-REVIEW-FIX.md) changed covered source files"
  gaps_closed: []
  gaps_remaining: []
  regressions: []
gaps: []
human_verification: []
human_verified:
  - test: "Supabase dashboard: Table Editor and Authentication > Users for project wholesale-app"
    result: "Confirmed by the owner: the 17 public tables exist; Auth users ramesh@members.invalid and admin@members.invalid exist"
    recorded_at: 2026-12-09T00:06:05Z
decision_coverage:
  honored: 0
  total: 0
  not_honored: []
  skipped: "No CONTEXT.md - nothing to check."
---

# Phase 1: Foundation & Secure API Core Verification Report

**Phase Goal:** A running backend where no API works without a valid login, with the full database schema and demo data in place, and tests that prove it.
**Verified:** 2026-12-09T00:06:05Z
**Status:** passed
**Re-verification:** Yes. The previous report (status human_needed, no gaps) was made stale by the code-review fix commits `9dc157a..cc393e7`. This is a full goal-backward pass against the current code on `gsd/phase-01-foundation-secure-api-core` (HEAD `1056af7`, working tree clean).

## Commands Run by the Verifier (not taken from SUMMARY or REVIEW-FIX)

| Command (from `D:\WholesaleApp`) | Result |
|---|---|
| `backend/.venv/Scripts/python -m pytest backend/tests --require-db -q` | **274 passed, 0 skipped, 0 failed**, 2 warnings (third-party deprecations: opentelemetry `_logs`, starlette httpx test client) in 107.25 s, exit 0 |
| `backend/.venv/Scripts/python -m ruff check backend --no-cache` | `All checks passed!`, exit 0 |
| `backend/.venv/Scripts/python backend/scripts/check_supabase.py` | PASS config, jwks, signup_disabled, anonymous_signin_disabled, admin_api, real_token, smoke_users_cleaned, postgrest_locked, db_lockdown, seed_present; `ALL CHECKS PASSED`, exit 0 |
| `backend/.venv/Scripts/python backend/scripts/db_status.py --expect-head` | `schema=public current=0002 head=0002 profiles_oid=17706`, exit 0 (same oid as before: no table was recreated) |
| Read-only SQL on live `public` through app settings (`backend/.env` never opened or printed) | 17 application tables + `alembic_version`; 0 tables with RLS off; 0 policies; 11 categories; 16 products (incl. Premium Tea, Basmati Rice); profiles `admin` (admin) and `ramesh` (member), both `must_change_password=true`, `credit_allowed=false`, active; 0 leftover `test_*` schemas after the DB test run |
| Route enumeration of `create_app()` with production settings | Exactly 5 routes: `GET /health`, `POST /webhooks/razorpay`, `GET /me`, `GET /admin/session`, `POST /me/password`; no `/docs`, `/redoc` or `/openapi.json`; `PUBLIC_ROUTES = {GET /health, POST /webhooks/razorpay}` |
| `git ls-files` / `git check-ignore` | `backend/.env` ignored by `.gitignore:12` and untracked; no passwords file, local keys or private keys tracked; only fake DB URLs in test fixtures (`test_migrations.py:172,188`) |

## Goal Achievement

### Observable Truths (ROADMAP Success Criteria, the contract)

| # | Truth | Status | Evidence |
|---|---|---|---|
| 1 | Any API route without a token returns 401, except `GET /health` and the signature-verified Razorpay webhook; a test walks every registered route and fails on a new open route | ✓ VERIFIED | `main.py:31` `PUBLIC_ROUTES`; member routers mount under `APIRouter(dependencies=[Depends(get_current_user)])` (`main.py:75`); `/me/password` sits outside it but the router carries `Depends(authenticate)` (`me.py:28`). `test_deny_by_default.py`: `find_open_routes` walks every route via `iter_route_contexts`; `test_the_open_set_of_a_real_app_equals_public_routes`, `test_every_non_public_route_depends_on_authenticate`, `test_the_walkers_see_every_known_route` (non-vacuous), canaries for an open `/admin` route, an open non-admin route and a mounted sub-app. Webhook: 401 without/with wrong/non-ASCII signature, fail-closed when secret unset (`webhooks.py:57-61`), 413 above 1 MiB declared or streamed. All pass in the 274-test run. |
| 2 | Forged, expired, wrong-issuer, wrong-audience tokens refused; member token on any `/admin/*` route is 403; admin token accepted | ✓ VERIFIED | `tokens.py:302-346`: alg pinned to the JWKS key's alg, `audience`, `issuer`, required `exp/iat/sub/aud/iss`, UUID `sub`, `role == "authenticated"` (WR-05, new), `is_anonymous` refused. `test_tokens.py` (26 tests): expired, wrong iss, wrong aud, same-kid-other-key, unknown kid, no kid, alg=none, HS256 key confusion, missing claims, non-UUID sub, anon/other/missing role, anonymous user, garbage, Basic scheme -> 401; RS256 and ES256 accepted. `require_admin` (`auth.py:50-53`) -> 403 `admin_required`; `test_a_member_token_is_refused_on_every_admin_route` walks all `/admin` routes; `test_admin_reads_the_admin_session` 200; live `check_supabase real_token` verifies a real Supabase token and rejects a damaged signature. |
| 3 | A member with a temporary password is refused on every API except change-password; a new password of at least 10 characters clears the flag and the other APIs work; shorter passwords are rejected | ✓ VERIFIED | `auth.py:43-47` gate in `get_current_user`, which guards every route except the two public ones and `/me/password`. Both gated routes are tested: `/me` (`test_must_change_member_is_refused_everywhere_but_the_password_route`) and `/admin/session` (`test_admin_who_must_change_password_is_refused`). `PasswordChangeIn` `min_length=10`, 72-byte cap (`me.py:60-70`). `test_password_change.py` (23 tests): 9-char, 73-byte, 72-char/73-byte and empty -> 422 with flag unchanged; 204 clears the flag, temp password no longer verifies, new one does, `/me` then 200 with the same token; post-review additions: `current_password` required and checked against the caller's own account (403 `invalid_current_password`), new == current -> 422 `password_unchanged`, weak password -> 422 `weak_password`, upstream failure -> 502 with flag kept, upstream throttling -> 429, other sessions revoked only after success. `test_password_change_writes_the_real_database_row` writes the real Postgres row. |
| 4 | Production: no `/docs` or `/openapi.json`; repeated requests hit 429; no stack traces or internals in errors; no passwords or tokens in logs; no CORS for other origins | ✓ VERIFIED | `ENV` defaults to production (`config.py:78`); `main.py:46-53` disables docs; route enumeration confirms none registered; `test_docs_are_404_in_production`, `..._when_env_is_not_set_at_all`. Rate limit: `AppWideSlowAPIMiddleware` (`ratelimit.py:73-105`) plus per-user `/me/password` limiter; tests for 429, included routers, per-client budget, stricter per-user password limit, unauthenticated attempts not consuming a user's budget; WR-03 fail-closed 503 on storage failure with `/health` kept up; invalid rate strings refused at startup. Errors: `UnhandledErrorMiddleware` + handler return `{"detail":"Internal server error","code":"internal_error"}`; 422 bodies drop `input/ctx/url` (`errors.py:49-57`); tested. Logs: `RedactingFormatter` on root and uvicorn handlers; tests cover JWTs, Bearer, passwords, keys, `sb_*` keys, DB URL passwords, tracebacks, and a full password-change request. CORS: `allow_origins=[ADMIN_ORIGIN]`, wildcard refused, https required in production; preflight and simple requests from another origin get no `access-control-allow-origin`; 401/429/500 carry CORS only for the admin origin (IN-01). |
| 5 | On Supabase Postgres (separate test schema for tests) migrations create every table, the seed loads the demo catalogue and `ramesh`; `pytest` green on the real DB | ✓ VERIFIED | 274 passed with `--require-db` (`conftest.py` turns the DB-marker skip into a failure; 0 skipped). Tests run in throwaway `test_<ts>_<hex>` schemas; 0 left behind. Live: head `0002`, 17 tables, RLS on all, 0 policies, `db_lockdown` clean (now also views, column grants, functions and default ACLs, WR-09), 11 categories, 16 products incl. Premium Tea and Basmati Rice, `ramesh` (member) and `admin` seeded. `test_seed.py` asserts the catalogue and the exact Decimal example 4680.00 + 234.00 = 4914.00; `test_schema.py` asserts numeric(12,2) money, UUID ids, timestamps, trigram indexes and that `basmti` ranks Basmati Rice first. Owner confirmed the tables and both Auth users in the Supabase dashboard. |

**Score:** 5/5 truths verified (0 present, behavior-unverified)

### Plan Must-Have Truths

| Plan | Truth | Status | Evidence |
|---|---|---|---|
| 01-01 | Settings from `backend/.env`; ENV defaults to production; local auth refused in production | ✓ VERIFIED | `config.py:78,208-209`; `test_local_auth_without_env_is_rejected`, `test_docs_are_404_when_env_is_not_set_at_all` |
| 01-01 | Migration 0001 applied; `profiles`/`alembic_version` RLS on, no grants, default privileges revoked | ✓ VERIFIED | `db_status` head 0002; `check_supabase db_lockdown`; live 0 tables without RLS, 0 policies |
| 01-01 | Alembic refuses downgrades on non-`test_` schemas; tables stay | ✓ VERIFIED | `test_migrations.py` downgrade-guard tests; live oid unchanged (17706) |
| 01-01 | `/health` 200 without token; `/me` without token 401 `not_authenticated` | ✓ VERIFIED | `test_tracer.py::test_health_is_public`, `test_me_without_token_is_401` |
| 01-01 | `/me` with a valid token reads the username from Supabase Postgres | ✓ VERIFIED | `test_tracer.py::test_member_reads_own_profile_from_postgres` (real DB) |
| 01-01 | JWKS: signature/exp/iat/sub/iss/aud; removed key stops within 600 s; unknown-kid at most one fetch per cooldown; outage fails fast with 503, single-flight | ✓ VERIFIED | Behavior-dependent; exercised by `test_jwks_provider.py` (20 tests, fake clock plus real threads): `test_removed_key_stops_verifying_within_600_seconds`, `test_unknown_kid_burst_causes_at_most_one_fetch_per_cooldown`, `test_outage_burst_fails_fast_with_one_fetch_per_retry_interval`, `test_single_flight_*`, `test_caller_waits_for_the_in_flight_fetch_instead_of_failing`, WR-02 `test_concurrent_lookups_around_the_ttl_boundary_never_503`, `test_failing_refreshes_never_serve_keys_past_the_ttl`, `test_key_age_counts_from_the_start_of_the_fetch`, `test_spawn_failure_resets_the_flag_and_retries_later`; all pass. Live `jwks` and `real_token` checks pass. |
| 01-01 | DB tests use a random `test_` schema, stale ones swept, `public` untouched | ✓ VERIFIED | `test_migrations.py` sweep/assert tests; 0 leftover schemas after the run |
| 01-02 | Migration 0002 creates the remaining 16 tables; 17 in total; 0001 never edited | ✓ VERIFIED | Live table list; `test_all_17_tables_exist_and_revision_is_head`, `test_models_match_the_17_tables` |
| 01-02 | `lockdown_violations` over every table returns nothing | ✓ VERIFIED | `test_every_table_is_locked_down`; live `db_lockdown` PASS |
| 01-02 | Money numeric(12,2), UUID ids, created_at/updated_at everywhere | ✓ VERIFIED | `test_money_columns_are_numeric_12_2`, `test_ids_are_uuid_and_every_table_has_timestamps` |
| 01-02 | pg_trgm and trigram GIN indexes; `basmti` ranks Basmati Rice first | ✓ VERIFIED | `test_trigram_indexes_exist`, `test_trigram_search_ranks_basmati_first_for_a_typo` |
| 01-02 | Seed: 11 categories, 16 products; 4680.00 + 234.00 = 4914.00 | ✓ VERIFIED | `test_seed_loads_catalogue_settings_and_accounts`, `test_order_example_is_exact_in_decimal`; live counts 11/16 |
| 01-02 | Seed creates ramesh/admin; PENDING line written before the auth user exists; re-run never regenerates; `--reset-password` | ✓ VERIFIED | `test_seed.py` (16 tests incl. WR-10 `test_reset_commits_the_flag_before_changing_the_password`, crash recovery, idempotence, production refusal) |
| 01-02 | Live DB moved 0001 -> 0002 by upgrade only | ✓ VERIFIED | `profiles_oid=17706` unchanged; current = head = 0002 |
| 01-02 | `check_supabase.py` passes every live check | ✓ VERIFIED | `ALL CHECKS PASSED` (run today) |
| 01-03 | Must-change member gets 403 `password_change_required` everywhere except `POST /me/password` | ✓ VERIFIED | See SC 3 |
| 01-03 | `POST /me/password` >= 10 chars -> 204, flag cleared in Postgres, old password dead; 9 chars or > 72 bytes -> 422 | ✓ VERIFIED | See SC 3 |
| 01-03 | Every route 401 without token except the two public ones; canary proves the walker | ✓ VERIFIED | See SC 1 |
| 01-03 | Every `/admin` route has `require_admin` and returns 403 to a member; canaries for both checks | ✓ VERIFIED | `test_every_admin_route_depends_on_require_admin`, `test_a_member_token_is_refused_on_every_admin_route`, canaries A and B |
| 01-03 | Token forgery matrix -> 401; valid ES256 accepted | ✓ VERIFIED | See SC 2 |
| 01-03 | Webhook rejects Content-Length > 1 MiB before reading and stops a stream past 1 MiB (413) | ✓ VERIFIED | `test_webhook_rejects_an_oversized_content_length_before_reading`, `test_webhook_stops_reading_a_stream_once_it_passes_1_mib` |
| 01-03 | Production or ENV unset: `/docs`, `/redoc`, `/openapi.json` 404 | ✓ VERIFIED | See SC 4 |
| 01-03 | Default limit -> 429 `rate_limited`; stricter per-user limit on `/me/password` | ✓ VERIFIED | See SC 4 |
| 01-03 | Generic 500 without traceback; 422 never echoes input; logs free of secrets | ✓ VERIFIED | See SC 4 |
| 01-03 | Preflight from another origin gets no `Access-Control-Allow-Origin` | ✓ VERIFIED | `test_preflight_from_another_origin_gets_no_allow_origin` |

### Required Artifacts

`gsd-tools query verify.artifacts`: 01-01 9/9, 01-02 8/8, 01-03 7/8.

| Artifact | Status | Details |
|---|---|---|
| All 01-01 and 01-02 artifacts (17) | ✓ VERIFIED | Exist, substantive, contain the declared patterns, imported and used |
| `backend/app/routers/me.py` (01-03) | ✓ VERIFIED (tool false positive) | The tool reports `Missing pattern: /me/password` because the path is composed from the router prefix `/me` plus `@password_router.post("/password")` and never appears as one literal (it did not before the review fixes either: `git log -S'/me/password'` finds no commit). Route enumeration of the built app shows `POST /me/password` registered, and 23 tests call it. |
| Other 01-03 artifacts (7) | ✓ VERIFIED | `auth.py`, `main.py`, `webhooks.py`, `ratelimit.py`, `logging.py`, `test_deny_by_default.py`, `test_password_change.py` |

### Key Link Verification

`gsd-tools query verify.key-links`: 01-01 5/5, 01-02 4/4, 01-03 4/4, all WIRED. Manually confirmed the load-bearing ones: `main.py:75` protected parent with `Depends(get_current_user)`; `main.py:77` admin router with `Depends(require_admin)`; `auth.py:24` `token_verifier.verify`; `auth.py:31-34` token verified before the profile repository is touched (`test_bad_tokens_are_rejected_before_any_database_access`); `me.py:105,116,123` `verify_password` -> `update_password` -> `mark_password_changed`; `main.py:83` `AppWideSlowAPIMiddleware`, CORS added last (outermost).

### Data-Flow Trace (Level 4)

| Artifact | Data | Source | Real data | Status |
|---|---|---|---|---|
| `GET /me` | profile fields | `ProfileRepository.get_profile` -> Postgres `profiles` | Yes (`test_member_reads_own_profile_from_postgres` on the real DB) | ✓ FLOWING |
| `authenticate` | `Principal` (role, active, must_change) | Postgres `profiles` per request | Yes (`test_inactive_profile_is_account_inactive`, real DB) | ✓ FLOWING |
| `POST /me/password` | flag clear | `repo.mark_password_changed` -> Postgres | Yes (`test_password_change_writes_the_real_database_row`) | ✓ FLOWING |
| `POST /webhooks/razorpay` | none (acknowledge only) | n/a | Intentional stub, event handling owned by Phase 4 (PAY-02) | ℹ️ by design |

### Behavioral Spot-Checks

| Behavior | Command | Result | Status |
|---|---|---|---|
| Whole behavioral suite incl. every behavior-dependent truth (JWKS cache/single-flight, rate limits, password change state transition) | `pytest backend/tests --require-db -q` (run once) | 274 passed, 0 skipped | ✓ PASS |
| Live Supabase auth and lock-down | `check_supabase.py` | ALL CHECKS PASSED | ✓ PASS |
| Live DB at head, no table recreated | `db_status.py --expect-head` | current=head=0002, oid 17706 | ✓ PASS |
| Production app exposes only the 5 routes, no docs | `create_app()` route enumeration | 5 routes, docs absent | ✓ PASS |

### Probe Execution

No `scripts/*/tests/probe-*.sh` exist and no plan declares a probe. Step 7c: not applicable. The live verification scripts (`check_supabase.py`, `db_status.py`) were run by the verifier above.

### Requirements Coverage

| Requirement | Source Plan | Description | Status | Evidence |
|---|---|---|---|---|
| AUTH-03 | 01-03 | Forced password change (>= 10 chars) before any other API; temp password then dead | ✓ SATISFIED | SC 3 |
| SEC-01 | 01-01, 01-03 | Every route needs a valid JWT except health and the signed webhook; router-level; test fails otherwise | ✓ SATISFIED | SC 1, SC 2 |
| SEC-02 | 01-03 | `/admin/*` 403 for non-admins | ✓ SATISFIED | SC 2 |
| SEC-05 | 01-03 | Rate limits, docs off in production, no leaked internals, no secrets in logs | ✓ SATISFIED for the backend API (SC 4). Member login itself is Supabase Auth (its own limits); the backend's password route is limited. Proxy-aware keying is Phase 5. |
| SEC-08 | 01-03 | CORS only for the admin origin | ✓ SATISFIED | SC 4 |

No orphaned requirements: REQUIREMENTS.md maps exactly these five IDs to Phase 1, and every one is claimed by a plan.

### Decision Coverage

No CONTEXT.md - nothing to check. (`check.decision-coverage-verify` skipped: CONTEXT.md missing.)

### Test Quality Audit

| Test file | Linked req | Active | Skipped | Circular | Assertion level | Verdict |
|---|---|---|---|---|---|---|
| `test_deny_by_default.py` | SEC-01, SEC-02 | 30 defs | 0 | No | Behavioral (route walk + canaries) | OK |
| `test_tokens.py`, `test_jwks_provider.py` | SEC-01 | 26 + 20 defs | 0 | No | Value/behavioral (real threads, fake clock) | OK |
| `test_password_change.py` | AUTH-03 | 23 defs | 0 | No | Behavioral (flag + old/new password + follow-up call) | OK |
| `test_hardening.py` | SEC-05, SEC-08 | 42 defs | 0 | No | Value (bodies, headers, log text) | OK |
| `test_schema.py`, `test_seed.py`, `test_tracer.py` | SC 5 | 13 + 16 + 5 defs | 0 | No | Value against the real DB; Decimal oracle is arithmetic (4680 + 234 = 4914), independent of the code | OK |

Disabled tests on requirements: 0. The only skip path is the DB-marker fixture (`conftest.py:57`), which `--require-db` turns into a failure. Circular patterns: 0. Insufficient assertions: 0.

### Anti-Patterns Found

| File | Line | Pattern | Severity | Impact |
|---|---|---|---|---|
| (all 60 phase backend files) | - | TBD / FIXME / XXX | none found | - |
| `backend/app/core/config.py` | 27, 61 | `_PASSWORD_PLACEHOLDERS` | ℹ️ Info | Legitimate: recognises placeholder passwords in a DB URL |
| `backend/app/routers/webhooks.py` | 1-5 | Stub handler | ℹ️ Info | Intentional and documented; Phase 4 owns event handling. It is signature-gated and fail-closed. |

No blocker anti-patterns.

### Advisories (non-blocking, for the developer)

1. **MVP-mode goal is not a user story.** ROADMAP marks Phase 1 `Mode: mvp`, but `user-story.validate` returns `valid: false` for the goal. The MVP User Flow Coverage section therefore does not apply. As before, verification ran against the written goal and the 5 success criteria (the contract). If a story is wanted on record, run `/gsd-mvp-phase 1`.
2. **CR-01 live path not exercised end to end.** `01-REVIEW-FIX.md` tagged CR-01 "requires human verification of the live Supabase path". The pieces are covered: the Supabase adapter's `verify_password`, `update_password` and `revoke_other_sessions` are unit-tested against mocked GoTrue responses (`test_auth_admin.py`, 9 tests). The same anon-key password grant is exercised live by `check_supabase real_token`. The route behaviour is tested with the local auth backend and a real Postgres write. A full live run would change a real account's password, which was out of bounds here. Phase 3 SC 1 (forced password change on first login in the app) will exercise this path end to end. This is not a gap.
3. **WR-02 needs no human check.** The fixer tagged it "requires human verification (concurrency logic)", but real-thread tests now exercise single-flight, bounded waits and the TTL boundary (see the JWKS row above), and they pass.
4. **No walker for the must-change gate.** Today the only two gated routes (`/me`, `/admin/session`) are each tested, and the gate is structural (protected parent router). No test walks every route to prove `get_current_user` (not just `authenticate`) is in its tree. When Phase 2 adds many routes, a walker like the `require_admin` one would keep AUTH-03 from regressing.
5. **Rate-limit keying.** Keys use the socket peer, so behind Caddy every client shares one bucket until trusted-proxy headers are set. Storage is per-process `memory://` (single uvicorn worker). Both are documented (`ratelimit.py`, IN-02) and scheduled for Phase 5.
6. **Bookkeeping.** ROADMAP still shows Phase 1 as `[ ]` / in progress; `phase.complete` should update it.

## Human Verification

N/A for new items: this is an infrastructure/foundation phase with no user-facing elements, and no truth is behavior-unverified.

**Recorded as human-verified (owner, 2026-12-09):** In the Supabase dashboard the owner confirmed that the 17 public tables exist and that Auth users `ramesh@members.invalid` and `admin@members.invalid` exist. This matches the automated evidence (live SQL: 17 tables, RLS on, 0 policies; `check_supabase seed_present` PASS).

Saving the initial passwords from `%USERPROFILE%\.wholesale-app\initial-passwords.txt` into a password manager is an owner chore, not a verification gate. The verifier did not read that file.

## Gaps Summary

No gaps. All 5 roadmap success criteria and all 25 plan must-have truths are backed by code that is present, wired and exercised by tests. The verifier re-ran those tests on the post-review code against the live Supabase database: 274 passed, 0 skipped. Ruff is clean, every live Supabase check passes, and the database is at migration head with the original `profiles` table. The code-review fixes (CR-01, WR-01 to WR-10, IN-01 to IN-04) introduced no regression and tightened SC 2 (mandatory `role`), SC 3 (current-password check, unchanged-password refusal) and SC 4 (fail-closed limiter, CORS on 500s).

---

_Verified: 2026-12-09T00:06:05Z_
_Verifier: Claude (gsd-verifier)_
