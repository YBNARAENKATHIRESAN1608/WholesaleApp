---
phase: 04-payments-gst-invoices-promotions-dashboard
fixed_at: 2026-12-11
review_path: .planning/phases/04-payments-gst-invoices-promotions-dashboard/04-REVIEW-backend.md
iteration: 1
findings_in_scope: 5
fixed: 4
deferred: 1
skipped: 0
status: partial
---

# Phase 4 (backend): Code Review Fix Report

**Source review:** `04-REVIEW-backend.md` (0 critical, 5 warnings, 13 info)
**Branch:** `gsd/phase-04-payments-gst-invoices-promotions-dashboard`
**Verification ran in:** the main checkout (no worktree), targeted test files one at a time with
`--require-db`, and `ruff check` on the changed files.

## Fixed

### BE-WR-01: invoice "paid by" label follows the real settlement

**Commit:** `c5f7e62`
**Files:** `backend/app/services/invoices.py`, `backend/app/services/payments.py`,
`backend/tests/test_admin_payments.py`
**Change:** `issue_for_order` takes the settlement provider. Razorpay gives "Paid online (Razorpay)";
an offline "mark paid" gives "Paid (settled by the shop)"; a credit order invoiced at confirmation
stays "On credit". Frozen snapshots of invoices already issued are not changed. New test: an online
order settled by hand gets the shop label.

### BE-WR-02: a second payment on a settled order is flagged, never merged

**Commit:** `c129880`
**Files:** `payments.py`, `orders.py`, `audit_actions.py`, `admin/src/lib/auditLabels.ts`,
`test_late_payments.py`, `test_audit_log.py`
**Change:** `_mark_paid` now looks at the order's own `payment_status`. If it is already `paid` or
`refunded`, the Razorpay payment is recorded as `paid` on its own row, an audit row
`payment.duplicate` is written, and the order is left alone: no state change, no second invoice, a
refunded order is never turned back into paid. The result is `duplicate` (the member's confirm call
still answers `already_paid`). The "payments to review" rule (`needs_review`) now also covers an
order with two paid rows and a refunded order that still holds a paid row (reason
`duplicate_payment`); the dashboard count and the `payment=needs_review` filter follow it.
`mark-refunded` may also clear a refunded order that still holds a paid row. New audit code
`payment.duplicate` with an admin phrase. Tests: webhook after offline settlement, checkout confirm
after offline settlement, and a payment after a refund (state stays `refunded`, flag clears when the
extra payment is recorded as refunded).
**Status:** fixed: requires human verification (money-state logic).

### BE-WR-03: partial refund is not a full refund

**Commit:** `db3601b`
**Files:** `payments.py`, `orders.py`, `orders_csv.py`, `audit_actions.py`, `auditLabels.ts`,
`test_admin_payments.py`, `test_audit_log.py`
**Change:** `refund.processed` adds up the refund amounts per payment (each refund id counted once, kept
in `payments.raw_event["refunds"]`). Only when they cover the whole payment does the payment become
`refunded`; the order becomes `refunded` too unless another payment on it is still paid. Otherwise
an audit row `payment.refund_partial` (with the amount, the running total and the payment amount) is
written, the payment and order stay `paid`, and the order is flagged (reason `partial_refund`). A
refund with no readable amount is treated as partial. `needs_review` is now one SQL clause used by the
lists, the detail and the dashboard (the list rows carry it as an extra column). New audit code
`payment.refund_partial` with an admin phrase. Tests: partial refund flagged and repeat delivery not
double-audited, two partial refunds that add up to the whole, unreadable amount, refunding one of
two paid rows keeps the order paid. The existing full-refund tests now send the real amount.
**Status:** fixed: requires human verification (money-state logic).

### BE-WR-05: Razorpay call without the order row lock

**Commit:** `e68c0dc`
**Files:** `payments.py`, `backend/tests/test_payments.py`
**Change:** `_start_payment_session` locks and checks the order (and looks for an open Razorpay order),
commits to release the lock, calls Razorpay with no lock and no transaction open, then locks the
order again and re-checks it (still payable, no payment saved meanwhile) before saving the
`Payment` and the session. If a second tap saved its Razorpay order first, that one is used and ours
is left unused at Razorpay. Behaviour otherwise unchanged. Real-connection tests (own schema): the
order row is lockable (`NOWAIT`) during the gateway call, a tap that saved first wins, and an order
cancelled during the call gets no payment and no session.

### BE-IN-01: model mirror of `ck_stock_movements_reason`

**Commit:** `e818650`
**Files:** `backend/app/models/commerce.py`, `backend/tests/test_schema.py`
**Change:** `'order_expired'` added to the model's check text. Migrations 0001-0005 untouched. A test
pins the model's reason list to the migrations' list.

## Deferred

### BE-WR-04: rate limits behind the reverse proxy

Not changed, as instructed. Phase 5 (deployment) must: run uvicorn with `--proxy-headers
--forwarded-allow-ips=<caddy ip>`, exempt `/webhooks/razorpay` from the app-wide per-address limiter,
and check the `/pay/{token}` limits behind Caddy.

## Left alone (info items not in scope)

BE-IN-02 to IN-13 were not changed (decisions or larger changes, not safe one-liners).

## Follow-up for the admin panel (outside this backend fix)

- The order detail now returns two new `needs_review_reason` values: `duplicate_payment` and
  `partial_refund` (the type in `admin/src/pages/orders/api.ts` lists only `late_payment` and
  `cancelled_after_payment`). `ReviewCallout` in `admin/src/pages/orders/PaymentCard.tsx` treats any
  reason other than `cancelled_after_payment` as "Payment received after expiry", so these two need
  their own wording, for example: "A second payment of Rs X arrived for an order that was already
  settled. Refund the extra payment in Razorpay." and "Only part of this payment was refunded."
- Admin: `payment_state` stays `paid` for a partial refund and `refunded` for a payment on a refunded
  order; the flag comes only from `needs_review`.

## Tests run (all passed)

test_admin_payments, test_credit, test_late_payments, test_payment_status, test_audit_sweep,
test_audit_log, test_admin_dashboard, test_admin_orders, test_orders, test_payments, test_pay_page,
test_order_expiry, test_schema (backend); `auditLabels.test.ts` (admin). `ruff check` clean on
changed files. The full suite was not run.

---

_Fixed: 2026-12-11_
_Fixer: Claude (gsd-code-fixer)_
