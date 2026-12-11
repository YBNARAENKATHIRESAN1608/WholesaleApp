---
phase: 03-member-app-cart-checkout-orders
plan: 14
subsystem: mobile
tags: [expo-router, react-query, cart, checkout, idempotency, offline, accessibility, tdd]
status: complete

requires:
  - phase: 03-member-app-cart-checkout-orders
    provides: 03-13 cart hooks, Stepper, FloatingCartBar, format and qty helpers; 03-12 api client, toast, tabs; 03-01 cart contract; 03-02 orders contract
provides:
  - Cart tab, Checkout, Payment placeholder and Confirmation screens
  - src/api/orders.ts (OrderOut types, orderKey, ordersKey, usePlaceOrder, useOrder)
  - src/api/cart.ts additions (useRemoveLine, useUndoRemove, debounced useSetQuantity, issueMessage)
  - src/components/cart.tsx additions (SummaryCard, CartLine) and src/components/status.tsx (StatusChip, PaymentChip, ComingSoonChip)
  - src/lib/online.ts (online store, health polling, assertOnline) and src/components/OfflineBanner.tsx (OfflineBanner, OfflineFrame)
affects: [03-15 orders and order detail, 03-16 request account, 03-17 phone test]

actuals:
  tokens: 60000
  tasks: 3
  commits: 3
plan_head_before: 859156ece62081e846057c8bc3ad68dabed4e6a2
plan_head_after: b34679eaf23149114adc0be472a7c48777627b60

tech-stack:
  added: []
  patterns:
    - "Debounce lives in useSetQuantity({debounceMs}): per product, trailing, requests for one product are chained so a slow answer cannot overwrite a newer one; callbacks are run from mutateAsync, not from react-query's per-call options (those are dropped when mutate is called again)"
    - "online.ts never imports api.ts (api.ts imports it): api.ts hands over the API address and the 'offline' ApiError through configureOnline() at load"
    - "Cart screen keeps tapped-but-unanswered quantities as drafts and shows them at once; the server's cart response replaces them"

key-files:
  created:
    - mobile/app/(app)/(tabs)/cart.tsx
    - mobile/app/(app)/checkout.tsx
    - mobile/app/(app)/payment/[orderId].tsx
    - mobile/app/(app)/confirmation/[orderId].tsx
    - mobile/src/api/orders.ts
    - mobile/src/components/status.tsx
    - mobile/src/components/OfflineBanner.tsx
    - mobile/src/lib/online.ts
    - mobile/src/components/checkout.test.tsx
  modified:
    - mobile/app/(app)/(tabs)/_layout.tsx
    - mobile/app/(app)/_layout.tsx
    - mobile/src/api/cart.ts
    - mobile/src/components/cart.tsx
    - mobile/src/lib/api.ts

key-decisions:
  - "useSetQuantity keeps its immediate behaviour by default (ADD and Product detail rely on it); the Cart screen opts into the 400 ms trailing debounce with useSetQuantity({debounceMs: QUANTITY_DEBOUNCE_MS})"
  - "Back from Checkout after cart_invalid uses router.dismissTo({pathname: '/cart', params: {notice: 'cart_changed'}}) so the stack returns to the Cart tab; the Cart shows the notice while the cart still has line issues"
  - "Payment, Confirmation and Android back use router.replace to '/orders', '/confirmation/{id}', '/order/{id}' and '/' as the plan says; '/orders' and '/order/{id}' are created by 03-15"
  - "OfflineFrame wraps the member Stack: the banner sits under the status bar and the screens below see a top inset of 0 while it shows, so no screen pads twice"
  - "Cart 'Continue to checkout' is also disabled while a debounced quantity is still waiting, so checkout never reads a stale cart"

patterns-established:
  - "React Native's Jest setup makes AppState.addEventListener a jest.fn; use mockImplementationOnce, never spyOn + mockRestore (restore wipes its implementation for later tests)"
  - "RNTL getByRole(name) does not find a button behind an accessibilityViewIsModal overlay even with includeHiddenElements; use getByLabelText with includeHiddenElements"

requirements-completed: [CART-02, CART-03, CART-04, ORD-01, APP-01, APP-03, SEC-04]

duration: 1 session
completed: 2026-12-10
---

# Phase 3 Plan 14: Cart, Checkout, Payment placeholder, Confirmation and offline Summary

**A retailer reviews the server cart (₹4,680.00 + ₹234.00 GST = ₹4,914.00), edits it with debounced steppers and undoable removal, confirms the address, places the order with one reusable Idempotency-Key, sees the payment placeholder and the confirmation, and the app shows a banner and refuses changes while offline.**

## Performance

- **Tasks:** 3 (tracer, then two TDD-style tasks)
- **Commits:** 3 (`84cec4b`, `9d484c9`, `b34679e`)
- **Mobile tests:** 160 passing (120 before, 40 new in `checkout.test.tsx`)

## Accomplishments

- **Tracer (CART-02..04, ORD-01, SEC-04).** Cart shows the server's lines and the reference totals; Checkout pre-fills the address from the account and POSTs only `delivery_address` and `notes` with an `Idempotency-Key` of 36 characters; Payment shows "Order ORD/26-27/00001", "₹4,914.00", "Payment pending" and the placeholder sentence; "See order confirmation" opens "Order placed". A test proves the body has exactly those two keys.
- **Cart editing (CART-02, D-05, Pitfall 10).** Three fast plus taps give one PUT with the final quantity about 400 ms later (tested with fake timers at 399 and 401 ms); the new quantity and a display-only line total show at once and the server's figures replace them. Minus at the MOQ toasts "The minimum order is 12. Use Remove to take it out of your cart." Remove is instant with "Removed {name}." and "Undo removal" (PUT with the old quantity kept in memory). There is no clear-cart button. Off-step lines snap to the next valid quantity.
- **Line problems and states (CART-03, APP-03).** All five issue codes show their UI-SPEC sentence with an alert icon and a red border; "Continue to checkout" is disabled with "Fix the items marked in red to continue." Empty, loading (3 skeleton lines plus a totals block), error ("We could not load your cart"), "1 item" / "2 items", and the green Cart tab badge (distinct lines, "99+", label "Cart, 2 items").
- **Checkout safety (D-08, T-03-72, T-03-73).** One key per visit (a `useState` initialiser), reused for retries. `cart_invalid` goes back to the Cart with the red-lines notice, `cart_empty` shows "Your cart is empty." with Browse products, `busy_try_again` and a network error show their sentences with "Try placing order again" (same key proved by test), and the network case adds "View my orders". While placing: "Placing order…", a modal blocking overlay and Android back returns true. Address 500 max with a counter from 400, notes 500 max, blank address "Enter a delivery address.".
- **Payment and Confirmation (D-08, A11, A12).** No back button on Payment; Android back on both replaces the route with `/orders`; swipe-back is off for both routes.
- **Offline (UI-12, T-03-75, T-03-76).** A network failure or the 10 s timeout marks the app offline; a warning `OfflineBanner` shows under the status bar on every member screen while data stays on screen; writes throw `ApiError(0, "offline")` before any request (no queue); `GET /health` runs every 10 s with a 5 s timeout and once on returning to the foreground; the first 200 clears the banner and refetches active queries. 429 and 5xx keep their messages and do not mark offline. Cart and Checkout buttons show the two offline disabled states.

## Task Commits

1. **Task 1 (tracer): cart, checkout, payment placeholder, confirmation** - `84cec4b` (feat)
2. **Task 2: cart editing, line problems, states, place-order errors (tests)** - `9d484c9` (test)
3. **Task 3: offline banner, health polling, refetch on reconnect** - `b34679e` (feat)

## Verification

From the repo root: `npm --prefix mobile run typecheck`, `lint`, `test` (160 passing), `bundle` (Android export), `check:secrets` ("no secrets found") and `check:approved` ("approved: ok") all exit 0. No package was added, so `npm audit` was not re-run and the accepted `decode-uri-component` exception is unchanged. Nothing was exercised against the live API.

## Deviations from Plan

### 1. [Process] Task boundaries are not file-exact
Task 1's commit already contains the debounce in `useSetQuantity`, the offline-aware `api.ts` and `online.ts` (screens import `useOnline`, so the tracer could not typecheck without them), the line-issue UI and the place-order error handling. Task 2 therefore added only tests (no source change was needed, all behaviours passed on first or second run), and Task 3 added `OfflineBanner.tsx`, the layout wiring and the offline tests. Task 2 and Task 3 had no recorded red step.

### 2. [Rule 3 - Blocking] online.ts and api.ts have a one-way dependency
The plan has `api.ts` import `online.ts` and `online.ts` need `apiBaseUrl` and `ApiError`. A static cycle would break jest's module mocking of `../lib/api`. `api.ts` calls `configureOnline({baseUrl, offlineError})` at load instead; `online.ts` imports nothing from `api.ts`.

### 3. [Rule 3 - Blocking] `useSetQuantity` debounce is opt-in
The plan says `useSetQuantity` "gains" the debounce. ADD and Product detail (03-13) expect an immediate PUT and their tests pin that, so the debounce is the `debounceMs` option (default 0) and only the Cart screen passes it. The hook also gained `cancel(productId)` and `flush()`, and flushes on unmount so a tap is never lost.

### 4. [Rule 2 - Missing critical] Cart "Continue to checkout" waits for pending taps
It is disabled while any quantity change is still waiting to be sent, so Checkout never reads a stale cart.

### 5. [Process] No separate test file for api.ts and online.ts
The 14-file budget has no slot for one, so the api-level tests (timeout, blocked writes, 429/5xx, health polling) live in `checkout.test.tsx` and call the real `api.ts` through `jest.requireActual`.

### 6. [Process] Commit trailer
As in 03-13, commits carry `Co-Authored-By: Claude Sonnet 5.5` (the model actually running, per the harness attribution) plus the `Claude-Session` line, not the Opus line in the orchestrator rules file.

## Auth Gates

None.

## Known Stubs

- `View my orders`, Android back on Payment/Confirmation, and `View order` go to `/orders` and `/order/{id}`, which 03-15 adds. Until then the router shows its not-found screen. Intentional.
- The broken-windows ledger (`.planning/WINDOWS.md`) was not appended: no new stub in this plan beyond the routes above.

## Threat Flags

None new. T-03-72 (body keys asserted by test), T-03-73 (one key per visit, same key on retry, network copy points to My orders), T-03-74 (400 ms debounce, friendly 429 message tested), T-03-75 (memory-only cache, unchanged), T-03-76 (writes refused offline, no queue) are mitigated. The health call is unauthenticated against the public `/health` only.

## Human check (end of phase, owner phone test)

Add 24 Premium Tea and 24 Basmati Rice, confirm the cart shows ₹4,680.00 + ₹234.00 GST = ₹4,914.00, place the order and see the payment placeholder and confirmation. Turn Wi-Fi off and see the banner (the top of every screen), turn it on and see it clear within about 10 seconds. Check Checkout with the keyboard open on a small phone (the focused field scrolls into view, backstop) and the three money screens with TalkBack at 130% text (backstop). Also check that the banner does not leave a double gap under the status bar on a real device (the inset override in `OfflineFrame` is only exercised by hand).

## Self-Check: PASSED

- Files exist: all nine created files and five modified files.
- Commits `84cec4b`, `9d484c9`, `b34679e` are ancestors of HEAD; `git rev-list --count 859156e..HEAD` was 3 before this SUMMARY.
- Acceptance greps: `Idempotency-Key` in orders.ts 2, `randomUUID` in checkout.tsx 2, placeholder sentence in payment 1, "Fix the items marked in red to continue." 1, "Undo removal" 3, "We could not confirm your order" 1, banner sentence 1, `assertOnline` in api.ts 2, `10_000` in online.ts 1.
