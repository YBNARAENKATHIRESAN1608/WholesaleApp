---
phase: 04-payments-gst-invoices-promotions-dashboard
plan: 17
subsystem: payments
tags: [expo, expo-web-browser, razorpay, deep-link, react-native, polling, tanstack-query]
requires:
  - phase: 04-payments-gst-invoices-promotions-dashboard
    provides: "04-02 payment-session table and approvals, 04-03 POST /orders/{id}/payment-session and order payment fields, 04-04 checkout page and accepted return URLs"
provides:
  - "Payment screen state machine that pays through the in-app Razorpay checkout page and confirms only from the server's order"
  - "lib/payment.ts (returnUrl, openCheckout, parseResult), usePaymentSession, PAYMENT_POLL_MS / PAYMENT_POLL_MAX"
  - "Deep-link route (app)/payment-result with an order id and result allow-list"
  - "PaymentResultView and the five-look PaymentChip; formatDeadline"
  - "expo-web-browser 57.0.3, expo-file-system 57.0.7, expo-sharing 57.0.27 installed and approved-listed (file-system and sharing are used by the later invoice plan)"
affects: [04-18, 04-19, member-app orders list and order detail (payment chips), confirmation screen]

actuals:
  tokens: 12900
  tasks: 2
  commits: 2
plan_head_before: a95bbd7daac532d3cd9aa5e8382499e1b79d94dc
plan_head_after: 2fece43a7723c2a5702780b5350fe14623081d6a

tech-stack:
  added: [expo-web-browser@57.0.3, expo-file-system@57.0.7, expo-sharing@57.0.27]
  patterns:
    - "Deep link is a hint only: the screen moves to Confirmation only when the server's order says paid and is not cancelled"
    - "Phase mirrored in a ref so timers, the back button and the deep-link effect read the latest value"
    - "Polling as an effect keyed on phase, round, mode and online; read counter in a ref so offline pause and reconnect continue the same round"

key-files:
  created:
    - mobile/src/lib/payment.ts
    - mobile/src/components/payment.tsx
    - mobile/src/components/payment.test.tsx
    - mobile/app/(app)/payment-result.tsx
  modified:
    - mobile/app/(app)/payment/[orderId].tsx
    - mobile/src/api/orders.ts
    - mobile/src/lib/format.ts
    - mobile/src/components/status.tsx
    - mobile/src/components/checkout.test.tsx
    - mobile/src/components/orders.test.tsx
    - mobile/package.json
    - mobile/package-lock.json
    - mobile/scripts/check-approved.mjs

key-decisions:
  - "Payment screen reads the order itself rather than adding a refetchInterval to useOrder: a counted read loop (3 s x 10) with an uncounted first read and uncounted foreground reads, so 'Check payment again' is a clean new round"
  - "A browser closed by the system (cancel/dismiss) or with result=dismissed is ONE read then Ready plus the toast; success, failed, or a success return with an unreadable result is a 30 s polling round"
  - "A cancelled order wins over payment_state paid (a late payment shows 'This order was cancelled'); an online order that is not payable but not yet cancelled (deadline passed, sweep pending) also shows the ended view"
  - "A deep link arriving within 5 s of our own browser session ending is the same return and is ignored, so the toast or checking round never doubles"
  - "usePaymentSession().mutateAsync(orderId) builds return_url from Linking.createURL('payment-result') inside the hook"

patterns-established:
  - "Server-truth payment confirmation: deep-link result only chooses the first message"
  - "PaymentResultView: one layout for every Payment state (icon circle or spinner, summary slot, heading, body, callout, primary, secondary)"

requirements-completed: [PAY-01, PAY-03]

coverage:
  - id: D1
    description: "Packages expo-web-browser, expo-file-system, expo-sharing installed at exact pins with --ignore-scripts, listed in check-approved, audit clean beyond the recorded chain"
    requirement: PAY-01
    verification:
      - kind: other
        ref: "npm --prefix mobile run check:approved -> approved: ok; npm audit gate -> unexpected high/critical: []; expo install --check -> Dependencies are up to date"
        status: pass
    human_judgment: false
  - id: D2
    description: "Tap Pay -> payment session -> in-app browser at API base URL + path (no token in the address) -> Checking your payment -> Confirmation only when the server says paid"
    requirement: PAY-01
    verification:
      - kind: unit
        ref: "mobile/src/components/payment.test.tsx#tracer: Pay, the in-app browser, checking, Confirmation"
        status: pass
    human_judgment: false
  - id: D3
    description: "Every Payment screen state with its exact copy: Ready, Opening (slow note), Not set up, Dismissed, Not confirmed after 30 s, Failed, Order ended, Could not open, Offline pause and resume"
    requirement: PAY-03
    verification:
      - kind: unit
        ref: "mobile/src/components/payment.test.tsx (Ready, Opening, Not set up, Dismissed, Not confirmed yet, Failed, Order ended, Could not open, Offline)"
        status: pass
    human_judgment: false
  - id: D4
    description: "Android back ignored while opening or checking, polite live region, foreground re-read, paid/credit/unknown orders on open, deep-link route allow-list, crafted link cannot reach Confirmation"
    requirement: PAY-01
    verification:
      - kind: unit
        ref: "mobile/src/components/payment.test.tsx (Android back and the foreground, Orders that are not for this screen, The deep link, The checking region)"
        status: pass
    human_judgment: false
  - id: D5
    description: "Five-look PaymentChip with icon plus word, formatDeadline and parseResult"
    requirement: PAY-03
    verification:
      - kind: unit
        ref: "mobile/src/components/payment.test.tsx (PaymentChip, formatDeadline, parseResult)"
        status: pass
    human_judgment: false
  - id: D6
    description: "Real Razorpay test checkout in Expo Go on a phone: card payment lands on Confirmation, closing shows the not-completed toast, UPI apps open from the in-app browser and return, Display total stays on one line at the largest font"
    requirement: PAY-01
    verification: []
    human_judgment: true
    rationale: "Real Razorpay test keys, Android Custom Tabs, UPI app hand-off and font scaling cannot be exercised in Jest (04-UI-SPEC backstops)"

duration: 55min
completed: 2026-12-11
status: complete
---

# Phase 4 Plan 17: Member app Payment screen, in-app browser and deep link Summary

**Members pay an online order from the Payment screen through Razorpay's checkout page in an in-app browser (expo-web-browser openAuthSessionAsync); the app confirms only by re-reading the order from the server, with exact copy for every state and a validated `wholesale://payment-result` deep link.**

## Performance

- **Duration:** about 55 min
- **Tasks:** 2 of 2 (Task 1 tracer, Task 2 states)
- **Files changed:** 13 (4 created, 9 modified)

## Accomplishments

- Installed `expo-web-browser@57.0.3`, `expo-file-system@57.0.7`, `expo-sharing@57.0.27` with `--save-exact --ignore-scripts`. Only three packages were added to the tree (expo-file-system moved from `expo/node_modules` to the top level at the same version); `expo-sharing`'s three dependencies (`@expo/config-plugins`, `@expo/config-types`, `@expo/plist`) were already in the lockfile. `check:approved` prints `approved: ok`, the audit gate shows no high or critical finding outside `decode-uri-component` / `query-string` / `expo-router`, and `expo install --check` reports "Dependencies are up to date". No WebView and no Razorpay native module (D-01).
- `lib/payment.ts`: `returnUrl()` (`Linking.createURL("payment-result")`), `openCheckout(path)` opens `apiBaseUrl() + path` with `openAuthSessionAsync` and returns the browser outcome plus the parsed `result` word, `parseResult(url)` (allow-list of three words), `isPaymentResult`.
- `api/orders.ts`: Phase 4 fields on `OrderOut` and `OrderSummary`, `usePaymentSession()`, `PAYMENT_POLL_MS = 3000`, `PAYMENT_POLL_MAX = 10`.
- Payment screen (`payment/[orderId].tsx`) state machine: Ready, Opening (slow note after 10 s), Checking (immediate read, then 3 s x 10, polite live region, back ignored, one extra read when the app returns to the foreground, paused while offline), Not confirmed ("Check payment again" runs a fresh 30 s round), Failed, Order ended (Reorder items), Not set up (503, Pay disabled but labelled), Could not open (5xx or network), Offline toast. Paid replaces to Confirmation; credit, unknown or other member's order shows "We could not find that order".
- Deep-link route `(app)/payment-result.tsx`: validates the order id with `isOrderId` and `result` against the three words, then `router.dismissTo("/payment/{id}?result=...")`; anything else goes to `/orders`.
- `PaymentResultView` (shared layout), five-look `PaymentChip` (`paymentState` preferred, `paymentStatus` kept for Phase 3 callers, `none` renders nothing), `formatDeadline` ("4:40 pm" or "10 Dec, 4:40 pm", India time).

## Task Commits

1. **Task 1 (tracer): packages, lib/payment, Payment screen state machine, deep-link route, chips, tracer test** - `8ccf005` (feat)
2. **Task 2: every state, back, offline, foreground and deep-link tests** - `2fece43` (test)

## Verification

- `npx jest src/components/payment.test.tsx src/components/checkout.test.tsx` -> 87 passed
- Full mobile suite run in band: 11 suites, 317 tests passed. A parallel full run on this PC timed out in five suites (checkout, catalogue, payment, orders, requests); each passed when re-run, so these were load timeouts, not failures.
- `npx tsc --noEmit` exit 0, `npm run lint` exit 0, `npm run check:approved` -> `approved: ok`, npm audit gate -> `unexpected high/critical: []`.
- Acceptance greps: expo-web-browser / expo-sharing / expo-file-system pins in package.json = 1 each, `expo-web-browser@57.0.3` in check-approved = 1, `openAuthSessionAsync` in payment.ts = 1, "Online payment will be enabled soon" in the Payment screen = 0, "We have not heard from the bank yet" in the screen = 1, `payments_not_configured` in payment.test.tsx = 2, `dismissTo` in payment-result.tsx = 2.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] Existing orders test fixture lacked the new required order fields**
- **Found during:** Task 1 (typecheck)
- **Issue:** Adding the Phase 4 fields to `OrderOut` made `orders.test.tsx` fail `tsc` (missing `payment_state`, `payment_due_at`, `can_pay`, ...).
- **Fix:** Added the fields to its `OLDER` fixture and the new summary fields to `summaryOf`. No assertion changed.
- **Files modified:** mobile/src/components/orders.test.tsx
- **Commit:** 8ccf005

**2. [Rule 1 - Design] `usePaymentSession` takes only the order id**
- The plan's interface says `mutateAsync(orderId)`; the hook builds `return_url` from `returnUrl()` itself, so `api/orders.ts` imports `lib/payment.ts` (no cycle: payment.ts imports only `api.ts`).

**Total deviations:** 1 auto-fixed blocking issue (test fixture). **Impact:** none on behaviour.

### Notes on the plan's wording

- The plan's `<files>` for Task 2 listed implementation files as well as the test file. The whole state machine lives in one screen component, so it was written in one pass with Task 1; Task 2's commit is therefore the full behaviour test file (the Task 1 commit carried the tracer test only). No code changed between the two commits.

## Authentication Gates

None.

## Known Stubs

None. `payment_due_at: null` simply omits the deadline sentence; no placeholder data flows to the UI.

## Threat Flags

None new. Mitigations delivered: T-04-114 (result hint only, test "a crafted result=success link does not move to Confirmation"), T-04-115 (opened URL asserted to be API base + `/pay/tok123` with no token or query), T-04-116 (`isOrderId` plus three-word allow-list in the route, tests), T-04-117 and T-04-118 (do-not-pay-twice copy, 3 s x 10 polling then manual check, paused offline), T-04-SC (exact pins, `--ignore-scripts`, audit gate).

## Needs a human (backstops, not run here)

Real Razorpay test keys, Expo Go on an Android phone on the same Wi-Fi: pay with test card 4100 2800 0000 1007 and land on Confirmation "Paid"; close the checkout without paying and see "Payment was not completed. Your order is still waiting."; on a third order pick UPI and check a UPI app opens and returns to the checkout page; set the phone font to the largest size and check the Payment total stays on one line (the total uses `numberOfLines={1}` with `adjustsFontSizeToFit`).

## Open points for later plans

- Confirmation, Order detail and Orders list still pass the Phase 3 `paymentStatus` prop to `PaymentChip`; the A3 to A5 plans switch them to `paymentState` for the credit and refunded looks.
- The Payment screen sends "Reorder items" to `/cart` with `router.replace`; the Cart reads the reorder notice from the query cache as before.

## Self-Check: PASSED

- Created files exist: mobile/src/lib/payment.ts, mobile/src/components/payment.tsx, mobile/src/components/payment.test.tsx, mobile/app/(app)/payment-result.tsx
- Commits exist on the branch: 8ccf005, 2fece43
