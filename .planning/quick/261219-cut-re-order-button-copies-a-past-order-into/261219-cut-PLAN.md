---
phase: quick-261219-cut
plan: 01
type: execute
wave: 1
depends_on: []
files_modified:
  - backend/app/services/cart.py
  - backend/app/routers/cart.py
  - backend/tests/test_orders.py
  - backend/tests/test_reorder.py
  - mobile/src/api/orders.ts
  - mobile/src/components/reorder.ts
  - mobile/app/(app)/order/[id].tsx
  - mobile/app/(app)/(tabs)/orders.tsx
  - mobile/src/components/orders.test.tsx
autonomous: true
requirements: [ORD-04]

estimate:
  tokens: 70000
  raw_tokens: 70000
  tasks: 2
  confidence: low

must_haves:
  truths:
    - "A member taps Reorder on a My orders row, or Reorder items on the order details screen. The past order's items go into their server-side cart at today's prices, and the Cart tab opens (QD-02, QD-08, QD-09)"
    - "A second tap on the same order does not double the quantities. Each line becomes the larger of the cart amount and the ordered amount (QD-03)"
    - "When stock is short, the line is added at the largest valid amount within stock, respecting the minimum, the pack step and the 1,000,000 cap, and is reported as reduced. A line is skipped only when even the minimum cannot be met (QD-03, QD-05)"
    - "The toast and the Cart notice name the not-added and the reduced items, and never show a stock number (R-2, R-3)"
    - "Another member's order answers 404 and a call with no login answers 401. In both cases the cart is unchanged (QD-01)"
    - "One tap sends one request. While it runs, the pressed button reads 'Adding to cart' and the other Reorder buttons cannot be pressed (QD-09)"
  artifacts:
    - path: backend/app/services/cart.py
      provides: "largest_valid_quantity (pure helper) and reorder_into_cart clamping to it instead of skipping"
    - path: backend/tests/test_reorder.py
      provides: "Tests for the clamp, today's price, no doubling, a cancelled order, no login and the helper"
    - path: mobile/src/components/reorder.ts
      provides: "useReorderAction: one reorder at a time, with toast and opening the Cart, shared by the details screen and the list"
    - path: mobile/app/(app)/(tabs)/orders.tsx
      provides: "Reorder text button on every My orders row"
  key_links:
    - from: mobile/app/(app)/(tabs)/orders.tsx
      to: mobile/src/components/reorder.ts
      via: "useReorderAction(() => router.navigate('/cart'))"
    - from: mobile/app/(app)/order/[id].tsx
      to: mobile/src/components/reorder.ts
      via: "useReorderAction(() => router.dismissTo('/cart'))"
    - from: mobile/src/components/reorder.ts
      to: backend/app/routers/cart.py
      via: "useReorder (mobile/src/api/orders.ts) posts to the existing POST /cart/reorder/{order_id}, which is unchanged"
    - from: backend/app/routers/cart.py
      to: backend/app/services/cart.py
      via: "reorder_into_cart returns a skipped list whose reason can now be 'reduced'"
---

<objective>
Reorder ALREADY EXISTS from Phase 3 (ORD-04, commit ac9a342). It has the member route POST /cart/reorder/{order_id}, a "Reorder items" button on the order details and Payment screens, and a skipped-items notice on the Cart. This plan makes the smallest change that gives the owner what they asked for on 2026-12-19:
1. Short stock no longer drops a line. The line is added at the largest valid amount within stock and reported as "reduced".
2. Every My orders row gets a "Reorder" text button, using one shared hook that is extracted from the details screen.

Decisions (the orchestrator's revision of 2026-12-19 replaces QD-01, QD-03, QD-05 and QD-06):
- QD-01 (revised): KEEP the existing route POST /cart/reorder/{order_id}. Do not move it, do not delete it and do not change the app's API path. It is already member-only under deny-by-default, it answers 404 for another member's order, and it uses the default rate limit.
- QD-02: Lines are priced at TODAY's product price by the existing cart view. This is already true, and this plan adds a test for it.
- QD-03 (revised): KEEP the rule that a line becomes the larger of the cart amount and the ordered amount, so a second tap does not double it. The ONE change: when that amount is more than the stock, CLAMP it to the largest valid amount within stock (minimum, pack step, MAX_QTY) instead of skipping. Skip only when even the minimum cannot be met.
- QD-04: Inactive or deleted (not member-visible) and out-of-stock lines are skipped. The codes "unavailable" and "out_of_stock" are unchanged.
- QD-05 (revised): Add the reason "reduced". It replaces the reorder skip reason "insufficient_stock", which can no longer happen. "unavailable", "out_of_stock" and "quantity_rules_changed" are unchanged. The response shape is otherwise unchanged ({added, skipped[{product_id, name, reason}], cart}), with no new field.
- QD-06 (revised): Change reorder_into_cart in place. Reuse the cart helpers (lock_cart, _upsert_line, valid_quantity, member_visible_products). Keep the one transaction (a single commit).
- QD-07: Any order status can be reordered, including cancelled. This is already true, and this plan adds a test.
- QD-08: Each My orders row gets a "Reorder" text button through a shared useReorderAction hook extracted from the details screen, so nothing is duplicated. The details screen behaves the same apart from using the hook and showing the reduced-items notice.
- QD-09: A press calls the route, invalidates the cart query and opens the Cart tab. A toast says what was added. A short notice lists the not-added and the reduced items. The button shows a loading state and blocks double taps. Text is at least 14px and uses the existing tokens and components.
- QD-10: The backend is written test-first: a new file backend/tests/test_reorder.py plus the one changed assertion in test_orders.py. The mobile jest tests cover the button flow.
- QD-11: No new packages, no migration, nothing under admin/. Never read backend/.env, mobile/.env.local or admin/.env.local. Do not edit the files of the parallel bell task 261219-cur: migrations, routers/me.py, the notifications screen, mobile/app/(app)/(tabs)/index.tsx, mobile/app/(app)/(tabs)/_layout.tsx, mobile/app/(app)/_layout.tsx, backend/app/main.py and backend/tests/test_deny_by_default.py.
- R-1: The details button keeps its owner-approved 03-UI-SPEC label "Reorder items" and its current variant rule: primary, and secondary when "Pay now" is shown. The list button uses the short label "Reorder".
- R-2: The toast keeps the approved wording ("Added {n} items to your cart.", "{m} could not be added.") and adds " {r} added in a smaller quantity." for reduced lines.
- R-3: The reduced notice shows no number, because members never see stock numbers (Phase 2 D-07).

Not edited (on purpose): the route path and the app API path; mobile/app/(app)/payment/[orderId].tsx; mobile/app/(app)/(tabs)/cart.tsx (reorderNoticeText keeps its signature); mobile/src/components/payment.test.tsx (its fake keeps the same path and returns skipped []).

Purpose: wholesale members can repeat a regular order in one tap from My orders, and a short-stock line still arrives at the most the shop can supply.
Output: the clamp in the cart service with its tests, a shared app reorder hook, a Reorder button on every order row, and the reduced-items wording.
</objective>

<execution_context>
@~/.claude/gsd-core/workflows/execute-plan.md
@~/.claude/gsd-core/templates/summary.md
</execution_context>

<context>
@AGENTS.md
@.claude/CLAUDE.md
@.planning/STATE.md
@backend/README.md
@backend/app/services/cart.py
@mobile/src/api/orders.ts
@mobile/app/(app)/order/[id].tsx
@mobile/app/(app)/(tabs)/orders.tsx

Facts checked while planning (HEAD 658a46c):
- backend/app/services/cart.py: MAX_QTY = 1_000_000 is on line 24, valid_quantity is on lines 29-35, and reorder_into_cart is on lines 132-183. The skip that changes is on lines 175-176 (target > product.stock_qty). The "kept" (max) rule is on lines 172-174.
- backend/app/routers/cart.py line 73 is the ReorderSkippedOut reason Literal to edit. Line 29 (the IssueCode Literal for cart line issues) ALSO contains insufficient_stock and must NOT change, because cart issues are a different contract.
- backend/tests/test_orders.py lines 394-420: test_reorder_copies_valid_lines_and_reports_the_rest. Its "Short Stock Item" (stock 24, ordered 48) is the one assertion whose meaning changes. Line 379 has test_another_members_order_cannot_be_reordered (it keeps passing and covers the 404). Lines 24-46 have the tea, rice, member and headers fixtures and put_cart.
- Test product defaults (conftest make_product): moq 12, qty_step 12, stock_qty 120. make_order accepts status=.
- mobile Button (src/components/ui.tsx lines 71-166) has variant "text", label, pendingLabel, pending, disabled, accessibilityLabel and icon (an Ionicons name). The label is bodyStrong 16px. Pending or disabled means it cannot be pressed.
- The mobile test router mock has push, replace, back, dismissTo and navigate (orders.test.tsx line 44). The reorder fake is on lines 279-280 and the reorder tests are on lines 618-701.
- Baselines: `grep -c '"reduced"' backend/app/routers/cart.py` = 0. Ruff "All checks passed!". Mobile jest "Tests: 384 passed, 384 total" in 11 suites.
</context>

<tasks>

<!-- planner-discipline-allow: "reduced" -->
<!-- The '"reduced"' gate in Task 1 is a POSITIVE gate (EXPECT==1): the new reason value must appear once in routers/cart.py. -->

<task type="tracer" tdd="true">
  <name>Task 1: Server, clamp short-stock reorder lines to the largest valid amount instead of skipping them</name>
  <files>backend/app/services/cart.py, backend/app/routers/cart.py, backend/tests/test_reorder.py, backend/tests/test_orders.py</files>
  <read_first>
    - backend/app/services/cart.py lines 24-35 and 123-183 (MAX_QTY, valid_quantity, ReorderResult, reorder_into_cart)
    - backend/app/routers/cart.py lines 25-30 and 70-79 (the two Literals; only the one on line 73 changes)
    - backend/tests/test_orders.py lines 1-50 and 375-420 (fixtures, put_cart, the existing reorder tests)
    - backend/tests/conftest.py lines 246-320 (make_product defaults, make_order with status=)
  </read_first>
  <precondition>The backend test database is reachable: `backend/.venv/Scripts/python.exe -m pytest -q --require-db backend/tests/test_cart.py` passes at HEAD. Never open backend/.env to check this.</precondition>
  <behavior>
    New file backend/tests/test_reorder.py with module pytestmark = pytest.mark.db (the 04-PATTERNS convention). Copy the tea, rice, member and headers fixtures and put_cart from test_orders.py lines 24-46. All calls go to the existing POST /cart/reorder/{id}.
    - Unit (parametrised) largest_valid_quantity(stock_qty, moq, qty_step): (30,12,12)->24; (120,12,12)->120; (12,12,12)->12; (23,12,12)->12; (27,10,5)->25; (7,5,5)->5; (5000000,1,1)->1000000 (the MAX_QTY cap).
    - Clamp from an empty cart: a product with stock_qty 30 is ordered 48. Answer 200, added == 1, skipped == [{product_id, name, reason "reduced"}], the cart line is 24 and cart has_issues is False.
    - Clamp respects minimum and step: a product with moq 10, qty_step 5 and stock_qty 27 is ordered 40. The cart line is 25 with reason "reduced".
    - Cart line already above stock: put_cart 60 of a product, then stock_qty is set to 30 and flushed, and the order has 24. The larger amount (60) is clamped to 24 with reason "reduced", and the cart has_issues is False.
    - Skip only when even the minimum cannot be met: stock_qty 5 with moq 12 gives reason "out_of_stock" and no cart line.
    - No doubling: reordering the same order twice leaves tea at 24, not 48 (QD-03).
    - Today's price: tea (100.00) is ordered 24, then tea.price is set to 120.00 and flushed. The reorder cart line has price "120.00" and line_subtotal "2880.00" (QD-02).
    - A cancelled order (make_order status="cancelled") reorders with 200 and its line is in the cart (QD-07).
    - No Authorization header answers 401 (QD-01).
    In test_orders.py, the existing test_reorder_copies_valid_lines_and_reports_the_rest changes ONLY for the short line. "Short Stock Item" is now reason "reduced". added becomes 3. lines becomes {"Premium Tea": 36, "Basmati Rice": 24, "Short Stock Item": 24}. has_issues stays False. The unavailable, quantity_rules_changed and out_of_stock expectations are unchanged.
  </behavior>
  <action>
    RED: write backend/tests/test_reorder.py and make the one test_orders.py change from the behavior block. Run the verify command and confirm the clamp tests and the changed assertion fail on the current code. Commit "test(reorder): clamp short-stock lines instead of skipping them (quick 261219-cut)".

    GREEN in backend/app/services/cart.py (QD-03, QD-06), changing the existing code in place:
    1. Next to valid_quantity, add a pure function largest_valid_quantity(stock_qty, moq, qty_step) -> int. It returns moq + ((min(stock_qty, MAX_QTY) - moq) // qty_step) * qty_step, which is the largest amount at or under the stock and the cap that meets the minimum and the step. Callers use it only when stock_qty >= moq. Say that in the docstring.
    2. In reorder_into_cart, keep everything as it is: the ownership 404, lock_cart, the queries, the unavailable, out_of_stock and quantity_rules_changed branches, the "kept" max rule and the single db.commit(). Replace only the final over-stock branch. When target > product.stock_qty, set target = largest_valid_quantity(product.stock_qty, product.moq, product.qty_step), append {"product_id", "name", "reason": "reduced"} to skipped, and then still fall through to _upsert_line and added += 1. That line WAS added, at the clamped amount. A cart line that was already above stock therefore comes down to what can be supplied; it could not be checked out anyway. Update the docstring: lines are copied at max(existing, ordered), clamped to stock and reported as "reduced", and skipped only when they cannot be ordered at all.
    3. Never read prices from OrderItem. The cart view already prices from today's Product rows (QD-02).

    In backend/app/routers/cart.py, change only the ReorderSkippedOut reason Literal on line 73 to exactly "unavailable", "out_of_stock", "quantity_rules_changed" and "reduced" (QD-05). Leave the IssueCode Literal on line 29, the route path and every handler untouched.

    Run the verify command, then commit "feat(reorder): add short-stock lines at the largest valid amount and report them as reduced (quick 261219-cut)".
  </action>
  <verify>
    <automated>backend/.venv/Scripts/python.exe -m pytest -q --require-db backend/tests/test_reorder.py backend/tests/test_orders.py backend/tests/test_cart.py backend/tests/test_deny_by_default.py && backend/.venv/Scripts/ruff.exe check backend/app backend/tests</automated>
    <acceptance_criteria>
      - `grep -c '"reduced"' backend/app/routers/cart.py` [HEAD=0 EXPECT==1]
      - `grep -c 'def largest_valid_quantity' backend/app/services/cart.py` [HEAD=0 EXPECT==1]
    </acceptance_criteria>
  </verify>
  <done>
    - The four pytest files pass with --require-db (no database skips), and ruff prints "All checks passed!".
    - The route path, the response shape and every other reason code are unchanged. test_another_members_order_cannot_be_reordered and test_deny_by_default pass untouched.
  </done>
</task>

<task type="auto" tdd="true">
  <name>Task 2: App, a shared reorder hook, a Reorder button on every My orders row and the reduced-items wording</name>
  <files>mobile/src/api/orders.ts, mobile/src/components/reorder.ts, mobile/app/(app)/order/[id].tsx, mobile/app/(app)/(tabs)/orders.tsx, mobile/src/components/orders.test.tsx</files>
  <read_first>
    - mobile/src/api/orders.ts lines 205-273 (the Reorder types, SKIP_COPY, reorderNoticeText, useReorder, useReorderNotice)
    - mobile/app/(app)/order/[id].tsx lines 154-200 and 244-259 (the reorderItems flow and the button)
    - mobile/app/(app)/(tabs)/orders.tsx (whole file, 145 lines)
    - mobile/src/components/orders.test.tsx lines 220-285 (the fake api), 316-335 and 1132-1150 (the list tests that must keep passing) and 618-701 (the reorder tests)
  </read_first>
  <behavior>
    In orders.test.tsx:
    - The existing "Reorder items (ORD-04)" flow test passes unchanged: same path, the toast "Added 2 items to your cart. 1 could not be added.", dismissTo "/cart" and the notice "Not added: Mango Juice (no longer sold).".
    - The existing "lists every skipped item" test now uses reason "reduced" for Premium Tea instead of the old stock reason. It reads exactly "Not added: Mango Juice (out of stock), Basmati Rice (quantity rules changed). Added in a smaller quantity (not enough stock): Premium Tea."
    - New, reduced only: added 1 with skipped [{name "Premium Tea", reason "reduced"}]. The toast reads "Added 1 item to your cart. 1 added in a smaller quantity." and the notice reads "Added in a smaller quantity (not enough stock): Premium Tea." It contains no digit apart from the toast count.
    - New, cart refreshed: after a successful reorder, a jest.spyOn on queryClient.invalidateQueries was called with an object whose queryKey equals cartKey (QD-09).
    - New describe "Reorder from My orders":
      - Each card has a button with the accessible name "Reorder items from ORD/26-27/00002" (and ORD/26-27/00001) and the visible text "Reorder".
      - Pressing the first one sends exactly one POST to the existing reorder path for order 22222222-2222-4222-8222-222222222222. The toast reads "Added 1 item to your cart.", mockRouter.navigate is called with "/cart", and mockRouter.push is NOT called (the card did not open).
      - While that reorder waits on a gate, the pressed button reads "Adding to cart" and the other row's Reorder button has accessibilityState.disabled true. After the gate is released, there is still exactly one POST.
      - When the fake throws ApiError(500), the toast reads "Something went wrong on our side. Nothing was changed. Try again in a moment." and mockRouter.navigate is not called.
    - All the existing list tests (order-card testID, within(card) texts, the press opens /order/{id}, payment chips, paging) pass unchanged.
  </behavior>
  <action>
    RED: add and adjust the tests from the behavior block. Only the reason value and the expected text of "lists every skipped item" change in the existing tests. Run `npm --prefix mobile run test -- src/components/orders.test.tsx` and confirm the new ones fail. Commit "test(mobile): Reorder on My orders rows and reduced-items wording (quick 261219-cut)".

    GREEN in mobile/src/api/orders.ts (QD-05, QD-09, R-2, R-3). Keep the request path exactly as it is (QD-01).
    1. ReorderSkipReason becomes "unavailable" | "out_of_stock" | "quantity_rules_changed" | "reduced". SKIP_COPY maps reduced to "not enough stock". The other three copies are unchanged.
    2. reorderNoticeText(skipped) keeps its signature, so cart.tsx is not edited:
       - The not-added list is every entry whose reason is not "reduced". When it is non-empty it gives the existing sentence "Not added: {name} ({copy}), ....".
       - The reduced list gives "Added in a smaller quantity (not enough stock): {name}, {name}." when it is non-empty.
       - Join the sentences that are present with one space. No numbers (R-3).
    3. Add and export reorderToast(result: ReorderOut): { message: string; tone: "success" | "info" }. Let m = the non-reduced skipped count and r = the reduced count.
       - added === 0 keeps today's message: "Nothing could be added to your cart. {m} could not be added."
       - Otherwise the message is "Added {plural(added, "item")} to your cart." Append " {m} could not be added." when m > 0, and " {r} added in a smaller quantity." when r > 0.
       - tone is "success" when skipped is empty, else "info".
       Import plural from ../lib/format. The literal tone union keeps Toast.tsx untouched.
    4. In useReorder's onSuccess, keep both setQueryData calls and then add void queryClient.invalidateQueries({ queryKey: cartKey }) (QD-09).

    Create mobile/src/components/reorder.ts exporting useReorderAction(openCart: () => void), which returns { reorderOrder: (orderId: string) => void; pendingId: string | null }. It uses useReorder, useToast and a useRef in-flight guard, and keeps openCart in a ref that is refreshed every render. reorderOrder returns at once while the guard is set. Otherwise it sets the guard and calls mutate(orderId) with these callbacks:
    - onSuccess: show reorderToast(result) as a toast, then call openCart.
    - onError: show errorMessage(error) from ../lib/api with tone "error".
    - onSettled: clear the guard.
    pendingId is the mutation's variables while isPending, else null.

    In mobile/app/(app)/order/[id].tsx: replace the inline reorderItems and the direct useReorder use with const reorder = useReorderAction(() => router.dismissTo("/cart")). The "Reorder items" Button keeps its label, its pendingLabel "Adding to cart" and its variant rule (R-1). It now takes pending={reorder.pendingId === order.id} and onPress={() => reorder.reorderOrder(order.id)}. Drop the imports that become unused. Nothing else on this screen changes (QD-08).

    In mobile/app/(app)/(tabs)/orders.tsx (QD-08), restructure OrderCard so the button is a SIBLING of the tappable area, not nested inside it. A nested button is hidden from screen readers and would also open the order.
    - Outer View: the card look moves here (radius.lg, colors.card, shadow.card).
    - First child: the existing Pressable. Keep testID "order-card", its role, label, ripple, pressed opacity, padding, minHeight rule and both layouts unchanged.
    - Second child: a footer View with borderTopWidth 1, borderTopColor colors.hairline, flexDirection "row", justifyContent "flex-end" and horizontal padding space.sm. Inside it, a Button with:
      - variant "text", icon "repeat-outline" and label "Reorder"
      - accessibilityLabel `Reorder items from ${order.order_no}` and pendingLabel "Adding to cart"
      - pending={pendingId === order.id} and disabled={pendingId !== null && pendingId !== order.id}
      - onPress={() => onReorder(order)}
    OrderCard gains the props pendingId and onReorder. In OrdersScreen, create const reorder = useReorderAction(() => router.navigate("/cart")), because navigate switches tabs. Pass the two props to each card, and give the FlatList extraData={reorder.pendingId} so the rows re-render. Use only existing tokens and components; the label is 16px.

    Run the full verify gate. If `expo export` (the bundle script) rewrote mobile/tsconfig.json, restore it with `git checkout -- mobile/tsconfig.json`, never commit that change, and re-run the diff check. Commit "feat(mobile): Reorder on every My orders row through a shared hook, with reduced-items wording (quick 261219-cut)".
  </action>
  <verify>
    <automated>npm --prefix mobile run typecheck && npm --prefix mobile run lint && npm --prefix mobile run test && npm --prefix mobile run bundle && npm --prefix mobile run check:secrets && git diff --exit-code -- mobile/tsconfig.json</automated>
    <acceptance_criteria>
      - `grep -c 'useReorderAction' 'mobile/app/(app)/(tabs)/orders.tsx'` [HEAD=0 EXPECT>=1]
      - `grep -c 'useReorderAction' 'mobile/app/(app)/order/[id].tsx'` [HEAD=0 EXPECT>=1]
      - Jest summary line: 0 failed and passed >= 389 [HEAD=384 EXPECT>=389]
    </acceptance_criteria>
  </verify>
  <done>
    - The full mobile gate passes (typecheck, lint, test, bundle, check:secrets) and mobile/tsconfig.json is unchanged.
    - Each My orders row shows a "Reorder" text button under a hairline. Tapping it fills the cart and opens the Cart tab, and tapping the rest of the card still opens the order.
    - The details screen still shows "Reorder items" in the button order that the existing "Order detail payment states" tests assert. The Payment screen and the Cart screen files are untouched.
  </done>
</task>

</tasks>

<threat_model>
## Trust Boundaries

| Boundary | Description |
|----------|-------------|
| member app -> API | The order id in the URL is untrusted. The caller identity comes only from the verified token. |
| API -> database | Cart and order rows are read and written under the caller's member_id only. |

## STRIDE Threat Register

| Threat ID | Category | Component | Severity | Disposition | Mitigation Plan |
|-----------|----------|-----------|----------|-------------|-----------------|
| T-261219-cut-01 | Elevation of privilege / Information disclosure | POST /cart/reorder/{order_id} | high | mitigate | The existing check on Order.member_id == principal.user_id, done before any cart write, is kept unchanged. Anyone else's order is a 404. Covered by test_another_members_order_cannot_be_reordered, which is kept. |
| T-261219-cut-02 | Spoofing | POST /cart/reorder/{order_id} | high | mitigate | The route is unchanged and depends on require_member under the protected group. test_deny_by_default walks it. test_reorder.py asserts 401 with no token. No PUBLIC_ROUTES change. |
| T-261219-cut-03 | Tampering | reorder pricing and quantities | high | mitigate | The route takes no body. Quantities come from the server's order snapshot, and prices from today's Product rows. Tested by the 120.00 price test. The clamp is computed only on the server. |
| T-261219-cut-04 | Denial of service | repeated reorders | medium | mitigate | The default rate limiter and lock_cart's 5 s timeout (503 busy_try_again) still apply. The max rule means repeated taps never grow a line. The clamp caps every line at min(stock, MAX_QTY). The app sends one request per tap (ref guard plus disabled buttons). |
| T-261219-cut-05 | Information disclosure | clamped quantities | low | accept | A reduced line holds a step-rounded amount of up to the available stock in the member's own cart. The same bound is already discoverable through PUT /cart/items (409 insufficient_stock). The raw stock_qty is never serialised, and the notice shows no number (R-3, Phase 2 D-07). |
| T-261219-cut-SC | Tampering | npm/pip installs | high | mitigate | No package is installed or changed (QD-11). The package manifests and lock files are not in files_modified, and check:secrets runs in the final gate. |
</threat_model>

<verification>
Run all of these from the repo root:
1. `backend/.venv/Scripts/python.exe -m pytest -q --require-db backend/tests/test_reorder.py backend/tests/test_orders.py backend/tests/test_cart.py backend/tests/test_deny_by_default.py` passes.
2. `backend/.venv/Scripts/ruff.exe check backend/app backend/tests` prints "All checks passed!".
3. `npm --prefix mobile run typecheck`, `lint`, `test` (at least 389 passed, 0 failed), `bundle` and `check:secrets` all pass, and `git diff --exit-code -- mobile/tsconfig.json` is clean.
4. `git diff --stat master...HEAD -- admin backend/alembic backend/app/main.py mobile/package.json mobile/package-lock.json "mobile/app/(app)/payment" "mobile/app/(app)/(tabs)/cart.tsx"` shows nothing from this task (QD-01, QD-11).
</verification>

<success_criteria>
- The existing POST /cart/reorder/{order_id} keeps its path, its ownership check, its max rule and its response shape. Short-stock lines are now added at the largest valid amount within stock and reported as "reduced". They are skipped only when the minimum cannot be met. Prices are today's.
- The details screen ("Reorder items") and every My orders row ("Reorder") share one hook. One tap sends one request, the cart is refreshed and the Cart tab opens. The toast and the notice name not-added and reduced items without stock numbers.
- The backend tests and the full mobile gate pass. There is no migration, no package change and no admin change, and none of the bell task's files is touched.
</success_criteria>

<output>
Create `.planning/quick/261219-cut-re-order-button-copies-a-past-order-into/261219-cut-SUMMARY.md` when done. Record the revised decisions, R-1 to R-3 and the T-261219-cut-05 acceptance, so the owner report can explain them in plain English.
</output>
