# Phase 3: Member App, Cart, Checkout & Orders - Context

**Gathered:** 2026-12-10 (auto mode: the owner is asleep. The orchestrator applied the recommended defaults under the owner-approved autonomy rules; owner decisions from earlier phases are carried forward)
**Status:** Ready for planning

<domain>
## Phase Boundary

Phase 3 delivers four things:
- **The member (retailer) mobile app,** with React Native + Expo + TypeScript, in the prototype v5 look. It covers:
  - login and the forced password change
  - account requests (AUTH-08)
  - home, categories and sub-categories, product list with search, and product detail
  - a server-side cart, checkout with address and notes, a payment *placeholder* screen, and confirmation
  - orders with detail, cancel and reorder
  - the account screen
- **The backend:** cart, orders with stock reservation, account requests, device push tokens and notification sending, and the new-order e-mail.
- **Admin panel additions:** the Orders screen (list, filters, detail, status transitions, CSV export), the new-orders counter and the account-Requests screen.
- **Phase 2 carry-overs:**
  - AR-09/IN-02: clear the query cache on every session end
  - IN-03: a shorter or private photo cache after sign-out
  - the member-form GSTIN check digit, plus fixing the seeded demo member GSTIN to a valid check digit

Out of scope:
- **Phase 4:** Razorpay payment, the PAY-05 unpaid-order timeout job, invoices, promotions and banners, the dashboard and the audit-log viewer.
- **Phase 5:** deployment and store builds.

</domain>

<decisions>
## Implementation Decisions

### Carried forward (locked by the owner earlier)
- **Stack:** Expo + React Native + TypeScript. The look follows prototype v5 (`docs/prototypes/WholesaleApp_Prototype_v5.html`): orange-red gradient header with a white search bar, round category icons, ADD buttons, a floating green cart bar, a peach product detail screen, and a cream background.
- **Pricing:** prices exclude GST; GST is added per line. There is no delivery charge. Stock is reserved at order placement and restored on cancel.
- **Payment timeout:** 10 minutes. The setting exists already; the job is Phase 4.
- **Account requests (AUTH-08):**
  - The retailer chooses their own password.
  - E-mail is required; GSTIN is optional.
  - An acceptance e-mail is sent.
  - The admin can reject with a reason; the requester can re-apply.
  - Direct add by an admin stays.
  - Staff/admin accounts are created by an admin only.
- **Invoice number format** (Phase 4): `PREFIX/YY-YY/NNNN`.

### Member app
- **D-01:** Expo SDK (latest stable at research time), Expo Router, TanStack Query and `@supabase/supabase-js`.
  - The session is stored through an `expo-secure-store` adapter (chunk values above the 2 KB SecureStore limit), per AUTH-06.
  - The username maps to `username@members.invalid`.
- **D-02:** Development and testing use **Expo Go** on the owner's Android phone wherever possible, so no Expo account is needed for UI work.
  - Push notifications (NTF-02) and store builds need an EAS project and Expo account. The owner will provide one later.
  - Build the server side and the token registration now, and make the client degrade gracefully when push is unavailable.
- **D-03:** The phone reaches the laptop backend over the LAN: uvicorn `--host 0.0.0.0` and `EXPO_PUBLIC_API_BASE_URL=http://<laptop-LAN-IP>:8000`.
  - Document the Windows Firewall allow prompt.
  - Only public values go in `mobile/.env`: the Supabase URL, the publishable key and the API base URL. Mirror the admin `write_admin_env.py` allow-list approach in a `write_mobile_env.py`.
- **D-04:** Forced first-login password change in the app, through the existing `POST /me/password`.

### Cart and orders (server-authoritative)
- **D-05:** One cart per member, on the server.
  - Quantities must be ≥ MOQ and multiples of qty_step, and are refused above the available stock.
  - Totals come only from the server. Money is Decimal; GST is per line, rounded half-up to the paisa.
  - Reference example: 24 Premium Tea + 24 Basmati Rice = ₹4,680 + ₹234 = ₹4,914, using the seeded prices.
- **D-06:** Placing an order happens in one transaction:
  - lock the product rows `FOR UPDATE` in id order;
  - re-check active status, price, MOQ, step and stock;
  - decrement stock and write `stock_movements` rows (`order_placed`);
  - save the order and item snapshots, including the address snapshot and the buyer's state code;
  - clear the cart.

  Two members racing for the last units: exactly one succeeds. Cancel (member, while `placed`; or admin) restores stock with `order_cancelled` movements.
- **D-07:** Order number is `ORD/YY-YY/NNNNN`, a sequence per financial year (April–March, India time). It is unique.
- **D-08:** Orders placed in Phase 3 have `payment_method = online` and `payment_status = pending`. The payment screen shows the total and "Online payment will be enabled soon" until Phase 4.
  - Credit (PAY-04) is Phase 4.
  - The PAY-05 expiry job is Phase 4, so Phase 3 orders do not auto-expire yet.
- **D-09:** Status transitions are `placed → confirmed → packed → dispatched → delivered`, plus `→ cancelled` from placed or confirmed only.
  - Invalid transitions return 409.
  - Each transition writes an audit row and triggers a member push notification (if a token exists).
- **D-10:** Member isolation: another member's cart or order returns 404, never 403 (SEC-03).

### Notifications
- **D-11:** New-order e-mail to `business_settings.alert_email`, through SMTP settings in backend `.env`. The owner's choice of a Gmail app password or Brevo is pending.
  - Until SMTP is configured, the sender is a no-op that logs "e-mail not configured" with no content, and the admin panel's new-orders counter still works.
  - Sending happens after commit and never blocks or fails the order.
- **D-12:** Push uses the Expo push service (free). `device_tokens` are registered after login and removed on logout. Sending is best-effort, after commit.

### Account requests (AUTH-08)
- **D-13:** `POST /account-requests` is a new **public** route, added to `PUBLIC_ROUTES` deliberately.
  - Protections: strict per-IP rate limit (for example 5/hour), a body size cap, `extra="forbid"`, a honeypot field, and a global cap on pending requests (for example 100).
  - The backend creates the Supabase user through the Admin API with the chosen password, **banned**, plus a profile with `is_active=false` and a request record `status=pending`. The response returns an opaque random **status token** (hash stored server-side), which the app keeps in SecureStore.
  - `GET /account-requests/status` (public, token in the header) returns `pending | approved | rejected(+reason)` and nothing else.
  - **Accept:** unban, activate, then send the acceptance e-mail.
  - **Reject:** keep a reason, delete the auth user and free the username. The app shows the reason and offers "Apply again", with the form pre-filled from the device.
  - All admin actions are audited. Requests can never create admin accounts.
- **D-14:** The admin panel gets a **Requests** screen (list of pending/decided requests, accept, reject-with-reason) and a sidebar badge count. This needs a new migration (0004) for an `account_requests` table with the lockdown applied. Allowed under the autonomy rules: test-schema first, forward-only, check_supabase before and after.

### Admin panel
- **D-15:** The **Orders** screen:
  - list with filters for status, member and date range;
  - detail with line items, totals and the address snapshot;
  - status buttons for the valid next states only;
  - CSV export with the same injection-safe writer as products;
  - a **new-orders counter** in the sidebar, polling about every 30 seconds.

### Claude's Discretion
- Exact component structure, navigation layout and state management in the app.
- Polling intervals, page sizes and empty and error copy (plain English, matching the Phase 2 tone).
- Package selection within the Expo ecosystem. New packages are allowed under the autonomy rules: exact pins, at least 14 days old, audit-clean, recorded in a 03-APPROVALS.md.

</decisions>

<canonical_refs>
## Canonical References

**Downstream agents MUST read these before planning or implementing.**

- `.planning/ROADMAP.md` § Phase 3 (6 success criteria)
- `.planning/REQUIREMENTS.md`: AUTH-02, AUTH-06, AUTH-08, SEC-03, SEC-04, STK-02, STK-03, CART-01..04, ORD-01..06, NTF-01, NTF-02, APP-01..03
- `.planning/PROJECT.md`: decisions table
- `docs/prototypes/WholesaleApp_Prototype_v5.html`: **the visual source of truth for the app**
- `.planning/phases/02-catalogue-stock-admin-panel/02-SECURITY.md` (AR-09 and carry-forwards), `02-REVIEW.md` (IN items), `02-VERIFICATION.md`, `02-UI-SPEC.md` (admin design tokens and patterns to reuse for the new admin screens), 02-0x-SUMMARY.md (API contracts: catalogue, members, settings, stock, CSV)
- `.planning/phases/01-foundation-secure-api-core/01-SECURITY.md`
- PRD: https://claude.ai/artifact/R9WhQDSzU6fTrmNNHCWaor §5 (screens), §7 (API), §10 (security)

</canonical_refs>

<code_context>
## Existing Code Insights
- **Backend:** FastAPI app factory `backend/app/main.py` with `PUBLIC_ROUTES`, the `protected` parent (`get_current_user` plus the must-change gate) and the `admin_only` parent (`require_admin_role` first).
  - The models for carts, cart_items, orders, order_items, payments, stock_movements and device_tokens already exist (migration 0002).
  - Services to reuse: `services/catalogue.py` (`member_visible_products`), `services/stock.py`, `services/audit.py`, `services/accounts.py` (create user, ban, revoke), `core/pagination.py`, `core/ratelimit.py`, `core/body.py`.
- **Admin:** shared components (DataTable, FilterBar, Pagination, Badge, ConfirmDialog, Toast, FormField and others), `lib/format.ts`, `lib/version.ts`, the `test/` helpers and `theme.css`.
- **Tests:** pytest with isolated `test_` schemas (`--require-db`) and the walkers in `test_deny_by_default.py`; any new public route must be added to the expected public set deliberately. Admin uses Vitest.
- **There is no `mobile/` yet;** this phase creates it.
- **Approved-package process:** `backend/approved-packages.txt` and `constraints.txt`; `admin/scripts/check-approved.mjs`. Mirror it for `mobile/`.

</code_context>

<specifics>
## Specific Ideas
- The cart total example must match exactly: ₹4,680 + ₹234 GST = ₹4,914.
- The app home shows categories and the products. Banners and product of the day come in Phase 4; leave a slot.
- The app must never show exact stock numbers, only In stock / Only few left / Out of stock (Phase 2 D-07).

</specifics>

<deferred>
## Deferred Ideas / Owner Actions Pending
- **Owner action:** create a free Expo account for EAS push and dev builds (NTF-02 end-to-end; Android test build).
- **Owner action:** choose and set up an e-mail sender, either a Gmail app password or a free Brevo account, for NTF-01 and the acceptance e-mails.
- **Owner action:** test on their Android phone (Expo Go) with the laptop on the same Wi-Fi, allowing the firewall prompt.

</deferred>

---

*Phase: 03-member-app-cart-checkout-orders*
*Context gathered: 2026-12-10 (auto)*

## Research open questions — resolved by the orchestrator (autonomy rules, 2026-12-10)
- **D-16 (Expo SDK):** Target **Expo SDK 57**, not 58. SDK 58 Expo Go was not yet in the Play Store at research time, and Phase 3 testing relies on Expo Go on the owner's Android phone. Use the SDK 57 fallback pins from 03-RESEARCH.md, which must still be ≥14 days old and audit-checked. Upgrading to a newer SDK, together with the dev build, is a Phase 4 task.
- **D-17 (Expo Go and push):** Guard all `expo-notifications` remote-push code with `isRunningInExpoGo()` and a lazy import, so the app runs in Expo Go without push. If Android Expo Go ever requires a login, that becomes an owner action (a free Expo account), listed in the report, not a blocker.
- **D-18 (notification IDs):** REQUIREMENTS.md is the source of truth. NTF-01 is the member push on a status change; NTF-02 is the admin new-order e-mail. D-11/D-12 in this file describe the right mechanisms under swapped labels.
- **D-19 (client-sent values):** Cart and order request bodies use `extra="ignore"`, so client price or total fields are silently ignored (SC3). Every other body keeps `extra="forbid"`, including the public account-request body.
- **D-20 (quantity rule):** Follow the prototype: a valid quantity is `moq + k × qty_step` (k ≥ 0), and never above the available stock.
- **D-21 (order timeline):** Use `confirmed_at`, `packed_at`, `dispatched_at`, `delivered_at` and `cancelled_at` columns on `orders`, not an events table. Order numbers come from a `number_counters` table (atomic upsert per key and financial year), which Phase 4 reuses for invoices. Add `orders.idempotency_key`, unique per member. All of this goes in migration 0004 together with `account_requests` and `profiles.email`.
- **D-22 (colours):** Keep the v5 brand. The orange gradient header, brand marks and backgrounds keep the v5 colours. Any element carrying small text uses darker accessible shades, the same approach as the admin panel: primary button `#c2410c`, cart bar `#117a55`, muted text `#5f6b76`. Report this to the owner as a small accessibility adjustment.
- **D-23 (live demo GSTIN):** Fix it with a guarded, idempotent one-off script that changes the seeded demo member's GSTIN from `...Z5` to `...Z7` only when it still equals the seed value, and writes an audit row. It runs once, between check_supabase runs.
- **D-24 (app identity and e-mail sender):** The app name is a placeholder, "Wholesale", with Android package id `com.wholesaleapp.member`. The owner will choose the real name and logo later; that was an open question from the start. The e-mail "From" is the SMTP account's own address, set in backend .env when the owner provides it. Add a `profiles.email` column, filled from the request, so the acceptance e-mail can be sent.
