---
phase: 01-foundation-secure-api-core
fixed_at: 2026-12-08T00:00:00Z
review_path: .planning/phases/01-foundation-secure-api-core/01-REVIEW.md
iteration: 1
findings_in_scope: 15
fixed: 15
skipped: 0
status: all_fixed
---

# Phase 1: Code Review Fix Report

**Fixed at:** 2026-12-08
**Source review:** .planning/phases/01-foundation-secure-api-core/01-REVIEW.md
**Iteration:** 1

**Summary:**
- Findings in scope: 15. The scope was set explicitly by the caller: CR-01, WR-01 to WR-10, IN-01 to IN-04, with IN-02 handled as documentation only.
- Fixed: 15. IN-02 was accepted and documented, as instructed.
- Skipped: 0

Worktree: `workflow.use_worktrees=false`. Edits, commits and every verification gate ran in the main checkout on `gsd/phase-01-foundation-secure-api-core`.

## Fixed Issues

| ID | Commit | Applied fix |
|---|---|---|
| CR-01 | 9dc157a | `current_password` required and verified by a real sign-in for the caller's own account (Supabase password grant with the anon key; local store in local mode). Wrong password: 403 `invalid_current_password`. Other sessions are revoked with `logout?scope=others`. `SUPABASE_ANON_KEY` is required. **Requires human verification** of the live Supabase path. |
| WR-01 | 076ceaf | 422 `password_unchanged` when the new password equals the current one. |
| WR-02 | 870c70d | Refresh ahead at 80 % of the TTL; a failed refresh keeps the cache and retries every 5 s; never served past the TTL (counted from the fetch start); bounded 5 s wait on an in-flight fetch. **Requires human verification** (concurrency logic). |
| WR-03 | 833705d | Rate strings validated at startup. Storage failures: 503 `rate_limit_unavailable`, `/health` stays 200. |
| WR-04 | d80ed16 | Non-ASCII signature: 401. Bytes comparison. |
| WR-05 | dbc5bb8 | `role` must be present and equal to `authenticated`. |
| WR-06 | 885282c | Branches on `error_code`. New `AuthAdminWeakPassword`; the route returns 422 `weak_password`. |
| WR-07 | 3980f41 | https JWKS in supabase mode; project-bound JWKS URL and issuer in production. |
| WR-08 | bac9dec | Production refuses `sslmode=disable`, `allow` and `prefer`. `require` kept: verify-full with the system CA was measured to fail on the pooler. |
| WR-09 | 20aa4e2 | Views, materialized views, foreign tables, column grants, functions and default ACLs from any grantor. `supabase_admin` is exempted explicitly in `check_supabase.py`. |
| WR-10 | a12805a | Flag committed before the password changes. |
| IN-01 | 6b88e19 | Catch-all ASGI middleware inside CORS. |
| IN-02 | f2a6e6c | Docs only: single worker, per-process memory storage. |
| IN-03 | 31b1ecc | Marker plus strict pattern; `finally` sweep; leftover sweep; `smoke_users_cleaned` check. |
| IN-04 | cc393e7 | Dead branch removed; premise pinned by a test. |

## Verification

All gates ran in the main checkout, after the last commit:

- `backend/.venv/Scripts/python -m pytest backend/tests --require-db -q`: 274 passed, 0 skipped.
- `backend/.venv/Scripts/ruff check backend --no-cache`: All checks passed.
- `backend/.venv/Scripts/python backend/scripts/check_supabase.py`: ALL CHECKS PASSED.

---

_Fixed: 2026-12-08_
_Fixer: Claude (gsd-code-fixer)_
_Iteration: 1_
