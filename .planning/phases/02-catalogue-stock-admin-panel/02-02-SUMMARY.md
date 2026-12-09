---
phase: 02-catalogue-stock-admin-panel
plan: 02
subsystem: api
tags: [fastapi, supabase-auth, accounts, audit-log, pagination, security]

requires:
  - phase: 02-catalogue-stock-admin-panel
    provides: audit.record / changed_fields, GST_STATES, GSTIN_RE, state_name (plan 02-01)
  - phase: 01-foundation-auth
    provides: AuthAdmin adapters, authenticate / get_current_user / require_admin, deny-by-default walkers
provides:
  - "POST/GET/PATCH /admin/members, reset-password, deactivate, activate (AUTH-01, AUTH-04, AUTH-05)"
  - "app.core.pagination: PageParams, page_params (25), small_page_params (10), member_page_params (20), Page[T], paginate, like_escape, parse_sort"
  - "app.services.passwords.generate_temporary_password (12 symbols from a 57-symbol alphabet, ~70 bits)"
  - "AuthAdmin.delete_user, set_banned, revoke_all_sessions on LocalAuthAdmin and SupabaseAuthAdmin; build_auth_admin(settings, client=None)"
  - "SpyAuthAdmin test double (generic forwarding, calls, fail)"
  - "Must-change walkers over every route plus a canary (closes the Phase 1 advisory)"
  - "check_supabase ban_and_global_signout: live proof of Assumptions A1 and A2"
affects: [02-03, 02-10, 02-11, phase-03]

actuals:
  tokens: 21000
  tasks: 3
  commits: 3

tech-stack:
  added: []
  patterns:
    - "Flag-first reset: must_change_password committed before the password changes, then global sign-out"
    - "Create compensation: a failed profile insert or audit deletes the auth user; an orphan auth user without a profile is adopted under a per-username advisory lock"
    - "One lock order for guarded changes: active admins (id order), then the target row"
    - "Ban and session revoke are best effort after the authoritative is_active commit (D-14)"

key-files:
  created:
    - backend/app/core/pagination.py
    - backend/app/services/passwords.py
    - backend/app/services/accounts.py
    - backend/app/routers/admin_members.py
    - backend/tests/test_admin_members.py
  modified:
    - backend/app/main.py
    - backend/app/services/auth_admin.py
    - backend/tests/test_auth_admin.py
    - backend/tests/fakes.py
    - backend/tests/test_deny_by_default.py
    - backend/scripts/check_supabase.py
    - backend/tests/test_check_supabase.py

key-decisions:
  - "A temporary password lives only in the create/reset response (Cache-Control: no-store); audit details hold username and role only, and the audit helper still drops password-like keys"
  - "Guarded changes lock the active admin rows first and the target second, so two admins acting on each other cannot deadlock"
  - "No explicit rollback on no-op and error paths: the request session is closed (rolled back) by get_db; only the create compensation rolls back"
  - "build_auth_admin gained an optional client argument so check_supabase can run the production adapter on a mock transport in offline tests"

patterns-established:
  - "Admin list routes: paginate(db, select(...).order_by(*parse_sort(...)), params, to_item) with like_escape for search"
  - "Every admin write calls audit.record in the same commit as the change"

requirements-completed: [AUTH-01, AUTH-04, AUTH-05]

coverage:
  - id: D1
    description: "Admin creates member or admin accounts; temporary password returned once with no-store, must_change_password true, no public sign-up path"
    requirement: AUTH-01
    verification:
      - kind: integration
        ref: "backend/tests/test_admin_members.py (create, 409 username_taken, 422 cases, audit, caplog)"
        status: pass
      - kind: integration
        ref: "backend/tests/test_deny_by_default.py (walkers pick up /admin/members; member token gets 403 admin_required)"
        status: pass
    human_judgment: false
  - id: D2
    description: "Password reset: flag first, new password, global sign-out; old password and old token stop working"
    requirement: AUTH-05
    verification:
      - kind: integration
        ref: "backend/tests/test_admin_members.py#test_reset_* (ordering, 502 password_reset_failed keeps flag and old password, revoke failure still 200)"
        status: pass
      - kind: unit
        ref: "backend/tests/test_auth_admin.py (revoke_all_sessions request shape, id mismatch, error hygiene)"
        status: pass
    human_judgment: false
  - id: D3
    description: "Deactivation blocks an issued token on every non-public route at once; ban at Supabase; reactivation lifts the ban first"
    requirement: AUTH-04
    verification:
      - kind: integration
        ref: "backend/tests/test_admin_members.py#test_deactivating_blocks_an_issued_token_on_every_route and the activate/ban-failure tests"
        status: pass
      - kind: other
        ref: "backend/scripts/check_supabase.py: PASS ban_and_global_signout (live project)"
        status: pass
    human_judgment: false
  - id: D4
    description: "Self and last-admin guards (D-03) under row locks; edits audited; stale edits refused"
    verification:
      - kind: integration
        ref: "backend/tests/test_admin_members.py#test_an_admin_cannot_deactivate_or_demote_themselves, #test_the_last_active_admin_cannot_be_removed, #test_patch_*"
        status: pass
    human_judgment: false
  - id: D5
    description: "A half-failed create never leaves a stuck username; an orphan auth user is adopted unless its id already has a profile"
    verification:
      - kind: integration
        ref: "backend/tests/test_admin_members.py#test_a_create_that_fails_after_the_auth_user_exists_deletes_it_again, #test_an_auth_user_without_a_profile_is_adopted, #test_an_auth_user_whose_id_already_has_a_profile_is_not_adopted"
        status: pass
    human_judgment: false
  - id: D6
    description: "Must-change gate proven over every route except POST /me/password, with a canary"
    verification:
      - kind: integration
        ref: "backend/tests/test_deny_by_default.py#test_every_route_except_password_change_depends_on_get_current_user, #test_a_temporary_password_holder_is_refused_everywhere_else, #test_canary_authenticate_only_route_is_caught_by_the_must_change_checks"
        status: pass
    human_judgment: false

duration: 25min
completed: 2026-12-09
status: complete
plan_head_before: 8684756d6e24690a28c152e92036300ee2996057
plan_head_after: 8c8010f7dbfef48b0b8f4c89677daba1a0d1cc68
commits: 3
---

# Phase 2 Plan 02: Account management (create, reset, deactivate, edit) Summary

**Admin-only `/admin/members` API that creates member and admin accounts with a one-time generated temporary password, resets passwords flag-first with global sign-out, and deactivates, reactivates and edits accounts under self and last-admin guards, with the Supabase ban and global sign-out proven live.**

## Performance

- **Duration:** about 25 min
- **Tasks:** 3 (1 tracer, 2 auto/tdd)
- **Files:** 12 plan files changed (5 created, 7 modified), plus this summary

## Accomplishments

- `POST /admin/members` creates the Supabase user then the profile and audit row in one commit. The temporary password is returned once with `Cache-Control: no-store`, is not logged, and is not in `audit_log.details` or any later GET. Account creation exists only under `/admin` with `require_admin`; no public sign-up path.
- Create compensation and orphan adoption: a profile or audit failure after `create_user` deletes the auth user again; an auth user without a profile is adopted (password replaced) unless a profile already uses its id (409). A per-username advisory lock serialises two admins.
- Reset sets `must_change_password` and audits first, then sets the new temporary password, then signs every session out (password grant with the new password plus `logout?scope=global`). A failed update returns 502 `password_reset_failed` and leaves the flag set and the old password valid. The member's old token gets 403 `password_change_required`.
- Deactivation commits `is_active=false` plus audit, then bans at Supabase (warning `login_block_pending` if that call fails). Every non-public route, walked on the built app, answers an old token with 403 `account_inactive`. Reactivation lifts the ban first and changes nothing (502 `auth_unavailable`) if that fails.
- D-03 guards: `cannot_modify_self` and `last_admin`, the latter counted over active admins locked `FOR UPDATE`. PATCH refuses the username, refuses stale `expected_updated_at` (`changed_elsewhere`) and audits `member.update` with changed fields.
- Pagination helper (`Page[T]`, `paginate`, `like_escape`, `parse_sort`) ready for Plans 03 and later.
- `check_supabase.py` gained `ban_and_global_signout`: on the live project a banned smoke user cannot sign in, an unbanned one can, and after `revoke_all_sessions` the earlier refresh token is refused. Assumptions A1 and A2 from the research hold.
- Phase 1 advisory closed: walkers prove every non-public route except `POST /me/password` depends on `get_current_user` and refuses a temporary-password holder, with a canary for an authenticate-only route.

## Task Commits

1. **Task 1 (tracer): create accounts, pagination, passwords** - `3fa25cc`
2. **Task 2: reset password, compensation, must-change walker** - `780d19c`
3. **Task 3: deactivate, activate, edit, live ban proof** - `8c8010f`

## Verification

- `pytest backend/tests --require-db -q`: 365 passed, 0 skipped
- `ruff check backend --no-cache`: All checks passed
- `check_supabase.py`: every check PASS including `ban_and_global_signout`, ending `ALL CHECKS PASSED`
- Acceptance greps: `admin_members.router`, `secrets.choice`, `pg_advisory_xact_lock`, `no-store`, `def revoke_all_sessions` (3), `def delete_user` (3), `def set_banned` (3), `876000h`, `last_admin`, `with_for_update`, `class SpyAuthAdmin`, `password_change_required` (3) all meet their minimums
- backend/.env and the seeded ramesh/admin accounts were not read or changed; the live check used only throwaway smoke users, all swept (`smoke_users_cleaned` PASS)

## Deviations from Plan

### Auto-fixed / adapted

**1. [Rule 3 - Blocking] `build_auth_admin` takes an optional `client`**
- **Found during:** Task 3 step 5
- **Issue:** The plan says to build the adapter with `build_auth_admin(settings)`, but that creates its own `httpx.Client`, so the offline `FakeAuth` tests of the new check would hit the real network.
- **Fix:** `build_auth_admin(settings, client=None)` passes the client to `SupabaseAuthAdmin`; the check passes its own client (real in production, mock transport in tests). Same production class on both paths.
- **Files modified:** backend/app/services/auth_admin.py, backend/scripts/check_supabase.py
- **Commit:** 8c8010f

**2. [Rule 1 - Bug] Test expectations corrected while writing Task 1 tests**
- GST state code `99` is a real code (Centre Jurisdiction), so the invalid-state test uses `25` (no such code). A "phrase is not split" assertion was dropped because `lakshmi sto` legitimately matches `Lakshmi Stores`. Test-only; no product code changed.

Notes (not deviations, interface shape choices):
- `list_accounts` takes a trailing `to_item` argument (the router passes `MemberOut.model_validate`) because `Page[T]` holds Pydantic items, not ORM rows.
- `parse_sort` takes an optional keyword `tiebreaker`; without it the unique `id` tiebreaker is taken from the class of the first allowed column.
- `_guard_admin_change` also receives the already locked `active_admins` list so the lock order (admins, then target) is the same everywhere.
- `SpyAuthAdmin(inner, fail=...)` wraps a `LocalAuthAdmin` passed first; it forwards generically via `__getattr__`, so `set_banned` needed no separate forwarding.
- A failed create surfaces to the client as the generic 500 `internal_error` (the error middleware), with compensation already done.

## Auth gates

None.

## Known Stubs

None.

## Threat Flags

None. The new `/admin/members` surface and the Supabase Admin API calls are the plan's own threat-model entries (T-02-07 to T-02-14).

## Next Phase Readiness

Ready for 02-03. `paginate`, `like_escape`, `parse_sort`, `Page[T]` and the three page-size dependencies are in `app.core.pagination`. The admin panel (Plans 02-10 and 02-11) can code against the `/admin/members` contract in the plan's interfaces block; extra: list default page size is 20, `warning` is `null` or `login_block_pending`.

## Self-Check: PASSED

- Files exist: pagination.py, passwords.py, accounts.py, admin_members.py, test_admin_members.py
- Commits 3fa25cc, 780d19c, 8c8010f are ancestors of HEAD
