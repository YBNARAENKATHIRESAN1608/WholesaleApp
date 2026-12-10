# Requirements: Wholesale Ordering App

**Defined:** 2026-12-08
**Core Value:** Approved retailers can place correct bulk orders from their phones. Nobody without a valid login can see or call anything.
**Source:** PRD v1.0 (https://claude.ai/artifact/R9WhQDSzU6fTrmNNHCWaor) plus decisions recorded in PROJECT.md.

## v1 Requirements

### Authentication & Accounts

- [x] **AUTH-01**: Admin can create a member account with a username, a temporary password and business details (name, contact, phone, GSTIN, address, state). There is no public sign-up path.
- [x] **AUTH-02**: A member can log in with a username and password. The username maps to the Supabase email `username@members.invalid`.
- [x] **AUTH-03**: A member with a temporary password is forced to set a new password (at least 10 characters) before any other API works. After that the temporary password no longer works.
- [x] **AUTH-04**: Admin can deactivate a member, which blocks login and every API call immediately.
- [x] **AUTH-05**: Admin can reset a member's password, which sets a new temporary password and forces a change again.
- [x] **AUTH-06**: The member app stays signed in between launches. The session is held in secure device storage (Keychain or Keystore).
- [x] **AUTH-07**: Admin users log into the admin panel with the same login system, and only accounts with the admin role are admitted.
- [x] **AUTH-08**: A new retailer can request an account from the member app: business name, contact, phone, e-mail (required), optional GSTIN, address, state, and a username and password they choose. The request grants no access. The person cannot sign in or see any catalogue data until an admin approves. Admins see pending requests on a Requests screen in the admin panel and can accept them, or reject them with an optional reason that the requester sees in the app; a rejected requester may apply again. On acceptance the retailer receives an e-mail and can sign in with the password they chose. The public request endpoint is rate-limited and spam-protected. Admins can still add members directly, and admin or staff accounts can only be created by an admin, never by request.

### Security

- [x] **SEC-01**: Every API route requires a valid Supabase JWT (signature, expiry, issuer and audience checked) except `GET /health` and the signature-verified Razorpay webhook. This is enforced at the router level, and a test fails if any route is reachable without a token.
- [x] **SEC-02**: Every `/admin/*` route returns 403 for non-admin users.
- [x] **SEC-03**: A member can read or modify only their own cart, orders, payments and invoices. Requests for another member's records return 404.
- [x] **SEC-04**: Prices, totals, GST, stock and payment status are always computed on the server. Values sent by the client are ignored.
- [x] **SEC-05**: Login attempts and the API are rate-limited. `/docs` and `/openapi.json` are disabled in production. Errors never leak internals, and logs never contain passwords or tokens.
- [ ] **SEC-06**: No secret (Supabase service key, Razorpay secret, DB password) appears in the mobile or admin bundles. Secrets live only in the server environment.
- [ ] **SEC-07**: The Android release build has cleartext traffic disabled, app backup disabled, and is not debuggable.
- [x] **SEC-08**: CORS allows only the admin panel origin.

### Catalogue

- [x] **CAT-01**: A member can browse categories, then sub-categories, then products.
- [x] **CAT-02**: A member can view a product's details:
  - name and SKU
  - images and description
  - unit and pack size
  - MOQ and quantity step
  - price ex-GST, MRP and GST rate
  - stock status
- [x] **CAT-03**: A member can search products by name or SKU with typo tolerance (pg_trgm) and filter by category. Lists are paged.
- [x] **CAT-04**: Inactive products and categories are hidden from members but kept for historical orders.
- [x] **CAT-05**: Admin can create, edit and deactivate categories and sub-categories, with sort order.
- [x] **CAT-06**: Admin can create, edit and deactivate products, and upload images. Images are resized on the server.
- [x] **CAT-07**: Admin can bulk import and export products as CSV, with row-level validation errors reported.

### Stock

- [x] **STK-01**: Admin can set each product's stock quantity, and every change is recorded as a stock movement.
- [x] **STK-02**: A member sees "out of stock" and cannot add or order more than the available stock.
- [x] **STK-03**: Placing an order reserves (decrements) stock atomically under a row lock, so two members can't both buy the last units. Cancelling an order restores the stock.

### Cart & Checkout

- [x] **CART-01**: A member can add a product to a server-side cart. The quantity must be at least the MOQ and in multiples of the quantity step.
- [x] **CART-02**: A member can change quantities, remove items and clear the cart. The cart survives logout and reinstall.
- [x] **CART-03**: The cart and checkout show server-calculated subtotal, GST and total. Example: 24 Premium Tea + 24 Basmati Rice = ₹4,680 + ₹234 GST = ₹4,914.
- [x] **CART-04**: At checkout a member confirms the delivery address (pre-filled from the profile, editable per order) and can add notes.

### Orders

- [x] **ORD-01**: Placing an order re-validates active status, price, MOQ, step and stock on the server, then stores a snapshot of product names, prices and the address.
- [x] **ORD-02**: A member can see their order history and order details with status and payment status.
- [x] **ORD-03**: A member can cancel an order while it is still `placed`.
- [x] **ORD-04**: A member can reorder: the items of a past order are copied into the cart.
- [x] **ORD-05**: Admin can list all orders, filter them by status, member and date, open the details, and export them to CSV.
- [x] **ORD-06**: Admin can move an order through `placed → confirmed → packed → dispatched → delivered`, or to `cancelled`. Only valid transitions are allowed.

### Payments

- [ ] **PAY-01**: A member can pay for an order through Razorpay checkout (UPI, cards, net banking). The backend creates the Razorpay order.
- [ ] **PAY-02**: An order is marked `paid` only after the backend verifies the Razorpay signature or a signed webhook. Duplicate webhooks are ignored.
- [ ] **PAY-03**: Payment status (pending, paid, failed, refunded) is visible to the member and the admin.
- [ ] **PAY-04**: Admin can turn on "pay later on credit" for a member. It is off by default. Credit orders are recorded as unpaid for offline settlement.
- [ ] **PAY-05**: An online-payment order that is still unpaid after the payment timeout (default 10 minutes, admin-editable in business settings) is cancelled automatically and its reserved stock is restored. Credit orders are exempt. A payment that arrives after the order expired is never silently accepted: it is recorded, flagged to the admin for refund or manual handling, and does not re-reserve stock.

### GST Invoices

- [x] **INV-01**: Admin can set business details in settings: legal name, GSTIN, address, state code and invoice prefix.
- [ ] **INV-02**: A GST tax invoice PDF is generated for each paid order (or each confirmed credit order). It includes HSN codes, per-line GST, the amount in words, and CGST+SGST when the buyer's state matches the seller's, otherwise IGST.
- [ ] **INV-03**: Invoice numbers are sequential with no gaps within each Indian financial year, for example `INV/2026-27/0001`.
- [ ] **INV-04**: A member can download their own invoices from the app. Admin can download any invoice.

### Promotions

- [ ] **PRM-01**: Admin can manage home banners (image, title, link to a product or category, start and end dates, sort order, on/off).
- [ ] **PRM-02**: Admin can set a product of the day and featured products, with optional discount labels and date ranges.
- [ ] **PRM-03**: The app home screen loads banners, the product of the day, featured products and categories from one `/home` call, showing only active items.

### Notifications

- [x] **NTF-01**: A member gets a push notification (through the Expo push service) when their order status changes.
- [x] **NTF-02**: The admin gets an email for each new order, and the admin dashboard shows a new-orders counter.

### Admin Panel

- [ ] **ADM-01**: The dashboard shows orders today, pending orders, new orders and recent orders.
- [x] **ADM-02**: The admin panel is a custom React web app built from scratch. Shared table, form, filter, image-upload, dialog and toast components are used across all screens.
- [ ] **ADM-03**: Every admin change is written to an audit log (actor, action, entity, details, time), which admins can browse and filter.

### Member App UX

- [x] **APP-01**: The member app implements all PRD screens:
  - login
  - change password
  - home
  - categories and sub-categories
  - product list and search
  - product detail
  - cart
  - checkout
  - payment
  - confirmation
  - orders and order detail
  - account
- [x] **APP-02**: The visual design follows prototype v5:
  - orange-red gradient header with a white search bar
  - round category icons
  - product cards with an ADD button
  - floating green cart bar
  - peach product-detail screen
  - cream background
- [x] **APP-03**: Quantity steppers respect MOQ and step, and show the line total live.

### Operations

- [ ] **OPS-01**: Docker Compose deployment (api, postgres, caddy) with automatic HTTPS. Postgres is not exposed publicly. The firewall allows only 22, 80 and 443.
- [ ] **OPS-02**: Nightly encrypted database and media backups are copied off the server, with a documented and tested restore.
- [ ] **OPS-03**: A health endpoint exists, the services restart automatically, and error reporting is available (Sentry free tier).
- [ ] **OPS-04**: EAS build profiles exist for an Android APK and an iOS TestFlight build. A README explains local setup and how to run each part.

## v2 Requirements

### Deferred

- **V2-01**: Per-member special prices in the admin UI (the `member_prices` table already exists).
- **V2-02**: Push notification alerts for the admin on new orders.
- **V2-03**: Certificate pinning (public key, with a backup pin).
- **V2-04**: GST e-invoicing (IRN) integration.
- **V2-05**: WhatsApp order alerts.

## Out of Scope

| Feature | Reason |
|---------|--------|
| Public sign-up, Gmail or phone OTP login | Private app; the user chose username and password only. Phone OTP costs money per SMS. |
| Email password reset | Members have no email. The admin resets passwords. |
| Multiple sellers, reviews, wishlists | Not relevant to a single-wholesaler B2B tool. |
| Delivery tracking maps and delivery charges | Not requested. Delivery is handled offline. |

## Traceability

| Requirement | Phase | Status |
|-------------|-------|--------|
| AUTH-01 | Phase 2 | Complete |
| AUTH-02 | Phase 3 | Complete |
| AUTH-03 | Phase 1 | Complete |
| AUTH-04 | Phase 2 | Complete |
| AUTH-05 | Phase 2 | Complete |
| AUTH-06 | Phase 3 | Complete |
| AUTH-07 | Phase 2 | Complete |
| SEC-01 | Phase 1 | Complete |
| SEC-02 | Phase 1 | Complete |
| SEC-03 | Phase 3 | Complete |
| SEC-04 | Phase 3 | Complete |
| SEC-05 | Phase 1 | Complete |
| SEC-06 | Phase 5 | Pending |
| SEC-07 | Phase 5 | Pending |
| SEC-08 | Phase 1 | Complete |
| CAT-01 | Phase 2 | Complete |
| CAT-02 | Phase 2 | Complete |
| CAT-03 | Phase 2 | Complete |
| CAT-04 | Phase 2 | Complete |
| CAT-05 | Phase 2 | Complete |
| CAT-06 | Phase 2 | Complete |
| CAT-07 | Phase 2 | Complete |
| STK-01 | Phase 2 | Complete |
| STK-02 | Phase 3 | Complete |
| STK-03 | Phase 3 | Complete |
| CART-01 | Phase 3 | Complete |
| CART-02 | Phase 3 | Complete |
| CART-03 | Phase 3 | Complete |
| CART-04 | Phase 3 | Complete |
| AUTH-08 | Phase 3 | Complete |
| ORD-01 | Phase 3 | Complete |
| ORD-02 | Phase 3 | Complete |
| ORD-03 | Phase 3 | Complete |
| ORD-04 | Phase 3 | Complete |
| ORD-05 | Phase 3 | Complete |
| ORD-06 | Phase 3 | Complete |
| PAY-01 | Phase 4 | Pending |
| PAY-02 | Phase 4 | Pending |
| PAY-03 | Phase 4 | Pending |
| PAY-04 | Phase 4 | Pending |
| PAY-05 | Phase 4 | Pending |
| INV-01 | Phase 2 | Complete |
| INV-02 | Phase 4 | Pending |
| INV-03 | Phase 4 | Pending |
| INV-04 | Phase 4 | Pending |
| PRM-01 | Phase 4 | Pending |
| PRM-02 | Phase 4 | Pending |
| PRM-03 | Phase 4 | Pending |
| NTF-01 | Phase 3 | Complete |
| NTF-02 | Phase 3 | Complete |
| ADM-01 | Phase 4 | Pending |
| ADM-02 | Phase 2 | Complete |
| ADM-03 | Phase 4 | Pending |
| APP-01 | Phase 3 | Complete |
| APP-02 | Phase 3 | Complete |
| APP-03 | Phase 3 | Complete |
| OPS-01 | Phase 5 | Pending |
| OPS-02 | Phase 5 | Pending |
| OPS-03 | Phase 5 | Pending |
| OPS-04 | Phase 5 | Pending |

**Coverage:**
- v1 requirements: 60 total
- Mapped to phases: 60 (Phase 1: 5, Phase 2: 14, Phase 3: 22, Phase 4: 13, Phase 5: 6)
- Unmapped: 0

---
*Requirements defined: 2026-12-08*
*Last updated: 2026-12-08 after roadmap creation (traceability filled, coverage count corrected from 55 to 58)*
