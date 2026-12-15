---
phase: 04-payments-gst-invoices-promotions-dashboard
plan: 07
subsystem: payments
status: complete
tags: [credit, offline-payment, refund, razorpay-webhook, audit, fastapi]

requires:
  - phase: 04-payments-gst-invoices-promotions-dashboard
    provides: payments.payment_state, apply_webhook_event, invoices.issue_for_order, AdminOrderOut with payment block (04-01..04-04)
provides:
  - PATCH /admin/members/{id}/credit (accounts.set_credit_allowed), audited member.credit_on / member.credit_off
  - payment_method "online" | "credit" on POST /orders, 403 credit_not_allowed before stock moves
  - invoice issued in the same commit when a credit order is confirmed
  - POST /admin/orders/{id}/mark-paid (payments.mark_paid_offline) and /mark-refunded (payments.mark_refunded)
  - refund.processed webhook (payments.refund_from_webhook)
affects: [04-11, 04-12, 04-18, admin-panel orders and members screens, member app order screen]

requirements-completed: [PAY-04, PAY-03, INV-02]

actuals:
  tokens: 11200   # chars/4 over the committed diff of this plan (44730 chars)
  tasks: 2
  commits: 2
plan_head_before: 2ab4aab4e0325f1824fee5299acac70fe548628d
plan_head_after: 486a2c079f6457b842b8a5b2cf6f6aa77a9072de

tech-stack:
  added: []
  patterns:
    - "Owner payment records lock payment rows then the order row (same order as the webhook), compare expected_payment_state, then write payment, order, invoice and audit in one commit"
    - "Refusals (payment_changed, payment_action_not_allowed) write nothing and leave rollback to the request session"

key-files:
  created:
    - backend/tests/test_credit.py
    - backend/tests/test_admin_payments.py
  modified:
    - backend/app/services/accounts.py
    - backend/app/routers/admin_members.py
    - backend/app/services/orders.py
    - backend/app/routers/orders.py
    - backend/app/services/payments.py
    - backend/app/routers/admin_orders.py

key-decisions:
  - "Credit check re-reads the profile with populate_existing inside the placement transaction, so a switch an admin just committed is seen (T-04-60)"
  - "Offline mark-paid is refused for an online order still Placed (payment_action_not_allowed) because the member can still pay it; stale expected state is checked first (payment_changed)"
  - "refund.processed marks the whole payment and order refunded, as the plan's contract says; the Razorpay amount is stored in the audit row"
  - "No refund API exists or is called: refunds are only recorded (D-05)"

patterns-established:
  - "Service-level 409s for stale admin screens use expected_payment_state, like expected_updated_at on members"

coverage:
  - id: D1
    description: "Admin switches credit on and off for a member; off by default; admin accounts refused with 409 not_a_member; audited once per real change"
    requirement: "PAY-04"
    verification:
      - kind: integration
        ref: "backend/tests/test_credit.py (tracer, credit_off, not_a_member, strict body, same value twice)"
        status: pass
    human_judgment: false
  - id: D2
    description: "Credit order placed as credit_unpaid with no deadline, cannot open a payment session, unaffected when credit is later turned off, refused with 403 without permission and before stock moves"
    requirement: "PAY-04"
    verification:
      - kind: integration
        ref: "backend/tests/test_credit.py"
        status: pass
    human_judgment: false
  - id: D3
    description: "Confirming a credit order issues its GST invoice in the same transaction"
    requirement: "INV-02"
    verification:
      - kind: integration
        ref: "backend/tests/test_credit.py::test_the_owner_allows_credit_the_member_orders_on_credit_and_it_is_settled_offline"
        status: pass
    human_judgment: false
  - id: D4
    description: "Mark paid offline and mark refunded with stale-state protection, plus the signed refund.processed webhook"
    requirement: "PAY-03"
    verification:
      - kind: integration
        ref: "backend/tests/test_admin_payments.py"
        status: pass
    human_judgment: false

duration: 55min
completed: 2026-12-11
---

# Phase 4 Plan 07: Credit, offline settlement and refunds Summary

**Owner-controlled "pay later on credit", offline mark-paid and mark-refunded with stale-screen protection, credit-order invoice on confirm, and a signed refund.processed webhook.**

## Accomplishments

- Credit switch: `PATCH /admin/members/{id}/credit` (`CreditIn`, `extra="forbid"`) through `accounts.set_credit_allowed` (row lock, one commit, audit only when the value changes, 409 `not_a_member` for admin profiles, 404 unknown).
- Credit placement: `PlaceOrderIn.payment_method` (default online); credit without permission answers 403 `credit_not_allowed` before stock is locked; an idempotent replay returns the original order whatever method it names. A credit order has no payment deadline and `start_payment_session` answers 409 `not_payable`.
- Invoice on confirm: `_transition_order` calls `invoices.issue_for_order` in the same commit when a credit order is confirmed.
- `POST /admin/orders/{id}/mark-paid` records an offline payment (provider offline, paid, the note), sets the order paid, issues the invoice if missing and writes `payment.mark_paid`.
- `POST /admin/orders/{id}/mark-refunded` marks the paid payment and order refunded with `refunded_at` and writes `payment.mark_refunded`; it clears "Paid after the order ended". No refund API is called.
- `refund.processed` handled in `apply_webhook_event` via `payments.refund_from_webhook` (audit `payment.refunded`, actor none); a duplicate or an unknown or unpaid payment changes nothing.

## Task Commits

1. Task 1 (tracer): `5d398f8` feat(04-07): credit switch, credit orders, invoice on confirm and mark paid offline
2. Task 2 (tdd): `486a2c0` feat(04-07): mark refunded, refund.processed webhook and the settlement rules

RED was confirmed for Task 2 before the refund code was added (8 of 14 new tests failed), then all 14 passed. The tests and implementation were committed together in one commit, not as separate RED and GREEN commits.

## Verification

- `pytest backend/tests/test_credit.py backend/tests/test_admin_payments.py backend/tests/test_orders.py backend/tests/test_admin_orders.py backend/tests/test_admin_members.py backend/tests/test_payments.py backend/tests/test_payment_status.py backend/tests/test_deny_by_default.py --require-db`: 296 passed, 0 skipped.
- `ruff check` on all eight plan files: clean.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] Refusals do not call `db.rollback()`**
- **Found during:** Task 1 design
- **Issue:** The test session uses savepoint mode, where a rollback in a refusal path would discard fixture rows flushed but not yet committed; production closes the request session anyway (as `start_payment_session` already relies on).
- **Fix:** `mark_paid_offline` and `mark_refunded` raise their 409s without rolling back; only the lock-timeout path rolls back, as elsewhere.
- **Files modified:** backend/app/services/payments.py

**2. [Plan ordering] Task 1 verify lists `test_admin_payments.py` for ruff, but that file belongs to Task 2**
- Task 1 ran ruff on the files that existed; the full command passes after Task 2.

None of the plan's functional contract was changed.

## Known Limitations

- `refund.processed` marks the whole payment and order refunded even for a partial Razorpay refund (the plan's contract). The refunded amount in paise is stored in the `payment.refunded` audit row so the owner can see it. A later plan could keep partial refunds separate.

## Known Stubs

None.

## Threat Flags

None. New routes are admin-only (`require_admin`); the webhook goes through the existing signature check (T-04-60 to T-04-65 mitigations are covered by tests).

## Self-Check: PASSED

- backend/tests/test_credit.py and backend/tests/test_admin_payments.py: present
- Commits 5d398f8 and 486a2c0: present on branch gsd/phase-04-payments-gst-invoices-promotions-dashboard
