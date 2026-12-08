---
phase: 01-foundation-secure-api-core
plan: 01
subsystem: api
tags: [fastapi, sqlalchemy, alembic, supabase, postgres, jwt, jwks, rls, pytest]
status: complete

requires: []
provides:
  - Walking skeleton - bearer token to JWKS verification to deny-by-default router to profile read from Supabase Postgres
  - Migration 0001 (profiles) applied to the live Supabase database with RLS lock-down
  - Alembic downgrade guard for every schema not starting with test_
  - RemoteJWKSProvider (bounded cache, cooldowns, single-flight) and TokenVerifier
  - LocalAuthAdmin and SupabaseAuthAdmin adapters
  - Test harness (timestamped test_ schemas, swept, migrated once per session)
affects: [01-02, 01-03, phase-02]

plan_head_before: 27dcc4b339a50884effdc7c2379764ef2199de4f
plan_head_after: 077da524393a45825f8358c182b59412b3f5131e

actuals:
  tokens: 25500
  tasks: 3
  commits: 3

tech-stack:
  added: [fastapi 0.165.0, uvicorn 0.55.0, sqlalchemy 2.1.9, alembic 1.20.1, psycopg 3.3.9, pydantic-settings 2.16.3, pyjwt 2.15.1, cryptography 50.0.2, httpx 0.29.0, slowapi 0.1.10, limits 5.8.0, pytest 9.2.0, ruff 0.17.6]
  patterns:
    - App factory (create_app) with injected settings, token verifier and auth admin
    - Deny-by-default parent router with Depends(get_current_user)
    - Sync SQLAlchemy sessions via get_db, per-connection search_path, session pooler
    - Error contract {"detail", "code"} through ApiError
    - DB tests in a throwaway test_<unix>_<hex> schema

key-files:
  created:
    - backend/approved-packages.txt
    - backend/requirements.txt
    - backend/requirements-dev.txt
    - backend/constraints.txt
    - backend/pyproject.toml
    - backend/alembic.ini
    - backend/alembic/env.py
    - backend/alembic/versions/0001_initial_schema.py
    - backend/app/core/config.py
    - backend/app/core/db.py
    - backend/app/core/dbsecurity.py
    - backend/app/core/tokens.py
    - backend/app/core/errors.py
    - backend/app/core/auth.py
    - backend/app/models/profile.py
    - backend/app/services/profiles.py
    - backend/app/services/auth_admin.py
    - backend/app/routers/health.py
    - backend/app/routers/me.py
    - backend/app/main.py
    - backend/scripts/db_status.py
    - backend/tests/conftest.py
    - backend/tests/dbutil.py
    - .worktreeinclude
  modified:
    - .gitignore
    - backend/.env.example

key-decisions:
  - "ENV defaults to production; production refuses AUTH_MODE=local, requires the service key and an https ADMIN_ORIGIN"
  - "Settings hide DATABASE_URL from repr and from validation error output (Field(repr=False), hide_input_in_errors)"
  - "RemoteJWKSProvider is custom (not PyJWKClient): 600 s max cache, 60 s unknown-kid cooldown (min 30), single-flight refresh with the fetch outside the lock, failure cooldown, refreshing reset in finally, expired keys never served"
  - "Revision 0001 is frozen; later tables arrive as new revisions that call their own _lock_down"
  - "FastAPI docs/openapi are switched off whenever ENV is production (also the unset default), ahead of Plan 01-03's hardening"
  - "DB URL password injection and prefix normalisation happen in Settings, so DATABASE_URL stays the only switch for a later self-hosted Postgres"

requirements-completed: [SEC-01]

coverage:
  - id: D1
    description: "GET /health is public; GET /me without a token is 401 not_authenticated"
    requirement: SEC-01
    verification:
      - kind: integration
        ref: "backend/tests/test_tracer.py::test_health_is_public, test_me_without_token_is_401"
        status: pass
  - id: D2
    description: "Valid token reads the member's profile from Postgres; unknown profile 401 invalid_token; inactive 403 account_inactive"
    requirement: SEC-01
    verification:
      - kind: integration
        ref: "backend/tests/test_tracer.py (3 db tests)"
        status: pass
  - id: D3
    description: "Migration 0001 applied to Supabase public with RLS lock-down, no API-role privileges, default privileges revoked"
    requirement: SEC-01
    verification:
      - kind: integration
        ref: "backend/tests/test_migrations.py::test_profiles_table_exists_and_is_locked_down; live lockdown_violations(public) == []"
        status: pass
  - id: D4
    description: "Downgrade of any non-test_ schema is refused and leaves tables in place"
    verification:
      - kind: integration
        ref: "backend/tests/test_migrations.py::test_refused_downgrade_leaves_tables_in_place"
        status: pass
  - id: D5
    description: "JWKS cache bounds, unknown-kid cooldown, outage fail-fast, single-flight"
    verification:
      - kind: unit
        ref: "backend/tests/test_jwks_provider.py (16 tests)"
        status: pass
---

# Phase 1 Plan 01: Walking skeleton Summary

**Token-to-profile tracer on Supabase Postgres: JWKS-verified bearer tokens (bounded cache, outage fail-fast), a deny-by-default FastAPI router, and migration 0001 applied live with RLS lock-down and a public-downgrade guard.**

## Performance

- **Duration:** about 1 session including one rate-limit interruption (exact clock time not recorded)
- **Tasks:** 3 of 3 (Task 3 is the tracer)
- **Commits:** 3 task commits plus the docs commit

## Accomplishments

- Package approval of 2026-12-08 recorded; 13 packages pinned to releases at least 7 days old, with the full freeze in `constraints.txt`. No package outside `approved-packages.txt` was installed.
- Settings load from the existing `backend/.env` through pydantic-settings (never read or printed by this work). `ENV` fails closed to production.
- Migration `0001` is applied to the live Supabase database: `profiles` and `alembic_version` have RLS on, no policies, no privileges for `anon`, `authenticated` or `service_role`, and the schema's default privileges are revoked. `lockdown_violations` against `public` returns `[]`. `db_status.py --expect-head` prints `schema=public current=0001 head=0001`.
- `env.py` refuses downgrades of any schema not starting with `test_`, both before connecting and per step inside the transaction. It never configures logging.
- Tracer path works end to end, including a live JWKS fetch from Supabase (verified in-process with the real settings: `/health` 200, `/me` 401, JWKS fetched, unknown kid refused).
- Test harness: random timestamped `test_` schema, migrated once per session, dropped afterwards, stale schemas swept after one hour.

## Verification (all run)

| Command | Result |
|---|---|
| `pytest backend/tests -q --require-db` | 48 passed, 0 skipped |
| `pytest backend/tests/test_migrations.py --require-db` | 13 passed |
| `pytest backend/tests/test_tracer.py --require-db` | 5 passed |
| `pytest test_jwks_provider.py test_auth_admin.py --no-db` | 28 passed |
| `db_status.py --expect-head` | exit 0, `current=0001 head=0001` |
| `ruff check backend` | clean |
| approved-packages check (requirements vs approved list) | `unapproved: []` |

## Task Commits

1. Task 1 - package approval record: `984851e`
2. Task 2 - infrastructure, migration 0001, harness: `88c9821`
3. Task 3 - tracer: `077da52`

## Deviations from Plan

### Auto-fixed / Rule 2 additions

**1. [Rule 2 - Missing critical] Docs switched off in production at app creation**
- **Found during:** Task 3 (`create_app`)
- **Issue:** Left on, `/docs` and `/openapi.json` would be unauthenticated routes in the default (production) configuration.
- **Fix:** `docs_url`, `redoc_url` and `openapi_url` are `None` when `settings.is_production`. Plan 01-03 still owns the tests and the rest of the hardening.
- **Files:** `backend/app/main.py`

**2. [Rule 2 - Missing critical] Secrets kept out of Settings repr and validation errors**
- **Issue:** `DATABASE_URL` carries the DB password and was a plain `str`.
- **Fix:** `Field(repr=False)` on the URL fields and `hide_input_in_errors=True`, plus a test that repr/str hold no secret.
- **Files:** `backend/app/core/config.py`, `backend/tests/test_migrations.py`

**3. [Rule 3 - Blocking] `make_engine` with `NullPool`**
- **Issue:** the default `pool_size`/`max_overflow` are invalid with `poolclass=NullPool` (used by `env.py` and `db_status.py`).
- **Fix:** those two arguments are dropped when a custom `poolclass` is given.

### Plan-adjacent choices (not deviations in behaviour)

- Two extra tests (bad tokens never reach the database, and valid token with no database gives 503 `db_unavailable`) live in `backend/tests/test_auth_flow.py`, so `test_tracer.py` reports exactly the 5 specified tests.
- The test fixtures `make_token` and `make_app` accept extra overrides (`drop`, `extra`, `token_verifier`, `auth_admin`); `make_app` defaults `DATABASE_URL=None` so a stray process variable can never open a real engine.
- Extra JWKS tests beyond (a)-(h): any fetch exception (connection, JSON decode, value, key, runtime errors) resets `refreshing` and the provider recovers; malformed documents count as a failed fetch; a failed refresh with a valid cache keeps the cache.
- `lockdown_violations` evaluates privileges in SQL (`has_table_privilege(r.oid, c.oid, ...)`) rather than per-row round trips, to avoid ambiguous function overloads.
- Ruff config adds `extend-immutable-calls` for `fastapi.Depends` and ignores `S608` only in `alembic/versions` (the interpolated values are module constants and literal table names) and `S105/S106` in tests.

**Total deviations:** 3 auto-fixed. **Impact:** none on later plans; names and interfaces match the plan.

## Authentication Gates

None. The live database and the Supabase JWKS endpoint were reachable from this PC with the existing `backend/.env`.

## Known Stubs

None.

## Threat Flags

None beyond the plan's threat model. `docs_url`/`openapi_url` handling above reduces surface and is covered by Plan 01-03's tests.

## Notes for Plans 01-02 and 01-03

- `starlette.testclient` prints a deprecation warning suggesting `httpx2`. It is only a warning; `httpx2` is not an approved package, so it was not installed.
- New revisions must call their own `_lock_down(table)` for every table; `lockdown_violations` will fail a test otherwise.
- `get_current_user` currently returns the principal only; Plan 01-03 adds the must-change-password gate.
- Windows git prints LF-to-CRLF warnings on commit; they are harmless.

## Self-Check: PASSED

- All key files exist (checked after writing).
- Commits `984851e`, `88c9821`, `077da52` are ancestors of HEAD.
- `git ls-files backend/.env` prints nothing; `backend/.env`, `.venv`, `.local_keys` and `.local_auth` are not tracked.
