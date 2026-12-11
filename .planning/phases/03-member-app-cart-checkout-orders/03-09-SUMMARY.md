---
phase: 03-member-app-cart-checkout-orders
plan: 09
subsystem: admin
tags: [react, tanstack-query, react-router, vitest, orders, counters]

requires:
  - phase: 03-member-app-cart-checkout-orders
    provides: admin orders API (list, detail, status, export.csv, counters) from 03-03; endSession cache clearing from 03-08
provides:
  - Admin Orders list at /orders with address-bar filters (status, member, search, two India dates), sort, 25 per page and a filtered CSV export
  - Order detail at /orders/:orderId with Items, Delivery, Status (timeline and server-driven buttons), Retailer and Payment cards
  - lib/counters.ts (COUNTERS_REFETCH_MS, countersKey, countersQueryOptions, useCounters, formatCount) and the Orders sidebar badge with a live announcement
  - OrderStatusBadge, OrderTimeline, ORDER_STATUS_LABEL, receipt, inbox, clock and truck icons for 03-10
affects: [03-10 requests screens (uses the NAV_ITEMS badge key, counters hook and icons), 03-13 and later verification]

actuals:
  tokens: 22000
  tasks: 3
  commits: 5
plan_head_before: f87eb5f97a9f58077d388f975d6c9043e75a4b34
plan_head_after: 30eb5dbeb5e98e70f034b4f44395b5e87bdfe85e

tech-stack:
  added: []
  patterns:
    - "Order status buttons are built only from allowed_next; the panel keeps no transition table"
    - "Counters: one shared query (30 s, not in the background); the live region compares the new count with the last one held in state, set during render"
    - "Detail cards reorder with display: contents plus CSS order, so phones read Status, Items, Delivery, Retailer, Payment"

key-files:
  created:
    - admin/src/pages/orders/api.ts
    - admin/src/pages/orders/OrderStatus.tsx
    - admin/src/pages/orders/OrdersListPage.tsx
    - admin/src/pages/orders/OrdersListPage.test.tsx
    - admin/src/pages/orders/OrderDetailPage.tsx
    - admin/src/pages/orders/OrderDetailPage.test.tsx
    - admin/src/lib/counters.ts
    - admin/src/test/orderFixtures.ts
  modified:
    - admin/src/router.tsx
    - admin/src/components/AppShell.tsx
    - admin/src/components/AppShell.test.tsx
    - admin/src/components/Icon.tsx
    - admin/src/theme.css
    - admin/src/auth/AuthProvider.tsx
    - admin/src/auth/LoginPage.test.tsx

key-decisions:
  - "A 409 invalid_transition closes the dialog and shows the red Callout with Reload order in the Status card; the buttons stay disabled until the reload succeeds"
  - "The Status column hides below 768px because the Order cell then shows the same badge under the order number (UI-SPEC B1: badge under the number on phone)"
  - "The export filename uses the same exportStamp as the product export (orders-YYYYMMDD-HHMM.csv, per the plan), not the shorter name in UI-SPEC B1"
  - "A member in the address bar is kept only when it looks like an id; status and sort fall back to the defaults when unknown"

patterns-established:
  - "A filtered export reuses the list's filters but not its page and page_size"

requirements-completed: [ORD-05, ORD-06, NTF-02]

coverage:
  - id: D1
    description: "Orders list: columns, sticky Order, hidden low-priority columns, 25 per page, sort, URL filters (status, member, q, from, to), unknown values fall back, member select from /admin/members"
    requirement: "ORD-05"
    verification:
      - kind: unit
        ref: "admin/src/pages/orders/OrdersListPage.test.tsx"
        status: pass
    human_judgment: false
  - id: D2
    description: "Reversed dates show the inline message and send no request; empty, filtered-empty, loading and error states; one-order pagination wording"
    requirement: "ORD-05"
    verification:
      - kind: unit
        ref: "admin/src/pages/orders/OrdersListPage.test.tsx"
        status: pass
    human_judgment: false
  - id: D3
    description: "Export orders CSV with the current filters, Preparing state, toast, helper line only with a filter"
    requirement: "ORD-05"
    verification:
      - kind: unit
        ref: "admin/src/pages/orders/OrdersListPage.test.tsx (Orders CSV export)"
        status: pass
    human_judgment: false
  - id: D4
    description: "Order detail cards and status moves: buttons only from allowed_next, dialog copy, success toast, 409 Callout with Reload order, 502 and network failure keep the dialog open, finished and 404 states"
    requirement: "ORD-06"
    verification:
      - kind: unit
        ref: "admin/src/pages/orders/OrderDetailPage.test.tsx"
        status: pass
    human_judgment: false
  - id: D5
    description: "Sidebar counter: accessible name carries the count, 0 hidden, 99+, failed read hides it silently, 30 s polling options, live announcement only on a rise, counters refetched after a status change"
    requirement: "NTF-02"
    verification:
      - kind: unit
        ref: "admin/src/components/AppShell.test.tsx (new-orders counter), OrderDetailPage.test.tsx (counters refetch)"
        status: pass
    human_judgment: false
  - id: D6
    description: "A 500-character note wraps inside the Delivery card and long names truncate with a title in the table"
    requirement: "ORD-05"
    verification:
      - kind: unit
        ref: "OrderDetailPage.test.tsx (class check) and OrdersListPage.test.tsx (title check)"
        status: pass
    human_judgment: true
    human_note: "The real wrapping needs one look in a browser (plan human-check at end of phase)"

duration: 55min
completed: 2026-12-10
status: complete
---

# Phase 3 Plan 09: Admin Orders screens and counter badge Summary

**The owner can open Orders from the sidebar (with a live new-orders count), filter, sort, page and export the list, open an order and move it along its statuses with a confirmation, all driven by the server's `allowed_next`.**

## Performance

- **Duration:** about 55 min
- **Completed:** 2026-12-10
- **Tasks:** 3 (1 tracer, 2 TDD)
- **Files:** 15 under `admin/src` (8 created, 7 modified) plus this SUMMARY

## Accomplishments

- `/orders`: shared `DataTable` with Order (sticky link and badge), Placed, Business, Items, Total, Payment and Status; sort by placed, total or order number; search, status, member and the two date inputs live in the address bar; "Export orders CSV" downloads the filtered set as `orders-YYYYMMDD-HHMM.csv` and toasts "Orders CSV downloaded."
- `/orders/:orderId`: Items (snapshot table with Subtotal, GST, Total from strings), Delivery (line breaks, "No notes."), Retailer (`tel:` link, "View retailer"), Payment, and the Status card with the timeline. Each button opens the agreed dialog; success toasts "Order {no} is now {Status}." and refreshes the order, the lists and the counters.
- Sidebar: Orders first with the `receipt` icon and a white count badge (hidden at 0, "99+" above 99, hidden without an error when the read fails); the link name reads "Orders, 3 new"; a polite live region announces only a rise.
- Four icons (`receipt`, `inbox`, `clock`, `truck`), CSS for the order screens and badge (no new colours), no package added.

## Task Commits

1. **Task 1 (tracer):** `1dcaaa7` feat: Orders reachable, an order opened and confirmed
2. **Task 2:** `1092170` test (failing), then `80736e2` feat: list filters, dates, sorting, CSV and every list state
3. **Task 3:** `9f0969c` test (failing), then `30eb5db` feat: sidebar counter and the detail conflict, final, failure and not-found states

**Plan metadata:** the docs commit that holds this SUMMARY, STATE.md, state.json and ROADMAP.md.

## Verification

- `npm --prefix admin run test`: 27 files, 478 tests pass (run twice in a row)
- `npm --prefix admin run lint`: exit 0 (only the warnings that were already there)
- `npm --prefix admin run build`: exit 0
- `npm --prefix admin run check:secrets`: no secrets found
- `npm --prefix admin run check:approved`: approved: ok
- `git diff --quiet 2e2ba0b -- admin/package.json admin/package-lock.json`: exit 0 (no package added)
- Acceptance greps: `orders/:orderId` in router, `allowed_next` and `Reload order` in the detail page, `receipt` in Icon, `"/orders"` and `useCounters` in AppShell, `COUNTERS_REFETCH_MS = 30_000` once, all present
- No `dangerouslySetInnerHTML` anywhere; admin `.env.local` never read

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] The sign-out cache test failed whenever the whole suite ran**
- **Found during:** Task 3 (full test run)
- **Issue:** `AuthProvider.test.tsx` "still clears it on an explicit log out" failed in every full-suite run (it passes alone). I ran the same suite on a copy of the plan's base commit `f87eb5f` and it failed there too, so it is not caused by this plan. A request still loading when the session ends can be restarted by a screen that has not unmounted yet, leaving empty entries of the old session in the cache. The plan's acceptance needs `npm run test` to exit 0.
- **Fix:** `AuthProvider` clears the query cache once more in an effect when the state is `signed-out`, when nothing observes the cache any more. No test was changed.
- **Files modified:** admin/src/auth/AuthProvider.tsx
- **Committed in:** 30eb5db

**2. [Rule 3 - Blocking] Existing tests listed the old five sidebar links**
- **Fix:** `AppShell.test.tsx` and `LoginPage.test.tsx` now expect Orders first, and the drawer focus test expects the first link to be Orders.
- **Committed in:** 1dcaaa7, 30eb5db

**3. [Plan structure] Files beyond the 12 listed**
- `admin/src/lib/counters.ts` was created in Task 1 (not Task 3) because `invalidateOrders` needs `countersKey`.
- `admin/src/test/orderFixtures.ts` holds the shared order fixtures so the two test files do not import each other (importing a test file would run its tests twice).
- `AuthProvider.tsx` and `LoginPage.test.tsx` are the two files above. Total 15 files against the plan's soft budget of 14.

### Process note

The behaviour tests for Tasks 2 and 3 were committed first and failed for the right reasons (10 of 16 and 9 of 35 failed) before the code was written. The Task 1 tracer was verified end to end (tests and build) before the other tasks started.

## Deliberate choices

- UI-SPEC B1 says the file name is `orders-YYYYMMDD.csv`; the plan and the backend use `orders-YYYYMMDD-HHMM.csv`, so the panel uses the latter (same helper as the product export).
- On a 409 the dialog closes and the Callout sits in the Status card, so the owner sees the buttons locked next to the message.
- A failed CSV download uses the same wording as the product download.

## Known Stubs

None.

## Threat Flags

None. T-03-51 (buttons only from `allowed_next`, 409 handled), T-03-52 (React text only, no `dangerouslySetInnerHTML`), T-03-53 (status, sort, dates and member id checked before use), T-03-54 (30 s interval, not in a hidden tab, one shared query, stops with the shell) are all covered by tests.

## Self-Check: PASSED

- Files: api.ts, OrderStatus.tsx, OrdersListPage.tsx and test, OrderDetailPage.tsx and test, counters.ts, orderFixtures.ts all present
- Commits 1dcaaa7, 1092170, 80736e2, 9f0969c and 30eb5db are ancestors of HEAD
