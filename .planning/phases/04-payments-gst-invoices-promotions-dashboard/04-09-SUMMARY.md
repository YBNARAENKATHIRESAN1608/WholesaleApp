---
phase: 04-payments-gst-invoices-promotions-dashboard
plan: 09
subsystem: payments-api
status: complete
tags: [order-expiry, background-sweep, late-payments, lifespan, fastapi]

requires:
  - phase: 04-payments-gst-invoices-promotions-dashboard
    provides: payments.timeout_minutes, payments.mark_paid late branch, payments.needs_review_clause, mark_refunded, orders._lock_products, migration 0005 (order_expired movement reason, orders.cancel_reason), dashboard.build, audit code order.expire (04-01 to 04-08)
provides:
  - services/order_expiry (expire_due_orders, sweep_before_read, run_once, sweep_loop)
  - FastAPI lifespan that runs the expiry sweep in the background (app.state.expiry_task)
  - opportunistic sweep before member GET /orders, GET /orders/{id}, admin GET /admin/orders, GET /admin/orders/{id}, GET /admin/dashboard
  - end-to-end proof that a late payment is recorded, flagged and clearable (D-09)
affects: [04-10 admin payment badges, 04-17 member app order states, 04-21 phase gate]

requirements-completed: [PAY-05]

plan_head_before: 7724f03f016dc11ba6b239efcebbc4d7220c1531
plan_head_after: c69ff3059ce5dded5dde68685fc80d57d37f5140
actuals:
  tokens: 36000
  tasks: 2
  commits: 2

tech-stack:
  added: []
  patterns:
    - "Sweeps lock rows FOR UPDATE SKIP LOCKED so background work never waits behind a request"
    - "A background writer starts only from the lifespan, behind three conditions (sweep on, not ENV=test, database configured)"

key-files:
  created:
    - backend/app/services/order_expiry.py
    - backend/tests/test_order_expiry.py
    - backend/tests/test_late_payments.py
  modified:
    - backend/app/main.py
    - backend/app/routers/orders.py
    - backend/app/routers/admin_orders.py
    - backend/app/routers/admin_dashboard.py
    - backend/tests/test_admin_dashboard.py

key-decisions:
  - "expire_due_orders locks the products of the whole batch once, in id order, instead of per order, so a 50-order batch cannot take product locks in an order that placement or cancel could take in reverse."
  - "run_once does one batch of 50 per tick; a backlog drains at 50 per EXPIRY_SWEEP_SECONDS, and every read also drains 20."
  - "sweep_before_read catches every SQLAlchemyError (not only OperationalError), rolls back and lets the read go on."
  - "The lifespan is one module-level function reading app.state, used by both FastAPI constructions."

duration: 40min
completed: 2026-12-11
---

# Phase 4 Plan 09: Expiry sweep and late payments Summary

An online order still Placed and unpaid past the owner's payment timeout is now cancelled by the system (stock back with `order_expired` movements, `cancel_reason` expired, one system `order.expire` audit row, one transaction), by a 60-second background task and by a small sweep at the start of every order and dashboard read. A payment that proves itself after that is recorded, flagged `late_payment`, counted on the dashboard and cleared by mark-refunded, and never revives the order or re-reserves stock.

## Performance

- **Duration:** about 40 min
- **Tasks:** 2 of 2
- **Files created:** 3, modified: 5

## Accomplishments

- `expire_due_orders(db, now=None, limit=50)` selects online, Placed, pending or failed orders with `placed_at <= now - timeout`, oldest first, with `FOR UPDATE SKIP LOCKED`, then locks every product of the batch in id order, restores stock, writes the movements and audit rows and commits once. It sends no push or e-mail.
- `sweep_before_read` (20 orders) runs first in the five read routes and swallows database errors after a rollback. `run_once` (50 orders, own session) never raises. `sweep_loop` sleeps `EXPIRY_SWEEP_SECONDS` then sweeps on a worker thread.
- `main.py` gets a lifespan used by both FastAPI constructions: the task starts only when `EXPIRY_SWEEP_SECONDS > 0`, `ENV != "test"` and a sessionmaker exists, and is cancelled and awaited at shutdown.
- 26 tests in `test_order_expiry.py` and 4 in `test_late_payments.py` cover: the tracer, every exemption (credit, paid, confirmed, 9 minutes old), the 60-minute timeout, failed payments, the inclusive deadline, multi-line orders, no double restock, batches (25 due: 20 then 5), oldest first, the read sweeps and their 20-order cap, a failing sweep never failing a read, no notification, the lifespan (starts in development, cancelled at exit, absent in ENV=test, with the sweep off, without a database), a broken sessionmaker, the loop, a skip-locked row held by another connection, and a five-run threaded race between `mark_paid` and the sweep (always exactly one consistent outcome). Late payments are proven through both the signed webhook and the checkout confirm: payment row paid, order cancelled and unchanged, stock untouched, `payment.late` audit, admin detail `needs_review` with reason `late_payment`, `payment=needs_review` filter, dashboard `payments_to_review` 1, member `needs_review` true, and mark-refunded clearing all of it.

## Task Commits

1. **Task 1 (tracer): sweep, lifespan, read sweeps** - `64bf513` (feat)
2. **Task 2: exemptions, setting, batching, lifespan, race, late payments** - `c69ff30` (test)

## Verification

`pytest test_order_expiry test_late_payments test_orders test_admin_orders test_admin_dashboard test_deny_by_default test_payments test_pay_page test_admin_payments --require-db`: 281 passed, 0 skipped. `ruff check backend`: clean. The sweep never starts in tests (ENV=test); the lifespan tests build an ENV=development app with a stand-in sessionmaker that is never called.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] Dashboard test order now expired by the new read sweep**
- **Found during:** Task 1 (running `test_admin_dashboard.py`)
- **Issue:** `test_the_dashboard_returns_todays_numbers...` built an online Placed unpaid order from yesterday; the dashboard read now (correctly) expires it, so `new_orders` was 1 instead of 2.
- **Fix:** that fixture order is a credit order (exempt), keeping the test's intent (the India-day boundary).
- **Files modified:** `backend/tests/test_admin_dashboard.py`
- **Commit:** `64bf513`

### Other notes

- Product locks are taken once for the whole batch rather than per order (see key-decisions); still orders first, then products in id order, as in cancel.
- Tests were written after the Task 1 implementation, not before it, because the tracer task carries both; Task 2's behaviours all passed against it without changes to `order_expiry.py` or `main.py`.
- `test_admin_dashboard.py` was not in the plan's `files_modified` (see above).

## Owner-visible note

Once this is live, online orders left unpaid for longer than the payment timeout are cancelled by the system, including Placed and unpaid test orders from the Phase 3 phone tests, and their stock goes back on the shelf. Each one appears in the audit log as an automatic action (`order.expire`, no actor).

## Known Stubs

None.

## Threat Flags

None. No new endpoints or trust boundaries; T-04-80 to T-04-85 are mitigated as planned and covered by the tests above.

## Issues Encountered

- The dashboard fixture order expiring (above).
- A read-sweep failure test initially lost its own uncommitted setup, because the sweep's rollback also rolls back the test session's shared savepoint. The test now commits its setup first; production reads have nothing pending at that point.

## Self-Check: PASSED

- backend/app/services/order_expiry.py, backend/tests/test_order_expiry.py, backend/tests/test_late_payments.py exist.
- Commits 64bf513 and c69ff30 are ancestors of HEAD.
