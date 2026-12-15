---
phase: 04-payments-gst-invoices-promotions-dashboard
plan: 04
subsystem: payments
tags: [razorpay, payment-status, webhook, admin-orders, csv, needs-review]
status: complete

requires:
  - phase: 04-payments-gst-invoices-promotions-dashboard
    provides: Payment rows, mark_paid, apply_webhook_event, payment_due_at, is_payable, Order.cancel_reason, Invoice (plans 04-01 and 04-03)
provides:
  - payments.mark_failed and the payment.failed webhook dispatch
  - payments.PaymentState, payment_state, paid_payment_exists, needs_review_clause, current_payment, payment_fields
  - member OrderOut and OrderSummaryOut payment fields; AdminOrderOut payment block and needs_review_reason; AdminOrderRow payment_state, needs_review, invoice_number
  - GET /admin/orders and /admin/orders/export.csv filters payment=... and status=pending
  - CSV columns Payment method, Payment, Invoice number
affects: [04-05 invoices routes, 04-08 dashboard (shares needs_review_clause), 04-10, 04-11, 04-13 admin screens, 04-17 to 04-19 mobile screens]

plan_head_before: 47b6dc60de0bf391d7b098efe26f0ae48cf61752
plan_head_after: ee32121578ab0d919a3fab6bd6a41c1020457084
actuals:
  tokens: 28000
  tasks: 2
  commits: 2

key-files:
  created:
    - backend/tests/test_payment_status.py
  modified:
    - backend/app/services/payments.py
    - backend/app/services/orders.py
    - backend/app/services/orders_csv.py
    - backend/app/routers/orders.py
    - backend/app/routers/admin_orders.py
    - backend/tests/test_admin_orders.py
    - backend/tests/test_orders.py

key-decisions:
  - "Each failed Razorpay payment id is counted once. The seen ids are kept in Payment.raw_event under failed_payment_ids (capped at 50), so an older id delivered again after a newer failed attempt is not counted twice."
  - "A payment.failed on a cancelled order is recorded on the payment row (and audited) but leaves the order's payment_status alone, so a cancelled order never shows as failed."
  - "orders.py imports payments inside the functions that need it, because payments.py already imports the lock helpers from orders.py (a module-level import would be circular)."
  - "order_out takes admin=False and admin_order_out passes admin=True, so the admin detail builds the payment block with one set of queries instead of two."

requirements-completed: [PAY-03, PAY-02]
---

# Phase 4 Plan 04: Payment status everywhere Summary

One server rule now decides the payment state shown to members and to the owner, a signed Razorpay `payment.failed` webhook records the failure (counted once per payment id, cleaned to 300 characters, never downgrading a paid payment), and the admin orders list, filters and CSV carry payment state and invoice numbers.

## What was built

- **Task 1 (tracer, `c03851d`)**: `payments.mark_failed` and the `payment.failed` dispatch in `apply_webhook_event`; `payment_state` (refunded > paid > credit_unpaid > failed > pending > none), `paid_payment_exists`, `needs_review_clause`, `current_payment` and `payment_fields`. Member `GET /orders/{id}` and `GET /orders`, and admin `GET /admin/orders` and `/admin/orders/{id}`, all return the new fields. `_cancel_order` sets `cancel_reason` to `member` or `admin`. The admin filters `payment=` and `status=pending` and the per-row `invoice_number` were added to the one statement builder. The tracer test proves a failed payment end to end: the member sees `payment_state: failed` with `can_pay: true` and a `payment_due_at`; the admin detail shows the payment block with the failure text and `attempts: 1`; one `payment.failed` audit row exists.
- **Task 2 (`ee32121`)**: tests for every case of the state table, the needs-review flag (late payment and cancelled after payment, closed once refunded), the payment deadline, cancel reasons, the invoice `printable` flag, duplicate and out-of-order failed events, failure text cleaning, the filters, the invoice number column and the CSV columns. The CSV gains `Payment method`, `Payment` and `Invoice number` after the existing columns.

## Verification

- `pytest tests/test_payment_status.py tests/test_admin_orders.py tests/test_orders.py tests/test_payments.py --require-db`: 159 passed, 0 skipped (run on test_ schemas only, no network).
- `ruff check app` and the plan's file list: clean.
- Task 1 acceptance greps: `payment_state` in orders.py (3), `def needs_review_clause` (1), `payment.failed` in payments.py (4). Task 2: `Invoice number` in orders_csv.py (1), `credit_unpaid` in admin_orders.py (1), `needs_review` in test_payment_status.py (13).

## Deviations from Plan

**1. [Rule 3 - Blocking] Circular import between orders.py and payments.py**
- **Found during:** Task 1
- **Issue:** `payments.py` imports `_busy`, `_is_lock_timeout` and `_set_lock_timeout` from `orders.py`, so `orders.py` cannot import `payments` at module level.
- **Fix:** `orders.py` imports `payments` inside `list_member_orders`, `order_out`, `_payment_filter`, `admin_orders_statement` and `_admin_row`.
- **Files modified:** `backend/app/services/orders.py`
- **Commit:** `c03851d`

**2. [Test update] Phase 3 and 4 contract assertions widened on purpose**
- `tests/test_orders.py` (member list keys), `tests/test_admin_orders.py` (admin row keys and the three new CSV columns) now include the new fields, as the plan said for the CSV.

**Total deviations:** 1 auto-fixed (Rule 3), 1 planned test update. **Impact:** none on behaviour.

## Notes for later plans

- The CSV's existing columns are lower-case snake names (`payment_method`, `payment_status`); the three new ones use the human labels the plan specified (`Payment method`, `Payment`, `Invoice number`). `Payment method` repeats the value of `payment_method` by design of the plan.
- `payment_fields` runs about four small queries per order response. This is fine for detail pages and the 20/25-row lists (the list rows use one extra EXISTS column, no extra queries).
- Plan 04-05 can read `invoice.printable` as defined: the snapshot's `seller_complete`, or today's Settings having all four seller fields.

## Known Stubs

None.

## Threat Flags

None. No new endpoint or trust boundary; the mitigations T-04-30 to T-04-34 are in place (failed never downgrades paid, members get no payment block or review reason, plain-text failure reason, one needs-review rule, CSV writer unchanged).

## Self-Check: PASSED

- backend/tests/test_payment_status.py: present
- Commits c03851d and ee32121: present on branch gsd/phase-04-payments-gst-invoices-promotions-dashboard
