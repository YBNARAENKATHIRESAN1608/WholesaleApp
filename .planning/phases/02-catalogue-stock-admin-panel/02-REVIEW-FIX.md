---
phase: 02-catalogue-stock-admin-panel
fixed_at: 2026-12-09T15:58:14Z
review_path: .planning/phases/02-catalogue-stock-admin-panel/02-REVIEW.md
iteration: 1
findings_in_scope: 12
fixed: 12
skipped: 0
status: all_fixed
---

# Phase 2: Code Review Fix Report

**Fixed at:** 2026-12-09T15:58:14Z
**Source review:** .planning/phases/02-catalogue-stock-admin-panel/02-REVIEW.md
**Iteration:** 1
**Scope:** Critical and Warning findings (CR-01, CR-02, WR-01 to WR-10). The Info findings (IN-01 to IN-09) were not changed.

**Summary:**
- Findings in scope: 12
- Fixed: 12. CR-01, CR-02 and WR-05 change concurrency logic, so a person should check them (see "Needs owner" below).
- Skipped: 0
- No schema change and no migration were needed. Migrations 0001 to 0003 are untouched.

| ID | Status | Commit |
|----|--------|--------|
| CR-01 | fixed: requires human verification | 41f8ea5 |
| CR-02 | fixed: requires human verification | 5980d24 |
| WR-01 | fixed | 286b066 |
| WR-02 | fixed | 8ed4c67 |
| WR-03 | fixed | a8f9de9 |
| WR-04 | fixed (needs-owner: try a real phone photo) | 1126edb |
| WR-05 | fixed: requires human verification | 02d3d6d |
| WR-06 | fixed | 98b8156 |
| WR-07 | fixed | ffbe3d7 |
| WR-08 | fixed | 73cb231 |
| WR-09 | fixed | 210fe6a |
| WR-10 | fixed | 72f3ea5 |

## Fixed Issues

### CR-01: CSV import overwrites live stock (and every other field) with stale export values

**Files modified:** `backend/app/services/csv_products.py`, `backend/tests/test_csv_products.py`, `admin/src/pages/import-export/api.ts`, `admin/src/pages/import-export/ImportExportPage.tsx`, `admin/src/pages/import-export/ImportExportPage.test.tsx`
**Commit:** 41f8ea5
**Applied fix:**
- The export adds a last column, `version`: the product's `updated_at` in UTC, to the microsecond.
- On import, an existing SKU whose `version` differs from the live `updated_at` is the row error `changed_since_export`, with the message "This product was changed in the app after you downloaded the file. Download a fresh file and re-apply your edits." Because import is all-or-nothing, the whole file is refused.
- A blank version on an existing SKU is the row error `version_required`. A value that is not a version is `invalid_version`. New SKUs need no version, and a file of only new products may leave the column out.
- Apply re-checks every version after the `FOR UPDATE` lock. A change saved between the check and the lock gives 409 `changed_elsewhere`, and so does a "new" SKU that someone created in the meantime.
- The dry run now returns `changes`, one entry per product: `{row, sku, action, fields: [{field, old, new}]}`. It is capped at 200 with `changes_truncated`. The Import/Export check step shows these changes in a table, for example "price 95.00 → 99.00; stock_qty 40 → 50" or "New product: price 50.00, stock_qty 24". The admin also gets `CSV_COLUMNS` (including `version`), a new instruction line, and the column list.
- Exporting a file and importing it untouched still gives 0 changes, and the tests check this.

### CR-02: Stale-edit detection (T-02-43) is silently advanced under unsaved edits

**Files modified:** `backend/app/services/stock.py`, `backend/app/routers/admin_catalogue.py`, `backend/app/services/accounts.py`, `backend/app/routers/admin_members.py`, `backend/tests/test_stock.py`, `backend/tests/test_admin_members.py`, `admin/src/lib/version.ts` (new), `admin/src/lib/version.test.ts` (new), `admin/src/pages/products/api.ts`, `admin/src/pages/products/AdjustStockDialog.tsx`, `admin/src/pages/products/StockCard.tsx`, `admin/src/pages/products/ProductFormPage.tsx`, `admin/src/pages/products/ProductFormPage.test.tsx`, `admin/src/pages/members/api.ts`, `admin/src/pages/members/AccountAccessCard.tsx`, `admin/src/pages/members/MemberFormPage.tsx`, `admin/src/pages/members/MemberFormPage.test.tsx`
**Commit:** 5980d24
**Applied fix:**
- Backend:
  - The stock-adjust response adds `previous_updated_at` and `updated_at`. The lock now uses `populate_existing`, so "previous" is the true value read under the lock.
  - The deactivate and activate responses add `previous_updated_at`.
- Product and member edit forms:
  - Each form keeps its own version in a ref. It is never read from the live cache.
  - The version moves on after the form's own save.
  - After a stock change or an access change made on the same page, the version moves on only if `previous_updated_at` equals the version the form holds. Otherwise the existing "changed by someone else, reload" Callout appears and Save is blocked.
  - Typed values are never reset.
- Stock dialog: it patches the cached product (stock, status, and the version only on a match) instead of re-fetching the detail under unsaved edits. Lists and history are still refreshed.
- `sameVersion()` compares timestamps to the microsecond, whatever UTC offset the server wrote.

### WR-01: A cell with more than 4,300 digits crashes the CSV check with a 500

**Files modified:** `backend/app/services/csv_products.py`, `backend/tests/test_csv_products.py`
**Commit:** 286b066
**Applied fix:** Whole-number cells are limited to 10 digits by the pattern, and `int()` is guarded as well. A cell of 5,000 nines in `moq`, `qty_step` or `stock_qty` is now an `invalid_number` row error.

### WR-02: The CSV round trip is not lossless for stock above 1,000,000

**Files modified:** `backend/app/services/csv_products.py`, `backend/tests/test_csv_products.py`
**Commit:** 8ed4c67
**Applied fix:** `stock_qty` on import now uses `stock.MAX_STOCK` (1,000,000,000), the same ceiling as an adjustment. A new round-trip test uses products with 5,000,000 and 1,000,000,000 in stock, and `1000000001` is refused.

### WR-03: The leaf-category rule is not enforced when a category with products gains a sub-category

**Files modified:** `backend/app/services/catalogue.py`, `backend/tests/test_admin_catalogue.py`, `admin/src/pages/categories/CategoryDialog.tsx`, `admin/src/pages/categories/CategoriesPage.test.tsx`
**Commit:** a8f9de9
**Applied fix:**
- `_require_top_level_parent` now refuses a parent that directly holds products, with 409 `category_has_products`. Both create and move go through it.
- The dialog says: "The parent category has products in it, so it cannot have sub-categories. Move its products to another category first."
- New tests cover create, move, and the UI copy.

### WR-04: Phone photos stored as multi-frame MPO JPEGs are refused as "animated"

**Files modified:** `backend/app/services/images.py`, `backend/tests/test_admin_images.py`
**Commit:** 1126edb
**Applied fix:**
- An MPO now uses its first (primary) frame, via `seek(0)`, and is decoded at reduced size like a JPEG.
- Multi-frame PNG and WebP are still refused as animated.
- A new test builds a 2-frame MPO and checks that the stored photo is the 800 x 600 primary frame.

### WR-05: Resetting a password triggers a false "changed by someone else" on the same edit page

**Files modified:** `backend/app/services/accounts.py`, `backend/app/routers/admin_members.py`, `backend/tests/test_admin_members.py`, `admin/src/pages/members/api.ts`, `admin/src/pages/members/AccountAccessCard.tsx`, `admin/src/pages/members/MemberFormPage.test.tsx`
**Commit:** 02d3d6d
**Applied fix:**
- `reset_password` now locks the account. It returns `previous_updated_at` and `updated_at` alongside the temporary password. The response still carries no other account data, and stays `no-store`.
- The edit page applies the same compare-before-advance rule as CR-02. Only the two versions and `must_change_password` go into the query cache, never the password.

### WR-06: CSV import writes only a summary audit row

**Files modified:** `backend/app/services/csv_products.py`, `backend/tests/test_csv_products.py`
**Commit:** 98b8156
**Applied fix:** Inside the savepoint, each created product gets a `product.import_create` audit row and each changed product a `product.import_update` row. Each row holds `{"sku": ..., "changed": {field: [old, new]}}`, built by `audit.changed_fields` and including `stock_qty`. The summary `product.import` row is kept.

### WR-07: `write_admin_env.py` uses a deny-list

**Files modified:** `backend/scripts/write_admin_env.py`, `backend/tests/test_write_admin_env.py` (new)
**Commit:** ffbe3d7
**Applied fix:**
- The script now uses an allow-list. It accepts only `sb_publishable_[A-Za-z0-9_-]+` or a JWT whose `role` is `anon`, and it still refuses the service key itself.
- Values are never printed.
- `main()` takes optional `settings` and `target`. The 16 unit tests use fake settings and a temporary file. The script was **not** run against the real settings.

### WR-08: `check-secrets.mjs` cannot detect a legacy `service_role` JWT

**Files modified:** `admin/scripts/check-secrets.mjs`, `admin/scripts/check-secrets.test.mjs` (new)
**Commit:** 73cb231
**Applied fix:**
- The check finds JWT-shaped strings (three base64url parts, with a payload starting `eyJ`), decodes the payload, and fails on `role: service_role`.
- The scan is exported as `findSecrets()` and covered by Vitest. The script runs only when called directly. Only pattern names are printed.
- `check-approved.mjs` was not touched.

### WR-09: Photo decoding has no concurrency bound

**Files modified:** `backend/app/services/images.py`, `backend/tests/test_admin_images.py`
**Commit:** 210fe6a
**Applied fix:**
- `process_upload` takes one of 2 slots of a module-level `threading.BoundedSemaphore`. If it waits more than 60 s, it answers 503 `images_busy`.
- Peak copies are lower:
  - EXIF rotation is applied in place.
  - RGB and RGBA images are shrunk before they are copied.
- Tests check that at most 2 decodes run at once, and that a timed-out wait gives 503.
- Judgement call: `MAX_PIXELS` stays at 40 MP rather than the 24 MP the review suggested. Lowering it would refuse more real phone photos, and the semaphore now bounds peak memory instead.

### WR-10: A flaky test in `SessionExpiredDialog.test.tsx`

**Files modified:** `admin/src/auth/SessionExpiredDialog.test.tsx`, `admin/src/test/setup.ts`, `admin/vite.config.ts`
**Commit:** 72f3ea5
**Applied fix:**
- The two navigation tests now wait for the new path and the form's removal in one `waitFor`.
- While checking stability, two more failures showed up, both only when the machine was under load:
  - the first `findBy` in `ProductsListPage.test.tsx` hit the 1 s default wait
  - a long form-typing test in `ProductFormPage.test.tsx` passed the 5 s test timeout
- To fix those, Testing Library's `asyncUtilTimeout` is now 3 s and Vitest's `testTimeout` is 20 s. Every test still waits for an exact state.

## Needs owner / human verification

1. **CR-01 with Excel.** Download the products CSV, open it in Excel, edit a price, choose Save As, then CSV UTF-8, and import it. The `version` cell (for example `2026-12-09T10:15:30.123456+00:00`) must survive. If Excel rewrites it, the import is refused with `invalid_version` or `changed_since_export`. That fails safe, but it would block the D-12 workflow, and the version format would then need to change.
2. **CR-01 and Phase 4.** From Phase 4, order reservations will move a product's `updated_at`. On a busy day, an export can go stale within minutes, so the owner should download just before editing. Any stock change made outside the ORM (raw SQL) must also update `updated_at`, or the version check cannot see it.
3. **CR-02 and WR-05.** Check by hand in two browser windows:
   - edit a product, adjust its stock, then save: this saves
   - another admin saves first, then you adjust stock: this shows "changed by someone else" and keeps your typed values
   - do the same for member deactivate, activate and password reset
4. **WR-04.** Upload a real phone photo with a depth or gain map. The 02-13 human check was never run.

## Verification

All of these ran in the **main checkout** at `D:\WholesaleApp`, on branch `gsd/phase-02-catalogue-stock-admin-panel`; no worktree was used.

- `backend/.venv/Scripts/python -m pytest backend/tests --require-db -q`: **648 passed**, 3 warnings, in 784.51 s. This ran after the last backend change (WR-09); WR-10 changed only admin test files.
- `backend/.venv/Scripts/python -m ruff check backend --no-cache`: **All checks passed!**
- `npm --prefix admin run lint`: **exit 0**, 0 errors and 6 warnings. All 6 warnings existed before these fixes: 4 × incompatible-library from react-hook-form `watch`, 1 × set-state-in-effect in AuthImage, 1 × globals in Toast.test.
- `npm --prefix admin run build`: **exit 0**.
- `npm --prefix admin run test`, three runs in a row on an otherwise idle machine: **362/362, 362/362, 362/362**.
- `npm --prefix admin run check:secrets`: **no secrets found**.
- `npm --prefix admin run check:approved`: **approved: ok**.
- `backend/.venv/Scripts/python backend/scripts/check_supabase.py` (live): **ALL CHECKS PASSED**, all 11 checks PASS.

---

_Fixed: 2026-12-09T15:58:14Z_
_Fixer: Claude (gsd-code-fixer)_
_Iteration: 1_
