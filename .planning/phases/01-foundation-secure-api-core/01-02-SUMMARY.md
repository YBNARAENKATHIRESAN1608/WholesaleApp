---
phase: 01-foundation-secure-api-core
plan: 02
subsystem: database
tags: [postgres, supabase, alembic, sqlalchemy, pg_trgm, rls, seed, supabase-auth, pytest]
status: complete

requires:
  - phase: 01-01
    provides: settings, make_engine, lockdown_violations, auth_admin adapters, migration 0001, test harness
provides:
  - Migration 0002 - the remaining 16 tables (17 with profiles), pg_trgm, trigram GIN indexes, RLS lock-down of each
  - 16 ORM models (catalogue, commerce, engagement)
  - Idempotent demo seed (11 categories, 16 prototype-v5 products, stock ledger, business settings, ramesh and admin)
  - Crash-safe initial-password file handling with --reset-password recovery
  - check_supabase.py live checks and backend/README.md
  - Live Supabase database upgraded 0001 to 0002 and seeded
affects: [01-03, phase-02, phase-03, phase-04]

plan_head_before: fbf99c2bb7c648161832ee3363fd1d947403f0dd
plan_head_after: 001252ada71a7b3e285d320179786484292b8a73

actuals:
  tokens: 27000
  tasks: 3
  commits: 4

tech-stack:
  added: []
  patterns:
    - Every revision carries its own copy of _lock_down; lockdown_violations reads pg_tables so new tables are checked automatically
    - Password written to disk (flush + fsync) before the auth account is created
    - Cross-shell script entry points that insert BACKEND_DIR into sys.path
    - Each CLI test builds and drops its own timestamped test_ schema (committed rows never leak)

key-files:
  created:
    - backend/app/models/catalogue.py
    - backend/app/models/commerce.py
    - backend/app/models/engagement.py
    - backend/alembic/versions/0002_catalogue_orders_settings.py
    - backend/app/seed/__init__.py
    - backend/app/seed/__main__.py
    - backend/app/seed/data.py
    - backend/scripts/seed.py
    - backend/scripts/local_auth.py
    - backend/scripts/check_supabase.py
    - backend/README.md
    - backend/tests/test_schema.py
    - backend/tests/test_seed.py
  modified:
    - backend/app/models/__init__.py
    - backend/app/models/base.py
    - backend/pyproject.toml

key-decisions:
  - "0001 stays frozen; all new tables arrive in 0002, which keeps its own _lock_down copy"
  - "pg_trgm lives in the extensions schema; the operator class is qualified with the schema looked up from pg_extension, and the extension is never dropped on downgrade"
  - "Product name and pack size are stored separately (name 'Premium Tea', unit '250 g'), as in the plan's data table"
  - "The seed writes CREATED/LINKED lines whenever it creates or links an account, but only prints the 'passwords appended' line (and only touches the file) when something was created, linked or generated; a clean re-run leaves the file byte-for-byte unchanged"
  - "Operator-provided SEED_ADMIN_PASSWORD / SEED_MEMBER_TEMP_PASSWORD are used as given and never written to the file"

requirements-completed: [SEC-01, AUTH-03]

coverage:
  - id: D1
    description: "Migration 0002 creates the remaining 16 tables; all 17 exist at head; 0001 untouched"
    requirement: SEC-01
    verification:
      - kind: integration
        ref: "backend/tests/test_schema.py::test_all_17_tables_exist_and_revision_is_head, test_models_match_the_17_tables"
        status: pass
  - id: D2
    description: "Every table in pg_tables is locked down (RLS on, no policies, no API-role privileges); the check detects an unlocked table and a GRANT to anon"
    requirement: SEC-01
    verification:
      - kind: integration
        ref: "backend/tests/test_schema.py::test_every_table_is_locked_down, test_lockdown_check_reports_unlocked_table_and_grants"
        status: pass
      - kind: live
        ref: "check_supabase.py db_lockdown and postgrest_locked (anon and service_role both 401/403 on profiles, products, orders)"
        status: pass
  - id: D3
    description: "Money columns numeric(12,2), UUID ids, created_at/updated_at on every table, no float or money types"
    verification:
      - kind: integration
        ref: "backend/tests/test_schema.py::test_money_columns_are_numeric_12_2, test_ids_are_uuid_and_every_table_has_timestamps"
        status: pass
  - id: D4
    description: "Trigram search: 'basmti' ranks Basmati Rice first; both trigram indexes use gin_trgm_ops"
    verification:
      - kind: integration
        ref: "backend/tests/test_schema.py::test_trigram_indexes_exist, test_trigram_search_ranks_basmati_first_for_a_typo"
        status: pass
  - id: D5
    description: "Seed loads 11 categories, 16 products, ledger, settings, ramesh (must change password, credit off) and admin; 24 x Tea + 24 x Rice = 4680.00 + 234.00 = 4914.00"
    requirement: AUTH-03
    verification:
      - kind: integration
        ref: "backend/tests/test_seed.py::test_seed_loads_catalogue_settings_and_accounts, test_order_example_is_exact_in_decimal"
        status: pass
  - id: D6
    description: "Passwords: PENDING line flushed before create_user; never printed; never regenerated; crash window and --reset-password recover; production refused"
    requirement: AUTH-03
    verification:
      - kind: integration
        ref: "backend/tests/test_seed.py (password_for ordering, idempotent re-run, LINKED, CLI PENDING/CREATED, crash window, reset, production refusal)"
        status: pass
  - id: D7
    description: "Live Supabase moved 0001 to 0002 by upgrade only; seeded; all live checks pass"
    requirement: SEC-01
    verification:
      - kind: live
        ref: "db_status.py before/after (same profiles_oid 17706) and check_supabase.py ALL CHECKS PASSED"
        status: pass
  - id: D8
    description: "Dashboard look at the 17 tables and the Auth users, and saving the initial passwords"
    verification:
      - kind: human
        ref: "Pending human verification, see below"
        status: pending
---

# Phase 1 Plan 02: Full schema, seed and live Supabase verification Summary

**All 17 tables (migration 0002 added the other 16) exist and are locked against Supabase's REST API, with typo-tolerant trigram search, a crash-safe idempotent seed (prototype-v5 catalogue plus ramesh and admin created through the Supabase Admin API), and the live database reached by upgrade only and verified by `check_supabase.py`.**

## Performance

- **Duration:** about 1 session (clock time not recorded); includes live upgrade, seed and checks
- **Tasks:** 3 of 3
- **Commits:** 4 task commits (Task 2 as RED then GREEN) plus the docs commit

## Accomplishments

- 16 ORM models and migration `0002` (down_revision `0001`). Money is `numeric(12,2)`, GST and percentages `numeric(5,2)`, every id a UUID, every table has `created_at` and `updated_at`, all constraints and indexes are named. An autogenerate diff of the models against a migrated schema shows only the alembic bookkeeping table and the two trigram indexes (migration-only by design).
- `pg_trgm` installed in `extensions`; `ix_products_name_trgm` and `ix_products_sku_trgm` are GIN indexes. A "basmti" similarity search ranks Basmati Rice first.
- `_lock_down` applied to all 16 new tables. `lockdown_violations` over `pg_tables` returns nothing on a fresh schema and on live `public`.
- Seed: 11 categories (3 top level, 8 subs), 16 products (stock 500 each, with 16 `seed` stock movements), one business-settings row, `ramesh` (member, credit off, must change password, state 33) and `admin`. Demo arithmetic holds in `Decimal`: 4680.00 + 234.00 GST = 4914.00.
- Password safety: the generated password is appended to the passwords file (flush + fsync) before the auth account is created, never printed, never regenerated on re-run; `--reset-password` recovers a lost one; the seed refuses `ENV=production`.
- `check_supabase.py` (9 live checks) and a PowerShell-first `backend/README.md`.

## Live database evidence

| Step | Output |
|---|---|
| Before (`db_status.py`) | `schema=public current=0001 head=0002 profiles_oid=17706` |
| `alembic upgrade head` | exit 0 (forward only; no downgrade ran on public) |
| After (`db_status.py --expect-head`) | `schema=public current=0002 head=0002 profiles_oid=17706` |
| `seed.py` | categories 11, products 16, stock_movements 16, business_settings 1, accounts created: ramesh, admin |
| `check_supabase.py` | PASS config, jwks, signup_disabled, anonymous_signin_disabled, admin_api, real_token, postgrest_locked, db_lockdown, seed_present, then `ALL CHECKS PASSED` |

The identical `profiles_oid` proves `public.profiles` was never dropped and recreated. Extra read-only sanity probe (statuses only): the REST API answers `401` for the anon key and `403` for the service-role key on `profiles`, `products` and `orders`, and Auth holds exactly the two seeded `@members.invalid` accounts (the smoke-test user was deleted).

Initial passwords file (path only, contents never read): `C:\Users\Y Naren\.wholesale-app\initial-passwords.txt`. It holds 4 lines (a PENDING and a CREATED line for each of ramesh and admin).

## Verification (all run)

| Command | Result |
|---|---|
| `pytest backend/tests/test_schema.py --require-db` | 9 passed, 0 skipped |
| `pytest backend/tests/test_seed.py --require-db` | 13 passed, 0 skipped |
| `pytest backend/tests/test_tracer.py backend/tests/test_migrations.py --require-db` | 18 passed, 0 skipped |
| `pytest backend/tests -q --require-db` (whole suite) | 70 passed, 0 skipped |
| `ruff check backend` | clean |
| `check_supabase.py` | ALL CHECKS PASSED |
| `git log -- 0001_initial_schema.py` | only the `01-01` commit |
| `git ls-files` for initial-passwords | none |

## Task Commits

1. Task 1 - tables, migration 0002, schema tests: `1e9ffb7`
2. Task 2 RED - failing seed tests: `1c0d7d6`
3. Task 2 GREEN - seed, CLI, local auth tooling: `8e7b09d`
4. Task 3 - check_supabase.py and README (live upgrade and seed run in this task): `001252a`

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] Token tamper check changes the first signature character, not the last**
- **Found during:** Task 3 (`check_supabase.py` `real_token`)
- **Issue:** The plan says to change the last signature character. For ES256/RS256 that character carries unused padding bits, so changing it may leave the decoded signature identical and make the check pass or fail for the wrong reason.
- **Fix:** the first character of the signature part is replaced instead, which always changes the decoded signature.
- **Files modified:** backend/scripts/check_supabase.py
- **Commit:** 001252a

### Additions (Rule 2)

**2. [Rule 2 - Missing critical] `postgrest_locked` also probes with the service-role key**
- Threat T-01-18 (service_role reaching our tables through PostgREST) is otherwise only proven by the grants query. The live check now makes the REST call with both keys; both are refused (401 anon, 403 service role).
- **Files:** backend/scripts/check_supabase.py

### Plan-adjacent choices (not behaviour deviations)

- `uuid_pk()` helper added to `backend/app/models/base.py` (not in the plan's file list) to avoid repeating the id column 16 times.
- Foreign-key indexes added beyond the plan's list (for example `ix_product_images_product_id`, `ix_payments_order_id`, `ix_order_items_order_id`); all named explicitly in both models and migration.
- `app/seed/data.py` is exempt from ruff E501 (one product per line keeps the prototype table readable); one line added to `backend/pyproject.toml`.
- Task 2 was committed as a RED test commit (`1c0d7d6`) followed by the GREEN implementation, which is why there are 4 task commits for 3 tasks.
- Seed CLI wording: CREATED and LINKED lines are written for every created or linked account (also when the password came from `SEED_*` settings); "Initial passwords appended to ..." is printed only when a password was generated; `No new passwords` otherwise. A second clean run leaves the file byte-for-byte unchanged (tested).
- The seed CLI catches failures, rolls back, prints the exception class and first line (never a password, key or URL) plus the recovery hint, and returns 1.
- The live run relied on `ENV=development` already being set in `backend/.env` (checked in-process by printing only the ENV value).

**Total deviations:** 1 auto-fixed bug, 1 Rule 2 addition. **Impact:** none on later plans; names and interfaces match the plan.

## Authentication Gates

None. The live database and Supabase Auth were reachable with the existing `backend/.env`.

## Pending human verification (for the orchestrator to present at phase end)

The plan's human check does not block execution and is recorded here:

1. Open the Supabase dashboard for project wholesale-app: Table Editor (all 17 tables in `public`, each showing "RLS enabled") and Authentication, Users (`ramesh@members.invalid` and `admin@members.invalid`).
2. Open the passwords file, `notepad $env:USERPROFILE\.wholesale-app\initial-passwords.txt` (File Explorer: `%USERPROFILE%\.wholesale-app\initial-passwords.txt`; absolute path `C:\Users\Y Naren\.wholesale-app\initial-passwords.txt`). Expect a PENDING line (with the password) followed by a CREATED line for each account.
3. Save both passwords in a password manager, then delete the file. The agent did not read the file.

Note: `check_supabase.py` `seed_present` requires `ramesh` to still have `must_change_password` true, so it will report a failure once ramesh has changed his password. This is expected after real use and is documented in the README.

## Known Stubs

None.

## Threat Flags

None beyond the plan's threat model. The new live check only adds read-only probes.

## Self-Check: PASSED

- All created files exist (checked: models, migration, seed package, three scripts, README, two test files).
- Commits `1e9ffb7`, `1c0d7d6`, `8e7b09d`, `001252a` are ancestors of HEAD.
- `git ls-files` lists no `initial-passwords.txt` and no `backend/.env`.
