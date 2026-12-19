---
phase: quick-261219-cur
plan: 01
type: execute
wave: 1
depends_on: []
files_modified:
  - backend/alembic/versions/0006_member_notifications.py
  - backend/app/models/engagement.py
  - backend/app/models/__init__.py
  - backend/app/services/inbox.py
  - backend/app/routers/inbox.py
  - backend/app/main.py
  - backend/app/services/orders.py
  - backend/app/services/order_expiry.py
  - backend/app/services/payments.py
  - backend/app/services/accounts.py
  - backend/tests/test_inbox.py
  - backend/tests/test_schema.py
  - backend/tests/test_deny_by_default.py
  - backend/README.md
  - mobile/src/api/notifications.ts
  - mobile/src/components/inbox.tsx
  - mobile/src/components/catalogue.tsx
  - mobile/app/(app)/(tabs)/index.tsx
  - mobile/app/(app)/notifications.tsx
  - mobile/app/(app)/_layout.tsx
  - mobile/src/notifications/register.ts
  - mobile/src/notifications/register.test.ts
  - mobile/src/components/inbox.test.tsx
  - mobile/src/components/catalogue.test.tsx
autonomous: true
requirements: [NTF-01]

estimate:
  tokens: 160000
  raw_tokens: 160000
  tasks: 3
  confidence: low

must_haves:
  truths:
    - "When the shop confirms, packs, dispatches, delivers or cancels a member's order, or an unpaid online order expires, that member gets exactly one unread inbox row, written in the same database commit as the status change (so it exists with or without push or e-mail)"
    - "When a payment is received (Razorpay or recorded by the shop), a refund is recorded, or pay-later credit is switched on or off, the member gets one inbox row; a replayed webhook or an unchanged switch writes nothing new"
    - "GET /me/notifications returns only the caller's rows, newest first, with unread_count and a next_before cursor; GET /me/notifications/unread-count returns the badge number; POST /me/notifications/read marks the caller's rows read (all of them when no ids are sent) and answers 404 and changes nothing when any id is not the caller's"
    - "There is no new public route: without a login the new routes answer 401, an admin gets 403, a must-change-password member is gated, and test_deny_by_default.py passes"
    - "The Home header shows a 48x48 bell labelled 'Notifications, N unread' with a red badge (hidden at 0, '9+' above 9) that refreshes when Home gains focus and when a push arrives"
    - "Tapping the bell opens a Notifications screen that clears the status bar, lists rows grouped by day newest first with a dot on unread rows, opens /order/{id} and marks the row read on tap, has 'Mark all read', and shows the existing Skeleton, ErrorState and EmptyState"
    - "Migration 0006 creates member_notifications with RLS on and no policies, passes on throwaway test_ schemas, leaves 0001-0005 untouched, and is NOT applied to the live Supabase database by this plan"
  artifacts:
    - path: "backend/alembic/versions/0006_member_notifications.py"
      provides: "Forward-only migration: member_notifications table, (member_id, created_at DESC) index, CHECKs, lock-down; NEW_TABLES for check_supabase"
      contains: "down_revision = \"0005\""
    - path: "backend/app/models/engagement.py"
      provides: "MemberNotification model matching the migration"
      contains: "member_notifications"
    - path: "backend/app/services/inbox.py"
      provides: "Inbox writers (add, order_status_changed, payment_received, refund_recorded, credit_changed) and readers (list_page, unread_count, mark_read)"
    - path: "backend/app/routers/inbox.py"
      provides: "GET /me/notifications, GET /me/notifications/unread-count, POST /me/notifications/read (member only)"
    - path: "backend/tests/test_inbox.py"
      provides: "Writers, ownership 404s, pagination, atomicity, admin 403"
    - path: "mobile/src/api/notifications.ts"
      provides: "useUnreadCount, useNotifications, useMarkRead, notificationsKey"
    - path: "mobile/src/components/inbox.tsx"
      provides: "NotificationBell, badgeText, groupByDay, NotificationRow"
    - path: "mobile/app/(app)/notifications.tsx"
      provides: "The Notifications screen"
    - path: "mobile/src/components/inbox.test.tsx"
      provides: "Jest tests for the bell badge and the screen"
  key_links:
    - from: "backend/app/services/orders.py"
      to: "backend/app/services/inbox.py"
      via: "inbox.order_status_changed(db, order) called before db.commit() in _transition_order and the admin branch of _cancel_order"
      pattern: "inbox\\.order_status_changed"
    - from: "backend/app/services/payments.py"
      to: "backend/app/services/inbox.py"
      via: "inbox.payment_received / inbox.refund_recorded before db.commit() in _mark_paid, _mark_paid_offline, _mark_refunded, _refund_from_webhook"
      pattern: "inbox\\.(payment_received|refund_recorded)"
    - from: "backend/app/main.py"
      to: "backend/app/routers/inbox.py"
      via: "protected.include_router(inbox.router, dependencies=[Depends(require_member)])"
      pattern: "inbox\\.router"
    - from: "mobile/app/(app)/(tabs)/index.tsx"
      to: "mobile/src/api/notifications.ts"
      via: "useUnreadCount() feeds NotificationBell in GradientHeader right slot; useFocusEffect refetches"
      pattern: "useUnreadCount"
    - from: "mobile/app/(app)/_layout.tsx"
      to: "mobile/src/notifications/register.ts"
      via: "attachNotificationReceived(() => queryClient.invalidateQueries({ queryKey: notificationsKey }))"
      pattern: "attachNotificationReceived"
    - from: "mobile/app/(app)/notifications.tsx"
      to: "mobile/src/api/notifications.ts"
      via: "useNotifications + useMarkRead"
      pattern: "useMarkRead"
---

<objective>
Give members a notification bell with an in-app inbox (owner decision 2026-12-19: "bell is needed"; prototype v5 had a bell on the Home header).

Every member-facing order and payment event writes one short plain-English inbox row in the same database commit as the event, so the inbox works whether or not push or e-mail is set up. Members read the rows through three member-only endpoints, see an unread badge on a Home bell, and open a Notifications screen.

Purpose: members see what happened to their orders and money even without push (Expo Go has no remote push) or e-mail (SMTP is not configured yet).
Output: migration 0006 (tested on test_ schemas only), the model, the inbox service and router, the event wiring, the bell, the Notifications screen, and backend and mobile tests.

Locked design decisions from the orchestrator (referenced as D-01 to D-10 in the tasks):
- D-01: New forward-only migration 0006 adds `member_notifications` with id, member_id FK to profiles, kind (order_status | payment | account), title, body, order_id nullable FK to orders, created_at and read_at (nullable), plus an index on (member_id, created_at DESC). RLS is on with no policies, using the 0005 lock-down pattern. 0001-0005 are never edited. It is tried on test schemas only. **It is not applied to the live Supabase database in this plan.** The live apply, with `backend/scripts/check_supabase.py` run before and after, is a separate step the orchestrator does after the owner's OK.
- D-02: Rows are written where member-facing order and payment events already happen, in the same DB transaction as the status change. The wording is short plain English ("Order ORD-… confirmed", "Payment received for ORD-…", "Order ORD-… cancelled").
- D-03: `GET /me/notifications?limit=&before=` returns the newest first plus `unread_count`.
- D-04: `POST /me/notifications/read` takes `{ids?: [...]}`. With no ids it marks all as read.
- D-05: A light `GET /me/notifications/unread-count` serves the badge.
- D-06: All routes need a member login, with ownership enforced (another member's notification gives 404). The deny-by-default test passes, there are no new public routes, and the existing default rate limits apply.
- D-07: A bell icon button sits top right on the Home GradientHeader. It has a 48x48 touch target, accessibilityLabel "Notifications, N unread" and a red count badge capped at "9+".
- D-08: A new screen `app/(app)/notifications.tsx` has a ScreenHeader and paddingTop insets.top (the commit 658a46c pattern). The list is grouped newest first, unread rows have a dot, and tapping a row with order_id opens /order/{id} and marks it read. It has "Mark all read" and the existing EmptyState, ErrorState and Skeleton.
- D-09: The unread count is refetched on focus and when a push arrives (mobile/src/notifications/register.ts). Use react-query and the existing src/api patterns. Text is at least 14px and uses the existing tokens.
- D-10: Tests are targeted backend pytest files (new test file, ownership, deny-by-default) and mobile jest tests for the bell badge and the screen. No new packages in backend, admin or mobile. admin/ is not touched. backend/.env, mobile/.env.local and admin/.env.local are never read. mobile/app/(app)/order/[id].tsx, the cart API (backend/app/routers/cart.py, backend/app/services/cart.py, mobile/src/api/cart.ts) and mobile/src/api/orders.ts are not edited, because parallel quick task 261219-cut (Re-order) owns them.

Claude's discretion (choices made here):
- Rows are written for events the member did not cause themselves. The shop's status moves, the shop's cancel, expiry, payment received, refund recorded and credit on/off each get a row. A member's own cancel, a failed Razorpay attempt (the Payment screen already shows it live), and late or duplicate payments (owner-review cases) get none.
- The table also has `updated_at`, because test_schema.py pins id, created_at and updated_at on every table. CHECKs limit kind to the three values, title to 1-120 characters and body to at most 300. member_id is ON DELETE CASCADE and order_id is ON DELETE SET NULL.
- The `before` cursor is a notification id. Keyset pagination on (created_at DESC, id DESC) avoids skipping rows that share a timestamp, for example two orders expired in one sweep. limit is 1-50 (default 20), and ids is 1-100 entries when sent.
- The new names are `services/inbox.py` and `routers/inbox.py`, so they cannot be confused with the existing e-mail/push `services/notifications.py`.
</objective>

<execution_context>
@~/.claude/gsd-core/workflows/execute-plan.md
@~/.claude/gsd-core/templates/summary.md
</execution_context>

<context>
@AGENTS.md
@.planning/STATE.md
@backend/README.md
@.planning/phases/04-payments-gst-invoices-promotions-dashboard/04-PATTERNS.md

Analogs to copy (read once each, only the ranges named):
- Migration shape and `_lock_down`, `_id`, `_timestamps` helpers: backend/alembic/versions/0005_payments_invoices_promotions.py (whole file; copy the helpers into 0006, do not import from 0005)
- Model style: backend/app/models/engagement.py `DeviceToken` (lines 73-88); exports in backend/app/models/__init__.py
- Member-only router: backend/app/routers/devices.py (whole file); mounting: backend/app/main.py lines 186-199 (`protected` router)
- Writer call sites (add the inbox call right before the existing `db.commit()`):
  - backend/app/services/orders.py `_transition_order` (lines 496-525) and `_cancel_order` (lines 406-458)
  - backend/app/services/order_expiry.py `expire_due_orders` loop (lines 80-116)
  - backend/app/services/payments.py `_mark_paid` paid branch (lines 523-527), `_mark_paid_offline` (lines 631-641), `_mark_refunded` (lines 692-701), `_refund_from_webhook` full-refund branch (lines 786-804)
  - backend/app/services/accounts.py `set_credit_allowed` (lines 429-449)
- Text hygiene: `one_line` in backend/app/services/notifications.py (line 89)
- Tests: backend/tests/test_devices.py (fixtures member/other, `member_headers`), backend/tests/conftest.py (`db_client`, `db_session`, `make_member`, `make_profile`, `make_order`, `make_product`, `make_app(notifier=...)`), backend/tests/test_schema.py (EXPECTED_TABLES lines 20-47, head test lines 661-668, downgrade tests lines 333-360 and 833-860), backend/tests/test_deny_by_default.py `test_the_walkers_see_every_known_route` (line 284)
- Mobile: mobile/src/api/me.ts and mobile/src/api/orders.ts (useOrders / useCancelOrder patterns, `isOrderId`; read only, do not edit), mobile/app/(app)/(tabs)/orders.tsx (ScreenHeader + insets.top + Skeleton/ErrorState/EmptyState + FlatList paging), mobile/src/components/catalogue.tsx `GradientHeader` (lines 153-192), mobile/src/components/ui.tsx `ScreenHeader` (lines 374-418) and `DecorativeIcon`, mobile/src/theme/tokens.ts, mobile/src/lib/format.ts (`formatDate`, `formatDateTime`), mobile/src/notifications/register.ts and register.test.ts, mobile/src/components/catalogue.test.tsx (expo-router mock lines 43-46, apiJson router lines 168-194), mobile/src/auth/screens.test.tsx line 29 (the `useFocusEffect` jest mock pattern)
</context>

<tasks>

<task type="tracer" tdd="true">
  <name>Task 1 (tracer): shop confirms an order, then the member's Home bell shows 1 unread</name>
  <files>backend/alembic/versions/0006_member_notifications.py, backend/app/models/engagement.py, backend/app/models/__init__.py, backend/app/services/inbox.py, backend/app/routers/inbox.py, backend/app/main.py, backend/app/services/orders.py, backend/tests/test_inbox.py, backend/tests/test_schema.py, mobile/src/api/notifications.ts, mobile/src/components/inbox.tsx, mobile/src/components/catalogue.tsx, mobile/app/(app)/(tabs)/index.tsx, mobile/src/components/inbox.test.tsx, mobile/src/components/catalogue.test.tsx</files>
  <precondition>No file matching backend/alembic/versions/0006_* exists yet, and `git diff --exit-code ef336cd -- backend/alembic/versions/` exits 0 (if the parallel 261219-cut task has added a 0006, stop and report instead of numbering around it).</precondition>
  <behavior>
    - Backend test: the admin sends POST /admin/orders/{id}/status {"status":"confirmed"} for a member's placed order. The member's GET /me/notifications/unread-count then returns {"unread_count": 1}. GET /me/notifications returns one item with kind "order_status", title "Order {order_no} confirmed", order_id equal to the order id and read_at null, plus unread_count 1.
    - Backend test: a second member's GET /me/notifications returns items [] and unread_count 0. Their unread-count is 0.
    - Backend test: an illegal transition (for example placed to delivered, 409) writes no inbox row, because the row shares the commit.
    - Backend test: with make_app(notifier=RecordingNotifier(fail=True)) the confirm still leaves the inbox row (push failure is irrelevant).
    - Backend test (test_schema.py): the alembic head is "0006" and its down_revision is "0005". member_notifications exists with RLS on and no API-role privileges (lockdown_violations == []). The models match the 21 tables. A downgrade to 0005 removes only member_notifications, and the upgrade restores it.
    - Mobile test: badgeText(0) is null (badge hidden), badgeText(3) is "3", badgeText(9) is "9", badgeText(10) is "9+" and badgeText(250) is "9+".
    - Mobile test: Home with the API answering {"unread_count": 3} renders a button labelled "Notifications, 3 unread" showing "3". Pressing it calls router.push("/notifications"). With {"unread_count": 0} the label is "Notifications, 0 unread" and no badge text renders.
  </behavior>
  <action>
Backend (per D-01, D-02, D-03, D-05, D-06; tests and no-new-package / no-secret-file rules per D-10):
1. Create backend/alembic/versions/0006_member_notifications.py with revision "0006" and down_revision "0005". The docstring says revisions 0001-0005 are applied live and never edited, and that this revision is NOT applied live by the plan that adds it. Set NEW_TABLES = ("member_notifications",), because scripts/check_supabase.py reads it. Copy the `_ROLES_SQL`, `_lock_down`, `_id` and `_timestamps` helpers from 0005 verbatim. Do not import them from 0005.
   Create member_notifications with these columns:
   - id
   - member_id Uuid NOT NULL, FK `fk_member_notifications_member_id_profiles` to profiles.id ON DELETE CASCADE
   - kind Text NOT NULL
   - title Text NOT NULL
   - body Text NOT NULL
   - order_id Uuid NULL, FK `fk_member_notifications_order_id_orders` to orders.id ON DELETE SET NULL
   - read_at timestamptz NULL
   - created_at and updated_at, from `_timestamps()`
   Add these CHECKs: `ck_member_notifications_kind` (kind IN ('order_status','payment','account')), `ck_member_notifications_title_length` (length(title) BETWEEN 1 AND 120) and `ck_member_notifications_body_length` (length(body) <= 300).
   Create the index `ix_member_notifications_member_id_created_at` on member_id and created_at DESC, using sa.text("created_at DESC") as the second element. Then lock down each table in NEW_TABLES.
   downgrade(), which only ever runs on test_ schemas, drops the table with DROP TABLE IF EXISTS ... CASCADE.
   Do NOT run `alembic upgrade` and do NOT run check_supabase.py: both use the live database. Test schemas are migrated by the pytest fixtures.
2. Add class MemberNotification(TimestampMixin, Base) in backend/app/models/engagement.py, after DeviceToken, mirroring the migration exactly: the same CheckConstraint names and the same FKs with ondelete. Define the index next to the class as Index("ix_member_notifications_member_id_created_at", MemberNotification.member_id, MemberNotification.created_at.desc()), so create_all and the migration agree. Export MemberNotification from backend/app/models/__init__.py (import list and __all__).
3. Create backend/app/services/inbox.py. Import only models and `one_line` from app.services.notifications, so there is no import cycle with orders or payments. Include:
   - KINDS
   - TITLE_MAX = 120 and BODY_MAX = 300
   - add(db, *, member_id, kind, title, body, order_id=None). It only calls db.add, never commits, just like audit.record. It applies one_line and truncates to the maxima.
   - order_status_changed(db, order). It reads order.status and order.cancel_reason, uses a module-level wording table, and does nothing for statuses that have no wording (placed). The wording:
     - confirmed: "Order {no} confirmed" / "The shop has confirmed your order."
     - packed: "Order {no} packed" / "Your order has been packed."
     - dispatched: "Order {no} on its way" / "Your order has left the shop."
     - delivered: "Order {no} delivered" / "Your order has been delivered."
     - cancelled by admin: "Order {no} cancelled" / "The shop cancelled this order."
     - cancelled because it expired: "Order {no} cancelled" / "The payment did not arrive in time, so this order was cancelled."
     - cancelled by the member: write nothing.
   - unread_count(db, member_id) -> int
   - list_page(db, member_id, *, limit, before). Raise ApiError(404, "Not found", "not_found") when `before` is not one of the caller's ids. Use keyset tuple_(created_at, id) < (cursor) ordered created_at DESC, id DESC, and fetch limit+1. Return dict(items, unread_count, next_before), where next_before is the last item's id when more rows exist, else None.
4. Create backend/app/routers/inbox.py with APIRouter(prefix="/me/notifications", tags=["notifications"]).
   - Pydantic models: NotificationOut (id, kind, title, body, order_id, created_at, read_at), NotificationPageOut (items, unread_count, next_before) and UnreadCountOut (unread_count).
   - GET "" with limit = Query(20, ge=1, le=50) and before: UUID | None.
   - GET "/unread-count".
   - Every handler takes principal: Principal = Depends(require_member) and db: Session = Depends(get_db), and filters by principal.user_id only.
   Mount it in backend/app/main.py: add `inbox` to the `from app.routers import (...)` list, then call protected.include_router(inbox.router, dependencies=[Depends(require_member)]) next to devices. Add no limiter, because the app-wide default applies, and no public route.
5. Tracer writer: in backend/app/services/orders.py `_transition_order`, call inbox.order_status_changed(db, order) after audit.record and before db.commit(). Do not change anything else there.
6. Update backend/tests/test_schema.py:
   - Add "member_notifications" to EXPECTED_TABLES. Add MIGRATION_0006_TABLES and subtract it in the MIGRATION_0002_TABLES expression.
   - Include it in the "gone after downgrade" asserts of the 0001 and 0004 downgrade tests.
   - Split the 0005 head test: keep the down_revision check in the 0005 test and move the head assertion into a new test_revision_0006_follows_0005_and_is_head.
   - Add test_downgrade_to_0005_and_upgrade_again (table gone, then back, lockdown_violations == []) and a 0006 column, CHECK and index test.
   - Rename test_models_match_the_20_tables to ..._21_tables.
   This is a test file, not a migration, so editing it is allowed.
7. Create backend/tests/test_inbox.py with pytestmark = pytest.mark.db, following test_devices.py and test_admin_orders.py fixtures: an admin via make_profile(role="admin"), make_member, make_product and make_order. Write the tracer behaviours above first (RED), then implement (GREEN).

Mobile (per D-07, D-09):
8. Create mobile/src/api/notifications.ts with:
   - The InboxItem, InboxPage and UnreadCount types, matching the backend JSON field names exactly.
   - notificationsKey = ["notifications"] and unreadCountKey = ["notifications", "unread-count"].
   - useUnreadCount(): useQuery GET "/me/notifications/unread-count" through apiJson, with staleTime 0.
   Copy the header comment style of mobile/src/api/me.ts.
9. Create mobile/src/components/inbox.tsx with:
   - badgeText(count): null when count <= 0, String(count) up to 9, "9+" above 9.
   - NotificationBell({ count, onPress }): a Pressable 48x48 with accessibilityRole "button" and accessibilityLabel "Notifications, {count} unread", using the real count. Inside it, an Ionicons "notifications-outline" at size 24 in colors.white, as a decorative icon (importantForAccessibility no-hide-descendants, the same as DecorativeIcon). When badgeText is not null, a badge positioned top-right with backgroundColor colors.destructive, colors.white text, Text role "label" (14px), minWidth 20, radius.pill and testID "notification-badge".
   Use only the existing tokens.
10. In mobile/src/components/catalogue.tsx, add an optional `right?: ReactNode` prop to GradientHeaderProps. Make the business-name row a row: the Text gets flex 1, then `right`. Keep minHeight 48 and keep the "Delivering to …" label unchanged.
11. In mobile/app/(app)/(tabs)/index.tsx, call useUnreadCount() and pass `right={<NotificationBell count={unread.data?.unread_count ?? 0} onPress={() => router.push("/notifications")} />}` to GradientHeader. Refetch the count on focus with useFocusEffect from expo-router and a useCallback that calls refetch. Also refetch it in the existing pull-to-refresh Promise.all.
12. Tests (RED first): create mobile/src/components/inbox.test.tsx covering the badgeText cases and the bell label, badge and press. Render HomeScreen with the same mocks as catalogue.test.tsx (vector-icons, safe-area, linear-gradient, expo-image, supabase, AuthProvider, expo-router with useFocusEffect mocked as in src/auth/screens.test.tsx line 29, and an apiJson path router).
   Update mobile/src/components/catalogue.test.tsx in two places:
   - Its expo-router mock: add useFocusEffect, using the same screens.test.tsx pattern.
   - Its apiJson router: answer "/me/notifications/unread-count" with { unread_count: 0 }.
   Nothing else in that file changes.
   The route `/notifications` will not exist until Task 3. The push is only asserted on the mocked router, so typecheck still passes, because expo-router typed routes are not generated here. If typecheck complains, cast the href the way other files do.
  </action>
  <verify>
    <automated>backend/.venv/Scripts/python.exe -m pytest -q --require-db backend/tests/test_inbox.py backend/tests/test_schema.py && backend/.venv/Scripts/ruff.exe check backend && npm --prefix mobile run test -- src/components/inbox.test.tsx src/components/catalogue.test.tsx && npm --prefix mobile run typecheck</automated>
    <automated>grep -c '^down_revision = "0005"$' backend/alembic/versions/0006_member_notifications.py # [HEAD=error:2 EXPECT==1 @ef336cd]</automated>
    <automated>git diff --quiet ef336cd -- backend/alembic/versions/0001_initial_schema.py backend/alembic/versions/0002_catalogue_orders_settings.py backend/alembic/versions/0003_settings_thresholds_stock_reasons.py backend/alembic/versions/0004_orders_requests_counters.py backend/alembic/versions/0005_payments_invoices_promotions.py # exit status [HEAD=0 EXPECT==0 @ef336cd GUARD MUTATION: any edit to backend/alembic/versions/0005_payments_invoices_promotions.py exits 1]</automated>
  </verify>
  <done>An admin confirming a member's order leaves one unread row for that member only, in the same commit. GET /me/notifications and /me/notifications/unread-count return it to that member alone. The Home bell shows "Notifications, 1 unread" with badge "1" when the API says 1. Migration 0006 passes on test schemas (head 0006, locked down, round-trips). Migrations 0001-0005 are byte-identical to ef336cd. ruff passes, and the targeted pytest and jest files and the mobile typecheck pass.</done>
</task>

<task type="auto" tdd="true">
  <name>Task 2: every member-facing event writes a row, plus mark-read and ownership 404s</name>
  <files>backend/app/services/inbox.py, backend/app/routers/inbox.py, backend/app/services/orders.py, backend/app/services/order_expiry.py, backend/app/services/payments.py, backend/app/services/accounts.py, backend/tests/test_inbox.py, backend/tests/test_deny_by_default.py, backend/README.md</files>
  <behavior>
    - The admin cancels a placed order (POST /admin/orders/{id}/status cancelled): one row "Order {no} cancelled" / "The shop cancelled this order.". A member cancelling their own order (POST /orders/{id}/cancel) writes no row.
    - order_expiry.expire_due_orders on an overdue unpaid online order writes one row per expired order with the expiry body. Two expired orders of the same member in one sweep give two rows, and both are reachable through pagination.
    - payments.mark_paid (Razorpay paid branch) writes one kind "payment" row "Payment received for {no}". Calling it again with the same ids (the already_paid path) writes nothing more. A late payment for a cancelled order writes nothing, and so does a duplicate.
    - mark_paid_offline writes "Payment received for {no}" with the recorded-by-shop body. mark_refunded and a full refund webhook write "Refund recorded for {no}". A partial refund, or a refund that leaves the order paid, writes nothing.
    - accounts.set_credit_allowed(True) and (False) each write one kind "account" row. Setting the same value again writes nothing.
    - POST /me/notifications/read {"ids":[own_id]} sets read_at on that row only and returns {"unread_count": n}. {} (no ids) marks all of the caller's rows read and leaves other members' rows unread. An ids list containing another member's id, or an unknown id, answers 404 and changes nothing (the caller's own listed row also stays unread). {"ids": []} answers 422 and so does an unknown field. More than 100 ids answer 422.
    - GET /me/notifications?limit=0 and ?limit=51 answer 422. ?before=<other member's id> answers 404. limit=1 pages through all rows newest first with no row repeated or skipped.
    - An admin token on all three /me/notifications routes answers 403. No token answers 401. Both the deny-by-default walker and an explicit pin in test_the_walkers_see_every_known_route see the three routes.
  </behavior>
  <action>
Per D-02, D-04 and D-06:
1. In backend/app/services/inbox.py, add the remaining writers with fixed module-level wording:
   - payment_received(db, order, *, offline: bool): kind "payment", title "Payment received for {no}". The body is "Thank you. Your invoice is ready in the order." for Razorpay and "The shop recorded your payment. Your invoice is ready in the order." for offline.
   - refund_recorded(db, order): "Refund recorded for {no}" / "The shop has recorded a refund for this order."
   - credit_changed(db, member_id, allowed): kind "account", no order_id. On: "Pay later on credit is on" / "You can now choose Pay later on credit at checkout." Off: "Pay later on credit is off" / "Pay later on credit is no longer available for new orders."
   - mark_read(db, member_id, ids). For a list, first count the caller's rows whose id is in set(ids). If the count differs from len(set(ids)), raise ApiError(404, "Not found", "not_found") before any UPDATE. Then UPDATE the caller's rows (all of them when ids is None, else those ids) WHERE read_at IS NULL, setting read_at = func.now() and updated_at = func.now(). Commit and return unread_count.
   Every writer only calls db.add and never commits.
2. In backend/app/routers/inbox.py, add POST "/read" with MarkReadIn (extra="forbid"; ids: list[UUID] | None = Field(default=None, min_length=1, max_length=100)) returning UnreadCountOut with status 200. It is member-only like the other two handlers.
3. Wire the writers. Each call goes immediately before the existing db.commit() of the branch that changes state, never in an early-return branch:
   - In orders.py `_cancel_order`, only when member_id is None (admin cancel). The member's own cancel writes nothing.
   - In order_expiry.py `expire_due_orders`, inside the per-order loop after audit.record.
   - In payments.py `_mark_paid`, the final paid branch only (after invoices.issue_for_order): payment_received(offline=False). Not in the amount_mismatch, already_paid, duplicate or late branches.
   - In payments.py `_mark_paid_offline`: payment_received(offline=True).
   - In payments.py `_mark_refunded`: refund_recorded.
   - In payments.py `_refund_from_webhook`: refund_recorded only inside `if not still_paid:` (the order became refunded).
   - In accounts.py `set_credit_allowed`: credit_changed, inside `if target.credit_allowed != allowed:`.
   No notification is written in mark_failed (discretion: the Payment screen shows failures live).
4. Extend backend/tests/test_inbox.py with every behaviour above. For webhook and payment cases, reuse the fixtures and helpers of backend/tests/test_payments.py and test_admin_payments.py (FakeRazorpay and payment rows), calling the service functions directly where the existing tests do. For expiry, reuse the overdue-order setup of backend/tests/test_order_expiry.py.
5. backend/tests/test_deny_by_default.py: add ("GET", "/me/notifications"), ("GET", "/me/notifications/unread-count") and ("POST", "/me/notifications/read") to the set in test_the_walkers_see_every_known_route. Change nothing else, especially not PUBLIC_UNAUTHENTICATED_STATUS. These are not public routes.
6. backend/README.md: add a short "In-app notifications (member inbox)" subsection near the POST /me/password contract. It documents the three routes, their JSON shapes, limit/before, the 404 ownership rule and which events write a row. Add one sentence under "Upgrading the live database": migration 0006 (member_notifications) is pending live, and the orchestrator applies it only after the owner's OK, with check_supabase.py --allow-pending-upgrade before and check_supabase.py after. Until then check_supabase.py reports the live database as behind head, which is expected.
Do not read backend/.env. Do not run alembic or check_supabase.py.
  </action>
  <verify>
    <automated>backend/.venv/Scripts/python.exe -m pytest -q --require-db backend/tests/test_inbox.py backend/tests/test_deny_by_default.py backend/tests/test_orders.py backend/tests/test_order_expiry.py backend/tests/test_payments.py backend/tests/test_admin_payments.py backend/tests/test_credit.py backend/tests/test_notifications.py && backend/.venv/Scripts/ruff.exe check backend</automated>
  </verify>
  <done>Every listed event writes exactly one row in its own commit, and replays or no-op changes write none. Mark-read works for one row, a list and all rows. Foreign or unknown ids and cursors give 404 with nothing changed. Admin gets 403 and anonymous gets 401. The deny-by-default suite and the existing order, expiry, payment, credit and notification suites still pass. The README documents the API and the pending live apply of 0006.</done>
</task>

<task type="auto" tdd="true">
  <name>Task 3: Notifications screen, mark read, push-arrival refresh and the full mobile gate</name>
  <files>mobile/src/api/notifications.ts, mobile/src/components/inbox.tsx, mobile/app/(app)/notifications.tsx, mobile/app/(app)/_layout.tsx, mobile/src/notifications/register.ts, mobile/src/notifications/register.test.ts, mobile/src/components/inbox.test.tsx</files>
  <behavior>
    - While GET /me/notifications is pending, the screen shows Skeleton. On failure it shows ErrorState for "your notifications", and Retry refetches. With no items it shows EmptyState "No notifications yet".
    - Items are grouped under day headings, newest first: "Today", "Yesterday" and otherwise formatDate. Unread rows show a dot (testID "unread-dot") and a bold title. Read rows have no dot.
    - Tapping an unread row with order_id POSTs /me/notifications/read with {"ids":[id]} and then calls router.push("/order/{order_id}"). Tapping a read row with order_id only navigates. Tapping a row without order_id only marks it read. An order_id that fails isOrderId is never pushed.
    - "Mark all read" (header right, at least 48 high) appears only when unread_count > 0 and POSTs /me/notifications/read with {}. After success the unread-count cache equals the response.
    - Reaching the list end with next_before set fetches "/me/notifications?limit=20&before={id}".
    - The screen root has paddingTop equal to insets.top, and the ScreenHeader is titled "Notifications" with back to "Home".
    - register.ts attachNotificationReceived(cb) calls cb when expo-notifications reports a received notification. It returns an unsubscribe function, and does nothing and loads nothing in Expo Go.
  </behavior>
  <action>
Per D-04, D-08 and D-09, and D-10 (jest tests, no new packages, order/[id].tsx and the cart API untouched):
1. Extend mobile/src/api/notifications.ts:
   - useNotifications(): useInfiniteQuery with queryKey [...notificationsKey, "list"], initialPageParam null, and queryFn apiJson of "/me/notifications?limit=20" plus "&before=" + encodeURIComponent(pageParam) when set. getNextPageParam returns last.next_before ?? undefined.
   - useMarkRead(): useMutation. mutationFn(ids?: string[]) POSTs "/me/notifications/read" with a JSON body of { ids } or {} and the same Content-Type header style as usePlaceOrder. onSuccess calls queryClient.setQueryData(unreadCountKey, result), then invalidateQueries for the list key.
2. Extend mobile/src/components/inbox.tsx:
   - groupByDay(items, now = new Date()) returns sections [{ title, data }], newest first, titled "Today", "Yesterday" or formatDate(created_at).
   - NotificationRow({ item, onPress }) is a Pressable with minHeight 64, colors.card and the shadow.card token. It shows:
     - an 8x8 colors.accent dot with testID "unread-dot" when read_at is null
     - the title in Text role "bodyStrong" when unread, else "body"
     - the body in role "small" muted
     - formatDateTime(created_at) in role "small" muted
   Its accessibilityLabel is "{title}. {body}. {Unread or Read}". All text is 14px or larger and uses tokens only.
3. Create mobile/app/(app)/notifications.tsx, modelled on mobile/app/(app)/(tabs)/orders.tsx. Its root View has flex 1, colors.cream and paddingTop insets.top (the 658a46c pattern).
   - Add ScreenHeader title "Notifications" with backLabel "Home" and onBack router.back().
   - Header `right`: a "Mark all read" Pressable (accessibilityRole "button", minHeight 48, Text role "label" colors.accent), shown when the first page's unread_count is above 0 and disabled while the mutation is pending.
   - Body states: isPending gives Skeleton rows 5. No data gives ErrorState things="your notifications". No items gives EmptyState with icon "notifications-outline", title "No notifications yet" and body "Updates about your orders and payments will appear here.". Otherwise a SectionList from groupByDay with pull to refresh, onEndReached guarded like orders.tsx loadMore, and section headers in Text role "label" muted.
   - Row press: if unread, call markRead.mutate([id]). Then, if order_id passes isOrderId (imported from src/api/orders; do not edit that file), call router.push(`/order/${order_id}`).
   - Refetch the list in useFocusEffect.
   Do not edit mobile/app/(app)/order/[id].tsx.
4. In mobile/src/notifications/register.ts, add an exported attachNotificationReceived(onReceive: () => void): () => void. It mirrors attachNotificationTaps: return a no-op when pushUnavailable(), lazily load via loadNotifications(), subscribe with Notifications.addNotificationReceivedListener(() => onReceive()), wrap everything in try/catch, and keep a cancelled flag plus subscription.remove() on unsubscribe. It never logs.
   Extend the expo-notifications mock in mobile/src/notifications/register.test.ts with addNotificationReceivedListener. Test three cases: the callback fires, unsubscribe removes it, and the Expo Go path loads nothing.
5. In mobile/app/(app)/_layout.tsx, inside the existing member-only useEffect (or a sibling effect with the same `member` guard), call attachNotificationReceived(() => void queryClient.invalidateQueries({ queryKey: notificationsKey })) and return its unsubscribe in the cleanup. Do not change the Stack screens.
6. Extend mobile/src/components/inbox.test.tsx (RED first) with every screen behaviour above. Render NotificationsScreen with a QueryClient (retry false), a mocked apiJson path router, mocked expo-router (useRouter plus useFocusEffect) and a safe-area mock returning top 24 (assert the root style paddingTop 24).
7. Run the full mobile gate below. If `expo start` was ever run and rewrote mobile/tsconfig.json, restore it with `git checkout -- mobile/tsconfig.json` and never commit that change. Do not read mobile/.env.local.
  </action>
  <verify>
    <automated>npm --prefix mobile run typecheck && npm --prefix mobile run lint && npm --prefix mobile run test && npm --prefix mobile run bundle && npm --prefix mobile run check:secrets</automated>
    <automated>grep -c 'paddingTop: insets.top' "mobile/app/(app)/notifications.tsx" # [HEAD=error:2 EXPECT>=1 @ef336cd]</automated>
    <automated>git diff --quiet ef336cd -- mobile/package.json mobile/package-lock.json backend/requirements.txt backend/requirements-dev.txt backend/constraints.txt admin/ # exit status [HEAD=0 EXPECT==0 @ef336cd GUARD MUTATION: adding any dependency to mobile/package.json or any edit under admin/ exits 1]</automated>
  </verify>
  <done>The bell opens a Notifications screen. It clears the status bar, groups rows by day newest first, shows unread dots, marks a row read and opens its order on tap, and has a working "Mark all read". Skeleton, error and empty states render. A received push and a Home focus both refresh the badge. All five mobile checks pass (typecheck, lint, full jest suite, android bundle, check:secrets). No package manifest or lockfile changed.</done>
</task>

</tasks>

<threat_model>
## Trust Boundaries

| Boundary | Description |
|----------|-------------|
| member app -> API | Untrusted ids, cursors and limits arrive on /me/notifications* |
| admin panel / Razorpay webhook / expiry sweep -> DB | Server-side events that now also write inbox rows |
| Supabase REST (anon/authenticated roles) -> DB | Must see nothing of the new table |
| push payload -> member app | A received push only triggers a refetch; its content is not trusted |

## STRIDE Threat Register

| Threat ID | Category | Component | Severity | Disposition | Mitigation Plan |
|-----------|----------|-----------|----------|-------------|-----------------|
| T-261219-cur-01 | Information disclosure | routers/inbox.py GET list/count | high | mitigate | Every query is filtered by principal.user_id only. A `before` cursor that is not the caller's gives 404. Tested with a second member in test_inbox.py. |
| T-261219-cur-02 | Tampering | POST /me/notifications/read | medium | mitigate | Ownership count before UPDATE. Any foreign or unknown id gives 404 with no row changed. The UPDATE also carries member_id = caller. Tested. |
| T-261219-cur-03 | Elevation of privilege | all three routes | high | mitigate | Mounted on `protected` with require_member, so anonymous gets 401, admin 403 and must-change is gated. test_deny_by_default.py walks them and pins them. No public route is added. |
| T-261219-cur-04 | Information disclosure | member_notifications via Supabase REST | high | mitigate | Migration 0006 enables RLS with no policies and revokes all API-role privileges (the copied `_lock_down`). lockdown_violations == [] is asserted in test_schema.py. check_supabase verifies it live when the orchestrator applies it. |
| T-261219-cur-05 | Tampering | inbox writers vs status/payment commits | medium | mitigate | The writers only call db.add, so the row shares the event's single commit. A refused transition writes no row and a replayed webhook writes no second row. Both are tested. |
| T-261219-cur-06 | Denial of service | list and read endpoints | low | mitigate | limit is 1-50 and ids 1-100 (422 otherwise). The app-wide default rate limiter applies. An index on (member_id, created_at DESC) serves the queries. |
| T-261219-cur-07 | Tampering (injection) | notification text | low | mitigate | Titles and bodies come from fixed server templates plus the server-generated order_no. one_line is applied, lengths are capped and DB CHECKs enforce them. The app renders plain Text only, with no links or HTML. |
| T-261219-cur-08 | Spoofing | row tap / order_id navigation | low | mitigate | order_id must pass isOrderId before router.push. The order screen loads through the authenticated API, which gives 404 for other members' orders. |
| T-261219-cur-09 | Repudiation / integrity | live schema change | medium | mitigate | This plan never runs alembic or check_supabase. Migration 0006 is tested on test_ schemas only. The orchestrator applies it live after the owner's OK, with check_supabase before (--allow-pending-upgrade) and after. 0001-0005 diff gate. |
| T-261219-cur-10 | Information disclosure | secrets | medium | mitigate | backend/.env, mobile/.env.local and admin/.env.local are never read. The push token is never logged. check:secrets runs in the Task 3 gate. |
| T-261219-cur-SC | Tampering | npm/pip installs | high | mitigate | No package is installed or upgraded. A git diff gate on package.json, lockfiles and the requirements/constraints files must exit 0. |
</threat_model>

<verification>
- Backend (from the repo root): `backend/.venv/Scripts/python.exe -m pytest -q --require-db backend/tests/test_inbox.py backend/tests/test_schema.py backend/tests/test_deny_by_default.py backend/tests/test_orders.py backend/tests/test_order_expiry.py backend/tests/test_payments.py backend/tests/test_admin_payments.py backend/tests/test_credit.py backend/tests/test_notifications.py` passes. `backend/.venv/Scripts/ruff.exe check backend` passes (HEAD baseline: All checks passed).
- Mobile: `npm --prefix mobile run typecheck`, `lint`, `test`, `bundle` and `check:secrets` all pass.
- Preservation: `git diff --exit-code ef336cd -- backend/alembic/versions/000{1..5}_*.py` (the five named files) exits 0. The same diff on the package manifests, lockfiles and requirements files exits 0. Nothing under admin/ changed (`git diff --exit-code ef336cd -- admin/` exits 0). Neither mobile/app/(app)/order/[id].tsx nor the cart API files changed.
- Live DB untouched: the executor's SUMMARY states that alembic upgrade and check_supabase.py were not run, and that applying 0006 live is the orchestrator's follow-up after the owner's OK.
</verification>

<success_criteria>
- A member whose order the shop confirms sees the Home bell badge go to 1 (on the next focus or push), opens Notifications, taps the row, lands on the order, and the badge returns to 0.
- Each listed order, payment and account event yields exactly one row for the right member only. Ownership violations give 404 and change nothing.
- No new public route, no new package, no admin change. Migrations 0001-0005 are unchanged. 0006 is tested on test schemas and not applied live.
- The targeted backend pytest files and all five mobile checks are green.
</success_criteria>

<output>
Create `.planning/quick/261219-cur-member-notification-bell-with-in-app-inb/261219-cur-SUMMARY.md` when done. It must state:
- the test counts
- that migration 0006 is NOT applied live, with the exact follow-up commands for the orchestrator (check_supabase.py --allow-pending-upgrade, alembic upgrade head, check_supabase.py), to run only after the owner's OK
- which events write rows and which deliberately do not

Leave AGENTS.md "Current status" and STATE.md to the orchestrator, because parallel quick task 261219-cut runs on the same branch.
</output>
