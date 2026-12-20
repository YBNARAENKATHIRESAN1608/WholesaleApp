---
status: testing
phase: 04-payments-gst-invoices-promotions-dashboard
source: [04-VERIFICATION.md]
started: 2026-12-11T16:24:35Z
updated: 2026-12-20T17:30:00Z
---

## Current Test

number: 2
name: Invoice PDF visual and print check
expected: |
  Correct GST tax invoice, readable in black and white
awaiting: user response

## Tests

### 1. Real Razorpay test-mode payment on a phone (card, UPI, closing the checkout, failed card)
expected: Paid orders show Paid with an invoice; a closed checkout or failed card leaves the order payable; no double charge
result: [passed] 2026-12-20 — owner tested on the phone: failed test card shows "The payment did not go through" with Payment failed and Try payment again; success shows Paid with the next invoice; closing the checkout leaves the order payable. Note: the Razorpay webhook never reached the local tunnel; the failure state came from the server's `payment-sync` look at Razorpay (`POST /orders/{id}/payment-sync`). Real webhook delivery still to be confirmed when deployed (Phase 5).

### 2. Invoice PDF visual and print check (rupee sign, layout, intra-state and inter-state)
expected: Correct GST tax invoice, readable in black and white
result: [pending]

### 3. Admin screens in a real browser at 375, 1024 and 1280 px
expected: Dashboard, Orders, Promotions, Audit log, Members credit switch and Requests consent row lay out without clipping
result: [pending]

### 4. App Home banners, product of the day and featured products
expected: Look matches prototype v5; tapping a banner or card opens the right screen
result: [passed] 2026-12-20 — owner confirmed on the phone

### 5. Owner sanity check of the review-fix money logic (duplicate payment, partial refund)
expected: A second payment or a partial refund is flagged under Payments to review and never closes the order by itself
result: [pending]

### 6. Approval of the duplicate-payment and late-payment wording
expected: Owner agrees with the admin messages
result: [pending]

## Summary

total: 6
passed: 2
issues: 0
pending: 4
skipped: 0
blocked: 0

## Gaps
