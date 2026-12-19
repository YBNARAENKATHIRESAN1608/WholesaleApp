---
phase: quick-261219-cur
plan: 01
subsystem: notifications
tags: [inbox, notification-bell, migration-0006, fastapi, expo]
requires: []
provides:
  - member_notifications table (migration 0006, test schemas only)
  - GET /me/notifications, GET /me/notifications/unread-count, POST /me/notifications/read
  - Home bell with unread badge and the Notifications screen
affects: [backend orders, payments, order expiry, accounts services; mobile Home header]
tech-stack:
  added: []
  patterns: [writers only db.add so the row shares the event's commit, keyset paging on (created_at, id)]
key-files:
  created:
    - backend/alembic/versions/0006_member_notifications.py
    - backend/app/services/inbox.py
    - backend/app/routers/inbox.py
    - backend/tests/test_inbox.py
    - mobile/src/api/notifications.ts
    - mobile/src/components/inbox.tsx
    - mobile/src/components/inbox.test.tsx
    - mobile/app/(app)/notifications.tsx
  modified:
    - backend/app/models/engagement.py
    - backend/app/models/__init__.py
    - backend/app/main.py
    - backend/app/services/orders.py
    - backend/app/services/order_expiry.py
    - backend/app/services/payments.py
    - backend/app/services/accounts.py
    - backend/tests/test_schema.py
    - backend/tests/test_deny_by_default.py
    - backend/README.md
    - mobile/src/components/catalogue.tsx
    - mobile/src/components/catalogue.test.tsx
    - mobile/app/(app)/(tabs)/index.tsx
    - mobile/app/(app)/_layout.tsx
    - mobile/src/notifications/register.ts
    - mobile/src/notifications/register.test.ts
decisions:
  - "Inbox writers only db.add (like audit.record), so a row is written in the same commit as its event and a refused or rolled-back event leaves no row"
  - "Keyset paging on (created_at DESC, id DESC) with the last row's id as the before cursor"
  - "A member's own cancel, failed Razorpay attempts, late/duplicate payments, partial refunds and replayed webhooks write no row"
status: complete
metrics:
  tasks: 3
  commits: 3
  plan_head_before: ef336cd8f639f6437ddf7417817837c05a408881
  plan_head_after: cb2bfd264a08e4761d8a0fc67b90c79dcbdf4545
  completed: 2026-12-19
actuals:
  tasks: 3
  commits: 3
---

# Phase quick-261219-cur Plan 01: Member notification bell with in-app inbox Summary

Members now see a bell with an unread badge on the Home header and a Notifications screen. Every member-facing order, payment and credit event writes one short plain-English inbox row in the same database commit as the event, so the inbox works with or without push or e-mail.

## Migration 0006 is NOT applied live

Migration `0006_member_notifications` was only tried on throwaway `test_` schemas (by pytest). `alembic upgrade` and `check_supabase.py` were not run, so the live Supabase database is still at 0005. `check_supabase.py` will report it as behind head until the owner's OK. After the owner's OK the orchestrator runs, in this order:

```
backend\.venv\Scripts\python backend\scripts\check_supabase.py --allow-pending-upgrade
backend\.venv\Scripts\python -m alembic -c backend\alembic.ini upgrade head
backend\.venv\Scripts\python backend\scripts\check_supabase.py
```

Both `check_supabase.py` runs must end with `ALL CHECKS PASSED`. Until 0006 is live, `/me/notifications*` on the live server would fail (the table does not exist), so the member app's bell shows no badge and the Notifications screen shows its error state. Apply it before the owner tests the bell on the phone.

## Which events write a row

One row each, in the event's own commit:
- the shop confirms, packs, dispatches or delivers an order ("Order {no} confirmed / packed / on its way / delivered")
- the shop cancels an order ("Order {no} cancelled", "The shop cancelled this order.")
- an unpaid online order expires ("Order {no} cancelled", "The payment did not arrive in time...")
- a payment is received: Razorpay (checkout or webhook), or recorded by the shop ("Payment received for {no}")
- a refund is recorded: by the shop, or a full refund from the Razorpay webhook ("Refund recorded for {no}")
- the shop switches Pay later on credit on or off for the member (kind "account", no order)

Deliberately no row for: the member's own cancel, a failed Razorpay attempt (the Payment screen shows it live), a late or duplicate payment (owner-review cases), a partial refund, a replayed webhook (`already_paid`, `already_refunded`), a credit switch that changes nothing, and the `placed` status.

## What was built

- Backend: migration 0006 (RLS on, no policies, CHECKs on kind/title/body, index on member_id and created_at DESC, FK CASCADE to profiles and SET NULL to orders), `MemberNotification` model, `services/inbox.py` (writers and readers), `routers/inbox.py` mounted on the member-only `protected` router (no public route, default rate limit applies), writers wired into `_transition_order`, admin `_cancel_order`, `expire_due_orders`, `_mark_paid`, `_mark_paid_offline`, `_mark_refunded`, `_refund_from_webhook` and `set_credit_allowed`. README documents the API and the pending live apply.
- Mobile: `useUnreadCount`, `useNotifications`, `useMarkRead`; `NotificationBell` (48x48, label "Notifications, N unread", red badge hidden at 0 and "9+" above 9) in the Home `GradientHeader` right slot, refetched on focus and on pull to refresh; the Notifications screen (insets.top padding, day groups, unread dots, Mark all read, paging, Skeleton, ErrorState, EmptyState, tap marks read and opens `/order/{id}` only for a valid order id); `attachNotificationReceived` in `register.ts` (no-op in Expo Go) invalidates the notifications queries when a push arrives, wired in `app/(app)/_layout.tsx`.

## Test results

- `test_inbox.py` 25 passed (writers, no-write cases, ownership 404s, paging, validation, 401/403 and must-change-password gating).
- `test_schema.py` 41 passed (head 0006 follows 0005, columns, CHECKs, index, FKs, lockdown, downgrade to 0005 and upgrade again; 21 tables).
- Combined backend run: test_inbox, test_deny_by_default, test_orders, test_order_expiry, test_payments, test_admin_payments, test_credit, test_notifications, test_admin_orders, test_admin_members: 390 passed (17m51s). `ruff check backend`: All checks passed.
- Mobile: typecheck clean, lint clean (oxlint), full jest 404 passed in 12 suites (was 384; +16 inbox, +4 register), `npm run bundle` exported the android bundle, `check:secrets` "no secrets found".
- Guards: migrations 0001 to 0005 byte-identical to ef336cd; `git diff` on package manifests, lockfiles, requirements files and `admin/` is empty. No package was installed.

## Deviations from Plan

None that changed behaviour. Small notes:
- The POST `/me/notifications/read` route and its pydantic model were added in Task 1 (with the other routes) rather than Task 2; Task 2 added its tests.
- The deny-by-default pins for the three routes were added in the Task 1 commit so that commit's suite stayed green.
- The badge text is not hidden from the accessibility tree (RNTL excludes hidden elements from queries); the bell button carries an explicit accessibilityLabel, so screen readers read only the label.

## Known Stubs

None.

## Threat Flags

None: no new surface beyond the three member-only routes in the plan's threat model.

## Notes for the orchestrator

- `mobile/tsconfig.json` was not modified in the working tree and was not committed. `mobile/dist/` was produced by the bundle check and is git-ignored.
- AGENTS.md and STATE.md were left to the orchestrator as the plan asked.
- Phone check after 0006 is live: have the admin confirm a placed order for `ramesh`; the Home bell should show 1, the Notifications screen should list it, and tapping it opens the order and returns the badge to 0.

## Self-Check: PASSED

Files created and commits 372975b, d711157 and cb2bfd2 exist on gsd/quick-261219-bell-reorder.
