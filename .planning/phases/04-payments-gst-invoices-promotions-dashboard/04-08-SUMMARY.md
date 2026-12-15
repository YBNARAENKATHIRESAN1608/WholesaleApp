---
phase: 04-payments-gst-invoices-promotions-dashboard
plan: 08
subsystem: admin-api
status: complete
tags: [dashboard, audit-log, audit-actions, dpdp-consent, fastapi]

requires:
  - phase: 04-payments-gst-invoices-promotions-dashboard
    provides: payments.needs_review_clause, orders.counters, orders.admin_orders_statement, invoices.seller_details_missing, mount points admin_dashboard and admin_audit_log, migration 0005 consent columns (04-01 to 04-04)
provides:
  - GET /admin/dashboard (DashboardOut) and services/dashboard.build
  - GET /admin/audit-log, /admin/audit-log/filters, /admin/audit-log/{entry_id} (read-only) and services/audit_log
  - services/audit_actions.AUDIT_ACTIONS (48 codes) and AUDIT_ENTITY_TYPES, enforced by audit.record
  - AccountRequest.privacy_accepted_at and privacy_notice_version, PRIVACY_NOTICE_VERSIONS, shown on the admin request detail
affects: [04-13 admin dashboard screen, 04-16 admin audit-log screen, 04-20 mobile consent, 04-21 phase gate]

plan_head_before: a3b580cfd9d26b727d08dc553dacad452ff3cace
plan_head_after: 16513cad73c3bd2dd94ea972915bb895270d29bc
actuals:
  tokens: 36000
  tasks: 3
  commits: 3

tech-stack:
  added: []
  patterns:
    - "One checked list of audit codes: audit.record raises ValueError for an unlisted code, and an ast source walk (backend/app and backend/scripts) fails the suite when a call uses one"
    - "Batched entity-label lookups, one query per entity type per page, for the audit log"

key-files:
  created:
    - backend/app/services/dashboard.py
    - backend/app/services/audit_actions.py
    - backend/app/services/audit_log.py
    - backend/tests/test_admin_dashboard.py
    - backend/tests/test_audit_log.py
    - backend/tests/test_consent.py
  modified:
    - backend/app/routers/admin_dashboard.py
    - backend/app/routers/admin_audit_log.py
    - backend/app/services/audit.py
    - backend/app/models/profile.py
    - backend/app/routers/account_requests.py
    - backend/app/services/account_requests.py
    - backend/app/routers/admin_account_requests.py
    - backend/tests/test_account_requests.py
    - backend/tests/test_admin_settings.py

key-decisions:
  - "dashboard.build takes an optional now= so the India-day boundary can be tested with a fixed clock; the route never passes it."
  - "orders_today counts every order placed since 00:00 India time whatever its status; new_orders reuses orders.counters so it always equals the sidebar badge."
  - "The source walk resolves an action held in a local variable (assigned from string literals, including if/else expressions and tuple assignment) because promotions.py and accounts.py write codes that way; only _audit_row, which forwards its parameter, may pass a non-literal."
  - "The privacy_notice_version check is a Pydantic field validator in the public request body, so an unknown version is a normal 422 validation_error before any auth user is created."
  - "business_settings audit rows always count as existing: the Settings row is never deleted."

requirements-completed: [ADM-01, ADM-03]

duration: 29min
completed: 2026-12-11
---

# Phase 4 Plan 08: Dashboard, audit log and consent Summary

The owner's dashboard call returns the counts (new, pending, today in India time, payments to review from the one shared rule) with the ten newest orders and the setup flags, the audit log can be browsed and filtered read-only with readable labels, no unlisted audit code can be written, and every new account request stores when and against which notice version the privacy tick was given.

## Performance

- **Duration:** 29 min
- **Started:** 2026-12-11T08:31Z (approx.)
- **Completed:** 2026-12-11T09:00Z (approx.)
- **Tasks:** 3 (1 tracer, 2 TDD-flagged)
- **Files modified:** 15 (6 created, 9 modified)

## Accomplishments

- **Dashboard (tracer):** `GET /admin/dashboard` returns `new_orders`, `pending_orders`, `orders_today`, `payments_to_review`, `recent_orders` (10 newest, `AdminOrderRow` with payment state), `business_details_complete` and `business_details_missing`, `payments_configured` and `generated_at`, with `Cache-Control: no-store`. The review count uses `payments.needs_review_clause()`, the missing fields use `invoices.seller_details_missing`.
- **Audit log:** list (25 a page, newest first or oldest first), filters for actor (a user id or `system`), action, entity type and an inclusive India date range (a reversed range is 422 `invalid_date_range`), `/filters` and `/{entry_id}` (404 `not_found`). Each entry has `actor_username`, `entity_label`, `entity_exists` and the stored details. No write route exists.
- **Checked codes:** `AUDIT_ACTIONS` (25 old + 23 Phase 4 = 48) and `AUDIT_ENTITY_TYPES`; `audit.record` raises `ValueError("unknown audit action ...")`; a test walks the source and checks that the walker itself catches a bad code and a hidden variable action.
- **Consent (D-20):** `privacy_accepted_at` (server time) and `privacy_notice_version` stored; an optional, allow-listed version in the public body (absent means `2026-12-10`); both in the submit audit details; both on the admin request detail, null for old requests.

## Task Commits

1. **Task 1: Dashboard (tracer)** - `0bf19e3` (feat)
2. **Task 2: Audit log, checked codes, guard** - `9592bd4` (feat)
3. **Task 3: DPDP consent** - `16513ca` (feat)

**Plan metadata:** the docs commit that adds this SUMMARY.

## Files Created/Modified

- `backend/app/services/dashboard.py`, `backend/app/routers/admin_dashboard.py` - the dashboard figures and route
- `backend/app/services/audit_actions.py` - the 48 codes and 10 entity types, one code per line
- `backend/app/services/audit.py` - the unknown-code guard
- `backend/app/services/audit_log.py`, `backend/app/routers/admin_audit_log.py` - filters, labels, actors, three GET routes
- `backend/app/models/profile.py`, `backend/app/services/account_requests.py`, `backend/app/routers/account_requests.py`, `backend/app/routers/admin_account_requests.py` - consent columns, storage, validation, display
- `backend/tests/test_admin_dashboard.py` (11 tests), `test_audit_log.py` (14), `test_consent.py` (13 cases)

## Decisions Made

See `key-decisions` above. The model also mirrors the migration's `ck_account_requests_privacy_notice_version_length` check so the model and migration 0005 agree.

## Deviations from Plan

**1. [Rule 1 - Bug] Existing audit-details assertions widened for the consent fields**
- **Found during:** Task 3
- **Issue:** The plan says existing account-request tests pass unchanged, but it also requires the submit audit details to carry the two consent fields. `test_the_submit_audit_row_holds_only_a_hash_of_the_key` and `test_the_audit_row_holds_the_username_only` compared the whole details dict and so contradicted the plan's own requirement.
- **Fix:** The first now expects the two new keys; the second asserts the key set is exactly the username plus the two consent keys, which keeps its purpose (no e-mail, phone, address or password in the audit row).
- **Files modified:** `backend/tests/test_account_requests.py`
- **Commit:** `16513ca`

**2. [Rule 3 - Blocking] A Phase 2 test used an unlisted audit code**
- **Found during:** Task 2
- **Issue:** `test_audit_record_drops_secret_keys_and_converts_decimals` called `audit.record` with the made-up code `test.action`, which the new guard refuses.
- **Fix:** Changed to the listed code `settings.update` with entity type `business_settings`; the assertions are unchanged.
- **Files modified:** `backend/tests/test_admin_settings.py`
- **Commit:** `9592bd4`

**3. [Process] Test-first order for the TDD-flagged tasks**
- Task 3 followed RED then GREEN (the new tests failed on the missing columns, constants and field before the code was written). In Task 2 the implementation and tests were written together and run once; the source-walk test's own self-check (a snippet with an unlisted code and a hidden action) stands in for a separate RED run.

**Total deviations:** 2 auto-fixed (1 Rule 1, 1 Rule 3), 1 process note. **Impact:** none on behaviour.

## Verification

- `pytest tests/test_admin_dashboard.py tests/test_audit_log.py tests/test_consent.py tests/test_account_requests.py tests/test_admin_account_requests.py tests/test_schema.py --require-db`: 260 passed, 0 skipped (test_ schemas only, no network).
- `pytest tests/test_admin_settings.py tests/test_admin_members.py tests/test_deny_by_default.py --require-db`: 248 passed.
- `ruff check backend/app` plus the touched test files: clean.
- Acceptance greps: `payments_to_review` in admin_dashboard.py (1), `needs_review_clause` in dashboard.py (1), `"payment.mark_refunded"` in audit_actions.py (1), `AUDIT_ACTIONS` in audit.py (3), `invalid_date_range` in audit_log.py (1), `privacy_accepted_at` in models/profile.py (1) and admin_account_requests.py (2), `privacy_notice_version` in routers/account_requests.py (2).
- The full backend suite was not run (hard rule: targeted tests only). The deny-by-default walkers passed, so the new routes are admin-guarded.

## Known Stubs

None.

## Threat Flags

None. The new routes are admin-only reads under `admin_only` with `require_admin`, and the one new public input (`privacy_notice_version`) is allow-listed. Mitigations T-04-70 to T-04-75 are in place (single code list with runtime guard and source walk, no audit write route, secrets dropped at write time, member refused on every route, version allow-list, paginated and batched queries).

## Notes for later plans

- `order.expire` is in `AUDIT_ACTIONS` as the plan lists it, but no code writes it yet; the source walk only checks the other direction (written codes must be listed).
- Plan 04-16 can read the action codes from `audit_actions.py` (one per line); `/admin/audit-log/filters` returns them sorted.
- The mobile app (plan 04-20) should send `privacy_notice_version: "2026-12-10"` with the request; older builds that send nothing are recorded as the current version.
- `admin/tsconfig.tsbuildinfo` is an untracked build artefact from before this plan; it was left alone.

## Self-Check: PASSED

- backend/app/services/dashboard.py, audit_actions.py, audit_log.py and the three new test files: present
- Commits 0bf19e3, 9592bd4 and 16513ca: present on branch gsd/phase-04-payments-gst-invoices-promotions-dashboard
