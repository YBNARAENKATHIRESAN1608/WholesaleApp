# Phase 4: Payments, GST Invoices, Promotions & Dashboard - Context

**Gathered:** 2026-12-11
**Status:** Ready for planning
**Mode:** `--auto` (owner's autonomy rules: Claude decides; ask only for money, changing an owner decision, or safety blocks). Every auto choice is logged under "Auto-selected" below.

<domain>
## Phase Boundary

Members pay for orders through Razorpay (test mode) or, when the owner allows it, on credit. Paid orders (and confirmed credit orders) get a correct, gap-free numbered GST tax invoice PDF that members and admins can download. Unpaid online orders expire after the payment timeout and release their stock. The owner manages home banners, product of the day and featured products, sees a dashboard, and browses a filterable audit log.

Requirements: PAY-01..05, INV-02..04, PRM-01..03, ADM-01, ADM-03.

Not in this phase: production deployment, live Razorpay keys, store builds (Phase 5); automated refunds through the Razorpay API; per-member prices UI; SMS.
</domain>

<decisions>
## Implementation Decisions

### Carried forward (locked earlier; do not re-ask)
- Stack, look (prototype v5), server-authoritative Decimal money, GST per line rounded half-up, no delivery charge, stock reserved at placement and restored on cancel (Phase 3 D-05/D-06).
- Order statuses and transitions (Phase 3 D-09); member isolation returns 404 (D-10).
- Payment timeout: 10 minutes default, admin-editable 10–1440 (`business_settings.payment_timeout_minutes` already exists).
- Credit: built, off by default per member (`profiles.credit_allowed` already exists).
- Invoice number format `PREFIX/YY-YY/NNNN`, sequence per Indian financial year (April–March, India time). Prefix from `business_settings.invoice_prefix` (default `INV`).
- Business details for invoices come from Settings (INV-01, done in Phase 2).
- Owner answers 2026-12-11: no SMS OTP, no paid GST portal check, password stays in the request form, password minimum 10, no business-type field.
- Tables already exist from migration 0001: `payments`, `invoices`, `promotions`, `featured_products`, `audit_log`, `number_counters`, `business_settings`. Migrations 0001–0004 are never edited; any schema change is a new forward-only migration (0005+), test-schema first, `check_supabase` before and after.

### Payments (PAY-01, PAY-02, PAY-03)
- **D-01:** Checkout without a native module. The member app opens a **backend-served Razorpay Standard Checkout page** (`checkout.js` on a small HTML page from FastAPI) in an in-app browser/WebView, so payment works in **Expo Go** today; no dev build or Expo account needed. The page receives only a short-lived, single-use payment session token (never the Supabase token in a URL). After checkout the page returns to the app via a deep link / close, and the app re-reads the order status from the server.
  - Why: the owner has no Expo account yet and `react-native-razorpay` needs a dev build. A native module can be swapped in later behind the same server API.
- **D-02:** Razorpay API through plain HTTPS (httpx), no Razorpay SDK. Create order (`POST /v1/orders`, amount in paise from the server total, `receipt` = our order number, `notes.order_id`), verify the checkout signature (HMAC-SHA256 of `order_id|payment_id` with the key secret, constant-time compare), verify webhook signature (HMAC-SHA256 of the raw body with the webhook secret). Keys live only in backend `.env` (`RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`); only the public key id is ever sent to the checkout page.
- **D-03:** Paid only on proof. An order becomes `paid` only after a verified checkout signature **or** a verified `payment.captured` / `order.paid` webhook, and only if the amount and currency match the order total. Both paths run one idempotent `mark_paid` in a transaction with the order row locked; a duplicate webhook or a second callback is a no-op (unique `razorpay_payment_id`). `payment.failed` marks the payment failed; the order stays payable until it expires.
- **D-04:** No keys yet = graceful. Until the owner adds test keys, the Pay button shows "Online payment is not set up yet" (no crash). All tests use a fake Razorpay adapter; no network in tests.
- **D-05:** Refunds are manual in v1. The owner refunds in the Razorpay dashboard; the admin panel has "Mark refunded" (audited) which sets payment status `refunded`. A `refund.processed` webhook also sets it. No refund API calls from our server.
- **D-06:** Status visibility. Member order list/detail and admin orders show payment status (pending, paid, failed, refunded, plus "credit – unpaid"). Admin orders list gets a payment-status filter.

### Credit (PAY-04)
- **D-07:** Admin members screen gets an "Allow pay later on credit" switch (audited). At checkout a member with credit allowed chooses "Pay online" or "Pay later on credit"; others see online only. Credit orders: `payment_method = credit`, `payment_status = pending` (shown as "credit – unpaid"), exempt from expiry. Admin can "Mark paid (offline)" a credit order (audited).

### Expiry (PAY-05)
- **D-08:** A background sweep inside the API process (started in the FastAPI lifespan, every 60 s, plus an opportunistic sweep when orders are read) cancels online orders still `placed` and unpaid after `payment_timeout_minutes`, restoring stock with `order_expired` movements in the same transaction (`FOR UPDATE SKIP LOCKED`, batched). Single server, so no external scheduler. The sweep is disabled in tests and driven directly.
- **D-09:** Late payment. A verified payment for an expired/cancelled order is recorded (payment row `paid`, order untouched, stock not re-reserved) and flagged: order detail shows "Payment received after expiry: refund or handle manually", and the dashboard shows a count. Audited.

### GST invoices (INV-02, INV-03, INV-04)
- **D-10:** Numbering in the same transaction. When an order becomes paid (or a credit order is confirmed), the invoice row is created in that same transaction with the next number from `number_counters` (row locked) for the financial year: gap-free. The invoice stores a full snapshot (seller details, buyer details, lines, HSN, rates, CGST/SGST or IGST split, totals, amount in words) so it never changes if settings or products change later.
- **D-11:** PDF with ReportLab, rendered from the snapshot on first download and cached in a private folder outside the public media path (served only through authenticated routes). Re-rendering the same snapshot gives the same document.
- **D-12:** Tax split. Seller state = `business_settings.state_code`; buyer state = the order's snapshot state code. Same → CGST + SGST (half each, rounded half-up, the paisa remainder on SGST so the two halves always sum to the line GST); different → IGST. Amount in words in Indian numbering (lakh, crore), "Rupees … and … Paise Only".
- **D-13:** Missing business details. If legal name, GSTIN, address or state code is missing in Settings, paying still works and the invoice number is still reserved, but the PDF route returns a clear message ("Add your business details in Settings to print invoices") and the admin dashboard shows a warning.
- **D-14:** Access. `GET /orders/{id}/invoice` for the owner of the order only (404 otherwise); `GET /admin/orders/{id}/invoice` for admins. Downloads in the app use the authenticated API and the system share/open sheet.

### Promotions (PRM-01, PRM-02, PRM-03)
- **D-15:** Admin **Promotions** screen: banners (image upload reusing the Phase 2 image pipeline, title, subtitle, link to product/category/none, start/end dates, sort order, on/off) and **Featured**: one product of the day per date range plus featured products, each with an optional discount label and dates.
- **D-16:** Discount labels are display text only (for example "10% OFF"); they never change prices. Prices stay server-authoritative.
- **D-17:** `/home` (contract fixed in Phase 3) fills banners, product of the day and featured products, active and in-date only (India time), inactive products hidden. The app home renders them in the v5 style.

### Dashboard and audit (ADM-01, ADM-03)
- **D-18:** Dashboard: orders today, pending (placed/confirmed), new (not yet opened by an admin, the existing badge), recent orders list, late-payment flags, missing-business-details warning.
- **D-19:** Audit log screen: list with filters (actor, action, entity type, date range), detail view of the JSON details. A test walks every mutating `/admin/*` route and asserts it writes an audit row (the "sweep test" planned in the roadmap).

### Folded from the Phase 3 form review (WR-04)
- **D-20:** Record DPDP consent on account requests: new forward-only migration adds `privacy_accepted_at` and `privacy_notice_version` to `account_requests`; the request route stores them; admin request detail shows them.

### Auto-selected (logged)
- [auto] Payments — Q: "Native Razorpay module or web checkout?" → Selected: "Backend-served web checkout opened in-app" (works in Expo Go; no paid/owner account needed).
- [auto] Payments — Q: "Razorpay Python SDK or plain HTTPS?" → Selected: "Plain HTTPS with httpx" (no new dependency; three calls only).
- [auto] Expiry — Q: "Scheduler?" → Selected: "In-process sweep every 60 s" (single VPS).
- [auto] Refunds — Q: "Automatic refunds?" → Selected: "Manual in Razorpay dashboard + Mark refunded".
- [auto] Invoices — Q: "When to render the PDF?" → Selected: "Number in the payment transaction; PDF rendered from snapshot on first download".
- [auto] Promotions — Q: "Do discount labels change prices?" → Selected: "No, labels only".

### Claude's Discretion
- Component structure, page sizes, polling intervals, copy (plain English, Phase 2/3 tone), PDF layout details within GST tax-invoice rules.
- New packages (expected: `reportlab` on the backend; `react-native-webview` or `expo-web-browser` on the app) under the autonomy rules: exact pins, at least 14 days old, audit-clean, recorded in `04-APPROVALS.md`.
</decisions>

<canonical_refs>
## Canonical References

- `.planning/ROADMAP.md` — Phase 4 goal and six success criteria
- `.planning/REQUIREMENTS.md` — PAY-01..05, INV-02..04, PRM-01..03, ADM-01, ADM-03
- `.planning/PROJECT.md` — constraints (₹0 tooling, security, India locale)
- `.planning/phases/03-member-app-cart-checkout-orders/03-CONTEXT.md` — cart/order decisions this phase builds on
- `.planning/phases/03-member-app-cart-checkout-orders/03-REVIEW-FORM.md` — WR-04 (consent storage)
- `docs/prototypes/WholesaleApp_Prototype_v5.html` — app look (home banners, product of the day, featured)
- PRD v1.0 (artifact R9WhQDSzU6fTrmNNHCWaor) — §7 admin API list, invoice requirements
- Razorpay docs (research): Orders API, Standard Checkout, payment signature verification, webhooks and signature validation, test mode cards/UPI
</canonical_refs>

<code_context>
## Existing Code Insights

- Models ready: `backend/app/models/commerce.py` (`Order`, `OrderItem.hsn_code`, `Payment` with unique `razorpay_payment_id`, `Invoice`, `StockMovement`, `NumberCounter`), `backend/app/models/engagement.py` (`Promotion`, `FeaturedProduct`, `AuditLog`, `BusinessSettings.payment_timeout_minutes`, `invoice_prefix`), `backend/app/models/profile.py` (`credit_allowed`).
- Reuse: `services/numbering.py` (financial-year counters), `services/stock.py` (movements), `services/orders.py` and `order_states.py` (locking, transitions), `services/audit.py` (audit helper), `services/money.py` (Decimal rounding), `services/images.py` (banner images), `services/notifications.py` (push/e-mail after commit), `routers/webhooks.py` (signed-webhook stub with capped body reader), `routers/home.py` (contract with empty banner/featured arrays).
- Admin panel: shared DataTable/forms/ImageUpload/ConfirmDialog/Toast from Phase 2; Orders screen and sidebar badge from Phase 3.
- Member app: Expo Router screens for checkout/payment/orders from Phase 3 (payment screen currently says "Online payment will be enabled soon").
</code_context>

<specifics>
## Specific Ideas

- Reference order for invoice tests: 24 Premium Tea + 24 Basmati Rice = ₹4,680 + ₹234 GST = ₹4,914; intra-state (Tamil Nadu seller and buyer) → CGST ₹117 + SGST ₹117; inter-state buyer → IGST ₹234.
- Razorpay test mode only in this phase.
</specifics>

<deferred>
## Deferred Ideas / Owner Actions Pending

- **Owner (free):** create a Razorpay account and give **test** keys (key id, key secret) and a webhook secret; the webhook URL needs a public address (a free tunnel for local testing, or the VPS in Phase 5). Until then payments run against the fake adapter in tests and the app shows "not set up yet".
- **Owner:** fill business details in Settings (legal name, GSTIN, address, state) for real invoices.
- Push on a dev build, SMTP, app name/package id, v5 deviations: carried from Phase 3 UAT (deferred follow-ups).
- Automatic refunds via API; per-member price UI; live keys and HTTPS webhook (Phase 5).
</deferred>
