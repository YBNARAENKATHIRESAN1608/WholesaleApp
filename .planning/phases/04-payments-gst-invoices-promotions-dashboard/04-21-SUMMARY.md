---
phase: 04-payments-gst-invoices-promotions-dashboard
plan: 21
subsystem: testing
tags: [audit, pytest, route-walk, canary, razorpay, readme, phase-gate]

requires:
  - phase: 04-payments-gst-invoices-promotions-dashboard
    provides: "Every Phase 4 mutating admin route (04-02 to 04-16), the audit action list (04-08) and the admin and mobile screens (04-10 to 04-20)"
provides:
  - "backend/tests/test_audit_sweep.py: every mutating /admin route (28 found by the walk) is called for real and must write its audit row; a route added later fails until it has a recipe"
  - "Canary: an extra unaudited /admin route is reported as unregistered, and once registered as 'no audit row' (also when the row is for another entity)"
  - "Owner run guides: 'Razorpay (test mode)' in backend/README.md and 'Paying with Razorpay test keys' in mobile/README.md"
  - "The one full phase gate: backend, admin and mobile suites and every check, with the last line of each recorded below"
affects: [04-verification, phase-5-deploy, owner-uat]

actuals:
  tokens: 8600
  tasks: 2
  commits: 5
plan_head_before: 4514fd74e11b6fc0712279e87e50010fa2541520
plan_head_after: da99fc619b40a0e9e8a6512c7bee28f80c41a563

tech-stack:
  added: []
  patterns:
    - "Route-walk sweep: a registry (RECIPES) must equal the live route set; each recipe seeds data, sends one valid request and names the audit action and entity it must produce"
    - "Canary routes built on the same walker helpers prove the sweep fails on the mistake it guards"

key-files:
  created:
    - backend/tests/test_audit_sweep.py
  modified:
    - backend/README.md
    - mobile/README.md
    - backend/tests/test_payment_status.py
    - admin/src/auth/LoginPage.test.tsx
    - admin/src/pages/orders/api.ts

key-decisions:
  - "The sweep checks the audit rows written by the one request under test only (the ids present just before it are remembered), so seeding calls cannot satisfy a recipe"
  - "Every real route already wrote its audit row: no route code was changed by this plan"
  - "The CSV import recipe expects product.import_create with the new product's id (the batch row product.import is written as well)"
  - "orders/api.ts now imports DASHBOARD_KEY from dashboard/api.ts (the optional tidy-up from 04-13); dashboard/api.ts only imports a type from orders/api.ts, so there is no cycle"

patterns-established:
  - "A route that writes to the database is registered in RECIPES in the same change that adds it"

requirements-completed: [ADM-03, PAY-01]

coverage:
  - id: D1
    description: "Every mutating /admin route is registered, called with a valid request on a test_ schema and writes at least one new audit row with the expected action and entity id"
    requirement: ADM-03
    verification:
      - kind: unit
        ref: "backend/tests/test_audit_sweep.py (33 tests: walk, registry equality, 28 per-route checks, dry-run, 2 canaries)"
        status: pass
    human_judgment: false
  - id: D2
    description: "Canary: an unaudited extra admin route is caught both as unregistered and as 'no audit row' (including a row for another entity)"
    requirement: ADM-03
    verification:
      - kind: unit
        ref: "backend/tests/test_audit_sweep.py#test_canary_*"
        status: pass
    human_judgment: false
  - id: D3
    description: "Plain-English owner guides for Razorpay test mode on the computer and the phone (keys, automatic capture, webhook events, tunnel, test card, business details)"
    requirement: PAY-01
    verification:
      - kind: other
        ref: "grep of the two headings and RAZORPAY_KEY_ID in backend/README.md; no secret value in either file"
        status: pass
    human_judgment: true
    rationale: "The owner follows the steps with real test keys (the UAT list below)"
  - id: D4
    description: "Full phase gate: backend, admin and mobile suites, build, lint, secrets and approved-package checks, mobile audit gate and the live Supabase check all pass"
    requirement: PAY-01
    verification:
      - kind: other
        ref: "Gate results table below"
        status: pass
    human_judgment: false

duration: 105min
completed: 2026-12-11
status: complete
---

# Phase 4 Plan 21: Audit sweep, full phase gate and Razorpay run guides Summary

**A test now proves that all 28 mutating admin routes write their audit row (and a canary proves the test would catch one that does not), the whole phase passes every suite once, and the owner has plain-English guides for paying with Razorpay test keys.**

## Accomplishments

- `backend/tests/test_audit_sweep.py` (marked `db`): `mutating_admin_routes(app)` walks a freshly built app with the same walker helpers as `test_deny_by_default.py`; `RECIPES` holds one recipe per route. Test A fails with a message listing missing and extra routes. Test B (one per route) seeds what it needs, sends one real valid request (status 200, 201 or 204), and asserts a new audit row with the expected action (always in `AUDIT_ACTIONS`) and the expected entity id. Test C proves the CSV import dry-run writes no audit row and changes no product.
- Canary: an extra `POST /admin/zz-canary` behind `require_admin` that changes nothing is reported as "no recipe" by the registry check and, once given a recipe, as "no audit row"; a second canary route that writes a row for another entity is also reported.
- All 28 routes already wrote their audit rows, so no route code was changed.
- `backend/README.md` "Razorpay (test mode)": free account, stay in Test mode, test key id and secret into `backend\.env` only, automatic capture, webhook for `payment.captured`, `order.paid`, `payment.failed`, `refund.processed` with your own secret, a free tunnel for local tests (the VPS address in Phase 5), the payment timeout, automatic cancel of unpaid orders, refunds are only recorded, credit, business details needed before invoices print, and what happens without keys ("Online payment is not set up yet").
- `mobile/README.md` "Paying with Razorpay test keys": the phone steps (pay an online order with test card 4100 2800 0000 1007, any CVV, a future expiry and an OTP of 4 or more digits; close without paying; credit order; download an invoice), UPI hand-off needs a real phone. The stale Phase 3 placeholders in that file (online payment "arrives in the next phase", no credit yet, "will be enabled soon", development build needed for payment) were corrected.
- Tidy-up from the 04-13 coupling note done: `orders/api.ts` imports `DASHBOARD_KEY` from `dashboard/api.ts` (type-only import the other way, `tsc` clean).

## Task Commits

1. **Task 1 (tracer): audit sweep and canary** - `d995fba` (test)
2. **Task 2: run guides** - `ba7797a` (docs)
3. **Tidy-up: single DASHBOARD_KEY** - `3d0894d` (refactor)
4. **Gate fix: payment_due_at test vs the 04-09 read-time sweep** - `d2f4e58` (test)
5. **Gate fix: sign-in nav list includes Audit log** - `da99fc6` (test)

## Gate results (run once, one suite at a time)

| Command | Result (last line) |
|---|---|
| `pytest backend/tests --require-db -q -p no:cacheprovider` | `1 failed, 1570 passed, 3 warnings in 1812.05s (0:30:12)`; the one failure was fixed (see Deviations) and `tests/test_payment_status.py` re-run: `21 passed` |
| `pytest backend/tests/test_audit_sweep.py --require-db` | `33 passed` |
| `ruff check backend --no-cache` | `All checks passed!` |
| `npx vitest run` (admin) | `Test Files 1 failed, 38 passed (39); Tests 1 failed, 699 passed (700)`; the failure was fixed and `src/auth` re-run: `4 passed, 50 tests passed` |
| `npm --prefix admin run build` (tsc and vite build) | `built in 956ms`, exit 0 (chunk-size notice only) |
| `npm --prefix admin run lint` | exit 0 (warnings only, none new from this plan) |
| `npm --prefix admin run check:secrets` | `no secrets found` |
| `npm --prefix admin run check:approved` | `approved: ok` |
| `npx jest --runInBand` (mobile) | `Test Suites: 11 passed, 11 total; Tests: 374 passed, 374 total` |
| `npm --prefix mobile run typecheck` | exit 0 |
| `npm --prefix mobile run lint` | exit 0 |
| `npm --prefix mobile run bundle` | `Exported: dist` |
| `npm --prefix mobile run check:secrets` | `no secrets found` |
| `npm --prefix mobile run check:approved` | `approved: ok` |
| mobile `npm audit` gate (04-17 rule) | totals 27 moderate, 3 high, 0 critical; `unexpected high/critical: []` (the 3 high are the recorded `decode-uri-component` / `query-string` / `expo-router` chain) |
| `db_status.py --expect-head` | `schema=public current=0005 head=0005 profiles_oid=17706` |
| `check_supabase.py` | `ALL CHECKS PASSED` (INFO: ramesh has set their own password) |

No load timeouts occurred. `backend/.env` was never read, printed or committed.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] `test_payment_due_at_only_while_an_online_order_is_waiting` was stale since plan 04-09**
- **Found during:** full backend suite (Task 2 gate)
- **Issue:** The test (written in 04-04) reads an online order placed 15 minutes ago and expects it still Placed with `payment_due_at` set. Since 04-09 the order read cancels due unpaid orders first, so the order comes back Cancelled with no deadline. Plans 04-09 to 04-20 ran only targeted tests, so it was never seen. The product behaviour (PAY-05) is correct; the test was out of date.
- **Fix:** The deadline rule is checked with the read-time sweep switched off (monkeypatch of `order_expiry.expire_due_orders`), and the same read with the sweep on is asserted to cancel the order and clear `payment_due_at` and `can_pay`.
- **Files modified:** `backend/tests/test_payment_status.py`
- **Commit:** `d2f4e58`

**2. [Rule 1 - Bug] `LoginPage.test.tsx` listed the sidebar without the Audit log link**
- **Found during:** full admin suite (Task 2 gate)
- **Issue:** Plan 04-16 added "Audit log" between Import / Export and Settings; the sign-in test still expected the old nine links.
- **Fix:** Added "Audit log" to the expected list.
- **Files modified:** `admin/src/auth/LoginPage.test.tsx`
- **Commit:** `da99fc6`

**3. [Rule 2 - Missing] Stale payment text in `mobile/README.md`**
- **Issue:** The Phase 3 README still said online payment is a placeholder, credit is not there yet and a development build is needed for payment, which contradicts the new guide.
- **Fix:** Corrected those lines while adding the new section; added the three payment packages and the audit exception to the Checks notes.
- **Commit:** `ba7797a`

No architectural changes. No packages installed. No migration touched. No live database change.

## Owner-visible notes (for the phase report)

1. Online payment is two steps: place the order, then pay on the next screen in a secure page opened inside the app (works in Expo Go; no developer build needed).
2. Discount labels ("10% OFF") are text only; the price charged is always the real price.
3. Credit orders get their invoice when the shop confirms the order (or when marked paid).
4. A paid order that is cancelled, and a payment that arrives after the order expired, both show as "Payments to review" until marked refunded.
5. The invoice PDF carries an embedded font so the rupee sign prints correctly.
6. The Dashboard is now the first page after sign-in.
7. Unpaid online orders older than the payment timeout are cancelled automatically, including Placed test orders from the Phase 3 phone tests.
8. Owner actions (free): create a Razorpay account in Test mode and give the test key id, key secret and a webhook secret (put them in `backend/.env` yourself); switch on automatic capture; fill legal name, GSTIN, address and state in Settings.

## Owner UAT list (cannot be automated)

With the test keys in place: (1) pay an online order on the phone with the test card 4100 2800 0000 1007; (2) close checkout without paying, wait past the payment timeout, see the order cancelled with stock back; (3) switch credit on for ramesh, order on credit, confirm it in the admin panel, mark it paid; (4) download the invoice in the app and in the admin panel and open it (the rupee sign prints); (5) add a banner, a product of the day with "10% OFF" and two featured products and see them on the phone's Home; (6) open the Dashboard and the Audit log and find each action above. Real phone checks left from earlier plans: invoice in a PDF viewer, banner pager feel, payment screens at 130% font scale.

## Known Stubs

None.

## Threat Flags

None. Mitigations delivered: T-04-130 (registry equality plus a real request per route plus canary), T-04-131 (guides name settings only; secret scans clean), T-04-132 (one full backend, admin and mobile gate with recorded last lines), T-04-133 (`check:secrets` on both and the bundle scanned), T-04-SC (no package installed, mobile audit gate re-run).

## Self-Check: PASSED

- `backend/tests/test_audit_sweep.py` exists; `grep -c RECIPES` is above 2 and `grep -c zz-canary` is above 1.
- Both README headings and `RAZORPAY_KEY_ID` are present.
- Commits `d995fba`, `ba7797a`, `3d0894d`, `d2f4e58`, `da99fc6` are in the branch history; `git rev-list --count 4514fd7..HEAD` was 5 before this summary commit.
