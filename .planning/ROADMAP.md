# Roadmap: Wholesale Ordering App

## Overview

The build starts with a secure backend core where nothing works without a valid login, with the full database schema and demo data already in place. It then adds the catalogue, stock and the owner's admin panel (members, categories, products, settings). Next comes the retailers' mobile app in the prototype v5 style, from login through cart, checkout, orders and notifications. After that come Razorpay payments, GST invoices, promotions, the dashboard and the audit log. The final phase hardens security against interception testing and deploys everything to the Contabo VPS with backups, monitoring and EAS build profiles. Every phase can be built and tested locally with mock or test configuration. Real accounts and keys are wired in at checkpoints and never block the code.

## Build Approach

- **No waiting on accounts.** Supabase, Razorpay, Expo, Contabo and the domain may not exist yet.
  - Phase 1 ships a mock auth mode: tests mint JWTs against a local test key and JWKS, and a fake auth-admin client stands in for Supabase.
  - Razorpay tests compute HMAC signatures locally. Expo push and SMTP sit behind interfaces with fake implementations.
  - Wiring real keys is a checkpoint at the end of a phase, not a blocker for it.
- **Checkpoints (user action, per phase):**
  - Phase 1: Supabase project, with keys pasted into `.env`.
  - Phase 2: Supabase service key, for member creation.
  - Phase 3: Expo account and an EAS development build for the phone, plus an SMTP sender (Gmail app password or Brevo) and the alert e-mail address.
  - Phase 4: Razorpay test keys and webhook URL, plus the business details for invoices (legal name, GSTIN, address, state, prefix).
  - Phase 5: Contabo VPS login (SSH), domain, off-server backup store, Sentry DSN, and an Apple Developer account for iOS.
- **Supabase-hosted PostgreSQL (user decision 2026-12-08).**
  - No local PostgreSQL on the dev PC. The backend connects to the Supabase project's Postgres through the pooler URI, with SSL.
  - Our tables live in `public` with Row Level Security on and no policies, so only FastAPI can reach them.
  - Tests use a separate schema.
  - `pg_trgm` and row locks work as normal.
  - `DATABASE_URL` is the only setting to change if production later moves to Postgres on Contabo.
- **Parallel streams inside each phase.** The first plan of a phase fixes the API contract (Pydantic and OpenAPI schemas). After that, backend, admin and mobile plans run in parallel.
- **Cross-phase threads (kept out of the requirement mapping, but planned in):**
  - The audit-log write helper is built in Phase 2, so every admin change from Phase 2 onward is logged. The browse screen and a sweep test follow in Phase 4.
  - The `/home` endpoint contract is fixed in Phase 3 (categories, plus empty banner and featured arrays). Phase 4 fills in the promotions.
  - `eas.json` gets a development profile in Phase 3 (the Razorpay native module needs a dev build). The release profiles come in Phase 5.
  - The ownership-test fixtures from Phase 3 are reused in Phase 4 for payments and invoices.
- **Defaults pending mentor confirmation**, kept as settings so they can flip without rework: prices exclude GST, stock is reserved at order placement and released if an online order stays unpaid past a payment timeout (default 10 minutes), credit is off by default, and there is no delivery charge.

## Phases

**Phase Numbering:**
- Integer phases (1, 2, 3): Planned milestone work
- Decimal phases (2.1, 2.2): Urgent insertions (marked with INSERTED)

Decimal phases appear between their surrounding integers in numeric order.

- [x] **Phase 1: Foundation & Secure API Core** - Monorepo, backend core with Supabase JWT auth, deny-by-default routing, all database tables, seed data and the auth-matrix tests (completed 2026-12-09)
- [x] **Phase 2: Catalogue, Stock & Admin Panel** - Admin panel foundation, member and catalogue management, stock, CSV, business settings, and the member catalogue API (completed 2026-12-10)
- [x] **Phase 3: Member App, Cart, Checkout & Orders** - The v5-style mobile app from login to placing orders, with stock reservation, admin order handling and notifications (completed 2026-12-11)
- [ ] **Phase 4: Payments, GST Invoices, Promotions & Dashboard** - Razorpay payment, credit option, GST invoice PDFs, banners and product of the day, dashboard and audit log
- [ ] **Phase 5: Security Hardening & Deployment** - Security testing and fixes, release-build hardening, Contabo deployment with backups and monitoring, EAS build profiles and README

## Phase Details

### Phase 1: Foundation & Secure API Core
**Goal**: A running backend where no API works without a valid login, with the full database schema and demo data in place, and tests that prove it.
**Mode:** mvp
**Depends on**: Nothing (first phase)
**Requirements**: AUTH-03, SEC-01, SEC-02, SEC-05, SEC-08
**Success Criteria** (what must be TRUE):
  1. Calling any API route without a token returns 401. The only exceptions are `GET /health` and the signature-verified Razorpay webhook. A test walks every registered route and fails if a new route is reachable without a login.
  2. Forged, expired, wrong-issuer and wrong-audience tokens are refused. A valid member token on any `/admin/*` route returns 403, while an admin token is accepted.
  3. A member who still has a temporary password is refused on every API except change-password. After setting a new password of at least 10 characters, the flag clears and the other APIs work. Shorter passwords are rejected.
  4. Under the production setting, `/docs` and `/openapi.json` are not served. Repeated requests hit a 429 rate limit. Error responses contain no stack traces or internals, and logs contain no passwords or tokens. A browser request from any origin other than the admin panel gets no CORS permission.
  5. On the Supabase-hosted PostgreSQL (separate test schema for tests), the migrations create every table from the schema, and the seed loads the demo catalogue (Premium Tea, Basmati Rice and others) and the demo member `ramesh`. `pytest` runs green against the real database.
**Plans:** 3/3 plans complete

Plans:
- [x] 01-01-PLAN.md — Walking skeleton: package approval record, infrastructure (settings, Supabase Postgres, migration 0001 with lock-down, public-downgrade guard, test-schema harness), tracer: JWKS-verified `/me` on Supabase Postgres
- [x] 01-02-PLAN.md — Remaining 16 tables in migration 0002 with RLS lock-down and pg_trgm, v5 demo seed (ramesh, admin; passwords outside the repo), forward-only live upgrade + Supabase checks
- [x] 01-03-PLAN.md — Forced password change (AUTH-03), deny-by-default and every-/admin-route proofs, token forgery matrix, rate limits, fail-closed docs, generic errors, log redaction, admin-only CORS

### Phase 2: Catalogue, Stock & Admin Panel
**Goal**: The owner can log into a custom-built admin panel, create and manage member accounts, build the catalogue with images, CSV and stock, and set business details. The member catalogue API is ready for the app.
**Mode:** mvp
**Depends on**: Phase 1
**Requirements**: AUTH-01, AUTH-04, AUTH-05, AUTH-07, CAT-01, CAT-02, CAT-03, CAT-04, CAT-05, CAT-06, CAT-07, STK-01, ADM-02, INV-01
**Success Criteria** (what must be TRUE):
  1. An admin can log into the admin panel with the same login system, and a member account is refused entry. All screens use the same shared table, form, filter, image-upload, dialog and toast components.
  2. An admin can create a member account (username, temporary password, business name, contact, phone, GSTIN, address, state), and there is no public sign-up path. The admin can deactivate a member, after which that member's already-issued login stops working on every API call. The admin can reset a member's password, which sets a new temporary password and forces a change again.
  3. An admin can create, edit and deactivate categories and sub-categories with a sort order. They can create and edit products, upload an image (resized on the server), and set stock, with every change recorded as a stock movement. They can import and export products as CSV, and bad rows are reported with row-level errors.
  4. Signed in as the demo member `ramesh`, the member catalogue API lists categories, then sub-categories, then products, in pages. The product detail shows name, SKU, images, unit and pack size, MOQ, quantity step, price ex-GST, MRP, GST rate and stock status. Searching a misspelling such as "basmti" finds Basmati Rice, and inactive items are hidden from the member but kept for old orders.
  5. An admin can save business details in settings (legal name, GSTIN, address, state code, invoice prefix and alert e-mail).
**Plans:** 14/14 plans complete

Plans:
- [x] 02-01-PLAN.md — Settings tracer + migration 0003; record the owner's 2026-12-09 approval; Pillow install; live upgrade to 0003 (wave 1)
- [x] 02-02-PLAN.md — Accounts API: create with one-time password, reset, deactivate/reactivate, D-03 guards, must-change walker, live ban/sign-out proof (wave 2)
- [x] 02-03-PLAN.md — Catalogue admin API (products, opening stock, stock ledger, categories) and member catalogue API with "basmti" search (wave 3)
- [x] 02-04-PLAN.md — Product photos: raw-body upload, Pillow resize/clean, up to 5, authenticated /media route with its own rate limit (wave 4)
- [x] 02-05-PLAN.md — CSV export/import: UTF-8 BOM, dry run, row-level errors, all-or-nothing, lossless apostrophes (wave 5)
- [x] 02-06-PLAN.md — Admin panel sign-in tracer: approved pins only, Supabase login, admin gate, member refused (wave 2)
- [x] 02-07-PLAN.md — Shared form components, toasts, forced password change (wave 3)
- [x] 02-08-PLAN.md — Full office shell, confirm dialog, INR/date formats, test helpers (wave 4)
- [x] 02-09-PLAN.md — Session expiry, unsaved-changes guard, secret scan, lint rules, local run setup (wave 5)
- [x] 02-10-PLAN.md — Shared list components and the Members list (wave 6)
- [x] 02-11-PLAN.md — Member account form (one-time password, reset, deactivate, reactivate) and Settings (wave 7)
- [x] 02-12-PLAN.md — Products list and product form (wave 8)
- [x] 02-13-PLAN.md — Stock adjustment, stock history and product photos (wave 9)
- [x] 02-14-PLAN.md — Import/Export and Categories screens (wave 10)
**UI hint**: yes

### Phase 3: Member App, Cart, Checkout & Orders
**Goal**: Retailers use the v5-style mobile app to log in, browse, search, build a server-side cart and place orders with stock reserved. The owner sees and processes those orders and gets alerted.
**Mode:** mvp
**Depends on**: Phase 2
**Requirements**: AUTH-02, AUTH-06, SEC-03, SEC-04, STK-02, STK-03, CART-01, CART-02, CART-03, CART-04, ORD-01, ORD-02, ORD-03, ORD-04, ORD-05, ORD-06, NTF-01, NTF-02, APP-01, APP-02, APP-03, AUTH-08
**Success Criteria** (what must be TRUE):
  1. A member can log in on the phone with a username and password, is forced to set a new password on first login, and stays signed in after closing and reopening the app. The session lives in secure device storage.
  2. The app has all the PRD screens: login, change password, home, categories and sub-categories, product list and search, product detail, cart, checkout, payment, confirmation, orders, order detail and account. The look matches prototype v5: orange-red gradient header with a white search bar, round category icons, ADD buttons on product cards, a floating green cart bar, a peach product-detail screen and a cream background. Steppers respect MOQ and step and show the line total live, and an out-of-stock product cannot be added. The payment screen shows the order total and payment status, and Phase 4 wires in Razorpay.
  3. The cart lives on the server and survives logout and reinstall. It shows the server-calculated subtotal, GST and total: 24 Premium Tea + 24 Basmati Rice shows ₹4,680 + ₹234 GST = ₹4,914. A price or total changed in a captured request is ignored, and a quantity below the MOQ or off the step is refused.
  4. A member confirms the delivery address (pre-filled, editable per order), adds notes and places the order. The server re-checks active status, price, MOQ, step and stock, and saves a snapshot. When two members order the last units at once, exactly one succeeds. A member can see their order history and details with status, cancel an order while it is still `placed` (which restores the stock), and reorder a past order into the cart. Another member's order ID returns 404.
  5. An admin can list orders, filter them by status, member and date, open details and export CSV. They can move an order only through valid transitions (placed, confirmed, packed, dispatched, delivered, or cancelled). The member gets a push notification on each status change, the admin gets an e-mail for each new order, and the admin panel shows a new-orders counter.
  6. A new retailer can request an account in the app (with their own username and password). They cannot sign in or see anything until an admin accepts the request on the admin panel's Requests screen. A rejected request shows the admin's reason and can be resent. Acceptance e-mails the retailer. Admins can still add members directly, and staff/admin accounts are created only by an admin.
**Plans:** 17/17 plans complete

Plans:
- [x] 03-01-PLAN.md — Server cart tracer (₹4,914 reference cart), migration 0004, autonomy-rule approval record, live upgrade to 0004 (wave 1)
- [x] 03-02-PLAN.md — Member orders: atomic placement with stock reservation, numbering, history, cancel, reorder, race proof, /home contract (wave 2)
- [x] 03-03-PLAN.md — Admin orders API: list/filters, detail, valid transitions, CSV export, counters (wave 3)
- [x] 03-04-PLAN.md — Notifications: new-order e-mail (SMTP or no-op), status push via Expo, device token routes (wave 4)
- [x] 03-05-PLAN.md — Public account requests: banned user, status token, limits, honeypot, walker updates (wave 5)
- [x] 03-06-PLAN.md — Admin accept/reject of requests, acceptance e-mail, Members-flow guard, token clean-up on deactivate (wave 6)
- [x] 03-07-PLAN.md — Server carry-overs: GSTIN check digit, seed and live demo GSTIN fix, photo no-store, mobile env writer (wave 2)
- [x] 03-08-PLAN.md — Admin carry-overs: cache cleared on every session end, member-form GSTIN check digit (wave 1)
- [x] 03-09-PLAN.md — Admin Orders screens and the sidebar new-orders counter (wave 4)
- [x] 03-10-PLAN.md — Admin Requests screens and the pending-requests badge (wave 7)
- [x] 03-11-PLAN.md — Member app toolchain on approved SDK 57 pins and the shared design kit (wave 2)
- [x] 03-12-PLAN.md — App login, secure session, forced password change, Account tab, session end (wave 3)
- [x] 03-13-PLAN.md — App Home, Browse, Products, peach product detail with MOQ/step stepper and ADD (wave 4)
- [x] 03-14-PLAN.md — App Cart, Checkout, Payment placeholder, Confirmation and offline handling (wave 5)
- [x] 03-15-PLAN.md — App My orders, order detail, cancel and reorder (wave 6)
- [x] 03-16-PLAN.md — App account request and request status screens (wave 7)
- [x] 03-17-PLAN.md — App push registration and taps, dev build profile, run guide, phase gate (wave 8)
**UI hint**: yes

### Phase 4: Payments, GST Invoices, Promotions & Dashboard
**Goal**: Members can pay for orders through Razorpay and receive correct GST invoices. The owner can run promotions and see a dashboard and a full audit trail.
**Mode:** mvp
**Depends on**: Phase 3
**Requirements**: PAY-01, PAY-02, PAY-03, PAY-04, PAY-05, INV-02, INV-03, INV-04, PRM-01, PRM-02, PRM-03, ADM-01, ADM-03
**Success Criteria** (what must be TRUE):
  1. A member can pay for an order through Razorpay checkout in test mode (UPI, card, net banking). The backend creates the Razorpay order. The order becomes `paid` only after the server verifies the signature or a signed webhook. A forged signature is refused, a duplicate webhook is ignored, and a failed payment shows as failed.
  2. The payment status (pending, paid, failed, refunded) is visible to the member and the admin. An admin can switch "pay later on credit" on for a member. It is off by default, and a credit order is recorded as unpaid for offline settlement.
  3. A GST tax invoice PDF is created for each paid order (or each confirmed credit order), with HSN codes, per-line GST and the amount in words. It splits into CGST+SGST when buyer and seller states match, otherwise IGST. Numbers run in sequence with no gaps within each financial year (for example `INV/2026-27/0001`). A member can download their own invoices from the app, never another member's, and an admin can download any.
  4. An admin can manage home banners (image, title, link to a product or category, dates, order, on/off) and set a product of the day and featured products with optional discount labels. The app home screen loads banners, product of the day, featured products and categories from one `/home` call and shows only the active, in-date items.
  5. The admin dashboard shows orders today, pending orders, new orders and recent orders. The audit log screen lists every admin change (actor, action, entity, details, time) and can be filtered. A test confirms that every mutating admin route writes an audit entry.
  6. An online order left unpaid past the payment timeout (default 10 minutes) is cancelled automatically and its stock returned, so abandoned checkouts never hold stock. Credit orders are exempt. A payment arriving after expiry is flagged to the admin and never silently marks the cancelled order paid.
**Plans:** 21 plans

Plans:
**Wave 1**
- [ ] 04-01-PLAN.md — Tracer: online order paid through a signed Razorpay webhook gets INV/26-27/0001 in the same transaction; migration 0005; Razorpay adapter and fake (wave 1)

**Wave 2** *(blocked on Wave 1 completion)*
- [ ] 04-02-PLAN.md — [BLOCKING] Approval record, reportlab/pypdf pins, Noto Sans rupee font, settings documented, live upgrade to 0005 (wave 2)
- [ ] 04-03-PLAN.md — Backend-served Razorpay checkout page and signed confirm, six reviewed public routes, router mount points (wave 2)

**Wave 3** *(blocked on Wave 2 completion)*
- [ ] 04-04-PLAN.md — Payment status everywhere: one state rule, failed payments, needs-review flag, admin payment filters, CSV columns (wave 3)
- [ ] 04-05-PLAN.md — GST invoice PDF (ReportLab), amount in words, member and admin downloads, missing-details path (wave 3)
- [ ] 04-06-PLAN.md — Promotions API: banners with images, product of the day, featured, filled /home (wave 3)
- [ ] 04-17-PLAN.md — App Payment screen with in-app Razorpay checkout; expo-web-browser, file-system, sharing pins (wave 3)

**Wave 4** *(blocked on Wave 3 completion)*
- [ ] 04-07-PLAN.md — Credit switch and credit orders, invoice on confirm, mark paid offline, mark refunded, refund webhook (wave 4)
- [ ] 04-08-PLAN.md — Dashboard API, audit-log API with checked action codes, DPDP consent record (D-20) (wave 4)
- [ ] 04-10-PLAN.md — Admin Orders: payment badges, filters, invoice column, Payment card, review banner, new icons (wave 4)
- [ ] 04-18-PLAN.md — App checkout payment options (online / credit) and Confirmation variants (wave 4)

**Wave 5** *(blocked on Wave 4 completion)*
- [ ] 04-09-PLAN.md — Unpaid-order expiry sweep (lifespan + reads) and late payments end to end (wave 5)
- [ ] 04-11-PLAN.md — Admin order actions: mark paid / refunded dialogs, Invoice card and download (wave 5)
- [ ] 04-12-PLAN.md — Admin Members credit switch and Request consent row (wave 5)
- [ ] 04-13-PLAN.md — Admin Dashboard as the landing page (wave 5)
- [ ] 04-19-PLAN.md — App orders payment states and invoice download (wave 5)
- [ ] 04-20-PLAN.md — App Home banners, product of the day, featured with tags; consent version (wave 5)

**Wave 6** *(blocked on Wave 5 completion)*
- [ ] 04-14-PLAN.md — Admin Promotions: Banners tab, banner form with preview, product picker (wave 6)

**Wave 7** *(blocked on Wave 6 completion)*
- [ ] 04-15-PLAN.md — Admin Promotions: Featured products tab and dialog (wave 7)
- [ ] 04-16-PLAN.md — Admin Audit log screen and plain-English action labels (wave 7)

**Wave 8** *(blocked on Wave 7 completion)*
- [ ] 04-21-PLAN.md — Phase gate: audit sweep over every mutating admin route, full suites, Razorpay run guides (wave 8)
**UI hint**: yes

### Phase 5: Security Hardening & Deployment
**Goal**: The app withstands the mentor's interception and decompile tests and is ready to run on the Contabo VPS with HTTPS, backups and monitoring. Android and iOS builds can be produced from documented profiles.
**Mode:** mvp
**Depends on**: Phase 4
**Requirements**: SEC-06, SEC-07, OPS-01, OPS-02, OPS-03, OPS-04
**Success Criteria** (what must be TRUE):
  1. Decompiling the release Android build and inspecting the admin build finds no Supabase service key, Razorpay secret or database password. The MobSF scan, pip-audit and npm audit show no unresolved high-severity findings, and each remaining finding is fixed or recorded with a decision.
  2. The Android release build has cleartext traffic disabled, app backup disabled and debugging off. A request captured through an intercepting proxy and replayed without a token is refused, and a captured request with a changed price is ignored.
  3. The deployment (api, postgres and caddy) comes up with automatic HTTPS. Postgres is not reachable from the internet, and the firewall allows only ports 22, 80 and 443. On the live server, `https://api.<domain>/health` returns ok and every other route returns 401.
  4. A nightly encrypted backup of the database and media is copied off the server, and a restore into a fresh database produces matching data (documented and tested once).
  5. Services restart automatically after a failure, errors are reported to Sentry, and EAS build profiles exist for an Android APK and an iOS TestFlight build. A README explains local setup and how to run each part.
  6. Rate limits work per real client behind Caddy (carried from Phase 4 review BE-WR-04 and Phase 3 AR-16): uvicorn runs with `--proxy-headers --forwarded-allow-ips=<caddy ip>`, `/webhooks/razorpay` is exempt from the app-wide per-address limiter, and the `/pay/{token}` limits are re-checked behind Caddy.
**Plans**: TBD

## Progress

**Execution Order:**
Phases execute in numeric order: 1 → 2 → 3 → 4 → 5

| Phase | Plans Complete | Status | Completed |
|-------|----------------|--------|-----------|
| 1. Foundation & Secure API Core | 3/3 | Complete    | 2026-12-09 |
| 2. Catalogue, Stock & Admin Panel | 14/14 | Complete    | 2026-12-10 |
| 3. Member App, Cart, Checkout & Orders | 17/17 | Complete    | 2026-12-11 |
| 4. Payments, GST Invoices, Promotions & Dashboard | 0/TBD | Not started | - |
| 5. Security Hardening & Deployment | 0/TBD | Not started | - |
