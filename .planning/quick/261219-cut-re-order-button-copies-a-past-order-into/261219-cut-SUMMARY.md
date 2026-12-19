---
phase: quick-261219-cut
plan: 01
subsystem: orders / cart
tags: [reorder, cart, stock-clamp, mobile, fastapi]
requirements: [ORD-04]
key-files:
  created:
    - backend/tests/test_reorder.py
    - mobile/src/components/reorder.ts
  modified:
    - backend/app/services/cart.py
    - backend/app/routers/cart.py
    - backend/tests/test_orders.py
    - mobile/src/api/orders.ts
    - mobile/app/(app)/order/[id].tsx
    - mobile/app/(app)/(tabs)/orders.tsx
    - mobile/src/components/orders.test.tsx
decisions:
  - "Kept POST /cart/reorder/{order_id}; short stock is clamped to the largest valid amount and reported as reduced"
  - "One shared useReorderAction hook for the details screen and every My orders row"
metrics:
  tasks: 2
  completed: 2026-12-19
status: complete
commits: 4
plan_head_before: cb2bfd264a08e4761d8a0fc67b90c79dcbdf4545
plan_head_after: 6a41166dac7d19cd5877303c2db0eff994ad9dd4
actuals:
  tasks: 2
  commits: 4
---

# Phase quick-261219-cut Plan 01: Reorder improvements Summary

Short-stock reorder lines are now added at the largest valid amount (and reported as "reduced") instead of being dropped, and every My orders row has a one-tap "Reorder" button that shares one hook with the order details screen.

## What was built

- Backend (`backend/app/services/cart.py`): new pure helper `largest_valid_quantity(stock_qty, moq, qty_step)` (largest `moq + k x step` at or under the stock and the 1,000,000 cap). `reorder_into_cart` still uses `max(existing, ordered)`, but when that is more than the stock it clamps to the helper's amount, records reason `reduced`, and still adds the line. A line is skipped only when even the minimum cannot be met (`out_of_stock`). Route path, response shape and ownership 404 unchanged. The reason `insufficient_stock` is gone from the reorder response (the cart-issue contract is untouched).
- App: `reorderNoticeText` now writes two sentences ("Not added: ..." and "Added in a smaller quantity (not enough stock): ..."); new `reorderToast`; `useReorder` also invalidates the cart query; new `useReorderAction` hook (one request per tap, toast, open Cart); a "Reorder" text button on each My orders row, placed as a sibling of the tappable card so it is not nested in it; the details screen uses the hook.

## Decisions (revised plan, plain English)

- QD-01: the old route stays; nothing moved.
- QD-03: a second tap never doubles a line; short stock reduces it instead of dropping it.
- QD-05: new reason `reduced`, replacing `insufficient_stock` in reorder.
- R-1: details button keeps "Reorder items"; list button says "Reorder".
- R-2: toast adds " {r} added in a smaller quantity."
- R-3: no stock numbers anywhere in the notice.
- T-261219-cut-05 (accepted): a reduced line reveals at most the step-rounded available stock inside the member's own cart; the same bound is already discoverable via PUT /cart/items (409). Raw stock is never sent.

## Verification

- Backend: `pytest --require-db tests/test_reorder.py tests/test_orders.py tests/test_cart.py tests/test_deny_by_default.py` -> 124 passed. `ruff check app tests` -> All checks passed!
- Mobile: typecheck clean, lint clean, jest 12 suites / 409 passed (baseline 404), bundle exported, `check:secrets` -> no secrets found, `git diff -- mobile/tsconfig.json` clean.
- `grep -c '"reduced"' backend/app/routers/cart.py` = 1; `def largest_valid_quantity` = 1.

## Deviations from Plan

None - plan executed as written. (The full mobile suite is 409, not "384+5", because the baseline from the finished bell task is 404.)

## Known Stubs

None.

## Threat Flags

None. No new routes, no migration, no packages, nothing under admin/.

## Self-Check: PASSED
