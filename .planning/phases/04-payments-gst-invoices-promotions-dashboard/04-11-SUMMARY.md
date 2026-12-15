---
phase: 04-payments-gst-invoices-promotions-dashboard
plan: 11
subsystem: admin-orders
tags: [admin, orders, payments, invoice, mark-paid, mark-refunded, dialog]
status: complete
requires: [04-05, 04-07, 04-10]
provides: [markOrderPaid, markOrderRefunded, downloadInvoice, DASHBOARD_KEY, ExpectedPaymentState, MarkPaymentDialog, InvoiceCard]
affects: [04-13]
tech-stack:
  added: []
  patterns: ["form dialog mounted fresh per ask (new key) so the note starts empty", "Esc and outside-click on an edited form dialog ask Leave without saving? through useConfirm"]
key-files:
  created:
    - admin/src/pages/orders/MarkPaymentDialog.tsx
    - admin/src/pages/orders/MarkPaymentDialog.test.tsx
    - admin/src/pages/orders/InvoiceCard.tsx
    - admin/src/pages/orders/InvoiceCard.test.tsx
  modified:
    - admin/src/pages/orders/api.ts
    - admin/src/pages/orders/PaymentCard.tsx
    - admin/src/pages/orders/OrderDetailPage.tsx
    - admin/src/pages/orders/OrderDetailPage.test.tsx
    - admin/src/pages/orders/orders-payments.css
key-decisions:
  - "PaymentCard owns the mutation and the payment_changed lock; MarkPaymentDialog is a presentational form (props kind, order, open, pending, error, onConfirm, onClose) instead of the plan's onDone shape, so the dialog is testable alone and the card owns the toasts and cache updates."
  - "DASHBOARD_KEY is the literal [\"dashboard\"] and is invalidated inside invalidateOrders, so status changes and payment changes both refresh the dashboard."
  - "Mark paid is offered on credit_unpaid only; Mark refunded on paid online orders only. A settled credit order keeps the 'Nothing more to do here.' line, as the UI-SPEC B6 table says."
  - "A 409 payment_action_not_allowed is handled like payment_changed (lock until reload), because a reload is the right answer for both."
  - "The note field has no maxLength, so a pasted 201st character shows 'Use 200 characters or fewer.' and disables the primary button; a server 422 shows the same sentence."
requirements-completed: [PAY-04, INV-04]
actuals:
  tokens: 40000
  tasks: 2
  commits: 2
plan_head_before: 4632f2d9cb09931be35cd3db17b6e2db2f967a29
plan_head_after: b0375e247f8dd71d1b43c0822a01dc019f670ab5
completed: 2026-12-12
---

# Phase 4 Plan 11: Admin mark paid, mark refunded and invoice download Summary

The owner can settle a credit order as paid offline (with a note), record a refund after refunding in Razorpay, and download any order's invoice PDF, all from the order page, with a stale-page lock when someone else changed the payment first.

## Accomplishments

- **API helpers (`api.ts`):** `markOrderPaid` and `markOrderRefunded` post `{note, expected_payment_state}`; `downloadInvoice(orderId, invoiceNo)` saves `INV-26-27-0001.pdf` with the same blob, hidden anchor and delayed-revoke pattern as the CSV export; `DASHBOARD_KEY = ["dashboard"]` is invalidated together with the orders and counters.
- **`MarkPaymentDialog`:** 480 wide, safe button first ("Keep as unpaid" / "Keep as paid"), exact UI-SPEC B6 titles, bodies, labels and hints, a character count, the 200 limit message, "Leave without saving?" on Esc or an outside click after typing, and Esc ignored while saving.
- **`PaymentCard`:** secondary "Mark paid (offline)" on credit unpaid orders and "Mark refunded" on paid online orders (late payments included), each with its help line. Success toasts follow B6, adding "Invoice {no} created." only when the order had no invoice before and has one after. A 409 `payment_changed` closes the dialog and shows the danger Callout "This payment was changed by someone else. Reload to see the latest." with "Reload order"; the buttons stay disabled until the reload succeeds.
- **`InvoiceCard`:** h2 "Invoice" between Payment and Retailer, with the three states (no invoice, ready with number, date, total and "Download invoice" showing "Preparing…", not printable with the Settings warning and "Open Settings"). A failed download shows "We could not prepare the invoice. Check your internet connection and try again."; a 409 `business_details_missing` switches the card to the Settings Callout.
- Kept the 08d11c8 behaviours: `unit: string | null`, the CSV link revoked after 1 s, and no "·" for an empty unit.

## Task Commits

| Task | Commit | Description |
|------|--------|-------------|
| 1 (tracer) | 701f77a | API helpers, dialog, Payment card buttons, Invoice card, tracer test (mark paid with a note, invoice toast, download) |
| 2 (tdd) | b0375e2 | Dialog, invoice card and page tests: refund record, stale lock, note limit, leave prompt, download errors |

## Verification

- `npx vitest run src/pages/orders`: 5 files, 78 tests pass.
- `npx tsc --noEmit -p tsconfig.json`: clean. `npm run lint`: 0 errors (only the 6 existing warnings in other files). `npm run build`: succeeds.
- Existing test updated: the card-order test now expects Status, Payment, Invoice, Retailer.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] Dialog props differ from the plan's interface**
- **Found during:** Task 1
- **Issue:** The plan lists `MarkPaymentDialog({kind, order, open, onClose, onDone})`, but the acceptance grep requires `payment_changed` in `PaymentCard.tsx`, and the stale lock lives on the card.
- **Fix:** The card owns the mutation; the dialog takes `pending`, `error` and `onConfirm(note)`.
- **Files modified:** MarkPaymentDialog.tsx, PaymentCard.tsx
- **Commit:** 701f77a

**2. [Rule 1 - Bug] A failed reload replaces the page**
- **Found during:** Task 2 test for the lock
- **Issue:** If the reload itself fails, the existing page-level rule (`query.isError`) shows the "We could not load this order." error state, so the lock cannot be seen persisting. This is the existing Phase 3 behaviour for the status conflict and is outside this plan, so the test covers the successful reload only.
- **Files modified:** none

Process note: the CSS addition and the tracer test were appended with a shell heredoc instead of the Edit tool (the content is correct and committed); every later edit used Edit or Write.

## Known Stubs

None.

## Threat Flags

None. T-04-93 (expected state and lock), T-04-94 (confirmation copy, safe button first), T-04-95 (object URL released after the click) and T-04-96 (note shown as React text; tested with markup in the error text) are mitigated as planned.

## Self-Check: PASSED

- Created files exist: MarkPaymentDialog.tsx, InvoiceCard.tsx, both new test files.
- Commits 701f77a and b0375e2 are on the branch.
