# AGENTS.md — handover for any AI or developer picking up this project

Read this file first. It explains what the project is, how work is organised, where things stand,
what was done, and the rules that must not be broken. Keep it current: update the **Current status**
section at the end of every working session (what was done, what is in progress, what is next).

## 1. What this is

A private, members-only **B2B wholesale ordering app** for one wholesaler in India and about 50
retailer members.

- Retailers log in with a username and password, browse category → sub-category → product, add bulk
  quantities to a server-side cart, place orders, pay (Razorpay), and track orders.
- The owner and staff run products, stock, members, account requests, orders, promotions and GST
  invoices from a web admin panel.
- **Core value:** approved retailers can place correct bulk orders from their phones; nobody without
  a valid login can see or call anything.

The owner is **non-technical**. Talk to them in plain English, ask questions as plain-text numbered
lists, and explain what they need to do step by step. Keep it short and in shop words (see §6.8).

## 2. Stack and folders (fixed — do not change)

| Folder | What | Tech |
|---|---|---|
| `backend/` | API | FastAPI + SQLAlchemy + Alembic + Pydantic, Python 3.12 (`backend/.venv`) |
| `admin/` | Owner/staff web panel | React + Vite + TypeScript, built from scratch (no admin kit) |
| `mobile/` | Member app | Expo (React Native) + Expo Router + TypeScript |
| `docs/prototypes/` | Look of the app | `WholesaleApp_Prototype_v5.html` (orange-red header, round category icons, green cart bar) |
| `.planning/` | **All plans, decisions and progress** (see §3) | GSD workflow files |

- Database and login: **Supabase cloud** (Mumbai), Postgres + Supabase Auth. **No local Postgres.**
- Payments: Razorpay (test mode until launch). Hosting later: one Contabo VPS (Phase 5).
- Budget: tooling must be free (₹0). Only payment fees, app-store accounts and a domain may cost money.

How to run things: see `backend/README.md`, `admin/README.md`, `mobile/README.md`. Quick reference
(Windows PowerShell — no `&&`, use `;`):

```
# backend tests (full suite ≈ 20 min; prefer targeted files)
cd backend; .venv\Scripts\python.exe -m pytest -q tests/<file>.py
# admin
cd admin; npx vitest run; npx tsc --noEmit -p tsconfig.json; npm run lint
# mobile
cd mobile; npx jest --runInBand; npx tsc --noEmit; npm run lint
# backend lint
.venv\Scripts\python.exe -m ruff check app tests
```

## 3. How work is organised (GSD workflow)

Work follows the **GSD** method; its files live in `.planning/`:

- `.planning/PROJECT.md` — the project brief and constraints.
- `.planning/REQUIREMENTS.md` — every requirement with an ID (AUTH-, CART-, ORD-, PAY-, INV-, …) and a tick when done.
- `.planning/ROADMAP.md` — the 5 phases, each with goal and success criteria.
- `.planning/STATE.md` — machine-maintained current position.
- `.planning/phases/NN-name/` — per phase: `NN-CONTEXT.md` (decisions), `NN-UI-SPEC.md` (screen design),
  `NN-PATTERNS.md` (code patterns to copy), `NN-MM-PLAN.md` (one buildable plan each),
  `NN-MM-SUMMARY.md` (what was built), `NN-VERIFICATION.md`, `NN-UAT.md` (owner phone checks),
  `NN-REVIEW*.md`, `NN-SECURITY.md`, `NN-APPROVALS.md` (approved packages).
- `.planning/quick/` — small owner-requested jobs done between phases (PLAN, SUMMARY, APPROVALS).

Order for each phase: decisions (CONTEXT) → screen design (UI-SPEC) → plans (PLAN) → build (one commit
per task, SUMMARY per plan) → code review → security check → verification → owner checks on the phone
→ phase complete → merge into `master`.

If you do not use the GSD tools, follow the same files by hand: read the phase CONTEXT, UI-SPEC and
PLAN files, build the next plan whose SUMMARY is missing, write its SUMMARY, keep STATE.md current.

Git: each phase (and quick task) is built on a branch `gsd/phase-NN-<slug>` / `gsd/quick-<id>-<slug>`
and merged into `master` only after the owner's tests. Remote: GitHub `origin`
(`https://github.com/YBNARAENKATHIRESAN1608/WholesaleApp.git`).

## 4. Rules that must never be broken

**Secrets**
- Never read, print, log or commit `backend/.env`, `admin/.env.local`, `mobile/.env*` (except
  `.env.example`), or anything in `%USERPROFILE%\.wholesale-app`. Generated passwords/tokens are never printed.
- `backend/scripts/write_admin_env.py` and `write_mobile_env.py` are run **by the owner only**.
- Do not change the seeded `ramesh` / `admin` passwords.
- If you must check a secret in `.env`, check only its length/presence in code; never echo it to chat or logs.

**Database**
- Migrations `0001`–`0006` are applied live and must **never be edited or downgraded**. New schema
  changes start at 0007: a new forward-only migration, tried on the test schema first, with
  `backend/scripts/check_supabase.py` run before and after (and the owner's OK before touching live).

**Security design (do not weaken)**
- Deny by default: every route needs a login except the reviewed public list (pinned in
  `backend/tests/test_deny_by_default.py`). A new public route must be added there deliberately with a rate limit.
- Prices, totals, stock and payment status are decided **only by the server**. Money is `Decimal`.
- Members can see only their own data; another member's cart/order returns 404.
- Audit codes are fixed: `audit.record` refuses unknown codes — new ones go in `app/services/audit_actions.py`.

**Packages**
- New packages only with exact version pins, published at least 14 days ago, audit-clean, and recorded
  in the phase's `NN-APPROVALS.md` (and `backend/approved-packages.txt` / the `check:approved` scripts).

**Working with the owner (autonomy rules)**
- Decide technical things yourself. Ask the owner **only** for: anything that costs money, changing a
  decision they already made, or anything a safety check blocks.
- Send one clear report per phase, in plain English. Notify their phone when something is done or needs them.
- Do not start a new phase until the owner says so. No file outside the project folder is changed without asking.

## 5. Owner decisions so far (do not re-ask)

Full list: `.planning/phases/*/NN-CONTEXT.md` (decisions sections). Highlights:
- Prices exclude GST; GST added per line. No delivery charge. Stock reserved when the order is placed,
  returned on cancel. Payment timeout 10 minutes. "Pay later on credit" built but off per member.
- Account requests: the retailer chooses their own password in the request form; e-mail required;
  GSTIN optional (GST registered Yes/No); owner accepts or rejects with a reason.
- Request-form rules (2026-12-10/11): mobile exactly 10 digits starting 6–9; username 4–30, starts with a
  letter, letters/numbers/./_, capitals allowed and saved small; split address with 6-digit PIN; privacy tick.
- Answered **No** (2026-12-11): SMS OTP, paid GST-portal check, password-after-approval, longer password
  minimum (stays 10), business-type field.
- Prototype v5 differences settled (2026-12-19): keep the darker colours, the "Browse" tab name, text of
  at least 14 px, and no "Delivering to" line; no favourites heart; no demo-login box; **add** a
  notification bell and a Re-order button (both built and merged).
- Open owner items before launch: Contabo VPS + domain (the only paid items); Razorpay **live** keys +
  webhook secret after KYC (test keys are already working); SMTP e-mail (Gmail app password or Brevo);
  Expo account (free) + Android dev build for push; app name and package id; check the business details
  in admin Settings are the real ones (address needs a 6-digit PIN).

## 6. Current status and handover (update every session)

**Last updated:** 2026-12-20, end of the day — work paused here; the project is being handed to a new agent.

**Where things stand:** Phases 1–4 are built, tested, merged into `master` and pushed to `origin`.
Phase 5 (Security Hardening & Deployment) has **not started** — it waits for the owner's
"start Phase 5". The working tree is clean (`git status`; `git log -5` for the tip; code tip is
`b56d7f1`, this handover is the last docs commit). All **6 of 6** owner checks in `04-UAT.md` passed
on 2026-12-20.

| Phase | Name | State |
|---|---|---|
| 1 | Foundation & Secure API Core | ✓ complete, merged |
| 2 | Catalogue, Stock & Admin Panel | ✓ complete, merged |
| 3 | Member App, Cart, Checkout & Orders | ✓ complete, merged 2026-12-11 |
| 4 | Payments, GST Invoices, Promotions & Dashboard | ✓ complete, merged 2026-12-15; owner checks 6/6 passed 2026-12-20 |
| 5 | Security Hardening & Deployment | ○ not started |

### 6.1 What the app can do today

- **Retailers (mobile app, Expo SDK 58, Expo Go):** sign in with username/password (first login forces
  a password change); Home with banners, product of the day, featured, notification bell (unread badge
  → Notifications screen, tapping opens the order); Browse category → sub-category → products with
  search; product detail; cart with GST per line; checkout with online payment (Razorpay page opened
  in the phone's browser) or pay-later on credit (only if the shop switched it on for that member);
  Payment screen that checks the payment and offers "Try payment again"; My orders with a Re-order
  button on every row; order details ("Reorder items", cancel, invoice share); account screens;
  request-account form; change password.
- **Owner/staff (admin panel):** Dashboard as the landing page (4 cards: New orders, Pending orders,
  Orders today, Payments to review + notices); Orders list with status/payment/date/search filters and
  CSV, order detail with status moves, cancel, payment card (mark paid, mark refunded, credit), GST
  invoice view/download; products, categories, photos, stock adjustments + ledger, product CSV
  import/export; members (create, edit, credit switch, consent); account requests (accept/reject with
  reason); promotions banners; audit log; settings (business details, invoice prefix, payment timeout,
  low-stock level).
- **Backend (FastAPI):** everything above behind deny-by-default auth; server-decided prices, stock
  and payment state; Decimal money; member isolation (404 on another member's data); rate limits;
  audit log; Razorpay webhook + new pull sync; expiry sweep every 60 s (unpaid online orders
  auto-cancel after the timeout and stock returns; late payments flagged); member notification inbox
  (migration 0006); invoice PDF (ReportLab, Noto Sans, ₹).

### 6.2 History — how the project got here (December 2026)

**Phases 1–3 (built and merged earlier in December 2026):**
- Phase 1: foundation and secure API core (config, DB, Supabase JWKS auth, deny-by-default, rate
  limits, error contract, logging). Migrations 0001–0002.
- Phase 2: catalogue, stock, admin panel (products, categories, images, CSV, members, requests,
  settings, audit log). Migrations 0003–0004.
- Phase 3: member app, server-side cart, checkout, orders, re-order, account requests, push hooks,
  offline handling (merged 2026-12-11). Test counts at the end of Phase 3: backend 1,215; admin 522;
  mobile 268.
- Owner audit fixes 2026-12-11 (commit 08d11c8): first-login password change lands on Home;
  mid-session 403s route to Change password / sign-in (app + admin); admin→member needs business
  details; CSV download revoke delay; product id URL-encoded.

**Phase 4 (all 21 plans built 2026-12-11, merged into `master` 2026-12-15 by the owner; details in
`.planning/phases/04-payments-gst-invoices-promotions-dashboard/`):**
- Built: signed Razorpay webhook pays an order and gives a gap-free invoice number; backend-served
  Razorpay checkout page (6 reviewed public routes); payment states and filters; GST invoice PDF +
  downloads; banners/featured + `/home`; app Payment screen; credit + mark paid/refunded + refund
  webhook; dashboard API; audit-log API; DPDP consent fields; expiry sweep (auto-cancel after 10 min,
  late payments flagged); admin Orders payment UI; admin mark paid/refunded + invoice card; member
  credit switch + consent row; admin Dashboard as landing page; app order payment states + invoice
  share; app Home banners/product of the day/featured; admin Promotions banners; Featured tab; admin
  Audit log screen.
- Key choices: checkout runs on a backend-served web page opened inside the app (works in Expo Go, no
  paid build); invoice number is given in the same DB transaction as the payment (gap-free per
  financial year, prefix **INV**, chosen by the owner); PDF is made with ReportLab from a stored
  snapshot; unpaid online orders expire after 10 minutes and return stock; refunds are manual (owner
  refunds in Razorpay, then marks the order refunded here).
- Migrations: 0005 (Phase 4 schema incl. invoice-prefix CHECK) live 2026-12-11; 0006 (notifications)
  live 2026-12-19. Both with `check_supabase.py` before/after.
- Review / security / verification: code review 0 critical, 10 warnings, 9 fixed (`04-REVIEW-FIX-backend.md`,
  `04-REVIEW-FIX-frontend.md`); **BE-WR-04** (rate limit behind Caddy: uvicorn `--proxy-headers`,
  webhook limiter exemption) DEFERRED to Phase 5; security check 100/100 threats closed
  (`04-SECURITY.md`); verification 6/6 criteria met; full gate backend 1583, admin 709, mobile 383.
- Browser test with playwright-cli 0.1.25 (global npm, recorded in `04-APPROVALS.md`; the owner signs
  in once, an agent never types the password): all admin screens load with 0 console errors; 5 fixes
  made (favicon, order-number overlap, mark-paid for online orders confirmed before payment, audit
  item text, form field alignment).

### 6.3 This session (2026-12-18 → 2026-12-20) — what was done, in order

**1. Expo SDK 58 upgrade (quick task `261218-ins`, branch `gsd/quick-261218-expo-sdk-58`, commits
48ec9aa…b61bfff + fix 658a46c, merged 2026-12-20).**
The owner's Android phone had Play Store Expo Go for SDK 58 only (SDK 57 Expo Go would not install).
With the owner's approval the app moved to **Expo SDK 58**: expo 58.1.1, react-native 0.88.1, Jest 30,
RNTL 14 (exact pins in `.planning/quick/261218-ins-upgrade-mobile-app-from-expo-sdk-57-to-s/261218-ins-APPROVALS.md`).
Also: async invoice file write awaited; RN 0.88 type refs; `mobile/README.md` Expo Go instructions;
`doctor-deps.mjs`. All 7 mobile checks passed (384 tests then), no high/critical audit findings.
Expo's yellow "expected version" notice at start-up is expected. The newer SDK 58 patches become
allowed under the 14-day rule from 2026-12-21 to 2026-12-30 — re-pin after 2026-12-30 (list in the
APPROVALS file).

**2. Status-bar header fix (commit 658a46c).** Owner phone test found the Browse/Category/Products
titles under the status bar. Fixed with top safe-area padding; typecheck, lint, 384 tests pass; owner
confirmed on the phone.

**3. Owner decisions on prototype-v5 differences (2026-12-19).** Keep darker colours, "Browse" tab
name, text ≥ 14 px, no "Delivering to" line; no favourites heart; no demo-login box; **add** a
notification bell and a **Re-order** option.

**4. Notification bell / member inbox (quick task `261219-cur`, commits 372975b, d711157, cb2bfd2,
merged 2026-12-20; plan and summary in `.planning/quick/261219-cur-member-notification-bell-with-in-app-inb/`).**
- Migration `0006_member_notifications` (`backend/alembic/versions/0006_member_notifications.py`):
  table `member_notifications`; model `app/models/engagement.py`; service `app/services/inbox.py`;
  router `app/routers/inbox.py`: `GET /me/notifications` (list + unread count) and
  `POST /me/notifications/read` (mark read). Member-only, no change to the public route list.
- A row is written when the shop confirms, packs, dispatches, delivers or cancels an order, when an
  order expires, when a payment is received, when a refund is recorded, and when credit is switched on
  or off (calls in `orders.py`, `order_expiry.py`, `payments.py`, `accounts.py`, `cart.py`).
- Mobile: bell with unread badge on the Home header (`app/(app)/(tabs)/index.tsx`); Notifications
  screen `app/(app)/notifications.tsx`; `src/api/notifications.ts`; `src/components/inbox.tsx`;
  tapping a notification opens the order; a push arriving refreshes the inbox (`src/notifications/register.ts`).
- Migration 0006 applied LIVE 2026-12-19 with the owner's OK, steps in order:
  1. `check_supabase.py --allow-pending-upgrade`
  2. `alembic -c backend\alembic.ini upgrade head`
  3. `check_supabase.py` — must end with ALL CHECKS PASSED.
  The owner restarted the API window afterwards.
- Tests: `backend/tests/test_inbox.py` (25), `backend/tests/test_schema.py` (41), combined backend 390
  passed; ruff clean; mobile 404 tests, typecheck, lint, bundle and secrets passed.

**5. Re-order improvements (quick task `261219-cut`, commits 457f412, 19030f2, b336a14, 6a41166,
merged 2026-12-20; plan and summary in `.planning/quick/261219-cut-re-order-button-copies-a-past-order-into/`).**
Re-order already existed since Phase 3 ("Reorder items" on order details, `POST /cart/reorder/{id}` —
copies a past order into the cart at today's prices). Added: a "Reorder" button on every My orders row
(`mobile/app/(app)/(tabs)/orders.tsx` + shared hook `src/components/reorder.ts`); short-stock lines
are now added at the largest valid amount and reported with reason `reduced` instead of being skipped;
old reason `insufficient_stock` removed from reorder reasons; the route itself unchanged. Tests:
`backend/tests/test_reorder.py`, `mobile/src/components/orders.test.tsx`. Checks: backend 124 passed
(reorder, orders, cart, deny-by-default); ruff clean; mobile 409 tests, typecheck, lint, bundle, secrets.

**6. Razorpay test-mode payment testing on the owner's phone (2026-12-20).**
Setup: the owner put Razorpay **test** keys (`rzp_test_…`) into `backend/.env`. Settings are read once
at start, so **restart the API window after any `.env` change**. Test card **4100 2800 0000 1007**, any
future expiry, any CVV → Razorpay shows its test OTP/simulation page where the owner chooses success
or failure. NEVER use a real card in test mode (the owner did once at first; told never to again).
Problems found and fixed:
- **Order screen showed a bare "Payment pending"** on an online order that could no longer be paid
  (10-minute deadline passed, or the shop confirmed it before payment). Fixed in commit **c8b1777**
  (`mobile/app/(app)/order/[id].tsx`, `mobile/src/components/orders.test.tsx`): it now explains why.
- **A failed payment stayed "Payment pending"** and the Payment screen spun for ~30 s, then said
  "We have not heard from the bank yet". Diagnosis: Razorpay recorded the failed attempt (order
  `attempted`, 1 failed card payment), `mark_failed` was only called from the Razorpay webhook, and
  no webhook event was ever applied on the owner's PC. The webhook existed, was active, pointed at a
  free Cloudflare quick tunnel (`tools\cloudflared.exe tunnel --url http://localhost:8000` →
  `https://<random>.trycloudflare.com`) and had the shared secret in both places; a locally
  HMAC-signed test event through the tunnel got 200 and a wrong signature got 401, so the code and
  tunnel worked. Why Razorpay's own delivery never arrived is unexplained (its webhook deliveries/log
  API returned 404 here; possibly blocked to the trycloudflare host). The tunnel and the owner's
  Razorpay test webhook URL are not needed for tests any more (the tunnel is gone; `tools/` is
  gitignored).
- **Fix — pull sync from Razorpay (commit 625c37e):** the phone flow no longer depends on the webhook.
  - `backend/app/services/razorpay.py`: protocol + `HttpRazorpay.order_payments(razorpay_order_id)` →
    `GET https://api.razorpay.com/v1/orders/{id}/payments` (basic auth, order id checked against
    `ORDER_ID_RE`, HTTP/JSON problems → `RazorpayError`).
  - `backend/app/services/payments.py`: `mark_paid(..., source: Literal["checkout","webhook","sync"])`;
    new `sync_payment(db, gateway, *, member_id, order_id) -> SyncResult` (values `"paid"`,
    `"already_paid"`, `"late"`, `"duplicate"`, `"ignored"`, `"failed"`, `"already_failed"`, `"none"`,
    `"unavailable"`). Rules: own order only (else 404); not online or no gateway → `none`; Razorpay
    is called with no DB transaction open (commit first — BE-WR-05 pattern); any `captured` attempt
    with id + amount + currency → `mark_paid` (wrong amount/currency → `ignored` + audit);
    otherwise each `failed` attempt → `mark_failed` (each Razorpay payment id counted once in
    `attempts`, with its `error_description` as `failure_reason`); Razorpay error → `unavailable`,
    order unchanged.
  - `backend/app/routers/orders.py`: `POST /orders/{order_id}/payment-sync` → `{"result": …}`,
    `Cache-Control: no-store`, member-only (deny-by-default list unchanged).
  - Mobile: `syncPayment(orderId)` in `mobile/src/api/orders.ts`; `mobile/app/(app)/payment/[orderId].tsx`
    calls it before each order read while checking; if the order is failed and the sync (or the
    checkout page) said failed, the screen stops at once on "The payment did not go through" +
    "Try payment again"; otherwise it polls every 3 s up to 10 times, then "We have not heard from
    the bank yet".
  - Tests: `backend/tests/test_payments.py` (sync section, 12 tests), `backend/tests/fakes.py`
    (`FakeRazorpay.fail_reads`, `attempts`, `payments_asked`, `order_payments`),
    `mobile/src/components/payment.test.tsx` (2 tests). Checks: ruff clean; backend 201 passed
    (test_payments, test_pay_page, test_deny_by_default, test_payment_status, test_orders) + 85
    passed (test_hardening, test_audit_log); mobile full jest 12 suites / 412 tests, tsc, lint pass.
- **Expo Go quirk:** the checkout page's "Return to the app" link (`exp://<IP>:8081/--/payment-result…`)
  does not hand back from Android Chrome Custom Tabs to Expo Go. Closing the page by hand (✕ or back
  arrow) works; the app then runs the sync on return. The owner was told not to use the link. This is
  only an Expo Go limitation; a real installed build should not need it.
- **Owner's confirmation (2026-12-20):** failed test card → "The payment did not go through" with a
  Payment failed chip and "Try payment again" within seconds; payment success → Paid + next invoice;
  closing the checkout leaves the order payable. Owner: "All work perfectly fine."
- The webhook route (`POST /webhooks/razorpay`, HMAC-verified, fails closed) is unchanged and still
  wanted in production. On the VPS, create the webhook again with the final domain URL and a fresh
  secret in the server `.env`.

**7. Housekeeping (2026-12-20).** Committed all fixes (c8b1777, 625c37e, b56d7f1); `.gitignore` now
ignores `.qoder/` (assistant wiki) and `tools/` (cloudflared.exe etc.); reverted the
`mobile/tsconfig.json` change `expo start` makes; merged `gsd/quick-261218-expo-sdk-58` then
`gsd/quick-261219-bell-reorder` into `master` (fast-forward), pushed `master` and both branches to
`origin`; `04-UAT.md` marked 6/6 passed; `STATE.md` updated; this handover written (docs commits
`32ecfde`, `97c9687`, `377b18d`).

### 6.4 Payment facts a new agent must know

- The server exposes `payment_state` (refunded shows over paid; then `credit_unpaid` / `failed` /
  `pending`; `none` when there is no payment). `can_pay` is true only when: online payment, order
  status `placed`, payment status pending or failed, and now is before placed time + payment timeout.
- A failure is recorded by `mark_failed`, from the webhook (`payment.failed`) or from `sync_payment`.
  A payment is recorded by `mark_paid`, from the checkout return (`source="checkout"`), the webhook
  (`payment.captured` / `order.paid`) or sync (`source="sync"`). A second captured payment does not
  close/alter a paid order — it is flagged `duplicate_payment` for review.
- **"Payments to review"** in admin comes from `payments.needs_review_clause()` (reasons:
  `cancelled_after_payment`, `duplicate_payment`, `partial_refund`, and a payment received after the
  order expired). It appears as: the 4th Dashboard card "Payments to review" (count, normally 0),
  a Dashboard warning banner only when the count > 0, the Orders **Payment** filter "Paid after the
  order ended" (`payment=needs_review`), a red `ReviewBadge` on rows, and a `ReviewCallout` on the
  order page (wording in `admin/src/pages/orders/PaymentCard.tsx`, `ReviewCallout`). A flagged
  payment never closes the order by itself. The owner saw the cancelled-after-payment wording and
  accepted it; checks 5 and 6 were closed without asking the owner to reproduce the rare money cases
  (the logic is covered by `backend/tests/test_late_payments.py`, `test_payments.py`,
  `test_payment_status.py`).
- Expiry: `backend/app/services/order_expiry.py` sweep every 60 s cancels unpaid online orders past
  `payment_timeout_minutes` (default 10, range 10..1440) and returns stock; a later captured payment
  is flagged late.
- Dev database now holds test data from these sessions: orders `ORD/26-27/00003…` (several expired,
  several failed/paid test payments) and at least one paid test invoice `INV/26-27/0001`. **Clean the
  test orders and test invoices before launch, with the owner's OK.**

### 6.5 Running on the owner's PC — facts & gotchas

- The owner runs the servers in their own PowerShell windows (an AI's background servers may be
  stopped when memory is low). API (from the repo root, add `--host 0.0.0.0` so phones on the same
  Wi-Fi can reach it):
  `backend\.venv\Scripts\python -m uvicorn app.main:create_app --factory --app-dir backend --port 8000 --host 0.0.0.0`
  Admin: Vite dev server (see `admin/README.md`). Mobile: `npx expo start` in `mobile/`, then scan
  the QR `exp://<PC IP>:8081` with Expo Go (SDK 58).
- The PC's Wi-Fi IP can change (was .6, last seen .4). When it changes the owner re-runs
  `backend/scripts/write_mobile_env.py` (owner-only) to update the app's API address.
- Restart the API window after any `backend/.env` change (settings are read once at start).
- `expo start` rewrites the `include` in `mobile/tsconfig.json`; revert with
  `git checkout -- mobile/tsconfig.json`; never commit that change.
- `check_supabase.py` (in `backend/scripts/`) before and after any migration;
  `alembic -c backend\alembic.ini upgrade head` from the repo root.
- PowerShell notes: no `&&` (use `;`); a successful `git push` still prints a red "NativeCommandError"
  line (look for the `... -> ...` line); `@'…'@ | .\.venv\Scripts\python -` runs multi-line Python
  without quote escaping; Git Bash can also be used for the POSIX style commands.
- Checks before claiming something is done: targeted backend pytest files + `ruff check`; admin
  `npx vitest run`, `npx tsc --noEmit -p tsconfig.json`, `npm run lint`; mobile `npx jest --runInBand`,
  `npx tsc --noEmit`, `npm run lint` (plus `npm run bundle` and `npm run check:secrets` for mobile
  changes). Latest counts: backend 1583, admin 709, mobile 412.

### 6.6 What is next (in order)

1. **Phase 5 — Security hardening and deployment (not started; waits for the owner's "start Phase 5").**
   Read `.planning/ROADMAP.md` (Phase 5) and the Phase 5 planning files once created. Needs from the
   owner (the only money decisions): a Contabo VPS (about ₹500–700 a month) and a domain name (about
   ₹800–1,000 a year). The work includes: VPS set-up, HTTPS via Caddy, backups, monitoring,
   `uvicorn --proxy-headers` + webhook limiter exemption (BE-WR-04), real Razorpay webhook on the
   final domain, production env files written by the owner-only scripts, and the security check on
   the live server. No Docker on the dev PC — compose files are only fully verified on the VPS.
2. **Owner before launch:** real business details in admin Settings (name, GSTIN, address with
   PIN, state); Razorpay **live** keys + a new webhook secret after KYC; SMTP e-mail (Gmail app
   password or Brevo) in the server `.env`; Expo account (free) + Android dev build so push
   notifications work and retailers install a real app; choose app name and package id.
3. **Me before launch:** clean the test orders and test invoice from the live database (with the
   owner's OK); re-pin the newer SDK 58 patches after 2026-12-30 (14-day rule; list in the
   261218-ins-APPROVALS file); confirm real webhook delivery on the VPS; one live smoke-test payment
   after live keys are in.
4. **Known follow-ups / deferred:** push notifications on a dev build (Expo Go cannot do remote push);
   real SMTP e-mail; BE-WR-04; distributing the APK / app to retailers; iOS never discussed; the
   six v5 prototype differences are settled.

### 6.7 Where to read more

- Phase 4: `.planning/phases/04-payments-gst-invoices-promotions-dashboard/` — `04-CONTEXT.md`
  (decisions), `04-UI-SPEC.md`, `04-PATTERNS.md`, `04-01…04-21-PLAN.md` / `…-SUMMARY.md`,
  `04-VERIFICATION.md`, `04-SECURITY.md`, `04-REVIEW*.md`, `04-APPROVALS.md`, `04-UAT.md` (6/6 passed).
- Quick tasks: `.planning/quick/261218-ins-*` (SDK 58), `.planning/quick/261219-cur-*` (bell),
  `.planning/quick/261219-cut-*` (re-order) — each has PLAN and SUMMARY (261218-ins also APPROVALS).
- `.planning/STATE.md` (current position), `.planning/ROADMAP.md`, `.planning/PROJECT.md`,
  `.planning/REQUIREMENTS.md`.
- Razorpay how-to: `backend/README.md` → "Razorpay (test mode)" and `mobile/README.md`.

### 6.8 Talking to the owner (learned 2026-12-20)

- Use short, everyday shop words, not office/software words ("flagged", "callout", "needs review",
  "UAT", "edge case"). Explain each term in one plain line.
- Give one simple action at a time with exact clicks. Do not ask the owner to reproduce rare
  problems (duplicate payment, partial refund, payment after expiry) — verify those with automated
  tests or show the wording yourself.
- If the owner says they do not understand: apologise briefly, drop the detail, answer the single
  question in plain words.
