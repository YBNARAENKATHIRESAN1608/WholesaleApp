# Phase 2: Catalogue, Stock & Admin Panel - Context

**Gathered:** 2026-12-09
**Status:** Ready for planning

<domain>
## Phase Boundary

This phase delivers four things:

- A custom-built React (Vite + TypeScript) admin web panel. It uses the same Supabase login, and only accounts with the admin role get in.
- Admin management of:
  - member (and admin) accounts
  - categories and sub-categories
  - products with images
  - stock, with every change recorded as a stock movement
  - CSV import and export
  - business settings
- The admin API behind all of the above.
- The member catalogue API: browse, product detail, typo-tolerant search and paging. The Phase 3 mobile app will use it.

Out of scope for this phase:

- the members' mobile app
- cart and orders
- payments, invoices and promotions
- the dashboard and audit-log viewer screens

Requirements: AUTH-01, AUTH-04, AUTH-05, AUTH-07, CAT-01..07, STK-01, ADM-02, INV-01.

</domain>

<decisions>
## Implementation Decisions

The owner accepted every recommended option on 2026-12-09.

### Admin users and rights
- **D-01:** The owner plus 1–3 trusted staff use the admin panel. An admin can create another **admin** account from the same create-account screen by choosing the role admin or member. These accounts use the same username, `@members.invalid` login and forced first password change as members.
- **D-02:** All admins have equal rights; there are no limited staff roles in v1. Every admin change records **who** made it:
  - `actor_id` on each stock movement
  - an `audit_log` row (actor, action, entity, details) for create, update, deactivate and reset actions

  The audit-log *viewer* screen stays in Phase 4.
- **D-03:** Safety rules for admin accounts:
  - An admin cannot deactivate or demote themselves.
  - The last active admin cannot be deactivated or demoted.
- **D-04:** The admin panel is desktop/laptop-first, but responsive enough to use on a phone. Data tables collapse or scroll horizontally on small screens.

### Products and photos
- **D-05:** Up to **5 images per product**.
  - The admin can reorder them, and the first image is the main one shown to members.
  - The server resizes each upload with Pillow into a thumbnail and a full size, and rejects anything that is not an image.
  - An upload size cap applies.
- **D-06:** A product with no photo is still visible to members. The API returns no image, and the app or admin shows a neat placeholder.
- **D-07:** Members see a stock **status** only, never the exact number:
  - `in_stock`
  - `low_stock`, shown as "Only few left"
  - `out_of_stock`
- **D-08:** The low-stock threshold is **10 units**, held as one global setting in business settings that the admin can change. `business_settings` has no such column, so this needs a **new** Alembic migration 0003. 0001 and 0002 must never be edited. — **Reversibility:** costly — adds a DB column via migration on the live schema.

### Stock and Excel/CSV import
- **D-09:** Stock changes are entered as an adjustment with a **required reason** plus an optional note. The reasons are:
  - `new_delivery`
  - `damaged`
  - `returned`
  - `count_correction`
  - `other`

  Each change writes a `stock_movements` row (change, stock_after, reason, actor_id, note) in the same transaction as the update to `products.stock_qty`. Stock can never go below 0.
- **D-10:** CSV import matches rows by **SKU**:
  - An existing SKU **updates** that product.
  - A new SKU **creates** a product.
  - The CSV must open cleanly in Excel, so use UTF-8 with a BOM and the header row from the export.
- **D-11:** CSV import is **all-or-nothing**.
  - The whole file is validated first. If any row is bad, nothing is imported and the admin sees a list of row number, column and reason.
  - When the file is valid, it is applied in one transaction.
  - A "check file" (dry-run) result is shown before the import is confirmed.
- **D-12:** CSV export produces the same columns that import accepts, so a round trip works.

### Members and look
- **D-13:** When an admin creates an account or resets a password:
  - The **system generates** a strong temporary password and shows it to the admin **once**, with a copy button.
  - It is never stored in plain text, logged or shown again.
  - `must_change_password` is set to true.
- **D-14:** Deactivating a member blocks login, and every API call from that member fails immediately with 401/403 even though their token has not expired. This already works through the `is_active` check on each request; keep it and test it.
- **D-15:** Visual style: the **orange-red brand colours of prototype v5**, applied to a clean, office-style admin layout:
  - a left sidebar
  - a top bar
  - white content cards
  - data tables

  The admin panel has no consumer-app styling.
### Payment timeout (owner decision, 2026-12-09)
- **D-17:** Stock stays reserved when an order is placed, but an **online** order left unpaid past a **payment timeout** is auto-cancelled and its stock restored (PAY-05, built in Phase 4).
  - Phase 2 only adds the setting: a `payment_timeout_minutes` integer column on `business_settings`, with default **10** (owner set 10 minutes on 2026-12-09) and allowed range 10–1440. It goes in the same migration 0003 as the low-stock threshold, and appears as an editable field on the business settings screen.
  - Credit orders are exempt from the timeout. — **Reversibility:** costly — adds a DB column via migration on the live schema.

- **D-16:** The UI language is English. Money is shown as INR, for example ₹1,234.50, with prices ex-GST and GST rate columns.

### Resolved research open questions (orchestrator, 2026-12-09)
- **D-18:** Migration 0003 widens the product `gst_rate` CHECK from 0–28 to **0–40**, to allow India's 40% GST slab. This is harmless: it only widens the range.
- **D-19:** Product images are served through an **authenticated API route**, `GET /media/{image_id}/{size}`, not a public Caddy folder. This keeps the core value: nobody without a login sees anything. It supersedes the "served by Caddy" note for product images.
- **D-20:** Media routes get their **own, higher rate limit**, separate from the app-wide 120 requests per minute, so table thumbnails don't trip it.
- **D-21:** There is no Playwright suite this phase. Testing uses Vitest + Testing Library, plus the end-of-phase human check. Stock status is `out_of_stock` when `stock_qty < moq`, `low_stock` when `stock_qty <= low_stock_threshold`, and `in_stock` otherwise.

### Claude's Discretion
- How the admin panel stores its session, with security as the priority: use `@supabase/supabase-js` with the safest storage practical for an SPA, and never put the service key in the frontend.
- Where images are stored locally during development, and how they are served. The production plan is `/data/media` served by Caddy.
- Page sizes, and the exact behaviour of search ranking.
- The exact CSV column set, which must cover every product field in CAT-02 plus category, HSN and is_active.
- The component library approach, within ADM-02: build the shared table, form, filter, image-upload, dialog and toast components in-house, with no admin kit.

</decisions>

<canonical_refs>
## Canonical References

**Downstream agents MUST read these before planning or implementing.**

### Project scope
- `.planning/ROADMAP.md` § Phase 2: goal and 5 success criteria
- `.planning/REQUIREMENTS.md`: AUTH-01/04/05/07, CAT-01..07, STK-01, INV-01, ADM-02
- `.planning/PROJECT.md`: fixed stack, budget and security constraints

### Prior phase (Phase 1) contracts
- `.planning/phases/01-foundation-secure-api-core/01-VERIFICATION.md`: what exists and has been verified
- `.planning/phases/01-foundation-secure-api-core/01-SECURITY.md`: threat register, accepted risks, Phase 5 carry-forwards
- `.planning/phases/01-foundation-secure-api-core/01-REVIEW.md`: review findings and patterns to keep, including the must-change gate walker advisory
- `.planning/phases/01-foundation-secure-api-core/01-0[1-3]-SUMMARY.md`: decisions made during the build

### Visual reference
- `C:\Users\Y Naren\Desktop\WholesaleApp_Prototype_v5.html`: the approved brand look (orange-red gradient and colours). Use its palette for the admin panel. Its mobile layout is for Phase 3.

### Product requirements
- PRD v1.0 artifact: https://claude.ai/artifact/R9WhQDSzU6fTrmNNHCWaor, §5 (screens), §7 (admin API list) and §10 (security)

</canonical_refs>

<code_context>
## Existing Code Insights

### Reusable assets
- **`backend/app/core/auth.py`** provides `current_user` and `require_admin`. Every new `/admin/*` route gets admin protection by being mounted under the existing admin router in `backend/app/main.py`.
- **`backend/app/main.py`** holds `PUBLIC_ROUTES` and the deny-by-default router. New member routes go under the authenticated parent.
- **`backend/app/services/auth_admin.py`** is the Supabase Admin API adapter. Use it to create users (`username@members.invalid`), update passwords and sign other sessions out on reset.
- **`backend/app/services/profiles.py`** handles profile lookup.
- **Models already exist** in `backend/app/models/`:
  - `catalogue.py`: Category with parent_id and sort_order; Product with sku, unit, pack_size, hsn, moq, qty_step, price, mrp, gst_rate, stock_qty and is_active; ProductImage with full and thumb paths and sort_order
  - `commerce.py`: StockMovement
  - `engagement.py`: AuditLog and BusinessSettings (singleton)
  - `profile.py`: Profile with role, business fields, is_active, must_change_password and credit_allowed
- **`backend/app/core/errors.py`** provides `ApiError`, a generic error body.
- **`backend/app/core/ratelimit.py`** has per-route limit helpers.
- **`backend/app/seed/`** holds the demo data: 11 categories and 16 products, including Basmati Rice for the "basmti" search test.

### Established patterns
- Money is `Decimal` with Numeric(12,2), never float.
- All new tables and columns go through a **new** Alembic migration (0003+), which must apply `_lock_down` (RLS on, privileges revoked) to any new table. `check_supabase.py` lockdown checks must keep passing.
- Tests run against an isolated `test_` schema on Supabase Postgres (`--require-db`). The deny-by-default route walker must cover every new route.
- Package changes need **explicit user approval**:
  - `approved-packages.txt`
  - `constraints.txt` pins
- New Python packages are likely needed (Pillow for images; possibly python-multipart for uploads). The admin frontend's npm packages need the same approval before install.
- Never read or print `backend/.env`. Generated passwords are never printed to logs.

### Integration points
- A new `admin/` folder at the repo root holds the Vite + React + TypeScript app, which talks to the FastAPI `/admin/*` routes. CORS already allows exactly one `ADMIN_ORIGIN`.
- The member catalogue routes (`/categories`, `/products`, `/products/{id}`, search) are used by the Phase 3 mobile app.
- The `pg_trgm` extension and indexes on product name and SKU need to be created in migration 0003, if they don't already exist.

</code_context>

<specifics>
## Specific Ideas

- Search must find "Basmati Rice" when the user types "basmti" (Success Criterion 4).
- The temporary-password dialog shows the password once, with a copy button and the warning: "This will not be shown again."
- Before an import is applied, the CSV error report lists the row number, column and reason for each problem.
- The admin panel follows the v5 orange-red brand look, in an office-style layout.

</specifics>

<deferred>
## Deferred Ideas

- **Limited staff roles**, where some actions are owner-only (for example prices or business settings). Considered and deferred; v1 gives every admin equal rights.
- **Audit-log viewer screen**: Phase 4, as planned. Phase 2 only writes the entries.
- **Per-member price screen**: the table exists, but there is no admin screen in v1, as the plan already states.

</deferred>

---

*Phase: 02-catalogue-stock-admin-panel*
*Context gathered: 2026-12-09*

### Owner test feedback, 2026-12-09 (Settings)
- **D-22:** The invoice number format is `PREFIX/YY-YY/NNNN`, for example `INV/26-27/0001`. The owner chose option "a". The prefix is 1–5 characters, A–Z and 0–9 only, so the whole number is at most 16 characters (GST Rule 46). Numbering restarts at 0001 each financial year (April–March). Phase 4 builds the invoice numbering to this format.
- **D-23:** Settings validation is tightened after the owner's in-person test:
  - **GSTIN:** a length-specific message ("has exactly 15 characters; you typed N"), plus validation of the official GSTIN check digit.
  - **Alert e-mail:** a typo check for common providers ("Did you mean gmail.com?") and a stricter top-level-domain check.
  - **Address:** at least 15 characters, and it must contain a 6-digit Indian PIN code.
  - **Legal name:** at least 3 characters, including letters.
