---
phase: 03-member-app-cart-checkout-orders
plan: 15
subsystem: mobile
tags: [expo-router, react-query, orders, cancel, reorder, accessibility, tdd]
status: complete

requires:
  - phase: 03-member-app-cart-checkout-orders
    provides: 03-14 OrderOut types, orderKey/ordersKey, useOrder, StatusChip/PaymentChip, SummaryCard, offline-aware api client; 03-02 orders and reorder endpoints; 03-12 toast, tabs
provides:
  - Orders tab ("My orders") and the order/[id] detail route
  - src/api/orders.ts additions (useOrders, useCancelOrder, useReorder, useReorderNotice, reorderNoticeKey, reorderNoticeText)
  - OrderTimeline (status.tsx) and ConfirmSheet (new component)
  - Cart "Not added" notice with Hide notice
affects: [03-17 phone test and notification taps (route order/[id])]

actuals:
  tokens: 13900
  tasks: 2
  commits: 2
plan_head_before: dde8dfa12a8712df613c349f05fceca3a15fc77b
plan_head_after: 1ce595136a08c0510aa4391862bfd57ba187f757

tech-stack:
  added: []
  patterns:
    - "Focus moves with AccessibilityInfo.sendAccessibilityEvent(ref, 'focus') (takes a host ref), so no findNodeHandle and the jest test can spy on it"
    - "RNTL treats siblings of an accessibilityViewIsModal view as hidden: the scrim is found with includeHiddenElements"
    - "A query with enabled:false plus setQueryData is the in-memory store for the reorder notice (never refetched on reconnect, never written to disk)"
    - "react-query notifies observers on a macrotask: after a mutation or setQueryData, tests use waitFor rather than a bare act"

key-files:
  created:
    - mobile/app/(app)/(tabs)/orders.tsx
    - mobile/app/(app)/order/[id].tsx
    - mobile/src/components/ConfirmSheet.tsx
    - mobile/src/components/orders.test.tsx
  modified:
    - mobile/app/(app)/(tabs)/_layout.tsx
    - mobile/app/(app)/(tabs)/cart.tsx
    - mobile/src/api/orders.ts
    - mobile/src/components/status.tsx
    - mobile/src/components/ui.tsx

key-decisions:
  - "Both reorder sentences go in ONE toast ('Added 2 items to your cart. 1 could not be added.') so the queue shows them together; nothing added gives 'Nothing could be added to your cart. {m} could not be added.'"
  - "Back and 'View my orders' use router.dismissTo('/orders'); Reorder uses router.dismissTo('/cart'). Detail can sit on top of Confirmation or a notification tap, so an explicit target beats router.back()"
  - "The Cancel button follows the server's can_cancel flag only; the app keeps no status rule of its own"
  - "A 404 on the detail is not retried (useOrder retry skips it), so the neutral not-found state shows at once for an unknown id and another member's id"
  - "Orders card stacks (number and date, then total and chip underneath) from font scale 1.15, because 'ORD/26-27/00001' has no line-break point and would otherwise be clipped beside the total and chip"

patterns-established:
  - "Item lines on the detail use a local ItemRow with the KeyValueRow look but the name wraps and the amount never shrinks"

requirements-completed: [ORD-02, ORD-03, ORD-04, APP-01, SEC-03]

duration: 1 session
completed: 2026-12-10
---

# Phase 3 Plan 15: My orders, Order detail, cancel and reorder Summary

**A retailer opens My orders (newest first, 20 per page), taps an order to see its saved lines, totals and a Placed to Delivered timeline, cancels it while it is still placed after a Keep order / Cancel order sheet, or reorders it into the server cart with a Cart notice for anything that could not be copied.**

## Performance

- **Tasks:** 2 (tracer, then one TDD task)
- **Commits:** 2 (`e00b2a2`, `1ce5951`)
- **Mobile tests:** 187 passing (160 before, 27 new in `orders.test.tsx`)

## Accomplishments

- **Tracer (ORD-02, APP-01).** The Orders tab (receipt icon, label "Orders") sits before Account, so the tab order is Home, Browse, Cart, Orders, Account. "My orders" lists order number, "9 Dec 2026 · 2 items", the total over the status chip, pull to refresh, infinite scroll at 20 per page. The detail shows the order number in the header with the status chip, "Status" with the payment chip, `OrderTimeline` (16dp dots, 2px connectors, done steps green `#166534`, future steps `#dfe6f1`, date and time under each reached step), the item lines "Premium Tea 250 g × 24" with line totals, the SummaryCard (₹4,680.00, ₹234.00, ₹4,914.00 in the test), "Deliver to" and "Notes" (only when present). Everything is read from the order response; the tracer test proves the timeline from `placed_at` and `confirmed_at` (9 Dec 2026, 3:00 pm and 4:30 pm India time) and that Packed, Dispatched and Delivered show no date.
- **Cancel (ORD-03, D-09, T-03-78, T-03-80).** "Cancel order" shows only while `can_cancel` is true. It opens `ConfirmSheet` ("Cancel order ORD/26-27/00001?", the shop's-shelf sentence, "Keep order" first and focused, "Cancel order" red). Keep order, a scrim tap and Android back all close it without a request; once the cancel is on its way both buttons are disabled and back and the scrim do nothing. Success toasts "Order cancelled." and the detail shows the cancelled order. A 409 toasts the "already confirmed ... Please call the shop." sentence, closes the sheet and reads the detail again. Offline gives the offline sentence.
- **Reorder (ORD-04, T-03-79).** "Reorder items" POSTs only the order id to `/cart/reorder/{id}`; the returned cart replaces the cart cache and the skipped list is kept in memory under `reorderNoticeKey`. The toast reads "Added 2 items to your cart. 1 could not be added.", then the Cart tab opens and shows the info Callout "Not added: Mango Juice (no longer sold)." (reasons: no longer sold, out of stock, quantity rules changed, not enough stock) with the text button "Hide notice".
- **States (SEC-03, UI-SPEC).** 404 (unknown id or another member's order, same answer) shows "We could not find that order" / "It may have been removed." / "View my orders", and is asked once. Other load failures show ErrorState. Cancelled shows one red row "Cancelled · 9 Dec 2026, 4:30 pm", no timeline, no Cancel. Delivered shows five done steps and only "Reorder items". Address and notes wrap, no `numberOfLines`. Orders list: empty ("No orders yet" with Browse products), 5 skeleton cards, ErrorState "We could not load your orders", rows at 60% opacity during a refresh, a retry row "We could not load more orders." / "Load more orders" when page 2 fails, and no second request when everything is loaded.

## Task Commits

1. **Task 1 (tracer): My orders tab, order detail and the status timeline** - `e00b2a2` (feat)
2. **Task 2: cancel, reorder, ConfirmSheet and every state** - `1ce5951` (feat)

## Verification

From the repo root: `npm --prefix mobile run typecheck`, `lint`, `test` (187 passing), `bundle` (Android export), `check:secrets` ("no secrets found") and `check:approved` ("approved: ok") all exit 0. Acceptance greps: "Keep order" in the detail 1, "/cart/reorder/" in orders.ts 2, "Hide notice" in cart.tsx 1, "We could not find that order" 1, `accessibilityViewIsModal` in ConfirmSheet 1, "/cancel" in orders.ts 2. No package was added, so `npm audit` was not re-run and the accepted `decode-uri-component` exception is unchanged. Nothing was exercised against the live API.

## Deviations from Plan

### 1. [Process] Task boundaries are not file-exact
The tracer commit already contains the Orders list loading, empty, error, 60% opacity and failed-next-page states (they live in the same file as the list), and the Task 1 detail did not yet have actions. Task 2's commit adds the actions, the not-found state, the sheet and tests for every list state.

### 2. [Process] RED step not committed on its own
Task 2's tests were written first and run red (the suite failed to load because `ConfirmSheet` did not exist, so all 27 tests were red), then the implementation was added, and the test file and the source went into one commit. There is no separate `test(...)` commit.

### 3. [Rule 3 - Blocking] `Button` gained a `buttonRef` prop (ui.tsx, not in the plan's file list)
`ConfirmSheet` must move accessibility focus to "Keep order", and `Button` hid its Pressable. The additive optional `buttonRef` is passed straight to the Pressable; nothing else in `ui.tsx` changed.

### 4. [Rule 3 - Blocking] Focus uses `sendAccessibilityEvent`, not `findNodeHandle`
`findNodeHandle` returns null in the test renderer and cannot be spied reliably. `AccessibilityInfo.sendAccessibilityEvent(ref, "focus")` takes the host ref directly and the test asserts it targets the "Keep order" button after a 300 ms delay (so it lands after the slide-in).

### 5. [Process] Items use a local `ItemRow` instead of `KeyValueRow`
`KeyValueRow`'s label does not shrink, so a long product name would push the amount out. `ItemRow` has the same look with a wrapping name and a fixed amount. Delivery address and notes do use `KeyValueRow`.

### 6. [Process] Commit trailer
As in 03-13 and 03-14, commits carry `Co-Authored-By: Claude Sonnet 5.5` (the model actually running, per the harness attribution) plus the `Claude-Session` line, not the Opus line in the orchestrator rules file.

## Auth Gates

None.

## Known Stubs

None. The `/orders` and `/order/{id}` routes that 03-14's Payment, Confirmation and Checkout screens pointed at now exist, so the stub 03-14 listed is resolved. No entry added to `.planning/WINDOWS.md`.

## Threat Flags

None new. T-03-77 (404 shows the neutral not-found state and is not retried), T-03-78 (button only while `can_cancel`, 409 explained and refreshed), T-03-79 (reorder sends only the order id; amounts come from the returned server cart) and T-03-80 (safe option first and focused, back and scrim choose it, locked while pending) are mitigated and covered by tests. T-03-SC: no package added.

## Human check (end of phase, owner phone test)

Open My orders and the order placed earlier; cancel another placed order and check the stock returns in the admin panel; reorder a past order into the Cart. Backstops that no test can prove: at 130% text on a 360dp phone the order number in the list is not clipped (the card stacks from font scale 1.15) and the five tab labels (Home, Browse, Cart, Orders, Account) stay on one line; check also that the order number in the detail header (it is one line with an ellipsis, beside the status chip) is still readable at 130%; and that TalkBack lands on "Keep order" when the sheet opens. `router.dismissTo` for Back, View my orders and the Cart is only tested against a mock router, so tap each once on the phone.

## Self-Check: PASSED

- Files exist: orders.tsx, order/[id].tsx, ConfirmSheet.tsx, orders.test.tsx (created) and the five modified files.
- Commits `e00b2a2` and `1ce5951` are ancestors of HEAD; `git rev-list --count dde8dfa..HEAD` was 2 before this SUMMARY.
