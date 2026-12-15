---
phase: 04-payments-gst-invoices-promotions-dashboard
plan: 18
subsystem: payments
tags: [expo, react-native, checkout, credit, tanstack-query, confirmation]
requires:
  - phase: 04-payments-gst-invoices-promotions-dashboard
    provides: "04-04 and 04-07 POST /orders payment_method with 403 credit_not_allowed and GET /me credit_allowed; 04-17 PaymentChip paymentState, Payment screen, useOrder"
provides:
  - "Checkout Payment card: Pay online always, Pay later on credit only when GET /me says credit_allowed, read-only single row otherwise"
  - "useMe() (credit_allowed, fresh on each Checkout visit) and PlaceOrderInput.paymentMethod sent as payment_method"
  - "PaymentOptionRow component"
  - "Confirmation variants: Paid, Credit . unpaid, and redirect of an unpaid online order to the Payment screen"
affects: [04-19, member-app orders list and order detail (still pass paymentStatus to PaymentChip)]

actuals:
  tokens: 14500
  tasks: 2
  commits: 2
plan_head_before: 08d4b26d14ee50f68fde0c3e206a14996ac5c7da
plan_head_after: ed0bd348bf5c4d09bf1a52d0854370a2effd1e2d

tech-stack:
  added: []
  patterns:
    - "Effective payment method = credit only while the server says credit is allowed AND the member chose it, so a credit switch-off seen on refetch falls back to online with no extra code"
    - "Redirect from Confirmation is decided from the server's order (payment_method online and payment_state not paid/refunded and not cancelled), never from route params"

key-files:
  created:
    - mobile/src/api/me.ts
  modified:
    - mobile/src/api/orders.ts
    - mobile/src/components/payment.tsx
    - mobile/src/components/status.tsx
    - mobile/app/(app)/checkout.tsx
    - mobile/app/(app)/confirmation/[orderId].tsx
    - mobile/src/components/checkout.test.tsx

key-decisions:
  - "After placing, the next screen is chosen from the server's order.payment_method (credit -> /confirmation/{id}, otherwise /payment/{id}), not from the local choice, so an idempotent replay always goes where the real order belongs"
  - "On 403 credit_not_allowed the choice resets to online and /me is refetched; the retry reuses the same Idempotency-Key with payment_method online (Phase 3 key rule kept, T-04-121)"
  - "useMe is a new query next to the existing AuthProvider me, because the auth copy is read once at sign-in and would show stale credit permission (T-04-122)"

patterns-established:
  - "PaymentOptionRow: radio role with checked state, or a read-only variant with no radio role"

requirements-completed: [PAY-04, PAY-01]

coverage:
  - id: D1
    description: "A credit retailer chooses Pay later on credit, the button reads Place order on credit, POST sends payment_method credit with the Idempotency-Key, and Confirmation shows Credit . unpaid with the credit sentence"
    requirement: PAY-04
    verification:
      - kind: unit
        ref: "mobile/src/components/checkout.test.tsx#a retailer with credit chooses 'Pay later on credit', places the order and lands on Confirmation with 'Credit . unpaid'"
        status: pass
    human_judgment: false
  - id: D2
    description: "Members without credit see one selected read-only Pay online row (no radio), Place order, online body, then the Payment screen"
    requirement: PAY-04
    verification:
      - kind: unit
        ref: "mobile/src/components/checkout.test.tsx (Payment options: without credit)"
        status: pass
    human_judgment: false
  - id: D3
    description: "Default selection, checked state, note under the card by selection, selection kept while editing address and notes, credit switched off meanwhile"
    requirement: PAY-04
    verification:
      - kind: unit
        ref: "mobile/src/components/checkout.test.tsx (Payment options)"
        status: pass
    human_judgment: false
  - id: D4
    description: "403 credit_not_allowed shows the refusal Callout, resets to Pay online, and the retry keeps the key and sends online"
    requirement: PAY-04
    verification:
      - kind: unit
        ref: "mobile/src/components/checkout.test.tsx#403 credit_not_allowed shows the refusal, resets to Pay online and the retry keeps the key and asks for online"
        status: pass
    human_judgment: false
  - id: D5
    description: "Confirmation: paid online (Paid chip, payment received sentence), credit, and an unpaid or failed online order redirecting to /payment/{id}"
    requirement: PAY-01
    verification:
      - kind: unit
        ref: "mobile/src/components/checkout.test.tsx (Confirmation variants, tracer Confirmation test)"
        status: pass
    human_judgment: false
  - id: D6
    description: "Look of the Payment card on a real phone: row height, selected tint, largest font scale"
    requirement: PAY-04
    verification: []
    human_judgment: true
    rationale: "Visual spacing and font scaling cannot be judged in Jest"

duration: 25min
completed: 2026-12-11
status: complete
---

# Phase 4 Plan 18: Member app checkout options (online / credit) and Confirmation variants Summary

**Checkout now offers "Pay later on credit" only to members the server marks credit_allowed (everyone else sees one read-only "Pay online" row), sends `payment_method` with the same Idempotency-Key, and Confirmation shows the Paid or "Credit . unpaid" variant, sending unpaid online orders on to the Payment screen.**

## Performance

- **Duration:** about 25 min
- **Tasks:** 2 of 2 (Task 1 tracer, Task 2 behaviour tests)
- **Files changed:** 7 (1 created, 6 modified)

## Accomplishments

- `api/me.ts`: `MeOut`, `meKey`, `useMe()` with `staleTime: 0` so each Checkout visit asks again. A missing `credit_allowed` counts as false.
- `usePlaceOrder` takes `paymentMethod` and posts `{delivery_address, notes, payment_method}`.
- `PaymentOptionRow` (72+ high, radius 16, 1.5 border, selected `#c2410c` on `#fff0e6`, `radio` role with `checked`; read-only variant has no radio role). The selected dot icon backs up the colour.
- Checkout: Payment card with a `radiogroup` of two rows when credit is allowed, one read-only row otherwise; note under the card by selection; footer "Place order" or "Place order on credit"; credit goes to `/confirmation/{id}`, online to `/payment/{id}`; `credit_not_allowed` Callout and reset to online. The Phase 3 "Coming soon" chip component is gone from `status.tsx` and Checkout.
- Confirmation: `PaymentChip` now gets `paymentState` (credit and refunded looks), paid sentence "Payment received. The shop has your order. Your invoice is in My orders.", credit sentence "The shop has your order. You will pay the shop later, as agreed."; an online order that is unpaid and not cancelled replaces to `/payment/{id}` (skeleton shown meanwhile).

## Task Commits

1. **Task 1 (tracer): useMe, paymentMethod, PaymentOptionRow, Checkout options, Confirmation variants, credit tracer test** - `71d9c7a` (feat)
2. **Task 2: no-credit, selection, refusal, retry and Confirmation behaviour tests** - `ed0bd34` (test)

## Verification

- `npx jest src/components/checkout.test.tsx src/components/payment.test.tsx src/components/orders.test.tsx --runInBand` -> 3 suites, 129 tests passed (checkout 51).
- `npx tsc --noEmit` exit 0; `npm run lint` exit 0.
- Acceptance greps: "Place order on credit" in checkout.tsx = 1, ComingSoonChip in checkout.tsx and status.tsx = 0, `credit_allowed` in me.ts = 2, `credit_not_allowed` in checkout.tsx = 2, "Payment received. The shop has your order." in the Confirmation screen = 1.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] Phase 3 tests assumed the old Confirmation and body**
- **Found during:** Task 1
- **Issue:** The existing tests used a pending online order for Confirmation (now correctly redirected to Payment), expected "Coming soon", and expected the POST body without `payment_method`.
- **Fix:** The fake server serves a paid order for Confirmation tests, serves a credit order when the body asks for credit, answers `/me`; assertions updated to the new copy and body. No Phase 3 behaviour assertion was weakened (address, notes, cart_invalid, busy, network, offline and back tests unchanged).
- **Files modified:** mobile/src/components/checkout.test.tsx
- **Commit:** 71d9c7a

**Total deviations:** 1 auto-fixed (test fixtures). **Impact:** none on behaviour.

### Notes on the plan's wording

- Task 2's implementation (selection rules, refusal handling, Confirmation variants) was written together with Task 1 because it lives in the same two screen files; Task 2's commit is the behaviour test set. No code changed between the commits.
- The plan lists `status.tsx` removal under Task 1 only; it was done there. `payment.tsx` needed no Task 2 change.

## Authentication Gates

None.

## Known Stubs

None.

## Threat Flags

None new. Mitigations delivered: T-04-120 (the app only hides the row and handles the 403; the server decides), T-04-121 (retry after refusal reuses the same Idempotency-Key, tested), T-04-122 (`useMe` with `staleTime: 0`, and a later "credit off" answer drops the row and falls back to online, tested), T-04-SC (no packages installed).

## Needs a human (backstop, not run here)

On a phone with a credit-enabled test member: Checkout shows both rows, the selected row has the orange border and tint, "Place order on credit" lands on Confirmation with "Credit . unpaid"; with a non-credit member only one "Pay online" row shows; at the largest font size the rows grow and nothing is cut off.

## Open points for later plans

- Order detail and Orders list still pass the Phase 3 `paymentStatus` prop to `PaymentChip`; the A4 and A5 plans should switch them to `paymentState`.
- The Idempotency-Key is reused across a payment-method change after a 403 (as the plan says). If the server ever binds the key to the request body, the retry after a refusal would need a fresh key; plan 04-07's tests did not show that rule.
- Test output shows act() warnings from query updates in Checkout and Payment tests; they are warnings only and all assertions pass.

## Self-Check: PASSED

- Created file exists: mobile/src/api/me.ts
- Commits exist on the branch: 71d9c7a, ed0bd34
