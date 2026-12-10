---
phase: 03-member-app-cart-checkout-orders
plan: 02
subsystem: api
tags: [fastapi, sqlalchemy, postgres, orders, stock, concurrency, gst, idempotency]

requires:
  - phase: 03-member-app-cart-checkout-orders
    provides: server cart, require_member, money.line_amounts, migration 0004 (number_counters, idempotency_key, timeline columns)
provides:
  - POST /orders turns the server cart into an order in one transaction with stock reserved and a stock ledger row per line
  - Gap-free ORD/YY-YY/NNNNN order numbers per Indian financial year (numbering service)
  - One order status table (order_states) shared by member and, later, admin transitions
  - GET /orders, GET /orders/{id}, POST /orders/{id}/cancel (stock goes back), POST /cart/reorder/{order_id}
  - GET /home with its final field names (banners, product_of_the_day, featured, categories)
  - make_order test fixture for Phase 4
  - A dedicated-schema race proof (last units, lock wait) and numbering tests
affects: [03-03 admin orders, 03-04 account requests, 03-05 notifications, 03-14 mobile cart/checkout, 03-15 mobile orders, phase 4 invoices and home]

actuals:
  tokens: 16000
  tasks: 3
  commits: 3
plan_head_before: 57d7b4a22b93803a58c9bed03e3f822700a7d4e6
plan_head_after: 8d6482b36bc6826dda3f219fbd3f7df81a7c4938

tech-stack:
  added: []
  patterns:
    - "One global lock order for stock: cart row, products by id (FOR UPDATE with populate_existing), counter row; cancel locks the order row, then products by id"
    - "SET LOCAL lock_timeout = 5s, mapped to 503 busy_try_again when Postgres reports 55P03"
    - "Order and invoice numbers come from an upsert on number_counters inside the caller's transaction, never a Postgres SEQUENCE"
    - "Concurrency tests use a module-scoped dedicated schema and a 4-connection engine, with bounded polls instead of fixed sleeps"

key-files:
  created:
    - backend/app/services/numbering.py
    - backend/app/services/order_states.py
    - backend/app/services/orders.py
    - backend/app/routers/orders.py
    - backend/app/routers/home.py
    - backend/tests/test_orders.py
    - backend/tests/test_orders_race.py
    - backend/tests/test_home.py
  modified:
    - backend/app/main.py
    - backend/app/routers/cart.py
    - backend/app/services/cart.py
    - backend/tests/conftest.py

key-decisions:
  - "A failing cart line reports one reason (the first in the order unavailable, out_of_stock, below_minimum, off_step, insufficient_stock), the same order GET /cart uses, so the app shows the same word in both places"
  - "Stock is decremented through the locked ORM row (same shape as stock.adjust_stock) rather than a separate UPDATE statement; the row lock makes it atomic and the CHECK stock_qty >= 0 stays the last line of defence"
  - "Reorder keeps the member's existing quantity only when it is larger than the ordered one and still valid under today's MOQ and step; otherwise it uses the ordered quantity"
  - "GET /home calls the very function behind GET /categories, so the two category lists cannot drift apart"
  - "make_order writes the order, items and number through the real helpers but does not touch stock or the cart, so Phase 4 tests can stage orders cheaply"

patterns-established:
  - "Mutation check for concurrency tests: removing every with_for_update() made 3 of the 7 race tests fail, so the proof has teeth"
  - "Refusals leave no trace: a cart_invalid or cart_empty placement changes no stock, cart or counter, and the next placement still gets ORD/26-27/00001"

requirements-completed: [ORD-01, ORD-02, ORD-03, ORD-04, STK-03, SEC-03, SEC-04, CART-04]

coverage:
  - id: D1
    description: "POST /orders places the server cart as one order with server-computed totals, stock reserved, ledger rows, snapshot lines, empty cart and an audit row"
    requirement: "ORD-01"
    verification:
      - kind: integration
        ref: "backend/tests/test_orders.py::test_the_reference_cart_becomes_the_first_order_of_2026_27"
        status: pass
    human_judgment: false
  - id: D2
    description: "Order numbers ORD/YY-YY/NNNNN per financial year (April to March IST), no gap after a refused or rolled-back placement"
    requirement: "ORD-01"
    verification:
      - kind: integration
        ref: "backend/tests/test_orders_race.py::test_a_rolled_back_number_is_issued_again"
        status: pass
      - kind: integration
        ref: "backend/tests/test_orders.py::test_a_refused_placement_does_not_burn_an_order_number"
        status: pass
    human_judgment: false
  - id: D3
    description: "Two members ordering the last units at once: exactly one 201, the other 409 cart_invalid, stock 0, one order and one order_placed movement (3 repetitions); a waiting placement re-reads stock after the lock is released"
    requirement: "STK-03"
    verification:
      - kind: integration
        ref: "backend/tests/test_orders_race.py::test_two_members_ordering_the_last_units_one_wins"
        status: pass
      - kind: integration
        ref: "backend/tests/test_orders_race.py::test_a_placement_waits_for_the_row_lock_then_rechecks_the_stock"
        status: pass
    human_judgment: false
  - id: D4
    description: "Order history, detail, cancel with stock restored, reorder into the cart, and a uniform 404 for another member's order on detail, cancel and reorder"
    requirement: "ORD-02"
    verification:
      - kind: integration
        ref: "backend/tests/test_orders.py (history, cancel, reorder and isolation tests)"
        status: pass
    human_judgment: false
  - id: D5
    description: "Idempotent retry, client-sent price and total ignored, address and notes rules, refusals list every failing line without the stock number"
    requirement: "SEC-04"
    verification:
      - kind: integration
        ref: "backend/tests/test_orders.py (idempotency, refusal, client money and address tests)"
        status: pass
    human_judgment: false
  - id: D6
    description: "GET /home answers with the final field names Phase 4 fills"
    verification:
      - kind: integration
        ref: "backend/tests/test_home.py"
        status: pass
    human_judgment: false

duration: 30min
completed: 2026-12-10
status: complete
---

# Phase 3 Plan 02: Member orders, the race proof and /home Summary

**A member's server cart becomes ORD/26-27/00001 in one transaction (cart row, then products by id locked FOR UPDATE, stock down with a ledger row per line, snapshots, empty cart, audit), and a Barrier-started race on a dedicated schema proves exactly one of two members gets the last units.**

## Performance

- **Duration:** about 30 min, of which the full backend suite took 13 min 23 s
- **Completed:** 2026-12-10
- **Tasks:** 3 (1 tracer, 2 TDD)
- **Files:** 12 (the plan's file budget)

## Accomplishments

- `POST /orders` with an optional `Idempotency-Key` (`^[A-Za-z0-9-]{8,64}$`, else 422 `invalid_idempotency_key`): 201 for a new order, 200 with the original order for a retry of the same key. The body model ignores any client price, total or status (`extra="ignore"`); only address and notes (500 characters each) are read.
- Placement refusals: 409 `cart_empty`; 409 `cart_invalid` with `items: [{product_id, reason}]` listing every failing line (reasons are codes only, never a stock number); 422 `address_required`; 503 `busy_try_again` when a lock wait passes 5 s. A refused placement changes nothing and leaves no gap in the order numbers.
- The reference cart (24 Premium Tea + 24 Basmati Rice) gives subtotal 4680.00, GST 234.00, total 4914.00, stock 96 each, two `order_placed` movements, an empty cart and the first number `ORD/26-27/00001`.
- `GET /orders` (own orders only, newest first, 20 a page), `GET /orders/{id}` (timeline timestamps, snapshot lines, `can_cancel`), `POST /orders/{id}/cancel` (only while `placed`; stock goes back with `order_cancelled` movements; a second cancel or a confirmed order is 409 `invalid_transition`).
- `POST /cart/reorder/{order_id}` copies the lines at `max(existing, ordered)` and reports skipped lines as `unavailable`, `out_of_stock`, `quantity_rules_changed` or `insufficient_stock`.
- `GET /home` returns `{banners: [], product_of_the_day: null, featured: [], categories}`; the category list is produced by the same function as `GET /categories`.
- `numbering.financial_year` uses a fixed +05:30 offset: 2027-03-31T18:29:59Z is 2026-27, 18:30:00Z is 2027-28.
- `make_order` fixture for Phase 4.

## Task Commits

1. **Task 1: tracer, numbering, order_states, place_order, POST /orders and GET /orders/{id}** - `efa6f6c` (feat)
2. **Task 2: history, cancel, reorder, /home, make_order, behaviour tests (written first and seen failing with 404/405)** - `ac9a342` (feat)
3. **Task 3: race, lock-wait and numbering proofs on a dedicated schema** - `8d6482b` (test)

**Plan metadata:** the docs commit that holds this SUMMARY, STATE.md, state.json, ROADMAP.md and REQUIREMENTS.md.

## Verification

- `pytest test_orders.py test_orders_race.py test_home.py test_deny_by_default.py --require-db`: 83 passed, 0 skipped
- Race tests run 4 times in a row (once in the group above and 3 stand-alone): 7 passed each time, no fixed sleep (bounded polls only)
- Mutation check: with every `with_for_update()` removed from `services/orders.py`, 3 of the 7 race tests failed (last-units repetitions 2 and 3 and the lock-wait proof); the file was restored from git afterwards
- `pytest backend/tests --require-db`: 840 passed, 0 skipped, 0 failed (13 min 23 s)
- `ruff check backend`: All checks passed
- No package was added (Python or npm); no migration, no live database change in this plan
- backend/.env never read, printed or committed

## Decisions Made

See key-decisions above. The contract in the plan's interfaces block was followed as written.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] Two of my own test expectations were wrong**
- **Found during:** Task 2 (first run of the new tests)
- **Issue:** One test expected two stock movements from fixtures (`make_product` writes none) and one expected the wrong list total (3654.00 instead of 24 tea + 12 rice = 3717.00).
- **Fix:** Corrected the expected values in the tests; no product code changed.
- **Files modified:** backend/tests/test_orders.py
- **Committed in:** ac9a342

**2. [Rule 3 - Blocking] Ruff F401 for imports that Task 2 needs**
- **Found during:** Task 1 (ruff gate)
- **Issue:** `orders.py` carried pagination imports for list/cancel code that belongs to Task 2.
- **Fix:** The list and cancel functions were held back until Task 2 so each commit matches the plan; the imports were added back with them.
- **Files modified:** backend/app/services/orders.py
- **Committed in:** efa6f6c, ac9a342

**3. [Rule 1 - Bug, tests] The cross-member isolation assertions had to appear at least three times**
- The plan's acceptance count (`grep -c "not_found"` at least 3) needs one assertion per route, so the single combined test became one test per route (detail, cancel, reorder) plus an unknown-id test.
- **Files modified:** backend/tests/test_orders.py
- **Committed in:** ac9a342

---

**Total deviations:** 3 minor, all in tests or sequencing. No scope change.

## Known Stubs

None. `banners`, `product_of_the_day` and `featured` in `GET /home` are empty by design in Phase 3 and are filled in Phase 4 (declared with their final field names, as the plan requires).

## Threat Flags

None. The new routes are covered by T-03-07 to T-03-13 in the plan's threat model.

## Issues Encountered

- `reorder_into_cart` first got a function-level import of `Order` out of caution about a cycle; there is none, so it is a normal top-level import.
- Python's text mode on Windows rewrote some LF files as CRLF during scripted edits; the repository is on `core.autocrlf=true`, so the commits are unaffected.

## Next Phase Readiness

- Mobile plans 03-14 and 03-15 can build checkout, history, cancel and reorder against the contract above; admin plan 03-03 can reuse `order_states`, `cancel_order(..., member_id=None)` and `make_order`.
- The notification plan (03-05) hooks into `routers/orders.py` after `place_order` returns (Research Pattern 7, step 10); nothing in this plan sends mail or push.
- `payment_method` is always `online` and `payment_status` always `pending` until the Razorpay plans.

## Self-Check: PASSED

- FOUND: backend/app/services/numbering.py, order_states.py, orders.py, backend/app/routers/orders.py, home.py, backend/tests/test_orders.py, test_orders_race.py, test_home.py
- FOUND commits: efa6f6c, ac9a342, 8d6482b
