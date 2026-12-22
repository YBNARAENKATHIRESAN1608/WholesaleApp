# AGENTS.md — handover for any AI or developer picking up this project

Read this file first. It explains what the project is, how work is organised, where things stand,
and the rules that must not be broken. Keep it current: update the **Current status** section at the
end of every working session (what was done, what is in progress, what is next).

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
lists, and explain what they need to do step by step.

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

How to run things: see `backend/README.md`. Quick reference (Windows, Git Bash):

```
# backend tests (full suite ≈ 20 min; prefer targeted files)
cd backend && .venv/Scripts/python.exe -m pytest -q tests/<file>.py
# admin
cd admin && npx vitest run && npx tsc --noEmit -p tsconfig.json && npm run lint
# mobile
cd mobile && npx jest && npx tsc --noEmit && npm run lint
```

## 3. How work is organised (GSD workflow)

Work follows the **GSD** method; its files live in `.planning/`:

- `.planning/PROJECT.md` — the project brief and constraints.
- `.planning/REQUIREMENTS.md` — every requirement with an ID (AUTH-, CART-, ORD-, PAY-, INV-, …) and a tick when done.
- `.planning/ROADMAP.md` — the 5 phases, each with goal and success criteria.
- `.planning/STATE.md` — machine-maintained current position.
- `.planning/phases/NN-name/` — per phase: `NN-CONTEXT.md` (decisions), `NN-UI-SPEC.md` (screen design),
  `NN-PATTERNS.md` (code patterns to copy), `NN-MM-PLAN.md` (one buildable plan each),
  `NN-MM-SUMMARY.md` (what was built), `NN-VERIFICATION.md`, `NN-UAT.md` (owner phone tests),
  `NN-REVIEW*.md`, `NN-SECURITY.md`, `NN-APPROVALS.md` (approved packages).

Order for each phase: decisions (CONTEXT) → screen design (UI-SPEC) → plans (PLAN) → build (one commit
per task, SUMMARY per plan) → code review → security check → verification → owner tests on the phone
→ phase complete → merge into `master`.

If you do not use the GSD tools, follow the same files by hand: read the phase CONTEXT, UI-SPEC and
PLAN files, build the next plan whose SUMMARY is missing, write its SUMMARY, keep STATE.md current.

Git: each phase is built on a branch `gsd/phase-NN-<slug>` and merged into `master` only after the
owner's phone tests. Remote: GitHub `origin`.

## 4. Rules that must never be broken

**Secrets**
- Never read, print, log or commit `backend/.env`, `admin/.env.local`, `mobile/.env*` (except
  `.env.example`), or anything in `%USERPROFILE%\.wholesale-app`. Generated passwords/tokens are never printed.
- `backend/scripts/write_admin_env.py` and `write_mobile_env.py` are run **by the owner only**.
- Do not change the seeded `ramesh` / `admin` passwords.

**Database**
- Migrations `0001`–`0004` are applied and must **never be edited or downgraded**. Schema changes are a
  new forward-only migration (0005, 0006, …), tried on the test schema first, with
  `backend/scripts/check_supabase.py` run before and after.

**Security design (do not weaken)**
- Deny by default: every route needs a login except the reviewed public list (pinned in
  `backend/tests/test_deny_by_default.py`). A new public route must be added there deliberately with a rate limit.
- Prices, totals, stock and payment status are decided **only by the server**. Money is `Decimal`.
- Members can see only their own data; another member's cart/order returns 404.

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
- Open owner items: Razorpay test keys + webhook secret; business details for invoices (Settings);
  SMTP (Gmail app password or Brevo) for e-mails; Expo account + dev build for push; app name/package id;
  six small differences from prototype v5 to approve.

## 6. Current status (update every session)

**Last updated:** 2026-12-22

### Latest: 2026-12-22 (read this first)

- **Full test done by Claude; report: `docs/TEST_REPORT_CLAUDE_2026-12-22.md`.** Antigravity's earlier report: `docs/TEST_REPORT_2026-12-22.md` (its fixes are commit 4ef248e).
- Result: backend 1,642 passed; admin and mobile pass (9 failures under low memory all passed on re-run); live `check_supabase.py` ALL CHECKS PASSED.
- **Fixed at the owner's request, merged into `master` and pushed 2026-12-22 (37de0eb):** Save ignoring the first click (543536c, shared `Button.tsx`); Audit log too wide on a phone (543536c, `.table-region`); mobile package warnings now 0 (d64ac72, `overrides` in `mobile/package.json`, reasons in `04-APPROVALS.md`). Checked in a real browser; admin 712/712, mobile 412/412.
- Still open: the small items 4 to 7 in the report; owner to tap through the phone app once.
- Not tested: the phone app on a screen (playwright-cli cannot open it), real e-mail, push.
- Run the suites one after another, or few at a time: this PC runs low on memory and tests then time out.
- Added since 2026-12-20 by others: customer thank-you + GST invoice e-mail and member e-mail field (a940359), `instructions.md` (1d4802e), Vercel files (1ac99e7, d5e98fc). The backend as built does not suit Vercel (files on local disk, background sweep, in-memory rate limits); the hosting choice is still open.
- Tools set up: playwright-cli 0.1.27 (skill in `.claude/skills/playwright-cli`) and Chrome DevTools MCP 1.17.0; see `04-APPROVALS.md`.
- **Second full test with Chrome DevTools MCP, after the merge: all pass** (backend 1,642, admin 712, mobile 412). See section 7 of the report.
- **No-internet problems (report items 8 and 9) fixed:** 2f07b18 merged into `master` and pushed 2026-12-22, new `admin/src/lib/queryClient.ts`; admin 714/714 on the second full run (`BannersTab.test.tsx` fails now and then under load; use `--maxWorkers=2`). Next: owner taps through the phone app once; then the owner decides on hosting and Phase 5.

### Work log: done / in progress / next (keep this list current while working)

**Merged into `master` on 2026-12-20 after the owner's phone tests, pushed to `origin`:**
1. `gsd/quick-261218-expo-sdk-58`: SDK 58 upgrade (261218-ins) + status-bar header fix (658a46c).
2. `gsd/quick-261219-bell-reorder`: branched from (1); holds the bell, re-order, payment-message fix and Razorpay pull sync (tip b56d7f1).
`master` is at b56d7f1 and the tree is clean.

**Done**
- 2026-12-18: App upgraded to Expo SDK 58 (details below). The owner ran the app on their Android phone via Expo Go and signed in as `ramesh`.
- 2026-12-19: Owner phone test found the Browse/Category/Products titles under the status bar. Fixed in commit 658a46c (top safe-area padding); typecheck, lint and 384 tests pass; the owner confirmed it on the phone.
- 2026-12-19: Owner decisions on the prototype-v5 differences:
  - Keep the darker colours, the "Browse" tab name, text of at least 14px, and no "Delivering to" header line.
  - No favourites heart and no demo-login box.
  - **Add a notification bell** and **add a Re-order option** (both owner-requested).

- 2026-12-19: **Bell built** (`261219-cur`; commits 372975b, d711157, cb2bfd2).
  - Checks: test_inbox 25 passed; test_schema 41 passed; combined backend 390 passed; ruff clean; mobile 404 tests, typecheck, lint, bundle and secrets all pass.
  - The bell appears on Home, and the Notifications screen opens orders.
  - A row is written when the shop confirms, packs, dispatches, delivers or cancels an order, when an order expires, when a payment is received, when a refund is recorded, and when credit is switched on or off.
  - Migration 0006 is now live (applied 2026-12-19; see below).
  - Live apply steps, in order:
    1. `check_supabase.py --allow-pending-upgrade`
    2. `alembic -c backend\alembic.ini upgrade head`
    3. `check_supabase.py`; it must end with ALL CHECKS PASSED.
- 2026-12-19: Found that Re-order **already exists** since Phase 3 ("Reorder items" on order details, `POST /cart/reorder/{id}`). The scope was reduced to:
  - a "Reorder" button on each My orders row;
  - adding as much as stock allows (`reduced`) instead of skipping the item.

- 2026-12-19: **Re-order improvements built** (`261219-cut`; commits 457f412, 19030f2, b336a14, 6a41166).
  - Every My orders row now has a "Reorder" button.
  - Short-stock lines are added at the largest valid amount and reported as `reduced`; the old reason `insufficient_stock` is removed from the reorder reasons. The route is unchanged.
  - Checks: backend 124 passed (reorder, orders, cart, deny-by-default); ruff clean; mobile 409 tests, typecheck, lint, bundle and secrets all pass.

- 2026-12-19: **Migration 0006 applied LIVE** with the owner's OK.
  - check_supabase passed before (live at 0005, upgrade pending) and after (0006 head, ALL CHECKS PASSED).
  - The owner must restart the API window so it loads the new code.

- 2026-12-20: Owner Razorpay test-mode payment run and fixes (committed 2026-12-20 on `gsd/quick-261219-bell-reorder`; owner confirmed the failed-then-success flow on the phone, "all work perfectly fine"):
  - `mobile/app/(app)/order/[id].tsx` + `orders.test.tsx`: the order screen now explains a pending online payment whose time ran out or whose order was confirmed before paying ("Payment pending" with no message is gone).
  - **Payment failure never reached the app**: Razorpay recorded the failed test attempts (order `attempted`, `attempts 1`), but no `payment.failed` webhook was ever applied (webhook exists, active, right URL, secret set; a locally signed test event through the tunnel got 200, so the code and tunnel work). With no webhook the order stayed `pending` and the Payment screen polled 30 s and ended on "We have not heard from the bank yet".
  - **Fix — pull sync from Razorpay (works without the webhook):** new `RazorpayGateway.order_payments` (`GET /v1/orders/{id}/payments`), `payments.sync_payment` (asks Razorpay for the order's attempts, applies `mark_paid`/`mark_failed` with source `sync`; amount and currency must match; own order only, 404 otherwise; Razorpay call runs with no DB lock), new member route `POST /orders/{id}/payment-sync`. The Payment screen calls it before each order read while checking and stops at once when the sync records the failure ("The payment did not go through" + "Try payment again").
  - In Expo Go the page's "Return to the app" link does not hand back to the app; closing the tab manually works and the app now syncs on return.
  - Checks: ruff clean; backend 201 passed (test_payments, test_pay_page, test_deny_by_default, test_payment_status, test_orders) + 85 passed (test_hardening, test_audit_log); mobile 412 tests, typecheck and lint pass.
  - A free Cloudflare quick tunnel was used for the webhook (`tools\cloudflared.exe`, owner-run; `.qoder/` and `tools/` are now in `.gitignore`). The webhook itself stays useful in production; it is no longer needed for the phone test.

**Migration 0006** `member_notifications` is live (applied 2026-12-19 with the owner's OK). Bell and re-order are merged.

**Owner tests in 04-UAT.md (2026-12-20): all 6 passed** — Phase 4 owner checks are complete (owner: "all fine").
Next: Phase 5 (security hardening and deployment) when the owner says.

**Next**
1. Phase 5 (security hardening and deployment) when the owner says. Real webhook delivery to confirm on the VPS (webhook URL = the final domain).
2. Before launch (owner): Contabo VPS + domain (the only paid items); real Razorpay live keys + webhook secret; SMTP e-mail (Gmail app password or Brevo); Expo account + dev build for push; app name and package id; business details in admin Settings.
3. Before launch (me): clean the test orders and test invoice; re-pin the newer SDK 58 patches after 2026-12-30 (14-day rule; list in `261218-ins-APPROVALS.md`).

**Running the app for the owner:** The PC's Wi-Fi IP can change (it was .6, now .4). Each time it changes, the
owner runs `write_mobile_env.py` (owner-only). The API must run with `--host 0.0.0.0`. The owner should run the
servers in their own PowerShell windows, because Claude Code background servers can be stopped when memory is low.

**Session 2026-12-18:** The owner's phone has Play Store Expo Go for SDK 58, and Expo Go for SDK 57 would not
install. With the owner's approval, the app was upgraded to **Expo SDK 58** (quick task `261218-ins`, branch
`gsd/quick-261218-expo-sdk-58`, merged into `master` 2026-12-20). Versions: expo 58.1.1,
react-native 0.88.1, Jest 30, RNTL 14. All 7 mobile checks pass, with 384 tests and no high or critical audit
findings. Details and pins are in `.planning/quick/261218-ins-*/` (SUMMARY, APPROVALS). The newer SDK 58 patches
become allowed under the 14-day rule from 2026-12-21 to 2026-12-30; re-pin after that. Expo's yellow
"expected version" / "update available" notice at start-up is expected. `expo start` rewrites
`mobile/tsconfig.json` include; revert it with `git checkout -- mobile/tsconfig.json`; never commit
that change. **Next:** the owner scans the QR (`exp://<PC IP>:8081`), takes screenshots and runs the
04-UAT phone checks. Then merge the SDK 58 branch, then the Razorpay test keys, then Phase 5 when the owner says.

| Phase | Name | State |
|---|---|---|
| 1 | Foundation & Secure API Core | ✓ complete, merged |
| 2 | Catalogue, Stock & Admin Panel | ✓ complete, merged |
| 3 | Member App, Cart, Checkout & Orders | ✓ complete, merged into `master` (2026-12-11) |
| 4 | Payments, GST Invoices, Promotions & Dashboard | ✓ complete, merged into `master` (2026-12-15); owner checks all 6 passed (04-UAT.md, 2026-12-20) |
| 5 | Security Hardening & Deployment | ○ not started |

**Phase 4 so far:** decisions written (`04-CONTEXT.md`), screen design approved (`04-UI-SPEC.md`),
code patterns mapped (`04-PATTERNS.md`), **21 build plans written** (`04-01-PLAN.md` … `04-21-PLAN.md`,
8 waves; wave 1 = 04-01 tracer + migration 0005). **Plan check passed** (2 rounds; decision coverage 20/20). **Done:** wave 1 (04-01 tracer: signed webhook pays an order + gap-free invoice number; migration 0005 written and tested on test schemas, not yet live). Wave 2 done: 04-02 (reportlab/pypdf pins, Noto Sans font, .env.example) and 04-03 (backend-served Razorpay checkout page, 6 reviewed public routes). Owner chose invoice prefix INV; migration 0005 is LIVE since 2026-12-11 (check_supabase passed before/after). Wave 3 done: 04-04 payment states/filters, 04-05 GST invoice PDF + downloads, 04-06 banners/featured + /home, 04-17 app Payment screen (expo-web-browser; needs a real-phone test with Razorpay test keys). Wave 4 done: 04-07 credit + mark paid/refunded + refund webhook, 04-08 dashboard API + audit-log API (audit codes now checked: audit.record refuses unknown codes — add new codes to app/services/audit_actions.py) + DPDP consent fields, 04-10 admin Orders payment UI, 04-18 app checkout online/credit. Wave 5 done: 04-09 expiry sweep (unpaid online orders auto-cancel after the timeout, late payments flagged), 04-11 admin mark paid/refunded + invoice card, 04-12 member credit switch + consent row, 04-13 admin Dashboard as landing page, 04-19 app order payment states + invoice share, 04-20 app Home banners/product of the day/featured. Waves 6-7 done: 04-14 admin Promotions banners, 04-15 Featured tab, 04-16 admin Audit log screen. **All 21 plans built** (2026-12-11). Full suites: backend 1571 passed, admin 700, mobile 374; live check_supabase passes at 0005. Razorpay how-to: backend/README.md "Razorpay (test mode)", mobile/README.md. Code review done (0 critical, 10 warnings): 9 fixed (04-REVIEW-FIX-backend.md, 04-REVIEW-FIX-frontend.md); BE-WR-04 rate limit behind Caddy DEFERRED to Phase 5 (uvicorn --proxy-headers, webhook limiter exemption). Security check: 100/100 threats closed (04-SECURITY.md). Full gate after fixes: backend 1583, admin 709, mobile 383 passed. Verification: 6/6 criteria met, status human_needed; 6 owner checks listed in 04-UAT.md. Browser test (owner chose playwright-cli 0.1.25, global npm, recorded in 04-APPROVALS.md): all admin screens load with 0 console errors; 5 fixes made (favicon, order-number overlap, mark-paid for online orders confirmed before payment, audit item text, form field alignment). Owner must fix the test address in Settings (no PIN). **Next session (owner, 2026-12-12 morning):** ask the owner which to do: (1) owner jobs — real address in Settings, print one invoice; (2) phone test with Razorpay test keys (guide them; see backend/README.md and mobile/README.md); (3) merge Phase 4 into master after their tests; (4) start Phase 5. **Next after build:** code review, security check, verification, then a Chrome browser test of the admin panel (owner signs in once; Claude never types the password), then the owner phone test (Razorpay test keys needed).
**Next:** fix any plan-check findings → build wave by wave (`/gsd-execute-phase 4`) → review → verify →
owner phone test → merge. Migration 0005 (all Phase 4 schema, incl. the invoice-prefix CHECK) is applied
live in plan 04-02 with check_supabase before/after.

Key Phase 4 choices: Razorpay checkout runs on a backend-served web page opened inside the app (works
in Expo Go, no paid build); invoice number given in the same database transaction as the payment
(gap-free per financial year); PDF made with ReportLab from a stored snapshot; unpaid online orders
expire after 10 minutes and return stock; refunds are manual (owner marks refunded).

Test counts at the end of Phase 3: backend 1,215 passed; admin 522 passed; mobile 268 passed.

Owner audit fixes done 2026-12-11 (commit 08d11c8): first-login password change lands on Home;
mid-session 403s route to Change password / sign-in (app + admin); admin→member needs business details;
CSV download revoke delay; product id URL-encoded. The invoice-prefix DB CHECK is part of migration 0005.

Known follow-ups carried from Phase 3 (see `.planning/phases/03-*/03-UAT.md`): push on a dev build,
real SMTP e-mail, re-run `check:secrets` after `write_mobile_env.py`, owner retest of the new request
form, v5 deviations, app name.


## 7. Full handover ? what was done, start to end (added 2026-12-20)

This section was added at the end of the owner's session on 2026-12-20 for the next agent. The text
above (sections 1-6) is kept as it was. Everything below records the whole job from the start to
this pause point, in plain order.

### 7.1 Where things stand right now

- Phases 1-4 are built, tested, merged into `master` and pushed to GitHub `origin`.
- Phase 5 (Security Hardening & Deployment) has **not started**; it waits for the owner to say
  "start Phase 5".
- All **6 of 6** owner checks in `.planning/phases/04-*/04-UAT.md` passed on 2026-12-20.
- Working tree is clean (`git status`); code tip `b56d7f1`; the handover commits on `master` are
  `372cc3d` and `c66e592` (handover rewrite, being superseded by this appended version).
- `AGENTS.md` is the first file the next agent should read. Then `.planning/STATE.md`,
  `.planning/ROADMAP.md`, and the Phase 4 folder.

| Phase | Name | State |
|---|---|---|
| 1 | Foundation & Secure API Core | complete, merged |
| 2 | Catalogue, Stock & Admin Panel | complete, merged |
| 3 | Member App, Cart, Checkout & Orders | complete, merged 2026-12-11 |
| 4 | Payments, GST Invoices, Promotions & Dashboard | complete, merged 2026-12-15; owner checks 6/6 passed 2026-12-20 |
| 5 | Security Hardening & Deployment | not started |

### 7.2 What the app can do today

- **Retailers (mobile app, Expo SDK 58, run in Expo Go):** sign in with username/password (first
  login forces a password change); Home with banners, product of the day, featured, notification
  bell (unread badge -> Notifications screen, tapping opens the order); Browse category ->
  sub-category -> products with search; product detail; cart with GST per line; checkout with
  online payment (Razorpay page opened in the phone's browser) or pay-later on credit (only if the
  shop switched it on for that member); Payment screen that checks the payment and offers
  "Try payment again"; My orders with a Re-order button on every row; order details ("Reorder
  items", cancel, invoice share); account screens; request-account form; change password.
- **Owner/staff (admin panel):** Dashboard as the landing page (4 cards: New orders, Pending
  orders, Orders today, Payments to review + notices); Orders list with status/payment/date/search
  filters and CSV, order detail with status moves, cancel, payment card (mark paid, mark refunded,
  credit), GST invoice view/download; products, categories, photos, stock adjustments + ledger,
  product CSV import/export; members (create, edit, credit switch, consent); account requests
  (accept/reject with reason); promotions banners; audit log; settings (business details, invoice
  prefix, payment timeout, low-stock level).
- **Backend (FastAPI):** everything above behind deny-by-default auth; server-decided prices,
  stock and payment state; Decimal money; member isolation (404 on another member's data); rate
  limits; audit log; Razorpay webhook + new pull sync; expiry sweep every 60 s (unpaid online
  orders auto-cancel after the timeout and stock returns; late payments flagged); member
  notification inbox (migration 0006); invoice PDF (ReportLab, Noto Sans, rupee sign).

### 7.3 History before this session (December 2026)

- **Phase 1:** foundation and secure API core (config, DB, Supabase JWKS auth, deny-by-default,
  rate limits, error contract, logging). Migrations 0001-0002.
- **Phase 2:** catalogue, stock, admin panel (products, categories, images, CSV, members, requests,
  settings, audit log). Migrations 0003-0004.
- **Phase 3:** member app, server-side cart, checkout, orders, re-order, account requests, push
  hooks, offline handling (merged 2026-12-11). Test counts at the end of Phase 3: backend 1,215;
  admin 522; mobile 268.
- **Owner audit fixes 2026-12-11 (commit 08d11c8):** first-login password change lands on Home;
  mid-session 403s route to Change password / sign-in (app + admin); admin->member needs business
  details; CSV download revoke delay; product id URL-encoded.
- **Phase 4 (all 21 plans built 2026-12-11, merged into `master` 2026-12-15 by the owner):** signed
  Razorpay webhook pays an order and gives a gap-free invoice number; backend-served Razorpay
  checkout page (6 reviewed public routes); payment states and filters; GST invoice PDF + downloads;
  banners/featured + `/home`; app Payment screen; credit + mark paid/refunded + refund webhook;
  dashboard API; audit-log API; DPDP consent fields; expiry sweep (auto-cancel after 10 min, late
  payments flagged); admin Orders payment UI; admin mark paid/refunded + invoice card; member credit
  switch + consent row; admin Dashboard as landing page; app order payment states + invoice share;
  app Home banners/product of the day/featured; admin Promotions banners; Featured tab; admin Audit
  log screen. Migrations 0005 (live 2026-12-11) and 0006 (live 2026-12-19), each with
  `check_supabase.py` before and after.
- **Phase 4 key choices:** checkout runs on a backend-served web page opened inside the app (works
  in Expo Go, no paid build); invoice number is given in the same DB transaction as the payment
  (gap-free per financial year, prefix INV chosen by the owner); PDF is made with ReportLab from a
  stored snapshot; unpaid online orders expire after 10 minutes and return stock; refunds are manual
  (owner refunds in Razorpay, then marks the order refunded here).
- **Phase 4 review / security / verification:** code review 0 critical, 10 warnings, 9 fixed
  (`04-REVIEW-FIX-backend.md`, `04-REVIEW-FIX-frontend.md`); BE-WR-04 (rate limit behind Caddy:
  uvicorn `--proxy-headers`, webhook limiter exemption) DEFERRED to Phase 5; security check 100/100
  threats closed (`04-SECURITY.md`); verification 6/6 criteria met; full gate backend 1583,
  admin 709, mobile 383. Browser test with playwright-cli 0.1.25 (global npm, recorded in
  `04-APPROVALS.md`; the owner signs in once, an agent never types the password): all admin screens
  load with 0 console errors; 5 fixes made (favicon, order-number overlap, mark-paid for online
  orders confirmed before payment, audit item text, form field alignment).

### 7.4 This session (2026-12-18 to 2026-12-20) ? what was done, in order

**1. Expo SDK 58 upgrade (quick task `261218-ins`, branch `gsd/quick-261218-expo-sdk-58`, commits
48ec9aa...b61bfff + fix 658a46c, merged 2026-12-20).** The owner's Android phone had Play Store Expo
Go for SDK 58 only (SDK 57 Expo Go would not install). With the owner's approval the app moved to
Expo SDK 58: expo 58.1.1, react-native 0.88.1, Jest 30, RNTL 14 (exact pins in
`.planning/quick/261218-ins-*/261218-ins-APPROVALS.md`). Also: async invoice file write awaited;
RN 0.88 type refs; `mobile/README.md` Expo Go instructions; `doctor-deps.mjs`. All 7 mobile checks
passed (384 tests then), no high/critical audit findings. Expo's yellow "expected version" notice
at start-up is expected. The newer SDK 58 patches become allowed under the 14-day rule from
2026-12-21 to 2026-12-30; re-pin after 2026-12-30.

**2. Status-bar header fix (commit 658a46c).** Owner phone test found Browse/Category/Products
titles under the status bar. Fixed with top safe-area padding; typecheck, lint, 384 tests pass;
owner confirmed on the phone.

**3. Owner decisions on prototype-v5 differences (2026-12-19).** Keep darker colours, "Browse" tab
name, text 14 px or more, no "Delivering to" line; no favourites heart; no demo-login box; ADD a
notification bell and a Re-order option.

**4. Notification bell / member inbox (quick task `261219-cur`, commits 372975b, d711157, cb2bfd2,
merged 2026-12-20).**
- Migration `0006_member_notifications` (`backend/alembic/versions/0006_member_notifications.py`):
  table `member_notifications`; model `app/models/engagement.py`; service `app/services/inbox.py`;
  router `app/routers/inbox.py`: `GET /me/notifications` (list + unread count) and
  `POST /me/notifications/read` (mark read). Member-only; public route list unchanged.
- A row is written when the shop confirms, packs, dispatches, delivers or cancels an order, when an
  order expires, when a payment is received, when a refund is recorded, and when credit is switched
  on or off (calls in `orders.py`, `order_expiry.py`, `payments.py`, `accounts.py`, `cart.py`).
- Mobile: bell with unread badge on the Home header (`app/(app)/(tabs)/index.tsx`); Notifications
  screen `app/(app)/notifications.tsx`; `src/api/notifications.ts`; `src/components/inbox.tsx`;
  tapping a notification opens the order; a push arriving refreshes the inbox.
- Migration 0006 applied LIVE 2026-12-19 with the owner's OK, steps in order:
  1. `check_supabase.py --allow-pending-upgrade`
  2. `alembic -c backend\alembic.ini upgrade head`
  3. `check_supabase.py` ? must end with ALL CHECKS PASSED.
  The owner restarted the API window afterwards.
- Tests: `backend/tests/test_inbox.py` (25), `backend/tests/test_schema.py` (41), combined backend
  390 passed; ruff clean; mobile 404 tests, typecheck, lint, bundle and secrets passed.

**5. Re-order improvements (quick task `261219-cut`, commits 457f412, 19030f2, b336a14, 6a41166,
merged 2026-12-20).** Re-order already existed since Phase 3 ("Reorder items" on order details,
`POST /cart/reorder/{id}` ? copies a past order into the cart at today's prices). Added: a "Reorder"
button on every My orders row (`mobile/app/(app)/(tabs)/orders.tsx` + shared hook
`src/components/reorder.ts`); short-stock lines are now added at the largest valid amount and
reported with reason `reduced` instead of being skipped; old reason `insufficient_stock` removed
from reorder reasons; route unchanged. Tests: `backend/tests/test_reorder.py`,
`mobile/src/components/orders.test.tsx`. Checks: backend 124 passed (reorder, orders, cart,
deny-by-default); ruff clean; mobile 409 tests, typecheck, lint, bundle, secrets.

**6. Razorpay test-mode payment testing on the owner's phone (2026-12-20).**
Setup: the owner put Razorpay TEST keys (`rzp_test_...`) into `backend/.env`. Settings are read
once at start, so restart the API window after any `.env` change. Test card 4100 2800 0000 1007,
any future expiry, any CVV -> Razorpay shows its test OTP/simulation page where the owner chooses
success or failure. NEVER use a real card in test mode.
Problems found and fixed:
- **Order screen showed a bare "Payment pending"** on an online order that could no longer be paid
  (10-minute deadline passed, or the shop confirmed it before payment). Fixed in commit **c8b1777**
  (`mobile/app/(app)/order/[id].tsx`, `mobile/src/components/orders.test.tsx`): it now explains why.
- **A failed payment stayed "Payment pending"** and the Payment screen spun for about 30 s, then
  said "We have not heard from the bank yet". Diagnosis: Razorpay recorded the failed attempt
  (order `attempted`, 1 failed card payment); `mark_failed` was only called from the Razorpay
  webhook, and no webhook event was ever applied on the owner's PC. The webhook existed, was
  active, pointed at a free Cloudflare quick tunnel (`tools\cloudflared.exe tunnel --url
  http://localhost:8000`) and had the shared secret in both places; a locally HMAC-signed test
  event through the tunnel got 200 and a wrong signature got 401, so the code and tunnel worked.
  Why Razorpay's own delivery never arrived is unexplained (its webhook deliveries/log API
  returned 404 here; possibly blocked to the trycloudflare host). The tunnel and the owner's
  Razorpay test webhook URL are not needed any more (the tunnel is gone; `tools/` is gitignored).
- **Fix ? pull sync from Razorpay (commit 625c37e):** the phone flow no longer depends on the
  webhook.
  - `backend/app/services/razorpay.py`: protocol + `HttpRazorpay.order_payments(razorpay_order_id)`
    -> `GET https://api.razorpay.com/v1/orders/{id}/payments` (basic auth, order id checked against
    `ORDER_ID_RE`, HTTP/JSON problems -> `RazorpayError`).
  - `backend/app/services/payments.py`: `mark_paid(..., source: Literal["checkout","webhook","sync"])`;
    new `sync_payment(db, gateway, *, member_id, order_id) -> SyncResult` (values `"paid"`,
    `"already_paid"`, `"late"`, `"duplicate"`, `"ignored"`, `"failed"`, `"already_failed"`,
    `"none"`, `"unavailable"`). Rules: own order only (else 404); not online or no gateway ->
    `none`; Razorpay is called with no DB transaction open (commit first ? BE-WR-05 pattern); any
    `captured` attempt with id + amount + currency -> `mark_paid` (wrong amount/currency ->
    `ignored` + audit); otherwise each `failed` attempt -> `mark_failed` (each Razorpay payment id
    counted once in `attempts`, with its `error_description` as `failure_reason`); Razorpay error
    -> `unavailable`, order unchanged.
  - `backend/app/routers/orders.py`: `POST /orders/{order_id}/payment-sync` -> `{"result": ...}`,
    `Cache-Control: no-store`, member-only (deny-by-default list unchanged).
  - Mobile: `syncPayment(orderId)` in `mobile/src/api/orders.ts`;
    `mobile/app/(app)/payment/[orderId].tsx` calls it before each order read while checking; if
    the order is failed and the sync (or the checkout page) said failed, the screen stops at once
    on "The payment did not go through" + "Try payment again"; otherwise it polls every 3 s up to
    10 times, then "We have not heard from the bank yet".
  - Tests: `backend/tests/test_payments.py` (sync section, 12 tests), `backend/tests/fakes.py`
    (`FakeRazorpay.fail_reads`, `attempts`, `payments_asked`, `order_payments`),
    `mobile/src/components/payment.test.tsx` (2 tests). Checks: ruff clean; backend 201 passed
    (test_payments, test_pay_page, test_deny_by_default, test_payment_status, test_orders) + 85
    passed (test_hardening, test_audit_log); mobile full jest 12 suites / 412 tests, tsc, lint pass.
- **Expo Go quirk:** the checkout page's "Return to the app" link (`exp://<IP>:8081/--/payment-result...`)
  does not hand back from Android Chrome Custom Tabs to Expo Go. Closing the page by hand (X or
  back arrow) works; the app then runs the sync on return. The owner was told not to use the link.
- **Owner's confirmation (2026-12-20):** failed test card -> "The payment did not go through" with
  a Payment failed chip and "Try payment again" within seconds; payment success -> Paid + next
  invoice; closing the checkout leaves the order payable. Owner: "All work perfectly fine."
- The webhook route (`POST /webhooks/razorpay`, HMAC-verified, fails closed) is unchanged and still
  wanted in production. On the VPS, create the webhook again with the final domain URL and a fresh
  secret in the server `.env`.

**7. Housekeeping (2026-12-20).** Committed all fixes (c8b1777, 625c37e, b56d7f1); `.gitignore` now
ignores `.qoder/` (assistant wiki) and `tools/` (cloudflared.exe etc.); reverted the
`mobile/tsconfig.json` change `expo start` makes; merged `gsd/quick-261218-expo-sdk-58` then
`gsd/quick-261219-bell-reorder` into `master` (fast-forward), pushed `master` and both branches to
`origin`; `04-UAT.md` marked 6/6 passed; `STATE.md` updated.

**8. Owner check session (2026-12-20).** Checks 1 (test-mode payment on the phone) and 4 (Home
banners/featured) passed. Checks 5 and 6 (duplicate payment, partial refund, late-payment wording)
were closed without asking the owner to reproduce those rare money cases ? logic is covered by
`backend/tests/test_late_payments.py`, `test_payments.py`, `test_payment_status.py`; the owner saw
and accepted the cancelled-after-payment wording. Checks 2 (invoice look) and 3 (admin screens in a
narrow window) passed after the owner looked; owner: "all fine".

### 7.5 Payment facts a new agent must know

- The server exposes `payment_state` (refunded shows over paid; then `credit_unpaid` / `failed` /
  `pending`; `none` when there is no payment). `can_pay` is true only when: online payment, order
  status `placed`, payment status pending or failed, and now is before placed time + payment timeout.
- A failure is recorded by `mark_failed`, from the webhook (`payment.failed`) or from
  `sync_payment`. A payment is recorded by `mark_paid`, from the checkout return
  (`source="checkout"`), the webhook (`payment.captured` / `order.paid`) or sync (`source="sync"`).
  A second captured payment does not close or alter a paid order ? it is flagged `duplicate_payment`
  for review.
- **"Payments to review"** in admin comes from `payments.needs_review_clause()` (reasons:
  `cancelled_after_payment`, `duplicate_payment`, `partial_refund`, and a payment received after
  the order expired). It appears as: the 4th Dashboard card "Payments to review" (count, normally
  0), a Dashboard warning banner only when the count > 0, the Orders **Payment** filter "Paid after
  the order ended" (`payment=needs_review`), a red `ReviewBadge` on rows, and a `ReviewCallout` on
  the order page (wording in `admin/src/pages/orders/PaymentCard.tsx`, `ReviewCallout`). A flagged
  payment never closes the order by itself.
- Expiry: `backend/app/services/order_expiry.py` sweep every 60 s cancels unpaid online orders past
  `payment_timeout_minutes` (default 10, range 10..1440) and returns stock; a later captured
  payment is flagged late.
- Dev database now holds test data from these sessions: orders `ORD/26-27/00003...` (several
  expired, several failed/paid test payments) and at least one paid test invoice `INV/26-27/0001`.
  **Clean the test orders and test invoices before launch, with the owner's OK.**

### 7.6 Running on the owner's PC ? facts and gotchas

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
- PowerShell notes: no `&&` (use `;`); a successful `git push` still prints a red
  "NativeCommandError" line (look for the `... -> ...` line); `@'...'@ | .\.venv\Scripts\python -`
  runs multi-line Python without quote escaping; Git Bash can also be used.
- Checks before claiming something is done: targeted backend pytest files + `ruff check`; admin
  `npx vitest run`, `npx tsc --noEmit -p tsconfig.json`, `npm run lint`; mobile
  `npx jest --runInBand`, `npx tsc --noEmit`, `npm run lint` (plus `npm run bundle` and
  `npm run check:secrets` for mobile changes). Latest counts: backend 1583, admin 709, mobile 412.

### 7.7 What is next (in order)

1. **Phase 5 ? Security hardening and deployment (not started; waits for the owner's "start
   Phase 5").** Read `.planning/ROADMAP.md` (Phase 5) and the Phase 5 planning files once created.
   Needs from the owner (the only money decisions): a Contabo VPS (about Rs 500-700 a month) and a
   domain name (about Rs 800-1,000 a year). Work includes: VPS set-up, HTTPS via Caddy, backups,
   monitoring, `uvicorn --proxy-headers` + webhook limiter exemption (BE-WR-04), real Razorpay
   webhook on the final domain, production env files written by the owner-only scripts, and the
   security check on the live server. No Docker on the dev PC ? compose files are only fully
   verified on the VPS.
2. **Owner before launch:** real business details in admin Settings (name, GSTIN, address with
   PIN, state); Razorpay LIVE keys + a new webhook secret after KYC; SMTP e-mail (Gmail app
   password or Brevo) in the server `.env`; Expo account (free) + Android dev build so push
   notifications work and retailers install a real app; choose app name and package id.
3. **Me before launch:** clean the test orders and test invoice from the live database (with the
   owner's OK); re-pin the newer SDK 58 patches after 2026-12-30 (14-day rule; list in the
   261218-ins-APPROVALS file); confirm real webhook delivery on the VPS; one live smoke-test
   payment after live keys are in.
4. **Known follow-ups / deferred:** push notifications on a dev build (Expo Go cannot do remote
   push); real SMTP e-mail; BE-WR-04; distributing the APK / app to retailers; iOS never
   discussed; the six v5 prototype differences are settled.

### 7.8 Where to read more

- Phase 4: `.planning/phases/04-payments-gst-invoices-promotions-dashboard/` ? `04-CONTEXT.md`
  (decisions), `04-UI-SPEC.md`, `04-PATTERNS.md`, `04-01...04-21-PLAN.md` / `...-SUMMARY.md`,
  `04-VERIFICATION.md`, `04-SECURITY.md`, `04-REVIEW*.md`, `04-APPROVALS.md`, `04-UAT.md`
  (6/6 passed).
- Quick tasks: `.planning/quick/261218-ins-*` (SDK 58), `.planning/quick/261219-cur-*` (bell),
  `.planning/quick/261219-cut-*` (re-order) ? each has PLAN and SUMMARY (261218-ins also APPROVALS).
- `.planning/STATE.md` (current position), `.planning/ROADMAP.md`, `.planning/PROJECT.md`,
  `.planning/REQUIREMENTS.md`.
- Razorpay how-to: `backend/README.md` -> "Razorpay (test mode)" and `mobile/README.md`.

### 7.9 Talking to the owner (learned 2026-12-20)

- Use short, everyday shop words, not office/software words ("flagged", "callout", "needs review",
  "UAT", "edge case"). Explain each term in one plain line.
- Give one simple action at a time with exact clicks. Do not ask the owner to reproduce rare
  problems (duplicate payment, partial refund, payment after expiry) - verify those with automated
  tests or show the wording yourself.
- If the owner says they do not understand: apologise briefly, drop the detail, answer the single
  question in plain words.
- When the owner asks for something to be ADDED to a file, add it; do not rewrite or remove what
  was already written there.
