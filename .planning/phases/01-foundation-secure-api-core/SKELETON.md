# Walking Skeleton — Wholesale Ordering App

**Phase:** 1
**Generated:** 2026-12-08

## Capability Proven End-to-End

> A member signed in with a Supabase-issued token (or a local test token) reads their own profile from the Supabase-hosted Postgres through FastAPI. A member who still has a temporary password is refused everywhere until they change it, and no route answers anyone without a valid login.

Proven by `backend/tests/test_tracer.py` (Plan 01-01 Task 3, the tracer gate, after the Task 2 infrastructure) and `backend/tests/test_password_change.py` (Plan 01-03 Task 1). Both run against the real database in a throwaway, timestamped `test_` schema.

## Architectural Decisions

| Decision | Choice | Rationale |
|---|---|---|
| Framework | FastAPI on Python 3.12, sync `def` endpoints, app factory `app.main:create_app` run with `uvicorn --factory` | Locked stack (mentor rejected Django). The factory lets tests inject settings, token verifier and auth adapter without touching `backend/.env` |
| Data layer | Supabase-hosted PostgreSQL 17 (project `wholesale-app`, ref `qfnedslhffslngejisof`, ap-south-1) through the **session pooler** with `sslmode=require`; SQLAlchemy 2.x (sync) + psycopg 3 with prepared statements off; Alembic, forward-only: `0001` (profiles, applied in Plan 01-01) + `0002` (the other 16 tables, Plan 01-02). An applied revision is never edited, and `env.py` refuses any downgrade of a schema not starting with `test_` (so `public` and any other `DB_SCHEMA`) unless `ALLOW_PUBLIC_DOWNGRADE=yes`. `backend/scripts/db_status.py` reports revision and table oid | User decision 2026-12-08: no local Postgres. The session pooler is IPv4 and keeps the per-connection `search_path`. `DATABASE_URL` is the only switch for a later self-hosted Postgres on Contabo |
| Database exposure | Our tables live in `public` with Row Level Security ON and NO policies; all table privileges and the schema's default privileges (tables, sequences, functions) are revoked from `anon`, `authenticated` and `service_role`; the backend connects as the table owner. `lockdown_violations` checks every table listed in `pg_tables` | Supabase's auto REST/GraphQL API would otherwise be a side door around FastAPI. Verified in tests and live by `backend/scripts/check_supabase.py` |
| Money and ids | `numeric(12,2)` money, `numeric(5,2)` GST rates, `Decimal` in Python; UUID primary keys (`gen_random_uuid()`); `created_at`/`updated_at` on every table | Exact GST arithmetic (₹4,680 + ₹234 = ₹4,914); no guessable ids |
| Search | `pg_trgm` in the `extensions` schema, trigram GIN indexes on `products.name` and `products.sku` | Typo-tolerant search (CAT-03, Phase 2) |
| Auth | Supabase Auth for login only. The backend verifies JWTs against the project JWKS (`SUPABASE_JWKS_URL`, ES256/RS256), with signature, `exp`, `iat`, `iss`, `aud` and `sub` checked, and anonymous-user tokens refused. The JWKS cache lives at most 600 s (a removed key stops verifying within 10 minutes), and unknown kids trigger at most one fetch per 60 s. Refreshes are single-flight; after a failed fetch, requests fail fast with 503 until the cooldown passes. A legacy HS256 secret is optional. Role, active flag and must-change flag live in `profiles` (id = Supabase auth user id, no FK into `auth`). `AUTH_MODE=local` (local RSA JWKS) exists for offline tests and is refused in production. `ENV` defaults to production (fail-closed) | Same verification code path in both modes. The database, not the token, is the source of truth for role and status, so deactivation works immediately |
| Account admin | `AuthAdmin` adapter: `SupabaseAuthAdmin` (Admin API, service key server-side only) and `LocalAuthAdmin` (scrypt JSON store for offline tests) | The password change and the seed use the same interface in both modes |
| Authorization | Deny by default: every member router mounts under one parent router with `Depends(get_current_user)`, and `/admin/*` adds `require_admin`. `PUBLIC_ROUTES` is exactly `GET /health` and `POST /webhooks/razorpay` (HMAC-verified). A route-walker test with a canary fails on any new open route | Core value: nobody without a valid login can see or call anything |
| Error contract | `{"detail": "<message>", "code": "<code>"}`. Codes so far: `not_authenticated`, `invalid_token`, `auth_unavailable`, `account_inactive`, `password_change_required`, `admin_required`, `invalid_signature`, `rate_limited`, `validation_error`, `internal_error`, `db_unavailable`, `password_update_failed` | The mobile and admin apps branch on `code` (for example, they open the change-password screen on `password_change_required`) |
| Hardening | slowapi default limit plus a per-user limit on `POST /me/password`; docs/openapi off unless `ENV` is explicitly development or test; generic 500s and 422s that never echo input; log redaction of tokens, passwords and keys; CORS only for `ADMIN_ORIGIN` | SEC-05, SEC-08 |
| Testing | pytest against the real Supabase Postgres inside a random `test_<unix-seconds>_<hex>` schema, migrated once per session and dropped afterwards; leftover test schemas older than one hour are swept; the test pool is limited to 2 connections (`assert_test_schema` guards `public`). `--require-db` fails instead of skipping; `--no-db` runs the offline security suite | User decision: tests never touch real data. Security tests run without a database |
| Secrets | `backend/.env` is git-ignored, copied into executor worktrees via `.worktreeinclude`, loaded only by pydantic-settings, and never printed or rewritten. Generated seed passwords are appended only to `SEED_PASSWORDS_FILE` (default `$env:USERPROFILE\.wholesale-app\initial-passwords.txt`, outside the repo so it survives worktree cleanup). Each is written and fsynced before its account is created, never printed and never regenerated; `seed.py --reset-password` recovers a lost one | The mentor will decompile and intercept; secrets stay server-side |
| Deployment target | Phase 1: documented local run against the hosted database. Phase 5: Contabo VPS (Docker Compose: api + caddy, with Postgres either Supabase or self-hosted) | No Docker on the dev PC; real hosting arrives in Phase 5 |
| Directory layout | `backend/app/{core,models,services,routers,seed}`, `backend/alembic/versions`, `backend/tests`, `backend/scripts`; later `mobile/`, `admin/`, `deploy/` at the repo root | One repo for every part (approved plan) |

## Stack Touched in Phase 1

- [x] Project scaffold: venv, pinned `requirements*.txt` + `constraints.txt`, `pyproject.toml` (pytest + ruff), Alembic
- [x] Routing: `GET /health`, `GET /me`, `POST /me/password`, `GET /admin/session`, `POST /webhooks/razorpay`
- [x] Database: real read (profile load on every request) AND real write (password change clears `must_change_password`; seed; migration) on Supabase Postgres
- [ ] UI: deferred by the roadmap. Phase 1 is backend-only, and its interaction surface is the HTTP API (TestClient / curl). The first UI wired to this API is the admin panel login in Phase 2 (calls `GET /admin/session`)
- [x] Deployment: documented local full-stack run command against the hosted database (below)

Local run (from the repo root):

```
backend/.venv/Scripts/python -m uvicorn app.main:create_app --factory --app-dir backend --port 8000
# GET http://localhost:8000/health  -> {"status":"ok"}
# GET http://localhost:8000/me      -> 401 {"detail":"Not authenticated","code":"not_authenticated"}
```

## Out of Scope (Deferred to Later Slices)

- Catalogue browsing, search API, images, CSV, stock management, business-settings screen, admin panel UI (Phase 2)
- Member creation, deactivation and password reset by the admin (Phase 2 — AUTH-01/04/05). Phase 1 only seeds `ramesh` and `admin`
- Mobile app, server-side cart, checkout, orders, stock reservation, push notifications and e-mail (Phase 3)
- Razorpay order creation, verification and webhook processing beyond signature rejection; GST invoices; promotions; dashboard; audit-log screen (Phase 4)
- Contabo deployment, HTTPS, firewall, backups, Sentry, EAS builds, and trusted proxy headers for rate-limit keys (Phase 5)
- Per-member prices UI, certificate pinning, e-invoicing (v2)

## Subsequent Slice Plan

Each later phase adds vertical slices on top of this skeleton without changing its architectural decisions:

- Phase 2: the owner logs into the custom admin panel (role checked via `GET /admin/session`), manages members, catalogue, images, CSV, stock and business settings; the member catalogue API goes live
- Phase 3: retailers use the v5-style Expo app to log in, change the temporary password, browse, build a server-side cart and place orders with stock reserved; the owner processes orders and gets alerts
- Phase 4: Razorpay payments verified server-side, GST invoice PDFs, promotions on `/home`, dashboard and audit log
- Phase 5: security hardening against interception and decompiling, plus deployment to the Contabo VPS with backups and monitoring
