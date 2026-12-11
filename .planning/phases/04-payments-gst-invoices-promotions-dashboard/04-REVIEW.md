---
phase: 04-payments-gst-invoices-promotions-dashboard
reviewed: 2026-12-11T13:56:58Z
depth: standard
status: issues_found
findings:
  critical: 0
  warning: 10
  info: 21
parts: [04-REVIEW-backend.md, 04-REVIEW-frontend.md]
---

# Phase 4 Code Review (combined)

Two reviewers, standard depth: backend (68 files) and admin + mobile (104 files). Full findings are in the two part files; IDs below are prefixed BE- / FE-.

## Warnings to fix

| ID | Where | Issue |
|----|-------|-------|
| BE-WR-01 | backend/app/services/invoices.py:77-80 | Manually settled online order's invoice says "Paid online (Razorpay)" |
| BE-WR-02 | backend/app/services/payments.py:417-441 | _mark_paid ignores existing order payment_status: double collection after offline mark-paid; late capture flips refunded back to paid |
| BE-WR-03 | backend/app/services/payments.py:641-676 | Partial refund.processed marks order fully refunded |
| BE-WR-04 | backend/app/core/ratelimit.py:180-189 | Rate limits keyed on socket peer; behind Caddy one global bucket — DEFERRED to Phase 5 (proxy headers) |
| BE-WR-05 | backend/app/services/payments.py:262-304 | Razorpay create-order HTTP call made while order row is locked |
| FE-WR-01 | mobile/app/(app)/payment/[orderId].tsx:44-49 | Paid-then-cancelled / late payment shown as "payment time ran out" |
| FE-WR-02 | mobile/app/(app)/payment/[orderId].tsx:116-134 | My orders list not refreshed after Paid/Cancelled |
| FE-WR-03 | mobile/src/lib/payment.ts:52-55 | cancel/dismiss (normal UPI return on Android) re-enables Pay; "Do not pay twice" missing |
| FE-WR-04 | admin/src/auth/ChangePasswordPage.tsx:121-123 | Admin first-login change goes Home even if recheck fails |
| FE-WR-05 | admin/src/pages/promotions/BannerFormPage.tsx:313-338 | New banner created active before its picture uploads |

