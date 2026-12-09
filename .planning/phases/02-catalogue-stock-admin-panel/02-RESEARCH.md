# Phase 2: Catalogue, Stock & Admin Panel - Research

**Researched:** 2026-12-09
**Domain:** FastAPI admin and catalogue API on an existing deny-by-default core, Pillow image pipeline, CSV round trip, pg_trgm search, and a from-scratch Vite + React + TypeScript admin SPA on Supabase Auth
**Confidence:** HIGH for the backend (grounded in the existing code and installed library source), MEDIUM-HIGH for the SPA stack (registry-verified pins; some API usage from training)

## Summary

Phase 1 left a strong base: the router is deny-by-default, `/admin/*` is gated by `require_admin`, every table is locked down, and the walkers already cover any new route automatically. Phase 2 is mostly additive work on the existing patterns. Five findings change the plan materially:

1. **Migration 0003 needs only columns and a constraint swap, not tables or extensions.** `pg_trgm` and both trigram GIN indexes already exist from 0002. 0003 has to:
   - add `low_stock_threshold` (D-08) and `payment_timeout_minutes` (D-17)
   - replace the `ck_stock_movements_reason` CHECK constraint, because the D-09 reasons (`new_delivery`, `damaged`, …) are **not** in the current allow-list, so inserting them today fails
   - optionally widen `gst_rate BETWEEN 0 AND 28` to 40 (see Open Question 1)
2. **Avoid `python-multipart` completely.** FastAPI 0.165 reads and parses the request body (JSON or multipart form) **before** it runs any dependency, including `authenticate`. A multipart upload is therefore parsed and spooled to disk before the caller is known to be an admin, and `python-multipart` has had 8 CVEs since 2024. Instead, upload images and CSV files as a **raw request body** (`Content-Type: image/jpeg` / `text/csv`), read through `request.stream()` inside the handler (which runs only after auth). Also set FastAPI 0.165's built-in per-route `max_body_size`. The only new Python package is **Pillow 13.0.0**, which fixes more than 40 advisories published in 2026. Open images with `formats=["JPEG","PNG","WEBP"]` to remove most of Pillow's attack surface.
3. **Supabase has no admin endpoint that signs out a user by id.** Password reset still locks old sessions out completely, because `must_change_password=true` turns every existing token into a 403 everywhere except `/me/password`, which needs the new temporary password. For defence in depth, revoke refresh tokens by signing in server-side with the new temporary password and calling `logout?scope=global`. Deactivation is enforced by the per-request `is_active` check (D-14). Add a Supabase ban (`ban_duration`) so that login itself is blocked too.
4. **"basmti" matches "Basmati Rice" robustly with `word_similarity` (`:q <% name`), not with `%`.** A simulation of pg_trgm's trigram rules (an approximation of the real code, not a run on Postgres) gives these scores:
   - `similarity` = 0.333, barely above the 0.3 default
   - `strict_word_similarity` ≈ 0.5, which fails its strict `>` 0.5 threshold
   - `word_similarity` ≈ 0.71, against a default threshold of 0.6

   The `<%` operator is GIN-indexable, so no session GUC change is needed. That matters on a pooled connection, where a changed setting would leak to the next request.
5. **Images should be served by an authenticated API route, not a public Caddy directory**, to honour the core value "nobody without a valid login can see anything". This changes the Caddy-only production plan into "files live in `/data/media`, and FastAPI serves them after auth" (Open Question 2). It also brings a rate-limit pitfall: the app-wide limit of 120 requests per minute per IP will be exhausted by thumbnail fetches.

**Primary recommendation:** Build Phase 2 as 4 plans:

1. backend foundations + accounts
2. catalogue/stock/images/CSV/settings admin API
3. member catalogue API + search
4. the admin SPA

Use exactly one new Python package (Pillow 13.0.0) and 8 runtime + 14 dev npm packages, with pinned exact versions that have cleared a ≥14-day publish cooldown.

## Architectural Responsibility Map

| Capability | Primary Tier | Secondary Tier | Rationale |
|------------|-------------|----------------|-----------|
| Admin login (username → `@members.invalid`) | Browser (supabase-js) | Supabase Auth | The password grant happens between the browser and Supabase. FastAPI never sees the password at login. |
| "Is this user an admin?" gate | API (`GET /admin/session`) | Browser (route guard, UX only) | The browser gate is cosmetic. `require_admin` on every `/admin/*` route is the real control. |
| Forced password change | API (`POST /me/password`) | Browser (screen) | Already built in Phase 1. The SPA only calls it. |
| Create user / reset / deactivate | API + Supabase Admin API | Database (profiles, audit_log) | The service key stays server-side (SEC-06). |
| Temporary password generation | API (`secrets`) | — | It must never be generated in the browser, because the server owns the policy and the audit. |
| Category/product CRUD, stock, settings | API | Database | Server-authoritative values (SEC-04). |
| Image validation/resize/storage | API (Pillow) | Filesystem (`MEDIA_ROOT`) | The server re-encodes every file. The browser only previews. |
| Image delivery | API (`GET /media/...` behind auth) | Browser (blob URL) / mobile (headers) | Login-only visibility (core value). |
| CSV parse/validate/apply/export | API | Browser (upload/download only) | All-or-nothing in one DB transaction (D-11). |
| Typo-tolerant search | Database (pg_trgm) | API (query build, paging) | Uses the GIN index. |
| Stock status (in/low/out) | API (computed per request) | — | The exact number never leaves the server for members (D-07). |
| Tables/forms/dialogs/toasts | Browser | — | ADM-02, in-house components. |

<user_constraints>
## User Constraints (from CONTEXT.md)

### Locked Decisions

The owner accepted every recommended option on 2026-12-09.

#### Admin users and rights
- **D-01:** The owner plus 1–3 trusted staff use the admin panel. An admin can create another **admin** account from the same create-account screen by choosing the role admin or member. These accounts use the same username, `@members.invalid` login and forced first password change as members.
- **D-02:** All admins have equal rights; there are no limited staff roles in v1. Every admin change records **who** made it:
  - `actor_id` on each stock movement
  - an `audit_log` row (actor, action, entity, details) for create, update, deactivate and reset actions

  The audit-log *viewer* screen stays in Phase 4.
- **D-03:** Safety rules for admin accounts:
  - An admin cannot deactivate or demote themselves.
  - The last active admin cannot be deactivated or demoted.
- **D-04:** The admin panel is desktop/laptop-first, but responsive enough to use on a phone. Data tables collapse or scroll horizontally on small screens.

#### Products and photos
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

#### Stock and Excel/CSV import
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

#### Members and look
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

#### Payment timeout (owner decision, 2026-12-09)
- **D-17:** Stock stays reserved when an order is placed, but an **online** order left unpaid past a **payment timeout** is auto-cancelled and its stock restored (PAY-05, built in Phase 4).
  - Phase 2 only adds the setting: a `payment_timeout_minutes` integer column on `business_settings`, with default **10** (owner set 10 minutes on 2026-12-09) and allowed range 10–1440. It goes in the same migration 0003 as the low-stock threshold, and appears as an editable field on the business settings screen.
  - Credit orders are exempt from the timeout. — **Reversibility:** costly — adds a DB column via migration on the live schema.

- **D-16:** The UI language is English. Money is shown as INR, for example ₹1,234.50, with prices ex-GST and GST rate columns.

### Claude's Discretion
- How the admin panel stores its session, with security as the priority: use `@supabase/supabase-js` with the safest storage practical for an SPA, and never put the service key in the frontend.
- Where images are stored locally during development, and how they are served. The production plan is `/data/media` served by Caddy.
- Page sizes, and the exact behaviour of search ranking.
- The exact CSV column set, which must cover every product field in CAT-02 plus category, HSN and is_active.
- The component library approach, within ADM-02: build the shared table, form, filter, image-upload, dialog and toast components in-house, with no admin kit.

### Deferred Ideas (OUT OF SCOPE)
- **Limited staff roles**, where some actions are owner-only (for example prices or business settings). Considered and deferred; v1 gives every admin equal rights.
- **Audit-log viewer screen**: Phase 4, as planned. Phase 2 only writes the entries.
- **Per-member price screen**: the table exists, but there is no admin screen in v1, as the plan already states.
</user_constraints>

<phase_requirements>
## Phase Requirements

| ID | Description | Research Support |
|----|-------------|------------------|
| AUTH-01 | Admin creates member accounts (username, temp password, business details); no public sign-up | §Pattern 3 (create user + profile with compensation and an advisory lock), §Pattern 4 (temp password), Supabase sign-up is already disabled (Phase 1 T-01-07) |
| AUTH-04 | Deactivate blocks login and every API call immediately | Existing `is_active` check in `authenticate` (verified). Adds a best-effort Supabase ban (§Pattern 5) |
| AUTH-05 | Admin reset sets a new temp password and forces a change | §Pattern 5: `update_password` + `must_change_password=true` + global sign-out via a server-side sign-in |
| AUTH-07 | Admin panel uses the same login; only admins admitted | §Pattern 1 (SPA auth gate on `GET /admin/session`), existing `require_admin` |
| CAT-01 | Browse categories → sub-categories → products | §Pattern 9 (member API shape) |
| CAT-02 | Product detail fields incl. stock status | §Pattern 9, D-07 status rule |
| CAT-03 | Typo-tolerant search by name/SKU, category filter, paging | §Pattern 8 (`<%` + `word_similarity`, escaped ILIKE for SKU) |
| CAT-04 | Inactive products/categories hidden but kept | §Pattern 9 (active product AND active category AND active parent) |
| CAT-05 | Category CRUD with sort order | §Admin API route map, depth-2 rule |
| CAT-06 | Product CRUD + server-resized images | §Pattern 6 (raw-body upload, Pillow pipeline) |
| CAT-07 | CSV import/export with row-level errors | §Pattern 7 |
| STK-01 | Set stock; every change is a stock movement | §Pattern 10 (`FOR UPDATE`, ledger row in the same transaction), migration 0003 reason list |
| INV-01 | Business details in settings | §Admin API route map (`GET/PUT /admin/settings`) + 0003 columns (D-08, D-17) |
| ADM-02 | Custom React admin with shared table/form/filter/upload/dialog/toast | §Standard Stack (npm), §Pattern 11 (components + a11y) |
</phase_requirements>

## Project Constraints (from CLAUDE.md)

- Stack is fixed. Admin panel: React (Vite) + TypeScript, built from scratch, **no admin kit**. Backend: FastAPI + SQLAlchemy + Alembic + Pydantic. DB: PostgreSQL. Login: Supabase Auth. Django is rejected.
- Budget ₹0 for tooling. Every package recommended here is free and open source.
- Security:
  - deny-by-default authorisation
  - server-authoritative prices and stock
  - ownership checks on every member query
  - **no secrets in the app**: the admin bundle may hold only the Supabase URL and the publishable/anon key
- Locale: INR, GST.
- GSD workflow: edits go through GSD commands (the executor runs under `/gsd-execute-phase`).
- From CONTEXT/Phase 1 conventions (same authority):
  - Package changes need explicit user approval in `backend/approved-packages.txt`, with exact pins in `constraints.txt`.
  - Never read or print `backend/.env`.
  - Generated passwords are never logged.
  - Migrations 0001/0002 are frozen, and every new table gets `_lock_down`.
  - Money is `Decimal` / `Numeric(12,2)`.
- User memory notes say to reply in simple English and to ask before editing files. The planner should keep the package-approval checkpoint explicit.

## Standard Stack

### Backend (Python) — one new package

| Library | Version | Purpose | Why Standard |
|---------|---------|---------|--------------|
| Pillow | **13.0.0** (2026-10-16) | Verify, decode, resize and re-encode uploads to WebP | The de-facto Python imaging library, with no required runtime dependencies. 13.0.0 is the first release with fixes for the Oct–Nov 2026 advisory wave (40+ GHSAs fixed only in 13.0.0) [VERIFIED: PyPI JSON + OSV API query this session] |

**Not needed:**
- `python-multipart`: use raw-body uploads (Pattern 6). [VERIFIED: FastAPI 0.165 source `fastapi/routing.py:460-528` reads the body (`await request.form(**limits)` / `await request.body()`) before `solve_dependencies`, and `fastapi/dependencies/utils.py:105` raises "Form data requires \"python-multipart\" to be installed" only when form/file params are declared.]
- No CSV library: stdlib `csv` is used.
- No slug library: a hand-written regex is enough.
- Existing pins stay the same: FastAPI 0.165.0, SQLAlchemy 2.1.9, Alembic 1.20.1, psycopg 3.3.9, Pydantic 2.14.4, Starlette 1.10.0 [VERIFIED: backend/constraints.txt].

**Install (after user approval):** add `pillow` to `backend/approved-packages.txt`, `pillow==13.0.0` to `requirements.txt`, and `pillow==13.0.0` to `constraints.txt`. Then run `backend/.venv/Scripts/python -m pip install -r backend/requirements.txt -c backend/constraints.txt` and re-check that `pip freeze` equals `constraints.txt`, as the Phase 1 T-01-SC controls require. Wheels exist for `cp312-win_amd64` and `cp312-manylinux_2_27_x86_64` [VERIFIED: PyPI file list].

### Admin SPA (npm) — new `admin/` folder

All versions below are the newest release of their major that was published **at least 14 days before 2026-12-09** (a supply-chain cooldown). That is why some sit one patch behind `latest`. Peer dependencies and engines were checked with `npm view`, and `npm install --package-lock-only` + `npm audit` on this exact set reported **0 vulnerabilities, 133 packages, no install scripts** [VERIFIED: npm registry, this session].

**Runtime dependencies (8):**

| Package | Pin | Purpose | Why |
|---------|-----|---------|-----|
| react / react-dom | 19.3.1 | UI | Required by the stack; `create-vite@9.4.0` react-ts template uses `^19.3.1` [VERIFIED: template package.json] |
| react-router | 8.5.3 | Client routing (Data mode: `createBrowserRouter`, `RouterProvider`, `NavLink`, `Outlet`, `Navigate`, `useSearchParams`) | v7+ merged `react-router-dom` into `react-router`. Exports verified in `dist/development/index.d.ts`. Needs Node ≥22.22 (we have 24.12) [VERIFIED: npm pack] |
| @tanstack/react-query | 5.108.4 | Server-state cache, `keepPreviousData` for paging, mutations + invalidation | Removes hand-written fetch/cache/retry state. `keepPreviousData` exported [VERIFIED: query-core d.ts] |
| @supabase/supabase-js | 2.119.2 | `signInWithPassword`, session refresh, `signOut` | Required (Supabase Auth). Options `storage`, `persistSession`, `autoRefreshToken`, `detectSessionInUrl`, `storageKey` verified in auth-js 2.119.2 `lib/types.d.ts:37-73` |
| react-hook-form | 7.92.0 | Form state, validation wiring, focus-on-error | Zero runtime dependencies. Avoids hand-writing touched/dirty/error state for about 8 forms |
| zod | 4.6.7 | Schemas for forms (and optionally for API response parsing) | One schema language for validation |
| @hookform/resolvers | 7.0.9 | `zodResolver` from `@hookform/resolvers/zod` (Zod 4 overloads present) | Official bridge [VERIFIED: `zod/dist/zod.d.ts:47-51`] |

**Dev dependencies (14):**

| Package | Pin | Purpose |
|---------|-----|---------|
| vite | 8.3.8 | Dev server/bundler (Rolldown-based), Node `^20.19 \|\| >=22.12` |
| @vitejs/plugin-react | 6.3.0 | React transform; peer `vite ^8.0.0` |
| typescript | 7.0.2 | Type checking (`tsc -b`). The official create-vite react-ts template pins `~7.0.2` |
| oxlint | 1.95.0 | Linter used by the official template. Replaces ESLint (typescript-eslint 8.75 caps `typescript <6.1.0`, so it is **incompatible with TS 7**) |
| @types/react | 19.3.1 | Types |
| @types/react-dom | 19.3.0 | Types |
| @types/node | 24.19.2 | Types for vite.config / vitest config |
| vitest | 5.1.1 | Unit/component tests; peer `vite ^6.4 \|\| ^7 \|\| ^8`; Node `^22.12 \|\| ^24` |
| jsdom | **29.1.1** | DOM for Vitest. **Not 30/31:** jsdom ≥30 requires Node `^24.15.0` and this PC has 24.12.0 |
| @testing-library/react | 16.3.3 | Component tests |
| @testing-library/dom | 10.4.2 | Required peer of RTL 16 |
| @testing-library/user-event | 14.6.13 | Realistic typing/clicking |
| @testing-library/jest-dom | 8.0.0 | `toBeInTheDocument` etc.; peer `vitest >=5 <6` |
| @playwright/test | 1.65.1 | **Optional**: one smoke test. Skip by default (see Validation) |

**Installation (after approval, from `admin/`):**
```bash
npm install --save-exact --ignore-scripts react@19.3.1 react-dom@19.3.1 react-router@8.5.3 @tanstack/react-query@5.108.4 @supabase/supabase-js@2.119.2 react-hook-form@7.92.0 zod@4.6.7 @hookform/resolvers@7.0.9
npm install --save-exact --save-dev --ignore-scripts vite@8.3.8 @vitejs/plugin-react@6.3.0 typescript@7.0.2 oxlint@1.95.0 @types/react@19.3.1 @types/react-dom@19.3.0 @types/node@24.19.2 vitest@5.1.1 jsdom@29.1.1 @testing-library/react@16.3.3 @testing-library/dom@10.4.2 @testing-library/user-event@14.6.13 @testing-library/jest-dom@8.0.0
```
Commit `admin/package-lock.json` and add `admin/.npmrc` with `save-exact=true`. A Phase-1-style approval file, `admin/approved-packages.txt`, keeps the same audit trail.

### Alternatives Considered

| Instead of | Could Use | Tradeoff |
|------------|-----------|----------|
| Raw-body upload | `UploadFile` + python-multipart 0.0.34 | Multipart is parsed **before** auth, and the package has 8 CVEs since 2024 (latest fixes in 0.0.30/0.0.31). It is only worth it if several files must go in one request, and we upload one image per request anyway. |
| react-hook-form + zod | Hand-rolled `useForm` | Saves 3 packages, but you then write dirty/touched/error/focus-management and nested-field logic yourself. With about 8 forms (the product form has 14 fields), RHF pays for itself. |
| Hand-rolled DataTable | @tanstack/react-table 9.3.1 | Every table is server-paged/sorted/filtered, so a headless table library would only map columns to cells. It is not worth a dependency. |
| sessionStorage session | `persistSession:false` (memory) | Memory-only logs the admin out on every reload, and an XSS can still use the in-memory client. The marginal gain does not justify the UX cost. |
| sessionStorage session | HttpOnly-cookie BFF (FastAPI holds the refresh token) | Strongest against token theft, but it needs server-side sessions, CSRF defence and a new auth path. Out of scope for an hours-budget phase, so revisit in Phase 5 if required. |
| TS 7 + oxlint | TS 6.0.3 + ESLint 10 + typescript-eslint | Follow the official template instead. TS 7 is the native compiler, and typescript-eslint does not support it yet. |
| jsdom 29 | happy-dom 21.0.4 | Either works. jsdom is the reference DOM for Testing Library. |

## Package Legitimacy Audit

Run with `gsd-tools query package-legitimacy check` this session. Every `SUS` verdict below has the reason `too-new` (the *latest* version is under the tool's age threshold) or `unknown-downloads` (PyPI exposes no download counts). None is a slopsquat: every package is a canonical, very-high-download project with its official repository. The pins chosen above sidestep `too-new` by selecting older releases.

| Package | Registry | Latest published | Weekly downloads | Source repo | Verdict | Disposition |
|---------|----------|------------------|------------------|-------------|---------|-------------|
| pillow | PyPI | 2026-10-16 | n/a (PyPI) | github.com/python-pillow/Pillow | SUS (unknown-downloads) | Flagged: approve via checkpoint, pin 13.0.0 |
| react | npm | 2026-10-14 | 291M | github.com/react/react | OK | Approved |
| react-dom | npm | 2026-10-14 | 275M | github.com/react/react | OK | Approved |
| react-router | npm | 2026-11-24 | 87M | github.com/remix-run/react-router | SUS (too-new) | Flagged: pin 8.5.3 (≥14 days) |
| @tanstack/react-query | npm | 2026-12-08 | 98M | github.com/TanStack/query | SUS (too-new) | Flagged: pin 5.108.4 (2026-11-23) |
| @supabase/supabase-js | npm | 2026-11-30 | 69M | github.com/supabase/supabase-js | SUS (too-new) | Flagged: pin 2.119.2 (2026-11-19) |
| react-hook-form | npm | 2026-12-05 | 71M | github.com/react-hook-form/react-hook-form | SUS (too-new) | Flagged: pin 7.92.0 (2026-11-11) |
| zod | npm | 2026-10-12 | 477M | github.com/colinhacks/zod | OK | Approved |
| @hookform/resolvers | npm | 2026-12-04 | 58M | github.com/react-hook-form/resolvers | SUS (too-new) | Flagged: pin 7.0.9 (2026-11-24) |
| vite | npm | 2026-12-08 | 312M | github.com/vitejs/vite | SUS (too-new) | Flagged: pin 8.3.8 (2026-11-11) |
| @vitejs/plugin-react | npm | 2026-12-02 | 155M | github.com/vitejs/vite-plugin-react | SUS (too-new) | Flagged: pin 6.3.0 (2026-11-09) |
| typescript | npm | 2026-07-08 | 480M | github.com/microsoft/TypeScript | OK | Approved (7.0.2) |
| oxlint | npm | 2026-12-07 | 59M | github.com/oxc-project/oxc | SUS (too-new) | Flagged: pin 1.95.0 (2026-11-23) |
| vitest | npm | 2026-11-25 | 206M | github.com/vitest-dev/vitest | SUS (too-new) | Flagged: pin 5.1.1 (2026-11-18) |
| jsdom | npm | 2026-11-13 | 177M | github.com/jsdom/jsdom | SUS (too-new) | Flagged: pin 29.1.1 (2026-04-30, Node-compatible) |
| @testing-library/react | npm | 2026-08-27 | 109M | github.com/testing-library/react-testing-library | OK | Approved |
| @testing-library/dom | npm | 2026-09-13 | 135M | github.com/testing-library/dom-testing-library | OK | Approved |
| @testing-library/user-event | npm | 2026-12-02 | 102M | github.com/testing-library/user-event | SUS (too-new) | Flagged: pin 14.6.13 (2026-11-18) |
| @testing-library/jest-dom | npm | 2026-11-19 | 111M | github.com/testing-library/jest-dom | SUS (too-new) | Flagged: pin 8.0.0 (2026-11-19) |
| @playwright/test | npm | 2026-12-01 | 148M | github.com/microsoft/playwright | SUS (too-new) | Optional; pin 1.65.1 if used |
| python-multipart | PyPI | 2026-11-16 | n/a | github.com/Kludex/python-multipart | SUS (too-new) | **Not recommended** (see above) |

**Packages removed due to [SLOP] verdict:** none.
**Packages flagged as suspicious [SUS]:** every row marked SUS above. The planner inserts **one** `checkpoint:human-verify` task covering the whole list: the user reviews it and replies "yes". It must come before any `pip install` / `npm install`. Postinstall scripts: none in the resolved lockfile (no `hasInstallScript` entries) [VERIFIED: package-lock.json grep]. Always pass `--ignore-scripts` anyway.

**Known CVEs relevant to the pins:**
- Pillow < 13.0.0 is affected by many 2026 advisories, so pin 13.0.0. These include:
  - GHSA-wqgw-9xfh-qf2g (TIFF/EXIF IFD memory DoS)
  - GHSA-g4qv-2jxx-769h (PNG eXIf quadratic)
  - GHSA-8g5g-8vmr-9782 (JPEG decode heap overflow)
  - GHSA-p8hx-v2p6-rp84 (decompression-bomb bypass via MPO/DCX seek)
  - GHSA-w889-685w-c8fh (Ghostscript argument injection via EPS)

  [VERIFIED: api.osv.dev query this session]
- python-multipart: CVE-2024-24762, CVE-2024-53981, CVE-2026-24486, CVE-2026-40347, CVE-2026-42561, CVE-2026-53537..53540 [VERIFIED: OSV]. This is why it is avoided.
- npm set: `npm audit` reported 0 [VERIFIED].

## Architecture Patterns

### System Architecture Diagram

```
                 ┌──────────── Admin SPA (Vite/React, admin origin) ─────────────┐
 admin user ───► │ LoginPage ──signInWithPassword(username@members.invalid)──────┼──► Supabase Auth
                 │     │                         ◄── access+refresh token ──────┼───┘
                 │     ▼                                                         │
                 │ AuthGate ──GET /admin/session (Bearer)──┐                     │
                 │   200 → app shell  403 password_change_required → ChangePwd  │
                 │   403 admin_required/account_inactive → signOut + message    │
                 │ Screens (Members, Categories, Products, Stock, Import, Settings)
                 │   └─ apiFetch(Bearer, JSON | raw image | raw CSV) ─┐          │
                 └────────────────────────────────────────────────────┼──────────┘
                                                                      ▼
  FastAPI ── CORS(admin origin) → RateLimit → UnhandledError → router
   ├─ PUBLIC: GET /health, POST /webhooks/razorpay
   ├─ protected (get_current_user: token → profile → is_active → must_change gate)
   │    ├─ /me, /categories, /products, /products/{id}, /media/{image_id}/{size}
   │    └─ /admin/* (+ require_admin)
   │         ├─ members  ──► AccountService ──► SupabaseAuthAdmin (service key) ──► Supabase Admin API
   │         │                    └─► profiles + audit_log (one DB txn, advisory lock)
   │         ├─ categories/products/settings ─► CatalogueService ─► Postgres (+audit_log)
   │         ├─ products/{id}/images (raw body ≤ 8 MiB) ─► ImagePipeline (Pillow) ─► MEDIA_ROOT
   │         ├─ products/{id}/stock-adjustments ─► SELECT … FOR UPDATE ─► products + stock_movements
   │         └─ products/import (raw CSV ≤ 2 MiB, dry_run) / export.csv ─► CsvService
   └─ POST /me/password (authenticate only)
  Postgres (Supabase, RLS on, API roles revoked): pg_trgm in `extensions`, GIN trigram on name/sku
  Filesystem: MEDIA_ROOT = backend/media (dev, gitignored) | /data/media (prod)
```

### Recommended Project Structure

```
backend/app/
├── core/
│   ├── pagination.py     # PageParams dependency + Page[T] envelope
│   ├── body.py           # read_capped_body(request, limit) (generalised from webhooks.py)
│   └── config.py         # + MEDIA_ROOT, MEDIA_MAX_IMAGE_BYTES, CSV_MAX_BYTES, CSV_MAX_ROWS
├── services/
│   ├── auth_admin.py     # + delete_user, set_banned, revoke_all_sessions(email, password)
│   ├── accounts.py       # create/update/deactivate/activate/reset + guards
│   ├── passwords.py      # generate_temporary_password()
│   ├── audit.py          # record(session, actor_id, action, entity_type, entity_id, details)
│   ├── catalogue.py      # categories/products CRUD, stock_status(), member queries, search
│   ├── stock.py          # adjust_stock(...) with row lock + movement + audit
│   ├── images.py         # process_upload(bytes) -> (full, thumb); storage paths
│   └── csv_products.py   # COLUMNS, export_rows(), validate(), apply()
├── routers/
│   ├── admin.py          # existing /admin/session (keep)
│   ├── admin_members.py  # /admin/members...
│   ├── admin_catalogue.py# /admin/categories, /admin/products..., images, stock, csv
│   ├── admin_settings.py # /admin/settings
│   ├── catalogue.py      # member: /categories, /products, /products/{id}
│   └── media.py          # /media/{image_id}/{size}
alembic/versions/0003_settings_thresholds_stock_reasons.py
admin/                    # new Vite app (see Pattern 11)
├── index.html  vite.config.ts  tsconfig*.json  .env.example  package.json
└── src/
    ├── main.tsx  router.tsx  theme.css
    ├── lib/ supabase.ts  api.ts  money.ts  queryClient.ts
    ├── auth/ AuthProvider.tsx  AuthGate.tsx  LoginPage.tsx  ChangePasswordPage.tsx
    ├── components/ DataTable.tsx  Pagination.tsx  FilterBar.tsx  FormField.tsx
    │               ImageUpload.tsx  AuthImage.tsx  ConfirmDialog.tsx  Toast.tsx
    │               TempPasswordDialog.tsx  AppShell.tsx (sidebar + top bar)
    ├── pages/ members/ categories/ products/ stock/ import/ settings/
    └── test/ setup.ts  (+ *.test.tsx beside components)
```

Mount every new admin router via `protected.include_router(<router>, dependencies=[Depends(require_admin)])` exactly like the existing line `protected.include_router(admin.router, dependencies=[Depends(require_admin)])` [VERIFIED: backend/app/main.py:75-77]. Mount member routers via `protected.include_router(...)`. **Never** use `app.include_router` for anything except the two public routers.

### Pattern 1: SPA auth gate on the existing endpoints

The existing contracts the SPA builds on [VERIFIED: backend/app/core/auth.py, routers/admin.py, routers/me.py, services/auth_admin.py:28-33]:
- `MEMBER_EMAIL_DOMAIN = "members.invalid"`
- `GET /admin/session` returns `{"user_id", "username", "role"}`
- error codes `"not_authenticated"`, `"invalid_token"`, `"account_inactive"`, `"password_change_required"`, `"admin_required"`
- `POST /me/password` body `{current_password, new_password}` (new: min 10, ≤72 bytes; must differ) returns 204. Its errors are `"invalid_current_password"` (403), `"password_unchanged"` / `"weak_password"` (422), `"rate_limited"` (429) and `"password_update_failed"` (502).

```ts
// admin/src/lib/supabase.ts
import { createClient } from '@supabase/supabase-js'
export const supabase = createClient(
  import.meta.env.VITE_SUPABASE_URL,
  import.meta.env.VITE_SUPABASE_ANON_KEY,          // publishable/anon key ONLY
  { auth: {
      storage: window.sessionStorage,              // tab-scoped; cleared when the tab closes
      storageKey: 'wholesale-admin-auth',
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: false,                   // no OAuth/magic links in this app
  } },
)
export const toEmail = (username: string) => `${username.trim().toLowerCase()}@members.invalid`
```
```ts
// admin/src/lib/api.ts — one fetch wrapper for JSON, raw uploads and blobs
export class ApiError extends Error { constructor(public status: number, public code: string, msg: string, public body?: unknown) { super(msg) } }
export async function apiFetch(path: string, init: RequestInit = {}, retried = false): Promise<Response> {
  const { data } = await supabase.auth.getSession()            // auto-refreshed by supabase-js
  const token = data.session?.access_token
  const res = await fetch(`${import.meta.env.VITE_API_BASE_URL}${path}`, {
    ...init, headers: { ...(init.headers ?? {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
  })
  if (res.status === 401 && !retried) {                          // expired between check and call
    const { error } = await supabase.auth.refreshSession()
    if (!error) return apiFetch(path, init, true)
    await supabase.auth.signOut({ scope: 'local' })
  }
  if (!res.ok) { const b = await res.json().catch(() => ({})); throw new ApiError(res.status, b.code ?? `http_${res.status}`, typeof b.detail === 'string' ? b.detail : 'Request failed', b) }
  return res
}
```
Gate logic: after `signInWithPassword` succeeds, call `GET /admin/session`. Then branch:
- **200:** show the app.
- **403 `password_change_required`:** show the Change-Password page, which posts `{current_password, new_password}` and then re-checks `/admin/session`.
- **403 `admin_required` or `account_inactive`:** call `supabase.auth.signOut({scope:'local'})` and show "This account cannot use the admin panel."

Subscribe to `onAuthStateChange` to drop to the login page on `SIGNED_OUT`. [CITED: auth-js 2.119.2 type definitions; ASSUMED: exact `onAuthStateChange` event names, which are long-standing]

**Session storage decision (Claude's discretion):** use `sessionStorage`. Every SPA token store is readable by an XSS, so the real defences are:
- no `dangerouslySetInnerHTML`
- React's escaping
- a strict CSP set by Caddy in Phase 5: `default-src 'self'; script-src 'self'; connect-src 'self' https://<ref>.supabase.co https://<api-host>; img-src 'self' blob: data:; frame-ancestors 'none'; base-uri 'none'`
- short access tokens (1 h)

sessionStorage limits the window to the open tab and is not shared across tabs [ASSUMED: standard Web Storage semantics].

### Pattern 2: Admin API conventions

- **Pagination:** `?page=1&page_size=25` with `page` from 1 to 10,000 and `page_size` from 1 to 100. Admin default is 25, member default 20. Response:
  ```json
  {"items":[...],"page":1,"page_size":25,"total":123}
  ```
  `COUNT(*)` is fine at about 500 products and about 50 members.
- **Sorting:** `?sort=name` / `?sort=-updated_at`, looked up in a per-endpoint **allow-list dict** of SQLAlchemy columns. Never interpolate. Always add a unique tiebreaker (`id`) so pages are stable.
- **Filtering:** typed query params only: `q`, `category_id: UUID`, `is_active: bool`, `role: Literal[...]`, `stock: Literal["low","out"]`.
- **Errors:** reuse `ApiError(status, message, code)` [VERIFIED: backend/app/core/errors.py]. New codes:
  - `username_taken` (409), `sku_taken` (409), `slug_taken` (409)
  - `cannot_modify_self` (409), `last_admin` (409)
  - `stock_negative` (409), `too_many_images` (409)
  - `unsupported_image` (415), `image_too_large` (413)
  - `category_depth` (422), `csv_invalid` (422)

  CSV results need a structured `errors` list. Return `200` + `{valid:false, errors:[...]}` for dry-run, and `422` with the same body for apply. Achieve this by adding an optional `extra: dict` to `ApiError` that `_api_error_handler` merges into the body (keeping `detail` and `code`).
- **Route order pitfall:** declare static paths (`/admin/products/export.csv`, `/admin/products/import`) **before** `/admin/products/{product_id}`, or "export.csv" is matched as an id and returns 422.
- **Decimal over JSON:** Pydantic serialises `Decimal("1234.50")` as `"1234.50"` (a string) [VERIFIED: ran `M(price=Decimal('1234.50')).model_dump_json()` → `{"price":"1234.50"}` with the project venv]. The SPA must treat money as strings and format with `Intl.NumberFormat('en-IN', {style:'currency', currency:'INR'})`, never with float arithmetic.
- **Audit:** `audit.record(...)` only `session.add`s an `AuditLog`. The service commits once, so the audit row and the change are atomic. Rules for `details`:
  - Store `{"changed": {field: [old, new]}}`, with Decimals as strings.
  - Pass every value through a deny-list filter that drops any key containing `password`, `token` or `secret`.
  - Actions: `member.create|update|deactivate|activate|reset_password`, `category.create|update`, `product.create|update|image_add|image_remove|image_reorder`, `stock.adjust`, `product.import`, `settings.update`.

  [VERIFIED columns: backend/app/models/engagement.py AuditLog: `actor_id`, `action`, `entity_type`, `entity_id`, `details` JSONB]

### Pattern 3: Create account atomically (auth user + profile)

The auth user id **is** the profile id (`id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True)`, with the comment "No default: this is the Supabase auth user id") [VERIFIED: backend/app/models/profile.py], so the auth user must be created first. Steps:

```python
def create_account(db, auth_admin, actor, data) -> tuple[Profile, str]:
    username = data.username.strip().lower()           # must match ^[a-z0-9_.-]{3,32}$ (profile.py:18)
    db.execute(text("SELECT pg_advisory_xact_lock(hashtext(:k))"), {"k": f"user:{username}"})
    if db.scalar(select(Profile.id).where(Profile.username == username)):
        raise ApiError(409, "Username already exists", "username_taken")
    temp = generate_temporary_password()
    email = member_email(username)
    try:
        user_id = auth_admin.create_user(email, temp)
    except AuthAdminUserExists:
        # Orphan from an earlier half-failed create (auth user, no profile): adopt it.
        user_id = auth_admin.find_user_id(email)
        if user_id is None or db.get(Profile, user_id):
            raise ApiError(409, "Username already exists", "username_taken") from None
        auth_admin.update_password(user_id, temp)
    except AuthAdminWeakPassword:          # policy mismatch: our generator must satisfy it
        raise ApiError(502, "Account service refused the password", "auth_policy") from None
    except AuthAdminError:
        raise ApiError(502, "Account service unavailable", "auth_unavailable") from None
    try:
        profile = Profile(id=user_id, username=username, role=data.role, must_change_password=True, ...)
        db.add(profile); audit.record(db, actor.user_id, "member.create", "profile", str(user_id),
                                      {"username": username, "role": data.role})
        db.commit()
    except Exception:
        db.rollback()
        try: auth_admin.delete_user(user_id)          # compensate; failure leaves a harmless orphan
        except AuthAdminError: logger.warning("Orphan auth user %s left after failed create", user_id)
        raise
    return profile, temp                               # route returns temp once, Cache-Control: no-store
```

Why this is safe:
- An orphan auth user without a profile row **cannot use the API**, because `authenticate` returns 401 when no profile exists [VERIFIED: backend/app/core/auth.py `if principal is None: raise ApiError(401, ...)`].
- The advisory lock serialises two admins creating the same username. Without it, the adoption branch could reset a password that another request has just shown to its admin.
- New adapter methods are needed:
  - `delete_user(user_id)`: `DELETE /auth/v1/admin/users/{id}`
  - `set_banned(user_id, banned)`: `PUT /auth/v1/admin/users/{id}` with `{"ban_duration":"876000h"|"none"}`
  - `revoke_all_sessions(email, password)`: password grant with the anon key, then `POST /auth/v1/logout?scope=global` with that token

  Each must also be implemented in `LocalAuthAdmin`, keeping the existing error-hygiene rules (method + path template + status only). [CITED: supabase.com/docs/reference/javascript/auth-admin-updateuserbyid (`ban_duration: '876000h'`); `'none'` lifts a ban per AdminUserAttributes type docs (doc.deno.land) — MEDIUM]

### Pattern 4: Temporary passwords

```python
ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789"   # no 0/O/1/l/I
def generate_temporary_password() -> str:
    while True:
        groups = ["".join(secrets.choice(ALPHABET) for _ in range(4)) for _ in range(3)]
        pw = "-".join(groups)                                     # e.g. "Kp7m-Wx3r-Tz9q", 14 chars
        if any(c.isupper() for c in pw) and any(c.islower() for c in pw) and any(c.isdigit() for c in pw):
            return pw
```
- Entropy is about 12·log2(57) ≈ 70 bits. It is 14 ASCII bytes (≤72), and the hyphen satisfies a "symbols" policy if one is enabled.
- Never log it, put it in an audit row or `repr` it.
- Mark the response with `Cache-Control: no-store`.
- The SPA shows it in `TempPasswordDialog` with a copy button (`navigator.clipboard.writeText`) and "This will not be shown again", and drops it from React state when the dialog closes.
- Add a test asserting the password never appears in caplog, in `audit_log.details`, or in any second GET.

### Pattern 5: Reset, deactivate, role change and the D-03 guards

- **Reset (flag-first ordering):**
  1. In one transaction, set `must_change_password=true`, write the `member.reset_password` audit row (no password), and commit.
  2. Call `update_password(user_id, temp)`. On failure, return 502; the member is left at the change-password screen with the old password, which is safe, and the admin retries.
  3. Call `revoke_all_sessions(member_email(username), temp)` best-effort (log on failure).
  4. Return `temp` once (`no-store`).

  Even if step 3 fails, every token the member already holds is stuck behind the must-change gate, and `/me/password` needs the new temporary password. Old sessions are therefore dead for the API immediately. Step 3 additionally kills refresh tokens. Supabase has **no admin "sign out user by id"** endpoint, and signOut scopes are `global|local|others`, with "Access Tokens of revoked sessions remain valid until their expiry time" [CITED: supabase.com/docs/guides/auth/signout].
- **Deactivate:** `is_active=false` + audit + commit. That is authoritative and takes effect on the next request, with 403 `account_inactive` from `authenticate` [VERIFIED: auth.py]. Then call `set_banned(user_id, True)` best-effort, which blocks new sign-ins and refreshes at Supabase. If the ban fails, return 200 with `{"warning":"login_block_pending"}` and log it.
- **Activate:** `set_banned(False)` **first**. If it fails, return 502 and change nothing. Then set `is_active=true`.
- **Guards (D-03)**, inside the same transaction:
  ```python
  if target.id == actor.user_id and (new_role != "admin" or deactivating):
      raise ApiError(409, "You cannot deactivate or demote yourself", "cannot_modify_self")
  admins = db.scalars(select(Profile.id).where(Profile.role == "admin", Profile.is_active)
                      .with_for_update()).all()        # locks all active admin rows: serialises races
  if target.id in admins and (new_role != "admin" or deactivating) and len(admins) <= 1:
      raise ApiError(409, "The last active admin cannot be removed", "last_admin")
  ```
  Without `FOR UPDATE`, two admins demoting each other at the same moment both see `count=2`, both succeed, and zero admins remain.
- `username` is immutable after creation, because it is the login e-mail.

### Pattern 6: Image upload pipeline (raw body + Pillow 13)

```python
# router — admin only (mounted under require_admin). No body params ⇒ the body is NOT read before auth.
MiB = 1024 * 1024
@router.post("/products/{product_id}/images", status_code=201, max_body_size=8 * MiB)
async def upload_image(product_id: UUID, request: Request, actor=Depends(require_admin), db=Depends(get_db)):
    ctype = (request.headers.get("content-type") or "").split(";")[0].strip().lower()
    if ctype not in {"image/jpeg", "image/png", "image/webp"}:
        raise ApiError(415, "Upload a JPEG, PNG or WebP image", "unsupported_image")
    data = await read_capped_body(request, 8 * MiB)          # Content-Length precheck + streamed cap
    full, thumb = await run_in_threadpool(process_upload, data)  # CPU work off the event loop
    ...  # lock product row FOR UPDATE, count < 5, write files, insert ProductImage, audit, commit
```
[VERIFIED: FastAPI 0.165 route decorators accept `max_body_size` (`fastapi/routing.py` 3146/3223); Starlette 1.10 `RequestBodyLimitMiddleware` returns 413 "Content Too Large"]

```python
# services/images.py
from PIL import Image, ImageOps
ALLOWED = ("JPEG", "PNG", "WEBP")
MAX_PIXELS = 40_000_000           # explicit cap, well under Pillow's default 89,478,485
FULL, THUMB = 1600, 400

def process_upload(data: bytes) -> tuple[bytes, bytes]:
    try:
        with Image.open(io.BytesIO(data), formats=ALLOWED) as probe:   # restricts decoders
            probe.verify()                                              # structural check, no decode
        with Image.open(io.BytesIO(data), formats=ALLOWED) as img:     # must reopen after verify()
            if img.width * img.height > MAX_PIXELS or getattr(img, "n_frames", 1) > 1:
                raise UnsupportedImage()
            if img.format == "JPEG":
                img.draft("RGB", (FULL, FULL))                          # cheaper decode of huge JPEGs
            img = ImageOps.exif_transpose(img)                          # apply orientation, then drop EXIF
            img = img.convert("RGBA" if img.mode in ("RGBA", "LA", "P") else "RGB")
            full = img.copy(); full.thumbnail((FULL, FULL))
            thumb = img.copy(); thumb.thumbnail((THUMB, THUMB))
            return _webp(full, 82), _webp(thumb, 78)
    except (Image.UnidentifiedImageError, Image.DecompressionBombError, OSError, ValueError, SyntaxError):
        raise UnsupportedImage() from None

def _webp(im, quality):
    out = io.BytesIO(); im.save(out, "WEBP", quality=quality, method=4)   # no exif/icc/xmp passed
    return out.getvalue()
```
Evidence [VERIFIED: Pillow 13.0.0 wheel source, this session]:
- `Image.open(fp, mode="r", formats: list[str] | tuple[str, ...] | None = None)` (Image.py:3600-3604)
- `MAX_IMAGE_PIXELS = int(1024 * 1024 * 1024 // 4 // 3)` (Image.py:85). The docs state "If the number of pixels is greater than twice MAX_IMAGE_PIXELS, then a DecompressionBombError will be raised"; below that only a warning is raised, which is why the explicit check exists.
- `verify()`: "If you need to load the image after using this method, you must reopen the image file" [CITED: pillow docs]
- `draft` "is currently implemented only for JPEG and MPO images" [CITED]
- `exif_transpose(image, *, in_place=False)` "remove[s] the orientation data" (ImageOps.py:745-748)
- The WebP save reads metadata only from `im.encoderinfo` (`exif = im.encoderinfo.get("exif", b"")`, `icc_profile = im.encoderinfo.get("icc_profile") or ""`, WebPImagePlugin.py:317-323). Not passing them therefore strips EXIF (GPS), ICC and XMP.

**Storage and URLs:**
- `MEDIA_ROOT` is a new setting. Its default is `BACKEND_DIR / "media"` in dev, a path already gitignored (`backend/media/`) [VERIFIED: .gitignore line 16]. In production it is `/data/media`.
- Write files to `MEDIA_ROOT/products/<product_uuid>/<image_uuid>-full.webp` and `-thumb.webp`, via a temp file in the same directory plus `os.replace`.
- Store **relative** paths in `ProductImage.full_path/thumb_path` (`full_path: Mapped[str] = mapped_column(Text, nullable=False)`, `thumb_path: ...`, `sort_order` [VERIFIED: backend/app/models/catalogue.py ProductImage]).
- Never use a client filename.
- On DB failure after writing, delete the files.
- On image delete, commit the row removal first, then unlink best-effort.

**Serving (recommended, see Open Question 2):**
- Route: `GET /media/{image_id}/{size}` with `size: Literal["thumb","full"]`, under `protected`.
- Load the `ProductImage` row. Members get 404 unless the product, its category and its parent are all active.
- Resolve `(MEDIA_ROOT / row.thumb_path).resolve()`, assert `is_relative_to(MEDIA_ROOT.resolve())`, and return `FileResponse(..., media_type="image/webp", headers={"Cache-Control":"private, max-age=31536000, immutable", "X-Content-Type-Options":"nosniff"})`.
- The URL never contains a path, so there is no traversal surface. The API returns image URLs as `"/media/<id>/thumb"`, relative to the API base. The same scheme works in dev and prod.
- The SPA's `<AuthImage>` fetches with a Bearer token, makes a blob URL, and revokes it on unmount.
- Phase 3 mobile passes headers to the image component [ASSUMED: expo-image supports `source={{uri, headers}}`].

**Reorder:** `PUT /admin/products/{id}/images/order` takes `{"image_ids":[...]}`. It must be an exact permutation of the product's current image ids; set `sort_order = index`. The main image is `sort_order` 0. Enforce **≤5 images** by locking the product row (`SELECT … FOR UPDATE`) before counting, so that two parallel uploads cannot both see 4.

### Pattern 7: CSV import/export (stdlib csv, Excel-friendly)

**Column set (Claude's discretion; covers CAT-02 + category + HSN + is_active):**
```
sku,name,category_slug,description,unit,pack_size,hsn_code,moq,qty_step,price,mrp,gst_rate,stock_qty,is_active
```
These map to `Product` columns [VERIFIED: backend/app/models/catalogue.py:54-71: `sku`, `name`, `description`, `unit`, `pack_size`, `hsn_code` (String(8)), `moq`, `qty_step`, `price` Numeric(12,2), `mrp` Numeric(12,2) nullable, `gst_rate` Numeric(5,2), `stock_qty`, `is_active`; category via `category_id` FK]. `category_slug` uses the unique `categories.slug`. `icon` and images are not in the CSV.

**Export:**
- Use `io.StringIO(newline="")` and `csv.writer` (default dialect, `\r\n` line ends).
- Prefix the BOM by encoding with `"utf-8-sig"`.
- Use `Content-Type: text/csv; charset=utf-8` and `Content-Disposition: attachment; filename="products-YYYYMMDD.csv"`.
- Order by `sku`.
- Money via `str(Decimal)`. Booleans as `true/false`. A blank `mrp` stays blank.
- **Formula-injection defence** on every *text* cell. OWASP's list of characters a cell must not start with is `=`, `+`, `-`, `@`, tab (0x09), CR (0x0D), LF (0x0A), and the full-width `＝ ＋ － ＠`. The mitigation is to prepend a single quote. `csv.writer` already quotes cells with commas/quotes [CITED: community.owasp.org/attacks/CSV_Injection; VERIFIED: stdlib behaviour in venv].
- Numeric columns are written as plain numbers and are never prefixed.
- On import, strip exactly one leading `'` when the next character is in that set, so the round trip is lossless (D-12).

**Import endpoint:**
- `POST /admin/products/import?dry_run=true|false`, raw body `text/csv`, `max_body_size=2 MiB`, ≤ **5,000** data rows. Field caps: description ≤ 2,000 characters, other text ≤ 200.
- Steps:
  1. Decode with `data.decode("utf-8-sig")` (strict). On failure, return one error: "File is not UTF-8. In Excel use *Save As → CSV UTF-8 (Comma delimited)*". Do not guess cp1252.
  2. Parse with `csv.reader(io.StringIO(text, newline=""))` (`csv.field_size_limit` default 128 KB is fine).
  3. The header must equal the export header (trimmed, case-insensitive). Otherwise return one error at row 1 naming the missing/unknown columns.
  4. Validate each row and collect `{"row": n, "column": "price", "message": "..."}` with `n` = **spreadsheet row number** (header = 1). Stop collecting after 200 errors.
- Field rules:
  - **SKU:** `strip().upper()`, regex `^[A-Z0-9][A-Z0-9._-]{0,39}$`, unique within the file.
  - **Category:** slug must exist.
  - **Money:** strip spaces, `₹` and `,`; then require `^\d{1,10}(\.\d{1,2})?$`, then `Decimal`. This rejects `NaN`, `Infinity`, `1e3` and negatives (`Decimal('1e3')` parses as `1E+3`, verified).
  - **gst_rate:** `^\d{1,2}(\.\d{1,2})?$` within the DB range.
  - **Integers:** `^\d+$`. `moq`, `qty_step` ≥ 1, `stock_qty` ≥ 0. A blank `stock_qty` means "unchanged" (required for new SKUs).
  - **is_active:** `true/false/yes/no/1/0`.
  - **HSN:** `^\d{4}(\d{2}){0,2}$`. If the value is 3, 5 or 7 digits, left-pad one `0` and report a **warning** (Excel drops leading zeros, and the seed has `0902`, `0713`).
- **Apply:** always re-validate the uploaded file and never trust an earlier dry-run. In one transaction:
  1. Run `SELECT … FROM products WHERE sku = ANY(:skus) ORDER BY id FOR UPDATE`. The consistent lock order avoids deadlocks with Phase 3 order placement.
  2. Upsert.
  3. For each product whose `stock_qty` changes, add a `StockMovement(reason="csv_import", change=new-old, stock_after=new, actor_id=actor)`. Skip zero changes, because the CHECK constraint `change <> 0` forbids them.
  4. Write one `audit_log` row `product.import` with counts `{created, updated, unchanged, stock_changes}`.
  5. Commit.
- Dry-run returns `{valid, errors[], warnings[], summary{create, update, unchanged}}` with HTTP 200. Apply with errors returns 422 and the same body.

### Pattern 8: Typo-tolerant search (pg_trgm, existing indexes)

What already exists [VERIFIED: backend/alembic/versions/0002_catalogue_orders_settings.py:110-119, 166-167]:
- `CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA extensions`
- `CREATE INDEX ix_products_name_trgm ON products USING gin (name {trgm_ops})`
- `CREATE INDEX ix_products_sku_trgm ON products USING gin (sku {trgm_ops})`
- every connection runs `SET search_path TO "{schema}", extensions` [VERIFIED: backend/app/core/db.py:61], so the operators and functions resolve unqualified

**Migration 0003 needs no search DDL.**

```python
def _like_escape(s: str) -> str:
    return s.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")

q = (q or "").strip()[:64]
stmt = member_visible_products()                       # active product + active cat + active parent
if q:
    prefix = _like_escape(q) + "%"
    contains = "%" + _like_escape(q) + "%"
    if len(q) >= 3:
        match = or_(literal(q).op("<%")(Product.name),               # word_similarity > 0.6, GIN-indexed
                    Product.sku.ilike(prefix, escape="\\"),
                    Product.name.ilike(contains, escape="\\"))
    else:                                                             # 1–2 chars: too few trigrams
        match = or_(Product.sku.ilike(prefix, escape="\\"), Product.name.ilike(prefix, escape="\\"))
    rank = func.word_similarity(q, Product.name)
    stmt = stmt.where(match).order_by(
        (func.upper(Product.sku) == q.upper()).desc(),                # exact SKU first
        rank.desc(), func.similarity(q, Product.name).desc(), Product.name, Product.id)
else:
    stmt = stmt.order_by(Product.name, Product.id)
```
Numbers [VERIFIED: postgresql.org/docs/17/pgtrgm.html — `pg_trgm.word_similarity_threshold` "default is 0.6", `similarity_threshold` "default is 0.3", `strict_word_similarity_threshold` "default is 0.5"; GIN/GiST classes support the similarity operators and LIKE/ILIKE; "<->" ordering "can be implemented quite efficiently by GiST indexes, but not by GIN indexes"]. Simulated trigram scores, computed this session with the documented extraction rule (words padded "two spaces prefixed and one space suffixed", non-alphanumerics ignored):

| query → name | similarity | ≈ word_similarity | strict |
|---|---|---|---|
| basmti → Basmati Rice | 0.333 | ≈0.71 (5 of 7 query trigrams) | 0.50 (fails `>`) |
| premum tea → Premium Tea | 0.643 | high | 0.643 |
| ric → Basmati Rice | 0.214 | 0.75 | 0.50 |

Do **not** `SET pg_trgm.*` per request. The engine pools connections, and a session GUC would leak to other requests. If tuning is ever needed, use `SELECT set_config('pg_trgm.word_similarity_threshold','0.5', true)` (transaction-local). Ranking is ordered with GIN filtering plus a sort over the matched rows, which is fine at this scale. Do not add a GiST index for `<<->`. Category filter: `category_id` matches the given id **or** any child of it (one level).

### Pattern 9: Member catalogue API (for Phase 3)

| Route | Returns |
|---|---|
| `GET /categories` | `[{id, name, slug, icon, image_url|null, sort_order, children:[{id,name,slug,icon,sort_order}]}]`. Active only, children of active parents only, ordered `sort_order, name` |
| `GET /products?category_id=&q=&page=&page_size=` | `Page[ProductCard]`: `{id, sku, name, unit, pack_size, icon, thumb_url|null, price, mrp, gst_rate, moq, qty_step, stock_status}` |
| `GET /products/{id}` | `ProductDetail` = card + `description, hsn_code, images:[{thumb_url, full_url}]` ordered by `sort_order`; 404 (`not_found`) if inactive, its category is inactive, or its parent is inactive |

- `stock_status` is computed server-side from `business_settings.low_stock_threshold`. It is `out_of_stock` when `stock_qty < moq` (the member cannot order even the minimum) [ASSUMED: rule chosen here; D-07 fixes only the three labels]. It is `low_stock` when `stock_qty <= threshold`, and `in_stock` otherwise. Read the threshold once per request.
- Member response models are **separate Pydantic classes with no `stock_qty` field**. A test asserts `"stock_qty" not in` any member response body.
- Admin lists return `stock_qty` and `stock_status`.
- Member routes use `get_current_user`, so admins can call them too. There is no ownership dimension in the catalogue: everything visible is shared. `member_prices` stays unused in v1.

### Pattern 10: Stock adjustment (STK-01, D-09)

```python
def adjust_stock(db, actor_id, product_id, *, change=None, set_to=None, reason, note=None):
    if (change is None) == (set_to is None): raise ApiError(422, "Give change or set_to", "validation_error")
    product = db.execute(select(Product).where(Product.id == product_id).with_for_update()).scalar_one_or_none()
    if product is None: raise ApiError(404, "Not found", "not_found")
    delta = change if change is not None else set_to - product.stock_qty
    if delta == 0: raise ApiError(422, "No change", "stock_unchanged")          # CHECK change <> 0
    new = product.stock_qty + delta
    if new < 0: raise ApiError(409, "Stock cannot go below 0", "stock_negative")
    product.stock_qty = new
    db.add(StockMovement(product_id=product.id, change=delta, stock_after=new, reason=reason,
                         actor_id=actor_id, note=(note or None)))
    audit.record(db, actor_id, "stock.adjust", "product", str(product.id),
                 {"change": delta, "stock_after": new, "reason": reason})
    db.commit()
```
- Pydantic body: `reason: Literal["new_delivery","damaged","returned","count_correction","other"]`, `note: str | None (max 500)`, `|change| ≤ 1_000_000`.
- DB backstops are already present: `stock_qty >= 0` and `stock_after >= 0` CHECKs [VERIFIED: catalogue.py:50 `CheckConstraint("stock_qty >= 0", ...)`, commerce.py StockMovement `ck_stock_movements_stock_after_non_negative`].
- `PATCH /admin/products/{id}` must **not** accept `stock_qty`. Stock changes only through this endpoint or CSV, so every change has a ledger row.
- `GET /admin/products/{id}/stock-movements` is paged, newest first.

**Migration 0003 (single new revision; 0001/0002 untouched):**

The current reason allow-list is `"reason IN ('seed', 'admin_set', 'order_placed', 'order_cancelled', " "'csv_import', 'adjustment')"` [VERIFIED: backend/app/models/commerce.py:185-186 and 0002:342-348]. The D-09 reasons are missing from it, so 0003 must replace the constraint:
```python
revision = "0003"; down_revision = "0002"
_OLD = ("seed", "admin_set", "order_placed", "order_cancelled", "csv_import", "adjustment")
_NEW = _OLD + ("new_delivery", "damaged", "returned", "count_correction", "other")
def _reason_check(values): return "reason IN (" + ", ".join(f"'{v}'" for v in values) + ")"

def upgrade() -> None:
    op.add_column("business_settings", sa.Column("low_stock_threshold", sa.Integer(),
                  server_default=sa.text("10"), nullable=False))                       # D-08
    op.add_column("business_settings", sa.Column("payment_timeout_minutes", sa.Integer(),
                  server_default=sa.text("30"), nullable=False))                       # D-17
    op.create_check_constraint("ck_business_settings_low_stock_threshold_range",
                               "business_settings", "low_stock_threshold BETWEEN 0 AND 100000")
    op.create_check_constraint("ck_business_settings_payment_timeout_minutes_range",
                               "business_settings", "payment_timeout_minutes BETWEEN 10 AND 1440")
    op.drop_constraint("ck_stock_movements_reason", "stock_movements", type_="check")
    op.create_check_constraint("ck_stock_movements_reason", "stock_movements", _reason_check(_NEW))
    # Open Question 1 (only if approved): widen GST for the 40% slab
    # op.drop_constraint("ck_products_gst_rate_range", "products", type_="check")
    # op.create_check_constraint("ck_products_gst_rate_range", "products", "gst_rate BETWEEN 0 AND 40")

def downgrade() -> None:   # only ever runs on test_ schemas (alembic/env.py guard)
    op.drop_constraint("ck_stock_movements_reason", "stock_movements", type_="check")
    op.create_check_constraint("ck_stock_movements_reason", "stock_movements", _reason_check(_OLD))
    op.drop_constraint("ck_business_settings_payment_timeout_minutes_range", "business_settings", type_="check")
    op.drop_constraint("ck_business_settings_low_stock_threshold_range", "business_settings", type_="check")
    op.drop_column("business_settings", "payment_timeout_minutes")
    op.drop_column("business_settings", "low_stock_threshold")
```
- No new table means no `_lock_down` call is needed. If the planner adds any table, copy `_lock_down` into 0003 as 0002 did (`ALTER TABLE … ENABLE ROW LEVEL SECURITY` + `REVOKE ALL … FROM anon, authenticated, service_role`) [VERIFIED: 0002:45-60].
- `lockdown_violations` reads the catalogue, so it checks new objects automatically [VERIFIED: app/core/dbsecurity.py docstring].
- Mirror every change in the models:
  - `BusinessSettings` gets the 2 columns + 2 `CheckConstraint`s
  - `StockMovement` CHECK text uses `_NEW`
  - the `Product` GST CHECK changes if Q1 is approved
- `ADD COLUMN … NOT NULL DEFAULT <constant>` on PostgreSQL 11+ is a catalogue-only change (no table rewrite) [ASSUMED: well-known PG behaviour].
- Applying 0003 to the live `public` schema is a user-approved step (D-08/D-17 "costly"). It is followed by `db_status.py --expect-head` and `check_supabase.py`.
- Update `tests/test_schema.py`, which asserts head and `get_revision("0002")`. Add `0003.down_revision == "0002"`.

### Pattern 11: Admin SPA shared components (ADM-02) and accessibility

- **Theme** [VERIFIED: prototype v5 CSS variables, read this session]:
  - `--pri:#f26a1b; --pri-d:#d9570f; --pri-l:#fff0e6; --bg:#fbf5ef; --card:#fff; --ink:#232a31; --mute:#7b8591; --line:#e8ebf0; --side:#2a211c; --side2:#3d312a; --ok:#15803d; --bad:#dc2626; --warn:#b45309; --acc:#1ba672`
  - header gradient `linear-gradient(160deg,#ff9a3c 0%,#f26a1b 55%,#e2491a 100%)`
  - font `"Avenir Next","Nunito Sans","Segoe UI",system-ui,-apple-system,Roboto,Arial,sans-serif`

  **Contrast (computed this session):** white on `#f26a1b` = 3.06:1 and white on `#d9570f` = 3.95:1, so both **fail AA (4.5:1) for normal text**. Use `#b8460a` (5.36:1) for primary-button backgrounds/text-on-colour, and keep `#f26a1b` for borders, focus rings, the logo/gradient and large text only. White on the `--side` sidebar = 15.76:1. `--mute` on white = 3.75:1, so use it only for ≥18.66 px or non-essential text. Plain CSS with custom properties is enough; no CSS framework is needed.
- **DataTable:**
  - Props: `columns: {key, header, render?, sortable?, align?}[]`, `rows`, `sort`, `onSortChange`, `loading`, `emptyText`, `caption`.
  - Markup: `<table>` with `<caption>` (visually hidden is fine) and `<th scope="col">`. A sortable header holds a `<button>` and the `<th>` carries `aria-sort="ascending|descending|none"`.
  - Wrap it in `<div role="region" aria-label="…" tabIndex={0} style="overflow-x:auto">` so a horizontally scrolling table is keyboard-reachable (D-04).
  - Paging, sorting and filters are server-side. Keep the state in the URL with `useSearchParams` so back/forward and refresh work. Use TanStack `useQuery({queryKey:['products', params], queryFn, placeholderData: keepPreviousData})`.
- **FormField:** `<label htmlFor>`, input, hint, and error `<p id>` with `aria-describedby` and `aria-invalid`. RHF `shouldFocusError` (default) focuses the first invalid field. Add a server-error mapper: a 422 from FastAPI becomes `{detail:[{loc:["body","price"],msg}]}` (the Phase 1 handler strips input/ctx [VERIFIED: errors.py]), then `setError(loc.at(-1), {message: msg})`.
- **ImageUpload:**
  - A visible `<input type="file" accept="image/jpeg,image/png,image/webp">` wrapped in a label, plus an optional drop zone.
  - A client-side pre-check (type, ≤ 8 MiB) is for UX only.
  - Upload with `apiFetch(path, {method:'POST', body:file, headers:{'Content-Type': file.type}})`. CORS already allows the `Content-Type` header [VERIFIED: main.py:93 `allow_headers=["Authorization", "Content-Type"]`].
  - Show thumbnails via `AuthImage`, with Move-up/Move-down buttons for reordering (accessible; no drag-only) and a Delete button behind ConfirmDialog.
  - Show "Main image" on index 0 and disable the upload control at 5 images.
- **ConfirmDialog:** use the native `<dialog>` with `showModal()`, which gives a focus trap, Esc to close and an inert background. Use `aria-labelledby` and `aria-describedby`. Focus the **Cancel** button first for destructive actions. Return a promise from a `useConfirm()` hook.
- **Toast:** one provider with two live regions, `role="status"` (polite; success/info) and `role="alert"` (errors). Success toasts auto-dismiss after about 5 s, errors stay until closed, and every toast has a close button.
- **TempPasswordDialog:** a ConfirmDialog variant. The password is shown in `<output>` in a monospace font, with a Copy button that announces "Copied" via the status region, plus the warning text from CONTEXT.
- **AuthImage:** uses TanStack Query keyed by image id + size, fetches a blob, calls `URL.createObjectURL`, and revokes on cleanup. It shows a placeholder (the product `icon` emoji or a neutral box) when there is no image (D-06).
- **Money:** `const inr = new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR'}); inr.format(Number(str))`. Display only, never for arithmetic. en-IN groups lakhs (`₹1,23,456.50`) [ASSUMED: ICU en-IN behaviour].
- **Env (Vite):** only `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` and `VITE_API_BASE_URL` (dev: `http://localhost:8000`). Every `VITE_*` value is bundled into public JS. Add a CI/plan check that `admin/dist` contains none of `service_role`, `sb_secret_`, `SUPABASE_SERVICE`. The root `.gitignore` already ignores `.env.*` except `.env.example` [VERIFIED: .gitignore].
- The dev server runs on 5173, which matches the default `ADMIN_ORIGIN: str = "http://localhost:5173"` [VERIFIED: config.py:96].

### Admin API route map (all under `protected` + `require_admin`)

| Method + path | Purpose |
|---|---|
| GET `/admin/session` | exists |
| GET/POST `/admin/members` | list (q, role, is_active, sort, page) / create → `{member, temporary_password}` |
| GET/PATCH `/admin/members/{id}` | read / update business fields + role (guards) |
| POST `/admin/members/{id}/deactivate` · `/activate` · `/reset-password` | D-03/D-13/D-14 |
| GET/POST `/admin/categories`; PATCH `/admin/categories/{id}` | flat list incl. inactive; depth ≤ 2 (parent must be top-level; a category with children cannot get a parent; parent ≠ self); slug auto from name (`[^a-z0-9]+`→`-`; fallback `cat-<6 hex>` for non-Latin names) |
| GET `/admin/products/export.csv`; POST `/admin/products/import` | declared before `{product_id}` |
| GET/POST `/admin/products`; GET/PATCH `/admin/products/{id}` | list (q, category_id, is_active, stock=low/out, sort) / CRUD (no stock_qty in PATCH) |
| POST `/admin/products/{id}/images`; DELETE `/admin/products/{id}/images/{image_id}`; PUT `/admin/products/{id}/images/order` | Pattern 6 |
| POST `/admin/products/{id}/stock-adjustments`; GET `/admin/products/{id}/stock-movements` | Pattern 10 |
| GET/PUT `/admin/settings` | INV-01 fields + `low_stock_threshold` + `payment_timeout_minutes` (10–1440). Validate GSTIN `^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$`, state code `^\d{2}$`, e-mail format, invoice prefix `^[A-Z0-9/-]{1,10}$` [ASSUMED: GSTIN format regex] |

Member: GET `/categories`, GET `/products`, GET `/products/{id}`, GET `/media/{image_id}/{size}`.

### Anti-Patterns to Avoid
- **`app.include_router(new_router)`** for anything protected. It bypasses `get_current_user`. The walker catches it, but do not rely on that.
- **`UploadFile` / `Form` params on admin routes.** The body is parsed before auth, and they pull in python-multipart.
- **Client filename or user-supplied path in any filesystem call.**
- **`SET pg_trgm.similarity_threshold`** on a pooled connection.
- **f-string SQL for sort/filter**, and unescaped `%`/`_` in ILIKE.
- **Returning `stock_qty` in member models** (D-07), or computing status in the SPA.
- **Logging request bodies** on the members routes, which carry temporary passwords.
- **Float money in the SPA** (`parseFloat(price) * qty`).
- **Editing 0001/0002**, or creating a table without `_lock_down`.

## Don't Hand-Roll

| Problem | Don't Build | Use Instead | Why |
|---------|-------------|-------------|-----|
| Image decoding/resizing | Manual header sniffing, custom resizers | Pillow 13 (`formats=`, `verify`, `thumbnail`, `exif_transpose`) | Decoder bugs and bombs; Pillow has bomb checks and restricted decoders |
| Multipart parsing | — | Do not parse multipart at all (raw body) | Removes a CVE-prone parser from the pre-auth path |
| CSV quoting/escaping | `",".join(...)` | stdlib `csv` + `utf-8-sig` | Quotes, embedded newlines, BOM |
| Fuzzy search | Levenshtein in Python over all rows | pg_trgm `<%` + GIN (already indexed) | Indexed, ranked, in-DB |
| Session refresh / token storage | Custom refresh timers | supabase-js `autoRefreshToken` | It handles refresh margins (auth-js `EXPIRY_MARGIN_MS` = 90 s) [VERIFIED: constants.js] |
| Server-state caching | useEffect + useState fetch caches | TanStack Query | Dedupe, stale handling, invalidation after mutations |
| Modal focus management | Custom focus trap | Native `<dialog>.showModal()` | Built-in inert background, Esc and focus return |
| Password generation | `random`, uuid slices | `secrets.choice` | CSPRNG |
| Body size limits | Custom ASGI middleware | FastAPI 0.165 `max_body_size` (app/route) + the existing capped-stream helper | Built in; 413 before the handler [VERIFIED: fastapi/_body_limit.py] |

**Key insight:** most of the risk in this phase is in *parsing untrusted files* (images and CSV) and in *keeping two systems (Supabase Auth and Postgres) consistent*. Use battle-tested parsers behind auth, and treat the database flag (`is_active`, `must_change_password`) as the authoritative control, with Supabase calls as best-effort hardening.

## Common Pitfalls

### Pitfall 1: Multipart is parsed before authentication
**What goes wrong:** An anonymous client posts a 500 MB multipart body to `/admin/products/{id}/images`. FastAPI spools it to disk before `authenticate` returns 401.
**Why it happens:** `get_request_handler` reads the body before `solve_dependencies` [VERIFIED: fastapi/routing.py:460-528].
**How to avoid:** Use a raw-body handler with no body params, plus `max_body_size`. Keep the capped stream read inside the handler.
**Warning signs:** `File(...)`, `UploadFile` or `Form(...)` in a route signature; `python-multipart` in a requirements diff.

### Pitfall 2: Stock reasons rejected by the database
**What goes wrong:** The first `new_delivery` adjustment fails with an IntegrityError (500).
**Why:** The CHECK allow-list predates D-09.
**How to avoid:** Replace the constraint in 0003 (Pattern 10). Add a DB test that inserts each D-09 reason.

### Pitfall 3: The rate limit trips on thumbnails
**What goes wrong:** A products page with 25 `AuthImage` thumbnails plus API calls makes about 30 requests per view. Paging quickly hits the app-wide `RATE_LIMIT_DEFAULT: str = "120/minute"` per IP [VERIFIED: config.py:106] and returns 429. In Phase 3, all members behind one carrier NAT share the bucket until the Phase 5 proxy fix.
**How to avoid:** Pick one:
- (a) Exempt `GET /media/*` from the app-wide bucket and give it its own higher per-IP limit, for example 1200/minute, in `AppWideSlowAPIMiddleware`. **Recommended.**
- (b) Raise the default.

Also rely on `Cache-Control: private, max-age=31536000, immutable` and the TanStack cache so repeat views send no requests. Add a test that 40 thumbnail fetches in a row do not 429.

### Pitfall 4: Last-admin race
**What goes wrong:** Two admins demote each other at the same time and nobody can administer the system.
**How to avoid:** Lock the active admin rows `FOR UPDATE` before counting (Pattern 5). Test with two sessions or a sequential double-call.

### Pitfall 5: Excel mangles CSV round trips
**What goes wrong:**
- HSN `0902` becomes `902`.
- Long SKUs of digits become `1.23E+11`.
- "Save As CSV" (not "CSV UTF-8") writes Windows-1252, which breaks `₹` and Tamil names.
- A leading `'` added by our injection defence is preserved as a visible character.

**How to avoid:** Strict UTF-8 with a clear error, HSN zero-pad with a warning, strip one protective `'`, and accept `₹` and `,` in money. Put instructions on the import screen.

### Pitfall 6: A missing category check leaks hidden products
**What goes wrong:** A product is active but its sub-category or parent is inactive, and it still appears in search or detail.
**How to avoid:** One `member_visible_products()` query builder used by list, search, detail and media, joining the category and the parent alias. Test all three inactive cases (CAT-04).

### Pitfall 7: Orphaned Supabase users / divergent state
**What goes wrong:** The Supabase user is created but the profile insert fails, so the username is "taken" forever. Or the password is reset in Supabase but the flag is not set in the DB.
**How to avoid:** Compensate with `delete_user`, adopt orphans with the advisory lock, and use flag-first ordering on reset (Pattern 3/5). A test with a fake AuthAdmin forces each failure point.

### Pitfall 8: The must-change gate is not walked
**What goes wrong:** A new route is mounted on a router that only depends on `authenticate`, so a member with a temporary password can use it.
**How to avoid:** Phase 1 VERIFICATION advisory 4. Add a walker asserting every non-public route **except `POST /me/password`** has `get_current_user` in its dependency tree. Reuse `routes_missing(app, get_current_user, …)` from `tests/test_deny_by_default.py`, plus a canary.

### Pitfall 9: The image cap is checked without a lock
**What goes wrong:** Two parallel uploads both see 4 images and the product ends up with 6.
**How to avoid:** Use `SELECT … FOR UPDATE` on the product row before counting.

### Pitfall 10: GST 40% slab blocked by the schema
**What goes wrong:** Since 22 Sep 2025 India's main slabs are 5/18/40 (aerated/sugary drinks moved to 40%) [CITED: tallysolutions.com/gst/new-gst-rate-structure; secondary sources, verify against CBIC]. The DB says `CheckConstraint("gst_rate BETWEEN 0 AND 28", name="ck_products_gst_rate_range")` [VERIFIED: catalogue.py:49]. A wholesaler with a "Beverages" category cannot store a 40% product.
**How to avoid:** Open Question 1. If approved, widen the constraint in the same 0003 (cheap now, costly later).

### Pitfall 11: `typescript-eslint` + TS 7
**What goes wrong:** `npm install` peer conflict (`typescript >=4.8.4 <6.1.0`) [VERIFIED: npm view].
**How to avoid:** Use oxlint like the official template, or drop to TS 6.0.3 if ESLint is wanted.

### Pitfall 12: jsdom engine mismatch
**What goes wrong:** jsdom 30/31 declare `node ^24.15.0`, the PC has 24.12.0, and there are runtime failures.
**How to avoid:** Pin jsdom 29.1.1, or upgrade Node to ≥24.15.

## Code Examples

### Read a capped raw body (generalise the existing webhook helper)
```python
# app/core/body.py — same logic as routers/webhooks.py::_read_capped_body, parameterised
async def read_capped_body(request: Request, limit: int) -> bytes:
    declared = request.headers.get("content-length")
    if declared is not None:
        try: length = int(declared)
        except ValueError: raise ApiError(413, "Payload too large", "payload_too_large") from None
        if length < 0 or length > limit: raise ApiError(413, "Payload too large", "payload_too_large")
    body = bytearray()
    async for chunk in request.stream():
        body.extend(chunk)
        if len(body) > limit: raise ApiError(413, "Payload too large", "payload_too_large")
    return bytes(body)
```
[VERIFIED: pattern copied from backend/app/routers/webhooks.py `_read_capped_body`]

### CSV export with injection defence
```python
DANGEROUS = ("=", "+", "-", "@", "\t", "\r", "\n", "＝", "＋", "－", "＠")
def _safe(v: str | None) -> str:
    v = v or ""
    return "'" + v if v.startswith(DANGEROUS) else v

def export_products_csv(db) -> bytes:
    buf = io.StringIO(newline="")
    w = csv.writer(buf)
    w.writerow(COLUMNS)
    for p, slug in db.execute(select(Product, Category.slug).join(Category).order_by(Product.sku)):
        w.writerow([_safe(p.sku), _safe(p.name), _safe(slug), _safe(p.description), _safe(p.unit),
                    _safe(p.pack_size), p.hsn_code or "", p.moq, p.qty_step, str(p.price),
                    "" if p.mrp is None else str(p.mrp), str(p.gst_rate), p.stock_qty,
                    "true" if p.is_active else "false"])
    return buf.getvalue().encode("utf-8-sig")
```

### Pagination envelope
```python
class PageParams(BaseModel):
    page: int = Field(1, ge=1, le=10_000)
    page_size: int = Field(25, ge=1, le=100)
class Page(BaseModel, Generic[T]):
    items: list[T]; page: int; page_size: int; total: int
def paginate(db, stmt, p: PageParams, row_to_item) -> Page:
    total = db.scalar(select(func.count()).select_from(stmt.order_by(None).subquery()))
    rows = db.execute(stmt.limit(p.page_size).offset((p.page - 1) * p.page_size)).all()
    return Page(items=[row_to_item(r) for r in rows], page=p.page, page_size=p.page_size, total=total)
```

## State of the Art

| Old Approach | Current Approach | When Changed | Impact |
|--------------|------------------|--------------|--------|
| `react-router-dom` package | `react-router` (single package; v8 current) | v7 (2024) | Import everything from `react-router` |
| ESLint + typescript-eslint in the Vite template | oxlint + TypeScript 7 (native) in `create-vite@9.4.0` | 2026 | typescript-eslint does not support TS 7 yet |
| Custom body-size middleware | FastAPI `max_body_size` on app/router/route | FastAPI 0.16x | Built-in 413 |
| `UploadFile` everywhere | Raw-body single-file uploads when auth must run first | — | Avoids pre-auth parsing |
| GST slabs 5/12/18/28 | 5/18/40 (+0, special) | 22 Sep 2025 | DB CHECK caps at 28 (Q1) |

**Deprecated/outdated:** jsdom ≥30 on Node 24.12 (engine), any Pillow < 13.0.0 (CVE wave), python-multipart < 0.0.31 (CVEs).

## Assumptions Log

| # | Claim | Section | Risk if Wrong |
|---|-------|---------|---------------|
| A1 | `ban_duration:"none"` lifts a Supabase ban and banned users cannot sign in or refresh | Pattern 3/5 | Deactivate would still work through `is_active`. Only the "login blocked at Supabase" layer would be weaker. Test live in a checkpoint. |
| A2 | `logout?scope=global` with a fresh server-side session revokes all of that user's refresh tokens | Pattern 5 | Low: the must-change flag already locks old sessions out of the API |
| A3 | `out_of_stock` when `stock_qty < moq`; `low_stock` when `stock_qty <= threshold` | Pattern 9 | Display only. The owner may prefer "low when < 10" or ignoring MOQ. Confirm in plan review. |
| A4 | expo-image accepts request headers (Phase 3 image loading) | Pattern 6 | If not, Phase 3 needs a blob/FileSystem download wrapper |
| A5 | sessionStorage semantics (per tab, cleared on close) are acceptable UX for admins | Pattern 1 | Admins log in again for each new tab. Switch to `localStorage` if that is unacceptable (weaker). |
| A6 | `onAuthStateChange` emits `SIGNED_OUT` | Pattern 1 | Minor: adjust the event name |
| A7 | GSTIN regex `^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$` | Route map | Could reject a valid GSTIN. Keep the message clear. |
| A8 | GST 40% slab applies to some products this wholesaler sells | Pitfall 10 | Widening the CHECK costs nothing if unused |
| A9 | PG `ADD COLUMN … DEFAULT const NOT NULL` does not rewrite the table | 0003 | Irrelevant at 1 row |
| A10 | en-IN Intl formatting yields `₹1,234.50` / lakh grouping | Pattern 11 | Cosmetic |

## Open Questions (RESOLVED)

1. **Widen `gst_rate` to 0–40 in migration 0003?**
   - What we know: the DB CHECK caps at 28 (verified), and current Indian slabs include 40% (secondary sources).
   - What's unclear: whether this wholesaler sells 40% goods (aerated drinks, pan masala).
   - Recommendation: include it in 0003 (one constraint swap, reversible in tests) and ask the owner at the package/migration approval checkpoint.
   - RESOLVED: see 02-CONTEXT.md D-18 (GST range widened to 0–40 in migration 0003).
2. **Media delivery: authenticated API route vs public Caddy file server.**
   - What we know: CONTEXT lists "served by Caddy" as the production *plan* under Claude's discretion, and the core value forbids unauthenticated viewing.
   - Recommendation: serve through `GET /media/...` behind auth (dev and prod alike; the walker covers it). Phase 5 may add Caddy `forward_auth` + `file_server` if load ever needs it. Confirm with the owner.
   - RESOLVED: see 02-CONTEXT.md D-19 (images served only through the authenticated `GET /media/{image_id}/{size}` route).
3. **Rate-limit policy for media.** Recommend a separate bucket (Pitfall 3); the planner picks the number.
   - RESOLVED: see 02-CONTEXT.md D-20 (media routes get their own, higher rate limit; Plan 04 uses 1200/minute per client).
4. **Playwright smoke test?** Recommend skipping it in Phase 2: browser download size and a live Supabase login make it slow and flaky. Cover the flow with Vitest (mocked supabase + fetch) and the human UAT at the end of the phase.
   - RESOLVED: see 02-CONTEXT.md D-21 (no Playwright this phase; Vitest + Testing Library plus the end-of-phase human check; stock status rule out < moq, low <= threshold, else in stock).

## Environment Availability

| Dependency | Required By | Available | Version | Fallback |
|------------|------------|-----------|---------|----------|
| Node.js | admin SPA build/test | ✓ | 24.12.0 | — (jsdom pinned to 29.1.1 for this version) |
| npm | installs | ✓ | 11.7.0 | — |
| Python venv | backend | ✓ | 3.12.10 (`backend/.venv`) | — |
| Pillow | images | ✗ (not installed) | — | none: approval + install task required |
| Supabase project (Auth + Postgres 17) | login, DB tests | ✓ (Phase 1 live checks passed) | — | AUTH_MODE=local for unit tests |
| git | commits | ✓ (branch `gsd/phase-02-catalogue-stock-admin-panel`, clean) | — | — |
| Docker / Caddy | prod media serving | ✗ on dev PC | — | Not needed in Phase 2 (Phase 5) |
| Playwright browsers | optional e2e | ✗ | — | Skip (Open Question 4) |

**Missing dependencies with no fallback:** Pillow (blocking for CAT-06), which needs the approval checkpoint and an install.
**Missing with fallback:** Playwright (skip), Docker/Caddy (Phase 5).

## Validation Architecture

(`workflow.nyquist_validation` is `false` in `.planning/config.json`, but the orchestrator explicitly requested this section.)

### Test Framework
| Property | Value |
|----------|-------|
| Backend framework | pytest 9.2.0 (`backend/pyproject.toml` `[tool.pytest.ini_options]`, markers `db`) |
| Backend quick run | `backend/.venv/Scripts/python -m pytest backend/tests -q --no-db -x` |
| Backend full run | `backend/.venv/Scripts/python -m pytest backend/tests --require-db -q` |
| Backend lint | `backend/.venv/Scripts/python -m ruff check backend` |
| Live checks | `backend/.venv/Scripts/python backend/scripts/check_supabase.py` ; `backend/.venv/Scripts/python backend/scripts/db_status.py --expect-head` |
| Admin framework | Vitest 5.1.1 + jsdom 29.1.1 + Testing Library (config in `admin/vite.config.ts` `test: {environment:'jsdom', setupFiles:['src/test/setup.ts']}`) — Wave 0 |
| Admin quick run | `npm --prefix admin run test -- --run` |
| Admin full | `npm --prefix admin run lint && npm --prefix admin run build && npm --prefix admin run test -- --run` |
| Bundle secret scan | `! grep -rEl "service_role|sb_secret_|SUPABASE_SERVICE" admin/dist` |

Test conventions to reuse:
- DB tests use the `db_session` / `db_client` / `make_profile` fixtures (savepoint-wrapped sessions in a throwaway `test_<ts>_<hex>` schema migrated to head, so 0003 is applied automatically) [VERIFIED: backend/tests/conftest.py].
- Auth uses `make_token(user_id)` with `LocalAuthAdmin` (`local_auth_admin` fixture).
- Non-DB security tests use `InMemoryProfileRepository` + `use_fake_repo` [VERIFIED: tests/fakes.py].
- Supabase adapter methods are tested against mocked httpx like `test_auth_admin.py`.
- Image tests generate images in memory with Pillow (JPEG with an EXIF GPS/orientation tag, PNG with alpha, a 10000×10000 header-only bomb, a GIF/TIFF/text file renamed .jpg) and use `tmp_path` as `MEDIA_ROOT`.

### Phase Requirements → Test Map
| Req / SC | Behavior | Type | Automated Command | File Exists? |
|--------|----------|------|-------------------|-------------|
| SC1 / AUTH-07 | Admin gets 200 on `/admin/session`; member 403 `admin_required`; every new `/admin/*` route refuses a member and has `require_admin` | security walker | `pytest backend/tests/test_deny_by_default.py -q` | ✅ (walkers auto-cover new routes; extend `test_the_walkers_see_every_known_route` with the new paths) |
| SC1 | No new route answers without a token | walker | same | ✅ |
| SC1 (gate) | Every non-public route except `POST /me/password` depends on `get_current_user` (+ canary) | walker | `pytest backend/tests/test_deny_by_default.py -k must_change -q` | ❌ Wave 0 |
| SC1 / ADM-02 | Login flow: admin admitted, member refused + signed out, must-change routed to the change-password page; shared components render (DataTable sort/aria-sort/paging, ConfirmDialog focus/Esc, Toast live regions, FormField aria wiring, ImageUpload type/size precheck and ≤5) | component | `npm --prefix admin run test -- --run` | ❌ Wave 0 (`admin/src/**/*.test.tsx`) |
| SC2 / AUTH-01 | Create member/admin → 201, temp password returned once, `must_change_password=true`, audit row without password, username taken → 409, orphan adoption, compensation on DB failure | integration (DB + fake AuthAdmin) | `pytest backend/tests/test_admin_members.py --require-db -q` | ❌ Wave 0 |
| SC2 / AUTH-04 | Deactivate → that member's existing token gets 403 `account_inactive` on `/me`, `/products` and `/categories` immediately; self-deactivate 409; last admin 409 | integration | same file `-k deactivate` | ❌ |
| SC2 / AUTH-05 | Reset → new temp password works, old one fails (LocalAuthAdmin), flag true, old token → 403 `password_change_required` | integration | same file `-k reset` | ❌ |
| SC2 | Temp password never in logs (caplog) or in `audit_log.details`; response `Cache-Control: no-store` | security | same file `-k secret` | ❌ |
| SC2 | Supabase adapter `delete_user`, `set_banned`, `revoke_all_sessions` send the right method/path/body and leak no key/body in errors | unit (mock httpx) | `pytest backend/tests/test_auth_admin.py -q` | ✅ extend |
| SC3 / CAT-05 | Category create/edit/deactivate, sort order, depth ≤ 2, slug uniqueness | integration | `pytest backend/tests/test_admin_catalogue.py --require-db -q -k category` | ❌ |
| SC3 / CAT-06 | Product CRUD; image upload JPEG/PNG/WebP → full ≤1600 px + thumb ≤400 px WebP, EXIF stripped (assert `getexif()` empty, GPS absent), orientation applied; non-image/GIF/TIFF/text → 415; > 8 MiB → 413; bomb → 415; 6th image → 409; reorder permutation; delete removes files | integration | `pytest backend/tests/test_admin_images.py --require-db -q` | ❌ |
| SC3 / STK-01 | Adjust with each D-09 reason writes a movement (change, stock_after, reason, actor_id, note) in the same transaction; below 0 → 409 with nothing written; `set_to` equal to current → 422; PATCH ignores/refuses `stock_qty` | integration | `pytest backend/tests/test_stock.py --require-db -q` | ❌ |
| SC3 / CAT-07 | Export → BOM, exact header, formula cells prefixed; export→import round trip = 0 changes; dry-run reports row/column/reason and writes nothing; any bad row → nothing applied; valid file applies creates + updates + csv_import movements in one transaction; HSN zero-pad warning; non-UTF-8 → single error; > 5,000 rows / > 2 MiB refused | integration | `pytest backend/tests/test_csv_products.py --require-db -q` | ❌ |
| SC4 / CAT-01..04 | As `ramesh` (member token): categories tree active-only; products paged by category; detail has every CAT-02 field + `stock_status` and **no** `stock_qty`; `basmti` → Basmati Rice first; `RIC` prefix finds by SKU; `%`/`_` in q are literal; inactive product / category / parent → hidden + detail 404; image of an inactive product → 404 | integration (seeded data via `app.seed`) | `pytest backend/tests/test_member_catalogue.py --require-db -q` | ❌ |
| SC4 | low/out thresholds follow `business_settings.low_stock_threshold` | unit + integration | same `-k stock_status` | ❌ |
| SC5 / INV-01 | GET/PUT settings: legal name, GSTIN, address, state code, invoice prefix, alert e-mail, `low_stock_threshold`, `payment_timeout_minutes` (9 and 1441 → 422; 10 and 1440 OK); audit row | integration | `pytest backend/tests/test_admin_settings.py --require-db -q` | ❌ |
| 0003 | Head is 0003 with `down_revision` 0002; new columns with defaults 10/30 and CHECKs; all D-09 reasons insertable; downgrade to 0001 and upgrade round trip; `lockdown_violations == []` | DB | `pytest backend/tests/test_schema.py --require-db -q` | ✅ update |
| Rate limit | 40 sequential thumbnail fetches do not 429 (if Pitfall 3 option a is chosen) | integration | `pytest backend/tests/test_hardening.py -k media -q` | ✅ extend |
| SEC-06 | No service key in the admin bundle | build check | bundle secret scan above | ❌ Wave 0 (npm script `check:secrets`) |

### Sampling Rate
- **Per task commit:** backend quick run (`--no-db -x`) + `ruff check`. Admin tasks: `npm --prefix admin run test -- --run`.
- **Per wave merge:** full backend `--require-db` + admin full.
- **Phase gate:** both full suites green, `check_supabase.py` ALL CHECKS PASSED, `db_status.py --expect-head` = 0003 after the approved live upgrade, and the bundle secret scan clean. Then `/gsd-verify-work` with human UAT: log in as admin in a browser, refused as `ramesh`, create a member, upload a photo, adjust stock, import/export in Excel.

### Wave 0 Gaps
- [ ] `backend/tests/test_admin_members.py`, `test_admin_catalogue.py`, `test_admin_images.py`, `test_stock.py`, `test_csv_products.py`, `test_member_catalogue.py`, `test_admin_settings.py`
- [ ] `backend/tests/fakes.py`: a fake/spy `AuthAdmin` that can fail on demand (create, update_password, delete_user, set_banned)
- [ ] `backend/tests/test_deny_by_default.py`: must-change gate walker + canary; extend the known-route list
- [ ] `backend/tests/test_schema.py`: head 0003 assertions
- [ ] `admin/` Vitest config, `src/test/setup.ts` (`import '@testing-library/jest-dom/vitest'`), and a supabase client mock
- [ ] Package approval checkpoint (Pillow + npm set) before any install

## Security Domain

`security_enforcement: true`, ASVS level 1, block on high [VERIFIED: .planning/config.json].

### Applicable ASVS Categories

| ASVS Category | Applies | Standard Control |
|---------------|---------|-----------------|
| V2 Authentication | yes | Supabase Auth password grant; admin-created accounts only (sign-up disabled); temp passwords from `secrets` (~70 bits); forced change (existing) |
| V3 Session Management | yes | supabase-js in sessionStorage, 1 h access tokens, refresh revoked on reset (global logout), deactivation enforced per request; Supabase ban on deactivate |
| V4 Access Control | yes | Deny-by-default router; `require_admin` on `/admin/*`; walkers + canaries; member visibility rules (CAT-04); D-03 guards with row locks |
| V5 Input Validation | yes | Pydantic models with explicit `Literal`s/regex/ranges; CSV strict decode + per-field regex; ILIKE escaping; sort allow-lists |
| V6 Cryptography | limited | No custom crypto; CSPRNG only (`secrets`) |
| V7 Errors & Logging | yes | Existing generic error bodies; never log passwords/request bodies; audit_log for admin changes (D-02) |
| V12 Files & Resources | yes | Raw-body uploads behind auth, `max_body_size`, Pillow restricted formats, pixel cap, re-encode to WebP (drops EXIF/ICC/XMP and any polyglot payload), server-generated UUID paths, `is_relative_to` check, `nosniff` |
| V13 API | yes | CORS single origin (existing); JSON-only except the two raw-body endpoints with an explicit Content-Type allow-list |
| V14 Configuration | yes | Only `VITE_SUPABASE_URL/ANON_KEY/API_BASE_URL` in the bundle; secret scan; CSP via Caddy (Phase 5 carry-forward) |

### Known Threat Patterns for this stack

| Pattern | STRIDE | Standard Mitigation |
|---------|--------|---------------------|
| Member calls `/admin/*` | Elevation | `require_admin` (existing) + walker over every new route |
| Route mounted outside `protected` | Elevation | Deny-by-default walkers (existing) + must-change walker (new) |
| Decompression bomb / malicious image (Pillow CVEs) | DoS / Tampering | Pillow 13.0.0, `formats=("JPEG","PNG","WEBP")`, pixel cap, single frame, `verify()` then re-open, threadpool, 8 MiB cap |
| Pre-auth multipart flood | DoS | No multipart; raw body read only after auth; `max_body_size` refuses by Content-Length |
| Path traversal via filenames | Tampering / Info Disclosure | Never use client names; UUID paths; media served by id; `resolve().is_relative_to(MEDIA_ROOT)` |
| EXIF GPS leak in product photos | Info Disclosure | Re-encode without passing exif/icc/xmp (verified in the WebP plugin source) |
| CSV/formula injection on export | Tampering (client-side execution) | OWASP prefix rule on text cells; numbers unprefixed |
| CSV import abuse (huge file, many rows) | DoS | 2 MiB, 5,000 rows, field caps, error list capped at 200 |
| LIKE wildcard injection / slow patterns | DoS | Escape `\ % _`; `q` ≤ 64 chars; trigram path only for ≥ 3 chars |
| Temp password exposure | Info Disclosure | Returned once, `no-store`, never logged/audited; UI drops it on close |
| Service key in the admin bundle | Info Disclosure | Only `VITE_*` public values; build-output grep |
| XSS stealing the SPA session | Spoofing | React escaping, no `dangerouslySetInnerHTML`, sessionStorage scope, CSP (Phase 5) |
| Last-admin lockout race | DoS (admin availability) | `FOR UPDATE` on active admins before the guard |
| Stock going negative under concurrency | Tampering | `SELECT … FOR UPDATE` + CHECK `stock_qty >= 0` + ledger in the same transaction |
| Exact stock exposed to members | Info Disclosure | Separate member response models without `stock_qty`; test asserts absence |
| Unauthenticated image viewing | Info Disclosure | Media behind `get_current_user` (Open Question 2) |

## Sources

### Primary (HIGH confidence)
- Project code read this session: `backend/app/main.py`, `core/{auth,db,errors,config,dbsecurity,ratelimit}.py`, `routers/{admin,me,webhooks}.py`, `services/{auth_admin,profiles}.py`, `models/*.py`, `alembic/versions/000{1,2}*.py`, `alembic/env.py`, `tests/{conftest,dbutil,fakes,test_deny_by_default,test_schema}.py`, `app/seed/data.py`, `.gitignore`, `.planning/config.json`, Phase 1 SECURITY/VERIFICATION
- Installed library source: FastAPI 0.165 `fastapi/routing.py:460-528`, `fastapi/_body_limit.py`, `fastapi/applications.py` (`max_body_size`, `form_limits`); Starlette 1.10 `middleware/body_limit.py`
- Pillow 13.0.0 wheel source (`Image.py`, `ImageOps.py`, `WebPImagePlugin.py`) and https://pillow.readthedocs.io/en/stable/reference/Image.html
- https://www.postgresql.org/docs/17/pgtrgm.html: functions, operators, GUC defaults, index support
- npm registry (`npm view`, `npm pack`, `npm audit` on a lock-only probe): versions, peers, engines, exports (react-router 8.5.3, @supabase/auth-js 2.119.2, @tanstack/query-core 5.108.4, @hookform/resolvers 7.0.9, create-vite 9.4.0 template)
- PyPI JSON API and OSV API (api.osv.dev) for Pillow and python-multipart advisories
- gsd-tools package-legitimacy check (npm + pypi)

### Secondary (MEDIUM confidence)
- https://supabase.com/docs/guides/auth/signout: scopes and access-token validity
- https://supabase.com/docs/reference/javascript/auth-admin-updateuserbyid: `ban_duration` example
- doc.deno.land AdminUserAttributes (supabase-js type docs): `ban_duration: "none"` lifts a ban
- https://community.owasp.org/attacks/CSV_Injection: dangerous leading characters and mitigation

### Tertiary (LOW confidence)
- GST 2.0 slab news coverage (tallysolutions.com, cleartax.in, business-standard.com): needs a CBIC notification check before any rate allow-list is fixed

## Metadata

**Confidence breakdown:**
- Standard stack: HIGH. Registry-verified pins, peer/engine checks, audit clean, legitimacy run.
- Architecture: HIGH for the backend (built on verified existing contracts and library source); MEDIUM for SPA component details (well-established patterns, partly from training).
- Pitfalls: HIGH. Most were found by reading the actual code/source (reason CHECK, GST CHECK, body-before-deps, rate limit, jsdom engine, TS 7 vs typescript-eslint).

**Research date:** 2026-12-09
**Valid until:** 2026-12-23 for npm pins (fast-moving; re-run the cooldown selection if installing later); 2027-01-08 for the backend patterns.
