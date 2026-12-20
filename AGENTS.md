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

**Last updated:** 2026-12-20

### Work log: done / in progress / next (keep this list current while working)

**Branches waiting for merge into `master`, in order. Merge only after the owner's phone test:**
1. `gsd/quick-261218-expo-sdk-58`: SDK 58 upgrade (261218-ins) + status-bar header fix (658a46c).
2. `gsd/quick-261219-bell-reorder`: branched from (1); holds the bell and re-order work below.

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
  - A free Cloudflare quick tunnel was used for the webhook (`tools\cloudflared.exe`, owner-run; `tools/` is not yet gitignored). The webhook itself stays useful in production; it is no longer needed for the phone test.

**In progress (2026-12-19)**
- Quick task `261219-cur`: **notification bell**, built; see Done.
  - Bell with an unread badge on the Home header; Notifications screen; tapping a notification opens the order.
  - Backend: migration **0006** `member_notifications` (test schema only); `GET /me/notifications`, `POST /me/notifications/read`.
  - Rows are written on order status and payment events.
  - **Migration 0006 is NOT applied live.** Applying it to live Supabase needs the owner's OK, with `check_supabase.py` run before and after.
- Quick task `261219-cut`: **Re-order**.
  - `POST /orders/{id}/reorder` copies a past order into the cart at today's prices, with stock clamping, and returns the skipped items.
  - The button is on the order details screen (and in the Orders list if it fits). Afterwards the app opens the Cart with a toast.
- Plans: `.planning/quick/261219-cur-*/` and `.planning/quick/261219-cut-*/`.

**Next**
1. Owner restarts the API window (new sync route) and reloads the app in Expo Go, then retests a failed test-mode payment: close the checkout tab by hand; the order should turn "Payment failed" within seconds, then "Try payment again" → successful → Paid + invoice.
2. Owner phone test of the remaining screens and 04-UAT checks (bell, re-order, admin panel widths, duplicate/late payment wording).
3. Commit the uncommitted payment-message fix and the sync backstop; add `.qoder/` and `tools/` to `.gitignore`; revert `mobile/tsconfig.json`; update 04-UAT.md; merge both branches into `master` (owner's OK).
4. Phase 5 (security hardening and deployment) when the owner says; real webhook delivery to be confirmed at deploy time.
5. After 2026-12-30: re-pin the newer SDK 58 patches (14-day rule; list in `261218-ins-APPROVALS.md`).

**Running the app for the owner:** The PC's Wi-Fi IP can change (it was .6, now .4). Each time it changes, the
owner runs `write_mobile_env.py` (owner-only). The API must run with `--host 0.0.0.0`. The owner should run the
servers in their own PowerShell windows, because Claude Code background servers can be stopped when memory is low.

**Session 2026-12-18:** The owner's phone has Play Store Expo Go for SDK 58, and Expo Go for SDK 57 would not
install. With the owner's approval, the app was upgraded to **Expo SDK 58** (quick task `261218-ins`, branch
`gsd/quick-261218-expo-sdk-58`, **not merged yet**; merge after the owner's phone test). Versions: expo 58.1.1,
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
| 4 | Payments, GST Invoices, Promotions & Dashboard | ✓ built, verified, merged into `master` by the owner (2026-12-15); owner phone tests (04-UAT.md) still pending |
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
