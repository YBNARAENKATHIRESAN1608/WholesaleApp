---
phase: 03-member-app-cart-checkout-orders
plan: 01
subsystem: api
tags: [fastapi, sqlalchemy, alembic, postgres, cart, gst, supabase]

requires:
  - phase: 02-catalogue-stock-admin-panel
    provides: member catalogue visibility, stock status, products and carts tables, check_supabase and db_status gates
provides:
  - Server-side cart API (GET /cart, PUT/DELETE /cart/items/{product_id}, DELETE /cart) priced only on the server
  - Migration 0004, tested and applied to the live public schema by upgrade only
  - require_member dependency, money.line_amounts (per-line half-up GST), cart service
  - Revision-aware live table check in check_supabase.py
  - 03-APPROVALS.md (autonomy-rule approvals for the rest of Phase 3)
affects: [03-02 onward, orders, checkout, account requests, mobile app, phase 4 invoices]

actuals:
  tokens: 16000
  tasks: 3
  commits: 3
plan_head_before: 1430bc320b1ce91e3a08d70253be4d759ec89238
plan_head_after: 44fa8177e226eaf5c16c28f07feeb1d4306b30c9

tech-stack:
  added: []
  patterns:
    - "Member routes mount under protected with dependencies=[Depends(require_member)]; every query filters by principal.user_id"
    - "Request bodies that must ignore client money use extra=ignore (cart only); everything else keeps extra=forbid"
    - "Live table check compares model tables with the tables expected at the live alembic revision (NEW_TABLES per revision)"

key-files:
  created:
    - backend/alembic/versions/0004_orders_requests_counters.py
    - backend/app/services/money.py
    - backend/app/services/cart.py
    - backend/app/routers/cart.py
    - backend/tests/test_cart.py
    - .planning/phases/03-member-app-cart-checkout-orders/03-APPROVALS.md
  modified:
    - backend/app/models/commerce.py
    - backend/app/models/profile.py
    - backend/app/core/auth.py
    - backend/app/main.py
    - backend/tests/conftest.py
    - backend/tests/test_schema.py
    - backend/scripts/check_supabase.py
    - backend/tests/test_check_supabase.py

key-decisions:
  - "Cart totals are plain sums of per-line values; GST is rounded half-up to the paisa on every line (D-05)"
  - "A line that is out of stock reports only out_of_stock (not also insufficient_stock); the issue order is unavailable, out_of_stock, below_minimum, off_step, insufficient_stock"
  - "A hidden product stays in the cart as an unavailable line instead of being deleted, so the member sees why it cannot be ordered"
  - "ramesh having set their own password is an INFO note in check_supabase, not a failure, because the phone test does that"

patterns-established:
  - "TDD for service rules: behaviour tests first (4 failed with 405/403 before the DELETE routes existed), then code"
  - "make_product refreshes the row after flush so tests see Decimal values exactly as Postgres stores them (5.00, not 5)"

requirements-completed: [CART-01, CART-02, CART-03, SEC-03, SEC-04, STK-02]

duration: 55min
completed: 2026-12-10
status: complete
---

# Phase 3 Plan 01: Server cart tracer and migration 0004 Summary

**A member's server-side cart priced entirely on the server (24 Premium Tea + 24 Basmati Rice = 4680.00 + 234.00 GST = 4914.00), with migration 0004 tested on a throwaway schema and applied live by upgrade only.**

## Performance

- **Duration:** about 55 min, of which the full backend suite took 13 min
- **Completed:** 2026-12-10
- **Tasks:** 3 (1 tracer, 1 TDD, 1 live upgrade)
- **Files modified:** 14 (the plan's file budget)

## Accomplishments

- Cart API: GET /cart, PUT /cart/items/{id}, DELETE /cart/items/{id}, DELETE /cart. Money and GST rates are JSON strings. Lines are ordered by name then id. No cart id in any URL; every query uses the caller's id from the verified token.
- Refusals: 422 below_minimum and off_step (moq + k x step), 422 validation_error for 0 and above 1,000,000, 409 out_of_stock and insufficient_stock (never with the stock number), 404 not_found for hidden or unknown products, 403 member_required for an admin token.
- GET /cart computes `stock_status` and an `issues` list from today's product data (unavailable, out_of_stock, below_minimum, off_step, insufficient_stock); no field carries the exact stock.
- Client-sent price, total or gst_rate in the PUT body is ignored (tested: price stays 100.00, line total 2520.00).
- Migration 0004 (down_revision 0003): `account_requests`, `number_counters`, `orders.confirmed_at/packed_at/dispatched_at/delivered_at`, `orders.idempotency_key` with length check and a partial unique index per member, `ix_orders_placed_at`, `profiles.email`; lock-down on both new tables. Tested including the 0004 to 0003 round trip.
- `check_supabase.py` now judges tables against the live revision (`pending_tables`, `compare_tables`, `seed_problems`, `Checker.info`).
- `03-APPROVALS.md` records the Phase 3 approvals before any live change.

## Task Commits

1. **Task 1: tracer, migration 0004, cart GET/PUT** - `7a36832` (feat)
2. **Task 2: cart rules, remove and clear, issues, isolation** - `eb0aaab` (feat, tests written first and seen failing)
3. **Task 3: revision-aware live check and approvals record** - `44fa817` (feat)

The live upgrade (Task 3 step 2) changes the database, not files, so it has no commit of its own.

**Plan metadata:** the docs commit that holds this SUMMARY, STATE.md, ROADMAP.md and REQUIREMENTS.md.

## Live upgrade record (Task 3)

| Step | Result |
|------|--------|
| 2a check_supabase before (0004 models committed, live at 0003) | ALL CHECKS PASSED; `INFO db_lockdown: live schema at 0003, code head 0004: upgrade pending (tables waiting: account_requests, number_counters)` |
| 2b db_status before | `schema=public current=0003 head=0004 profiles_oid=17706` |
| 2c migrations 0001-0003 diff against 2e2ba0b | unchanged (exit 0) |
| 2d `alembic upgrade head` | exit 0, no output |
| 2e db_status --expect-head | `schema=public current=0004 head=0004 profiles_oid=17706` (same oid) |
| 2f check_supabase after | ALL CHECKS PASSED, no INFO db_lockdown line |

## Verification

- `pytest backend/tests --require-db`: 809 passed, 0 skipped, 0 failed (13 min 17 s)
- `pytest test_cart.py test_schema.py test_deny_by_default.py --require-db`: all passed, 0 skipped
- `pytest test_check_supabase.py`: 24 passed
- `ruff check backend`: All checks passed
- `git diff --quiet 2e2ba0b -- approved-packages.txt constraints.txt requirements.txt`: unchanged (no Python package added)
- backend/.env never read, printed or committed

## Decisions Made

See key-decisions above. The plan's contract was followed as written.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] make_product fixture returned `Decimal("5")` for gst_rate, so the line showed "5" instead of "5.00"**
- **Found during:** Task 1 (first run of the tracer test)
- **Issue:** The test fixture left the Python-side values in the session, not the values Postgres stores (numeric(5,2)).
- **Fix:** The default gst_rate is `Decimal("5.00")` and the fixture refreshes the row after flush.
- **Files modified:** backend/tests/conftest.py
- **Verification:** test_reference_cart_is_priced_on_the_server passes
- **Committed in:** 7a36832

**2. [Rule 3 - Blocking] Ruff S107 on a test helper argument named `token`**
- **Found during:** Task 1 (ruff gate)
- **Fix:** Renamed the helper argument to `suffix`.
- **Files modified:** backend/tests/test_schema.py
- **Committed in:** 7a36832

**3. [Plan sequencing] The DELETE routes and `remove_line`/`clear_cart` were first written with Task 1 and then moved out**
- The plan puts DELETE in Task 2. They were taken out before the Task 1 commit and added back in Task 2, so the commits match the plan.

---

**Total deviations:** 2 auto-fixed (1 bug in a fixture, 1 lint), 1 sequencing note. No scope change.

## Known Stubs

None.

## Threat Flags

None. The new routes, tables and columns are all in the plan's threat model (T-03-01 to T-03-06, T-03-91).

## Issues Encountered

- Python's text mode on Windows rewrote some LF files as CRLF during scripted edits; the repository is on `core.autocrlf=true`, so the commits are unaffected and the diffs show only the intended lines.

## Next Phase Readiness

- Later plans can import `NumberCounter` from `app.models.commerce` and `AccountRequest` from `app.models.profile`, use `require_member`, `money.line_amounts` and the `make_member`, `member_headers`, `make_product` fixtures.
- Live database is at 0004. `models/__init__.py` was not edited (as planned): the new classes register through their modules.
- Plan 03-07 still has to run the guarded D-23 GSTIN fix; plan 03-11 resolves the unpinned dev packages and appends them to 03-APPROVALS.md.

## Self-Check: PASSED

- FOUND: backend/alembic/versions/0004_orders_requests_counters.py, backend/app/services/money.py, backend/app/services/cart.py, backend/app/routers/cart.py, backend/tests/test_cart.py, 03-APPROVALS.md
- FOUND commits: 7a36832, eb0aaab, 44fa817
- Live: current=0004 head=0004, profiles_oid unchanged (17706)
