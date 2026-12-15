---
phase: 04-payments-gst-invoices-promotions-dashboard
plan: 19
subsystem: payments
tags: [expo, expo-file-system, expo-sharing, react-native, invoice, order-detail, tanstack-query]
requires:
  - phase: 04-payments-gst-invoices-promotions-dashboard
    provides: "04-04/04-05 order payment fields and GET /orders/{id}/invoice, 04-17 PaymentChip and expo-file-system/expo-sharing, 04-18 Phase 4 checkout"
provides:
  - "Order detail Payment card with the full UI-SPEC A5 state table and Pay now"
  - "lib/invoice.ts (invoiceFileName, downloadAndShareInvoice) and InvoiceButton with member-safe error copy"
  - "My orders rows with the PaymentChip second line driven by payment_state"
  - "Cancel order sheet refund line for a paid order"
affects: [04-20, 04-21, member-app orders list and order detail]

actuals:
  tokens: 14000
  tasks: 2
  commits: 3
plan_head_before: c58b7edbb9f840e1ed732f52862756521c4f145e
plan_head_after: 514474975d4cbb86101e02e32b8a874dcc9d41c1

tech-stack:
  added: []
  patterns:
    - "Payment notice derived only from server fields (payment_state, needs_review, cancel_reason, can_pay); the app adds no payment rule (T-04-126)"
    - "Invoice error copy mapped by status in one function, so the admin's Settings message never reaches a member (UI-43)"

key-files:
  created:
    - mobile/src/lib/invoice.ts
  modified:
    - mobile/app/(app)/order/[id].tsx
    - mobile/app/(app)/(tabs)/orders.tsx
    - mobile/src/components/payment.tsx
    - mobile/src/components/ui.tsx
    - mobile/src/components/orders.test.tsx

key-decisions:
  - "Pay now and the invoice button sit in the bottom button group (Pay now, Reorder, Download invoice, Cancel); the callout and the invoice-ready sentence sit under the Payment rows"
  - "The refund line in the Cancel sheet is joined to the Phase 3 body with a blank line, so ConfirmSheet needed no change"
  - "Refunded wins over the cancelled branches in the notice; needs_review wins over expired"
  - "Sharing unavailable on the phone is reported with the generic download sentence (the spec has no copy for it)"

patterns-established:
  - "InvoiceButton: busy ref guards double taps, toast for every failure, button idle again in finally"

requirements-completed: [PAY-03, INV-04]

coverage:
  - id: D1
    description: "Paid order detail shows the Payment card (Online, Paid chip, Paid on, invoice number); Download invoice fetches GET /orders/{id}/invoice, writes Invoice-INV-26-27-0001.pdf in the cache and opens the share sheet with mimeType application/pdf"
    requirement: INV-04
    verification:
      - kind: unit
        ref: "mobile/src/components/orders.test.tsx#tracer: a paid order, its payment details and its invoice"
        status: pass
    human_judgment: false
  - id: D2
    description: "Every A5 state with exact copy: pay before + Pay now, credit unpaid (confirmed and not), credit paid, not paid in time, cancelled after paying, refunded; Pay now opens /payment/{id}"
    requirement: PAY-03
    verification:
      - kind: unit
        ref: "mobile/src/components/orders.test.tsx#Order detail payment states (UI-SPEC A5)"
        status: pass
    human_judgment: false
  - id: D3
    description: "Invoice errors: 409 -> not ready, 404 -> not found, 5xx or network -> download failed, offline -> offline toast with no request; button idle after each; admin Settings message never shown"
    requirement: INV-04
    verification:
      - kind: unit
        ref: "mobile/src/components/orders.test.tsx#Invoice download errors"
        status: pass
    human_judgment: false
  - id: D4
    description: "Cancel sheet refund line only for a paid order; list rows show Credit · unpaid and no chip for a cancelled never-paid order"
    requirement: PAY-03
    verification:
      - kind: unit
        ref: "mobile/src/components/orders.test.tsx#Cancel order sheet for a paid order, Orders list payment chips"
        status: pass
    human_judgment: false
  - id: D5
    description: "Real phone: the invoice opens in a PDF viewer with the rupee sign and right totals; two-chip list rows wrap without clipping at 360dp and 130% font scale"
    requirement: INV-04
    verification: []
    human_judgment: true
    rationale: "Share sheet, PDF viewer and font scaling need a real device (UI-SPEC backstop)"

duration: 35min
completed: 2026-12-11
status: complete
---

# Phase 4 Plan 19: Member app order payment states, invoice download and share sheet Summary

**Members see the payment state of every order (list chip, Payment card, the right next step per state) and download their own GST invoice PDF to the system share sheet through their authenticated session.**

## Accomplishments

- `lib/invoice.ts`: `invoiceFileName("INV/26-27/0001")` gives `Invoice-INV-26-27-0001.pdf` (anything unsafe becomes a dash); `downloadAndShareInvoice` refuses while offline, calls `apiFetch("/orders/{id}/invoice")`, writes the bytes into `Paths.cache` and calls `Sharing.shareAsync` with `application/pdf` and the PDF UTI. Nothing is logged and nothing leaves the cache folder.
- `InvoiceButton` in `components/payment.tsx`: secondary "Download invoice" with the download icon, "Preparing invoice…" while pending, a ref guard against double taps, and `invoiceErrorMessage` mapping 409 / 404 / network or 5xx / offline to the A5 sentences.
- Order detail: new "Payment" block under the timeline (Method, Status chip, Paid on, Refunded on, Invoice), the chip removed from the "Status" heading, a callout per state, Pay now primary with Reorder items secondary while `can_pay`, the credit invoice-ready sentence, and the refund line in the Cancel order sheet for a paid order.
- My orders: `PaymentChip` driven by `payment_state` on a second line, rows 96 high when a chip shows (72 otherwise), no chip for a cancelled never-paid order (the server returns `none`).

## Task Commits

1. **Task 1 (tracer): invoice helper, InvoiceButton, Payment card, list chips, tracer tests** - `4db93d2` (feat)
2. **Task 2 RED: failing tests for every state, error and the paid cancel line** - `1e2112c` (test)
3. **Task 2 GREEN: A5 state table, Pay now, credit sentence, cancel line** - `5144749` (feat)

## Verification

- `npx jest src/components/orders.test.tsx --runInBand` -> 53 passed. `ui.test`, `payment.test`, `checkout.test` and `orders.test` together -> 175 passed.
- `npx tsc --noEmit` exit 0; `npm run lint` exit 0.
- Acceptance greps: `InvoiceButton` in the order detail = 2, `shareAsync` in invoice.ts = 1, "not paid in time" copy in the order detail = 1, "The invoice is not ready yet. Please call the shop." in payment.tsx = 1.
- The PaymentChip props `paymentStatus` is no longer passed by the order detail or My orders (both use `paymentState`).

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] `Button` had no icon prop**
- **Found during:** Task 1
- **Issue:** The plan describes "Button (secondary with icon, pending label)" as existing, but `Button` in `ui.tsx` only took a label. `InvoiceButton` needs the download icon.
- **Fix:** Added an optional decorative `icon` prop to `Button` (hidden from TalkBack, replaced by the spinner while pending). Backward compatible; ui, payment, checkout and orders suites still pass.
- **Files modified:** `mobile/src/components/ui.tsx`
- **Commit:** 4db93d2

**2. [Rule 1 - Bug] Test fixture `NEWER` (a Confirmed order) carried `can_pay: true`**
- **Found during:** Task 2 design
- **Issue:** The Phase 3 fixture spread `OLDER`, so a confirmed order claimed it could still be paid, which the server never does; with Pay now it would have added a button to the delivered-order test.
- **Fix:** `can_pay: false` on the confirmed fixture.
- **Files modified:** `mobile/src/components/orders.test.tsx`
- **Commit:** 4db93d2

No architectural changes. No packages installed.

## Known Stubs

None.

## Threat Flags

None. The only new surface is the member's own authenticated `GET /orders/{id}/invoice` (T-04-123 mitigated by the server's 404 on other members' orders; the app requests only the order it shows), a PDF in the app cache (T-04-124 accepted), the 409 mapped to the member's sentence (T-04-125), and every payment state read from server fields (T-04-126).

## Human check still open

On the owner's Android phone in Expo Go: open a paid order, tap "Download invoice", choose a PDF viewer (rupee sign and totals correct); set the largest font and open My orders (two-chip rows must wrap without clipping at 360dp).

## Self-Check: PASSED

- FOUND: mobile/src/lib/invoice.ts
- FOUND commits 4db93d2, 1e2112c, 5144749 (ancestors of HEAD)
