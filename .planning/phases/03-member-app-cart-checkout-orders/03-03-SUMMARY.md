---
phase: 03-member-app-cart-checkout-orders
plan: 03
subsystem: api
tags: [fastapi, sqlalchemy, postgres, admin, orders, csv, formula-injection]

requires:
  - phase: 03-member-app-cart-checkout-orders
    provides: order_states transition table, orders service (cancel_order, order_out), make_order fixture, AccountRequest model
provides:
  - GET /admin/orders with status, member, free-text, India-date and sort filters, 25 per page
  - GET /admin/orders/{id} with member summary and allowed_next from the one transition table
  - POST /admin/orders/{id}/status along the status table only (409 invalid_transition otherwise), audited
  - GET /admin/orders/export.csv through the one shared formula-injection writer (csvsafe)
  - GET /admin/counters for the sidebar badges
affects: [03-04 notifications on status change, 03-09 admin orders screen, phase 4 invoices]

actuals:
  tokens: 21000
  tasks: 3
  commits: 3
plan_head_before: 2e90bec
plan_head_after: 6ad3e15a33ff6f6bb1fe5c11b7fc96df19c19af0

tech-stack:
  added: []
  patterns:
    - "One statement builder (admin_orders_statement) feeds both the paged list and the CSV export, so the filters and the 422 invalid_date_range check cannot drift"
    - "India-day filters are half-open: [from 00:00 IST, to + 1 day 00:00 IST), built with the fixed +05:30 offset"
    - "One CSV safety module (csvsafe) shared by product and order export; the product import keeps its own _unsafe"

key-files:
  created:
    - backend/app/routers/admin_orders.py
    - backend/app/services/csvsafe.py
    - backend/app/services/orders_csv.py
    - backend/tests/test_admin_orders.py
  modified:
    - backend/app/services/orders.py
    - backend/app/services/csv_products.py
    - backend/app/main.py

key-decisions:
  - "Admin cancel is delegated to cancel_order(member_id=None), so member and admin cancel share one stock-restoring code path; other moves lock the order row and use check_transition"
  - "AccountRequest is imported from app.models.profile because app.models does not export it, and app/models/__init__.py is outside this plan's file list"
  - "The export route is declared above /orders/{order_id} inside the router (and the router is mounted under admin_only), so 'export.csv' is never parsed as a UUID"

patterns-established:
  - "Test the full (from, to) status matrix by parametrising over all 36 pairs and comparing with TRANSITIONS"

requirements-completed: [ORD-05, ORD-06, NTF-02, STK-03]

coverage:
  - id: D1
    description: "Admin order list: filters (status, member, search, India date range), sort allow-list, 25 per page, 422 invalid_date_range and unknown sort"
    requirement: "ORD-05"
    verification:
      - kind: integration
        ref: "backend/tests/test_admin_orders.py (list, filter, search, date range and sort tests)"
        status: pass
    human_judgment: false
  - id: D2
    description: "Order detail with allowed_next and the status move: all 36 pairs, only table moves succeed, each sets its timestamp and writes one audit row"
    requirement: "ORD-06"
    verification:
      - kind: integration
        ref: "backend/tests/test_admin_orders.py::test_every_status_pair"
        status: pass
    human_judgment: false
  - id: D3
    description: "Admin cancel from placed or confirmed restores stock with one order_cancelled movement per line; from packed it is refused"
    requirement: "STK-03"
    verification:
      - kind: integration
        ref: "backend/tests/test_admin_orders.py::test_admin_cancel_restores_stock_with_one_movement_per_line"
        status: pass
    human_judgment: false
  - id: D4
    description: "CSV export: BOM, 13 columns, India time, orders-YYYYMMDD-HHMM.csv, no-store, same filters, =/+/-/@ cells prefixed with one apostrophe"
    requirement: "ORD-05"
    verification:
      - kind: integration
        ref: "backend/tests/test_admin_orders.py::test_retailer_text_cannot_run_as_a_formula"
        status: pass
    human_judgment: false
  - id: D5
    description: "GET /admin/counters returns placed_orders and pending_requests; every new route is admin-only (403 admin_required, 401 without a token)"
    requirement: "NTF-02"
    verification:
      - kind: integration
        ref: "backend/tests/test_admin_orders.py::test_counters_count_only_placed_orders_and_pending_requests"
        status: pass
      - kind: integration
        ref: "backend/tests/test_deny_by_default.py (admin walkers)"
        status: pass
    human_judgment: false

duration: 40min
completed: 2026-12-10
status: complete
---

# Phase 3 Plan 03: Admin orders API Summary

**The owner can list, filter, open and move every order along placed, confirmed, packed, dispatched, delivered (or cancel with stock restored) through admin-only routes, export the same filtered list as an injection-safe India-time CSV, and read the two sidebar counters.**

## Performance

- **Duration:** about 40 min, most of it waiting for DB test runs
- **Completed:** 2026-12-10
- **Tasks:** 3 (1 tracer, 2 TDD)
- **Files:** 7 created or modified in `backend/` plus this SUMMARY

## Accomplishments

- `GET /admin/orders` returns `Page[AdminOrderRow]` (id, order_no, status, payment_method, payment_status, total, item_count, placed_at, member_id, username, business_name), 25 a page, default newest first. Sort keys `placed_at`, `total`, `order_no` with optional `-` (anything else is 422). `placed_to` before `placed_from` is 422 `invalid_date_range`.
- Dates are India days: an order placed at 2026-12-09T19:00Z (10 Dec 00:30 IST) is in 10 Dec; 2026-12-10T18:29Z is still 10 Dec and 18:30Z is 11 Dec. A `%` or `_` typed in the search is literal.
- `GET /admin/orders/{id}` returns every member `OrderOut` field plus `member {id, username, business_name, contact_name, phone, gstin}` and `allowed_next`, computed from `order_states` so the admin panel keeps no table of its own.
- `POST /admin/orders/{id}/status` (`extra="forbid"`): the row is locked `FOR UPDATE`, `check_transition` runs, the `*_at` column is set and one `order.status` audit row with from/to is written in the same commit. Cancel delegates to `cancel_order(member_id=None)`. A refused move changes nothing and writes no audit row.
- `GET /admin/orders/export.csv`: UTF-8 with BOM, 13 columns, `orders-YYYYMMDD-HHMM.csv` in India time, `Cache-Control: no-store`, same filters as the list. Business name, username, address and notes (and the order number) go through `csvsafe.safe`.
- `GET /admin/counters` returns `{placed_orders, pending_requests}`.
- `csvsafe.py` now holds `DANGEROUS_PREFIXES` and `safe()`; `csv_products.py` imports them and keeps `_safe = safe`, so the product CSV is byte-for-byte unchanged in behaviour.

## Task Commits

1. **Task 1: tracer, the owner opens a placed order and confirms it** - `3f6a0e5` (feat)
2. **Task 2: filters, every transition pair, admin cancel, counters** - `500a57b` (feat)
3. **Task 3: orders CSV through the shared writer** - `6ad3e15` (feat)

**Plan metadata:** the docs commit that holds this SUMMARY, STATE.md, state.json, ROADMAP.md and REQUIREMENTS.md.

## Verification

- `pytest test_admin_orders.py test_csv_products.py --require-db`: 155 passed, 0 skipped (after Task 3)
- `pytest test_admin_orders.py test_deny_by_default.py --require-db`: 57 passed, 0 skipped (after Task 1)
- `pytest backend/tests --require-db`: 947 passed, 0 skipped, 0 failed (14 min 56 s)
- `ruff check backend`: All checks passed
- No package was added; no migration and no live database change in this plan
- backend/.env never read, printed or committed

## Decisions Made

See key-decisions above. The contract in the plan's interfaces block was followed as written.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] `AccountRequest` is not exported by `app.models`**
- **Found during:** Task 2 (first import of the counters code)
- **Issue:** `from app.models import AccountRequest` raised ImportError; `app/models/__init__.py` is not in this plan's file list.
- **Fix:** Import it from `app.models.profile` in the service and the test.
- **Files modified:** backend/app/services/orders.py, backend/tests/test_admin_orders.py
- **Committed in:** 500a57b

**2. [Rule 1 - Bug, lint] A test line over 100 characters was committed in Task 1**
- **Found during:** Task 1 (ruff ran after the commit command had been issued)
- **Issue:** E501 in `test_admin_orders.py` line 64.
- **Fix:** Wrapped the line in the Task 2 commit; later long comment banners were shortened the same way. Ruff is clean at the end of every later commit and at the end of the plan.
- **Committed in:** 500a57b, 6ad3e15

---

**Total deviations:** 2 minor. No scope change.

**Process note:** The behaviour tests for Tasks 2 and 3 were written before the implementation in the same working session, but I did not run them separately to see them fail first (they were run together with the code). The tests do bite: the exhaustive pair matrix, the India-midnight date boundaries, the literal `%` search and the four formula prefixes each assert exact values.

## Known Stubs

None.

## Threat Flags

None. The new routes are covered by T-03-14 to T-03-19 in the plan's threat model: admin-only mount plus the deny-by-default walkers (T-03-14), `csvsafe.safe` on every free-text cell (T-03-15), one transition table with a row lock and the 36-pair test (T-03-16), the `order.status` audit row (T-03-17), typed params, `Literal` status, sort allow-list and `like_escape` (T-03-18), and `Cache-Control: no-store` on the export (T-03-19).

## Issues Encountered

- The DB test runs are slow (the full backend suite takes more than ten minutes), so verification ran in the background.
- Scripted text edits on Windows rewrite some files with LF; the repository is on `core.autocrlf=true`, so commits are unaffected.

## Next Phase Readiness

- Plan 03-04 can hook push and e-mail onto `transition_order` and `POST /admin/orders/{id}/status`; nothing here sends a notification.
- Admin panel plan 03-09 can build the Orders screen against the contract in this plan's interfaces block (`allowed_next`, filters, `export.csv`, `/admin/counters`).
- Requirements: STK-03 was already complete. ORD-05, ORD-06 and NTF-02 were NOT ticked in REQUIREMENTS.md: this plan is only the server half, and plans 03-09 (admin panel screens, dashboard counter) and 03-04 (the new-order e-mail) also list them. `AUTH-08` was not ticked either, as instructed.

## Self-Check: PASSED

- FOUND: backend/app/routers/admin_orders.py, backend/app/services/csvsafe.py, backend/app/services/orders_csv.py, backend/tests/test_admin_orders.py
- FOUND commits: 3f6a0e5, 500a57b, 6ad3e15
