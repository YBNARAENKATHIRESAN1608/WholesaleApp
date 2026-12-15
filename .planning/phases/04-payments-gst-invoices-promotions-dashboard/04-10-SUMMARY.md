---
phase: 04-payments-gst-invoices-promotions-dashboard
plan: 10
subsystem: admin-orders
tags: [admin, orders, payments, badges, filters, icons]
status: complete
requires: [04-04]
provides: [PaymentBadge, ReviewBadge, PaymentCard, ReviewCallout, PAYMENT_FILTERS, seven icons (home, tag, history, star, card, undo, file)]
affects: [04-11, 04-12, 04-13]
tech-stack:
  added: []
  patterns: ["feature CSS file (orders-payments.css) with raised selector specificity instead of editing theme.css"]
key-files:
  created:
    - admin/src/pages/orders/PaymentBadge.tsx
    - admin/src/pages/orders/PaymentBadge.test.tsx
    - admin/src/pages/orders/PaymentCard.tsx
    - admin/src/pages/orders/orders-payments.css
  modified:
    - admin/src/components/Icon.tsx
    - admin/src/pages/orders/api.ts
    - admin/src/pages/orders/OrdersListPage.tsx
    - admin/src/pages/orders/OrderDetailPage.tsx
    - admin/src/pages/orders/OrdersListPage.test.tsx
    - admin/src/pages/orders/OrderDetailPage.test.tsx
    - admin/src/test/orderFixtures.ts
key-decisions:
  - "Card order is set with `.order-layout .order-*` selectors in orders-payments.css so it beats the Phase 3 rules in theme.css whatever order the style sheets load; theme.css is untouched."
  - "The refund info banner shows when payment_state is refunded, refunded_at is set, and the order was flagged (needs_review_reason set) or is cancelled, because needs_review is false after a refund."
  - "PaymentCard help lines cover pending online, failed, refunded and settled credit only; Plan 04-11 adds the credit-unpaid and online-paid help with their buttons."
requirements-completed: [PAY-03]
actuals:
  tokens: 30000
  tasks: 2
  commits: 2
plan_head_before: 478de5dc5fb1ef1f960031d83e7cf9a959c166ac
plan_head_after: 1eb8f922403edd0153bffe23d99699373a998fdd
completed: 2026-12-11
---

# Phase 4 Plan 10: Admin Orders payment display Summary

The owner now sees every order's real payment state: icon-plus-word badges and a Payment filter on the Orders list, an Invoice column, a full Payment card on the order page, and a top-of-page warning for money received on an order that has ended.

## Accomplishments

- **Orders list:** the Payment column shows `PaymentBadge` (Payment pending, Paid, Payment failed, Refunded, Credit · unpaid) and a second `ReviewBadge` "Paid after the order ended" when `needs_review` is true, wrapping inside the column (`.payment-badges`). New Invoice column (hidden below 1024 px) shows the number or a muted "None". New Payment select (seven options) and Status option "Pending (Placed or Confirmed)", both validated with `known()`, kept in the address bar, reset by "Clear filters" and passed to the CSV export.
- **Order detail:** new `PaymentCard` (Method, Status badge, Amount, Paid on / Refunded on, selectable Razorpay payment ID, Last failure, Attempts from 2, Note, state help line) replaces the Phase 3 inline card. `ReviewCallout` sits above the cards: late-payment warning, cancelled-after-payment warning, or the info line after a refund. Right column is Status, Payment, Retailer (Invoice slot reserved for 04-11); below 1024 px Status, Items, Payment, Invoice, Delivery, Retailer.
- **Icons:** home, tag, history, star, card, undo, file added to `Icon.tsx`.
- **Types and fixtures:** `AdminOrderRow` / `AdminOrderOut` carry the 04-04 fields; `PAYMENT_FILTERS`, `PaymentFilter`, status `"pending"` added; fixtures have safe defaults.
- Commit 08d11c8 behaviours kept: `unit: string | null` with no "·" for an empty unit, and the CSV link revoked after 1 s.

## Task Commits

| Task | Commit | Description |
|------|--------|-------------|
| 1 (tracer) | 260ba68 | Badges, filters, Invoice column, icons, types, fixtures, list and badge tests |
| 2 (tdd) | 1eb8f92 | PaymentCard, ReviewCallout, card order, detail tests |

## Verification

- `npx vitest run src/pages/orders`: 3 files, 56 tests pass. Full admin suite: 30 files, 549 tests pass.
- `npm run build` (tsc + vite) exits 0; `npm run lint` exits 0 (only warnings in files this plan did not touch).
- Acceptance greps: `home:` 1, `PaymentBadge` in OrdersListPage 2, `paymentLabel` 0, `needs_review` in api.ts 5, `Last failure` in PaymentCard 1, `ReviewCallout` in OrderDetailPage 2.
- Tracer gate: Task 1 verify (orders tests and build) re-run end to end before Task 2; passed.
- T-04-90 mitigated and tested: a failure text `<b>x</b>` and a note `<i>x</i>` appear literally with no element created. No `dangerouslySetInnerHTML`.

## Deviations from Plan

None - plan executed exactly as written. Two small judgement calls, not rule deviations: `PaymentCard` shows "No payment recorded" when `payment_state` is `none`, and the Task 1 commit swapped the Phase 3 inline card's label helper to `PaymentBadge` so the build stayed green before Task 2 replaced the card.

## Known Stubs

None.

## Human check still open

Plan Task 2 lists a browser check (two badges wrapping at 1024 px, banner above all cards, Payment card rows per state). Not run here; the layout is CSS-only (`.payment-badges` flex-wrap, `order` rules) and unit tests cover the DOM order and text.

## Threat Flags

None.

## Self-Check: PASSED

- Files exist: PaymentBadge.tsx, PaymentBadge.test.tsx, PaymentCard.tsx, orders-payments.css.
- Commits 260ba68 and 1eb8f92 are on branch gsd/phase-04-payments-gst-invoices-promotions-dashboard.
