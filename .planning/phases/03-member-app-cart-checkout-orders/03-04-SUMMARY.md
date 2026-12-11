---
phase: 03-member-app-cart-checkout-orders
plan: 04
subsystem: api
tags: [fastapi, smtp, expo-push, background-tasks, notifications, device-tokens]

requires:
  - phase: 03-member-app-cart-checkout-orders
    provides: POST /orders placement (03-02), admin status change transition_order (03-03), DeviceToken and BusinessSettings models
provides:
  - New-order e-mail to business_settings.alert_email after commit (SMTP, or a content-free no-op when SMTP is not set)
  - Expo push to each of the member's devices on every admin status change, with the UI-SPEC copy
  - PUT /me/device and POST /me/device/remove for the app's push token
  - DeviceNotRegistered clean-up on a short-lived session of its own
  - backend/scripts/send_test_email.py, the owner's one-line SMTP check
affects: [03-06 account approval e-mail (AccountApprovedEvent, Notifier.account_approved), 03-17 mobile token registration, 03-09 admin panel]

actuals:
  tokens: 40000
  tasks: 3
  commits: 4
plan_head_before: 610bd6e6b9922c6a7e453a66855c2f545e2600ba
plan_head_after: cecbb2fb13427d5c0c40523812e84bb5130bcd5c

tech-stack:
  added: []
  patterns:
    - "Notifier seam like auth_admin: protocols + adapters + build_notifier; create_app(notifier=None) -> app.state.notifier; conftest always passes a RecordingNotifier"
    - "Events are frozen dataclasses of plain values; routers queue run_safely(notifier.method, event) so no request Session reaches a task and nothing a task raises can escape"

key-files:
  created:
    - backend/app/services/notifications.py
    - backend/app/routers/devices.py
    - backend/scripts/send_test_email.py
    - backend/tests/test_notifications.py
    - backend/tests/test_devices.py
  modified:
    - backend/app/core/config.py
    - backend/app/main.py
    - backend/app/routers/orders.py
    - backend/app/routers/admin_orders.py
    - backend/tests/conftest.py
    - backend/tests/fakes.py
    - backend/.env.example

key-decisions:
  - "A member cancelling their own order sends no push (the member is the one acting); an admin cancel does (plan: Claude's discretion)"
  - "Every background notification goes through run_safely, a second line of defence on top of the Notifier's own try/except, so even a notifier that raises cannot produce an error after the response"
  - "A status with no copy in PUSH_BODIES (for example placed) sends nothing"
  - "SMTP_FROM is validated as a plain address; hide_input_in_errors keeps rejected values out of the error text"

patterns-established:
  - "Tests assert no secret, address, subject, body or token appears in caplog, and that failure logs hold the exception class name only"

requirements-completed: []

coverage:
  - id: D1
    description: "A newly placed order queues exactly one NewOrderEvent after commit; refused placements and idempotent replays queue nothing"
    requirement: "NTF-02"
    verification:
      - kind: integration
        ref: "backend/tests/test_notifications.py::test_placing_an_order_queues_one_owner_e_mail_after_commit"
        status: pass
    human_judgment: false
  - id: D2
    description: "SMTP sender: STARTTLS or SSL, login, one message, 10 s timeout; subject is one line and capped; no SMTP settings gives a no-op that logs only 'e-mail not configured'"
    requirement: "NTF-02"
    verification:
      - kind: unit
        ref: "backend/tests/test_notifications.py (SMTP sender, header injection and no-op tests)"
        status: pass
    human_judgment: false
  - id: D3
    description: "Admin status change pushes title 'Order update', the UI-SPEC body, data {orderId, type}, channel 'orders' to each device, in batches of 100; DeviceNotRegistered deletes that token"
    requirement: "NTF-01"
    verification:
      - kind: integration
        ref: "backend/tests/test_notifications.py (status push and ExpoPushSender tests over httpx.MockTransport)"
        status: pass
    human_judgment: false
  - id: D4
    description: "PUT /me/device and POST /me/device/remove: member only, token format checked, token moves to the latest caller, remove deletes only the caller's own row"
    requirement: "NTF-01"
    verification:
      - kind: integration
        ref: "backend/tests/test_devices.py"
        status: pass
    human_judgment: false
  - id: D5
    description: "A failing or slow mail or push service never fails an order or a status change; logs hold exception class names only"
    requirement: "NTF-02"
    verification:
      - kind: integration
        ref: "backend/tests/test_notifications.py::test_a_broken_notifier_cannot_fail_or_undo_an_order"
        status: pass
    human_judgment: false
  - id: D6
    description: "A real e-mail reaches the owner and a real push reaches a phone"
    requirement: "NTF-01, NTF-02"
    verification:
      - kind: manual
        ref: "Owner action: add SMTP values to backend/.env, run backend/scripts/send_test_email.py --to <address>; Expo dev build signed in, then an admin status change"
        status: not-run
    human_judgment: true

duration: 55min
completed: 2026-12-10
status: complete
---

# Phase 3 Plan 04: E-mail and push notifications, and device tokens Summary

**A placed order e-mails the owner and an admin status change pushes to the retailer's phones, both after commit in background tasks that can never fail or slow an order; with no SMTP account the e-mail sender is a content-free no-op.**

## Performance

- **Duration:** about 55 min, most of it waiting for DB test runs
- **Completed:** 2026-12-10
- **Tasks:** 3 (1 tracer, 2 TDD)
- **Files:** 12 created or modified in `backend/` plus this SUMMARY

## Accomplishments

- `app/services/notifications.py`: `NewOrderEvent`, `StatusEvent`, `AccountApprovedEvent` (frozen, plain values), `EmailSender` and `PushSender` protocols, `NoopEmailSender`, `SmtpEmailSender` (stdlib `smtplib`, STARTTLS on 587 or SSL on 465, 10 s timeout, `EmailMessage`, subject stripped of control characters and capped at 150), `ExpoPushSender` (batches of at most 100, ticket check), `Notifier` (`order_placed`, `order_status_changed`, `account_approved`, each catching every exception and logging the class name only), `build_notifier`, `build_email_sender`, `run_safely`.
- `POST /orders` queues `order_placed` only for a newly created order (not for a replay of the same Idempotency-Key, not for a refused cart). The event carries the order number, the member's business name, the line count, the total as "4914.00" and the alert address.
- `POST /admin/orders/{id}/status` queues `order_status_changed` with the member's token strings after the move is committed (confirmed, packed, dispatched, delivered and the admin cancel). A member cancelling their own order pushes nothing.
- `PUT /me/device` (upsert on the unique token, moving ownership to the caller) and `POST /me/device/remove` (deletes only the caller's row, unknown token is not an error), both 204, member only, `extra="forbid"`, token pattern `^(ExponentPushToken|ExpoPushToken)\[[A-Za-z0-9_-]{10,}\]$`.
- A `DeviceNotRegistered` ticket deletes that token through `sessionmaker()` (its own short-lived session), never the request session.
- Settings: `SMTP_HOST`, `SMTP_PORT` (1..65535), `SMTP_SECURITY` (starttls or ssl), `SMTP_USERNAME`, `SMTP_PASSWORD` (SecretStr), `SMTP_FROM` (must look like an address), `EXPO_PUSH_URL` (https only), property `smtp_configured`. Names added to `backend/.env.example` with no values.
- `create_app(..., notifier=None)` sets `app.state.notifier`; `make_app` in conftest always passes a `RecordingNotifier`, so no test reaches SMTP or the Expo service.
- `backend/scripts/send_test_email.py --to <address>` prints one of three fixed lines (not set up, sent, failed with the class name) and never a host, user name, password or address.

## Task Commits

1. **Task 1: tracer, a placed order e-mails the owner after commit** - `1842184` (feat)
2. **Task 2 RED: status push, device routes, clean-up tests** - `e1a8e06` (test)
3. **Task 2 GREEN: push on every admin status change, device token routes, dead-token clean-up** - `4034666` (feat)
4. **Task 3: failure isolation, log hygiene, owner SMTP script, .env.example names** - `cecbb2f` (feat)

**Plan metadata:** the docs commit that holds this SUMMARY, STATE.md, state.json and ROADMAP.md.

## Verification

- `pytest test_notifications.py test_orders.py --require-db`: 36 passed, 0 skipped (after Task 1)
- `pytest test_notifications.py test_devices.py test_admin_orders.py test_deny_by_default.py --require-db`: 160 passed, 0 skipped (after Task 2)
- `pytest test_notifications.py --require-db`: 49 passed, 0 skipped (after Task 3)
- `pytest backend/tests --require-db`: 1013 passed, 0 skipped, 0 failed (15 min 45 s)
- `ruff check backend --no-cache`: All checks passed
- `git diff --quiet 2e2ba0b -- backend/requirements.txt backend/constraints.txt` exits 0: no package added
- No test opens a real SMTP or HTTP connection: the app is built with `RecordingNotifier`, SMTP is a fake class and the Expo service is `httpx.MockTransport`
- No migration, no live database change; backend/.env never read, printed or committed

## Decisions Made

See key-decisions above. The contract in the plan's interfaces block was followed as written, plus `run_safely` and `build_email_sender`, which are additions.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 2 - Missing critical functionality] `run_safely` wrapper around every queued task**
- **Found during:** Task 3 (writing the "RecordingNotifier(fail=True) still returns 201" test)
- **Issue:** The plan relies on the real `Notifier` catching everything. A background task that raises after the response is still reported as a server error by the test client and by the ASGI server, so any notifier other than the real one (or a future bug) could surface an error for a finished order.
- **Fix:** `notifications.run_safely(task, *args)` catches anything and logs the class name; the two routers queue `run_safely(notifier.method, event)`. The plan's grep patterns (`order_placed`, `order_status_changed`, `add_task`) still match.
- **Files modified:** backend/app/services/notifications.py, backend/app/routers/orders.py, backend/app/routers/admin_orders.py
- **Committed in:** cecbb2f

**2. [Rule 1 - Bug, lint] Two over-long lines and one S105 false positive**
- **Found during:** Tasks 1 and 2 (ruff)
- **Fix:** Wrapped the lines; `# noqa: S105` on the token regex constant, which is a pattern and not a secret.
- **Committed in:** 1842184, 4034666

---

**Total deviations:** 2 minor. No scope change, no new package, no migration, no live database change.

**Process note:** Task 2's behaviour tests were committed first and failed at import (the push classes did not exist yet), then the implementation made them pass. Task 3's tests were written together with the `run_safely` change, so they were not run red separately.

**Header-injection test wording:** the plan asks for "a single-line subject without 'Bcc'". Stripping control characters turns "Evil\r\nBcc: x" into the harmless one-line text "Evil Bcc: x", so the test asserts what matters: no CR or LF in the subject and no `Bcc` header on the message.

## Known Stubs

None.

## Threat Flags

None. The new surface is covered by T-03-20 to T-03-26 in the plan's threat model: `EmailMessage` plus control-character stripping and the 150-character cap (T-03-20), `SecretStr` and class-name-only logs with caplog tests (T-03-21), background tasks with 10 s timeouts and `run_safely` (T-03-22), token upsert that moves ownership (T-03-23), `require_member` and own-row delete (T-03-24), no token in any log (T-03-25), plain-value events and a session of the clean-up's own (T-03-26).

## Issues Encountered

- The full backend suite takes about 15 minutes, so verification ran in the background.
- Scripted text edits on Windows rewrite some files with LF; the repository is on `core.autocrlf=true`, so commits are unaffected.

## User Setup Required

None for the code. To receive real e-mail (owner action, later): add `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURITY`, `SMTP_USERNAME`, `SMTP_PASSWORD` (a Gmail app password or a Brevo SMTP key) and `SMTP_FROM` to `backend/.env`, then run `backend/.venv/Scripts/python backend/scripts/send_test_email.py --to <your address>`. Real push needs the Expo development build and an EAS project id (plan 03-17 and the end-of-phase owner test). Until then the e-mail sender logs "e-mail not configured" and push has no tokens to send to.

## Next Phase Readiness

- 03-06 can call `notifier.account_approved(AccountApprovedEvent(email, username, business_name))` (the method exists and sends no password) and should delete a member's `device_tokens` on deactivation.
- 03-17 can register and remove its token through `PUT /me/device` and `POST /me/device/remove`.
- Requirements: NTF-01 and NTF-02 were NOT ticked in REQUIREMENTS.md. This plan is the server half; NTF-01 is also listed by 03-06 and 03-17 (token registration and the tap on the phone) and NTF-02 by 03-09 (admin panel badge), and both need the owner's real SMTP account and a dev build to be proven end to end. `AUTH-08` was not ticked, as instructed.

## Self-Check: PASSED

- FOUND: backend/app/services/notifications.py, backend/app/routers/devices.py, backend/scripts/send_test_email.py, backend/tests/test_notifications.py, backend/tests/test_devices.py
- FOUND commits: 1842184, e1a8e06, 4034666, cecbb2f
