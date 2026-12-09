---
phase: 02-catalogue-stock-admin-panel
reviewed: 2026-12-09T14:56:57Z
depth: standard
files_reviewed: 140
files_reviewed_list:
  - admin/.env.example
  - admin/.npmrc
  - admin/.oxlintrc.json
  - admin/README.md
  - admin/index.html
  - admin/package.json
  - admin/scripts/check-approved.mjs
  - admin/scripts/check-secrets.mjs
  - admin/src/auth/AuthProvider.tsx
  - admin/src/auth/ChangePasswordPage.test.tsx
  - admin/src/auth/ChangePasswordPage.tsx
  - admin/src/auth/LoginPage.test.tsx
  - admin/src/auth/LoginPage.tsx
  - admin/src/auth/SessionExpiredDialog.test.tsx
  - admin/src/auth/SessionExpiredDialog.tsx
  - admin/src/components/AppShell.test.tsx
  - admin/src/components/AppShell.tsx
  - admin/src/components/AuthImage.test.tsx
  - admin/src/components/AuthImage.tsx
  - admin/src/components/Badge.tsx
  - admin/src/components/Button.tsx
  - admin/src/components/Callout.tsx
  - admin/src/components/ConfirmDialog.test.tsx
  - admin/src/components/ConfirmDialog.tsx
  - admin/src/components/DataTable.test.tsx
  - admin/src/components/DataTable.tsx
  - admin/src/components/EmptyState.tsx
  - admin/src/components/ErrorState.tsx
  - admin/src/components/FilterBar.tsx
  - admin/src/components/FormField.tsx
  - admin/src/components/Icon.tsx
  - admin/src/components/ImageUpload.test.tsx
  - admin/src/components/ImageUpload.tsx
  - admin/src/components/LogoTile.tsx
  - admin/src/components/PageHeader.tsx
  - admin/src/components/Pagination.tsx
  - admin/src/components/PasswordInput.tsx
  - admin/src/components/Skeleton.tsx
  - admin/src/components/Spinner.tsx
  - admin/src/components/Switch.tsx
  - admin/src/components/TempPasswordDialog.test.tsx
  - admin/src/components/TempPasswordDialog.tsx
  - admin/src/components/Toast.test.tsx
  - admin/src/components/Toast.tsx
  - admin/src/hooks/usePageTitle.ts
  - admin/src/hooks/useUnsavedChangesGuard.ts
  - admin/src/lib/api.ts
  - admin/src/lib/formErrors.ts
  - admin/src/lib/format.test.ts
  - admin/src/lib/format.ts
  - admin/src/lib/gstStates.ts
  - admin/src/lib/phone.ts
  - admin/src/lib/supabase.ts
  - admin/src/main.tsx
  - admin/src/pages/NotFoundPage.tsx
  - admin/src/pages/categories/CategoriesPage.test.tsx
  - admin/src/pages/categories/CategoriesPage.tsx
  - admin/src/pages/categories/CategoryDialog.tsx
  - admin/src/pages/categories/CategoryOptions.tsx
  - admin/src/pages/categories/api.ts
  - admin/src/pages/import-export/ImportExportPage.test.tsx
  - admin/src/pages/import-export/ImportExportPage.tsx
  - admin/src/pages/import-export/api.ts
  - admin/src/pages/import-export/csvSniff.test.ts
  - admin/src/pages/import-export/csvSniff.ts
  - admin/src/pages/members/AccountAccessCard.tsx
  - admin/src/pages/members/MemberFormPage.test.tsx
  - admin/src/pages/members/MemberFormPage.tsx
  - admin/src/pages/members/MembersListPage.test.tsx
  - admin/src/pages/members/MembersListPage.tsx
  - admin/src/pages/members/api.ts
  - admin/src/pages/products/AdjustStockDialog.test.tsx
  - admin/src/pages/products/AdjustStockDialog.tsx
  - admin/src/pages/products/PhotosCard.test.tsx
  - admin/src/pages/products/PhotosCard.tsx
  - admin/src/pages/products/ProductFormPage.test.tsx
  - admin/src/pages/products/ProductFormPage.tsx
  - admin/src/pages/products/ProductsListPage.test.tsx
  - admin/src/pages/products/ProductsListPage.tsx
  - admin/src/pages/products/StockBadge.tsx
  - admin/src/pages/products/StockCard.tsx
  - admin/src/pages/products/StockHistoryCard.test.tsx
  - admin/src/pages/products/StockHistoryCard.tsx
  - admin/src/pages/products/api.ts
  - admin/src/pages/settings/SettingsPage.test.tsx
  - admin/src/pages/settings/SettingsPage.tsx
  - admin/src/pages/settings/api.ts
  - admin/src/router.tsx
  - admin/src/test/matchMedia.ts
  - admin/src/test/setup.ts
  - admin/src/test/supabaseFake.ts
  - admin/src/test/utils.tsx
  - admin/src/theme.css
  - admin/tsconfig.json
  - admin/vite.config.ts
  - backend/.env.example
  - backend/alembic/versions/0003_settings_thresholds_stock_reasons.py
  - backend/app/core/body.py
  - backend/app/core/config.py
  - backend/app/core/errors.py
  - backend/app/core/pagination.py
  - backend/app/core/ratelimit.py
  - backend/app/main.py
  - backend/app/models/catalogue.py
  - backend/app/models/commerce.py
  - backend/app/models/engagement.py
  - backend/app/routers/admin_catalogue.py
  - backend/app/routers/admin_csv.py
  - backend/app/routers/admin_images.py
  - backend/app/routers/admin_members.py
  - backend/app/routers/admin_settings.py
  - backend/app/routers/catalogue.py
  - backend/app/routers/media.py
  - backend/app/services/accounts.py
  - backend/app/services/audit.py
  - backend/app/services/auth_admin.py
  - backend/app/services/catalogue.py
  - backend/app/services/csv_products.py
  - backend/app/services/gst_states.py
  - backend/app/services/images.py
  - backend/app/services/passwords.py
  - backend/app/services/stock.py
  - backend/approved-packages.txt
  - backend/constraints.txt
  - backend/requirements.txt
  - backend/scripts/check_supabase.py
  - backend/scripts/write_admin_env.py
  - backend/tests/fakes.py
  - backend/tests/test_admin_catalogue.py
  - backend/tests/test_admin_images.py
  - backend/tests/test_admin_members.py
  - backend/tests/test_admin_settings.py
  - backend/tests/test_auth_admin.py
  - backend/tests/test_check_supabase.py
  - backend/tests/test_csv_products.py
  - backend/tests/test_deny_by_default.py
  - backend/tests/test_media.py
  - backend/tests/test_member_catalogue.py
  - backend/tests/test_schema.py
  - backend/tests/test_stock.py
findings:
  critical: 2
  warning: 10
  info: 9
  total: 21
  necessity: 1
status: issues_found
---

# Phase 2: Code Review Report

**Reviewed:** 2026-12-09T14:56:57Z
**Depth:** standard (with cross-file tracing on the security paths)
**Files Reviewed:** 140
**Status:** issues_found

## Summary

I reviewed all 140 backend and admin files changed on `gsd/phase-02-catalogue-stock-admin-panel` against `master`. I traced the security paths across files: routers to services to models, and the admin's api.ts to AuthProvider to the forms.

**What held up when checked:**

- **Authorisation.** Every new route is under the deny-by-default parent. Every `/admin/*` router carries `require_admin`, and the member and media routes carry `get_current_user`, so the must-change gate applies. The walker tests (`test_deny_by_default.py`) now prove the must-change gate on every route except `POST /me/password`.
- **Member visibility.** List, detail, search and `/media` share one builder, `member_visible_products`.
- **Temporary passwords.** They are generated with `secrets`. They are returned only with `Cache-Control: no-store`. They are never passed to `audit.record` or the logger, and are kept out of the React Query cache (plain calls, component state only).
- **Supabase Admin calls.** Error messages carry only the method, a path template and the status code.
- **Stock.** Adjustments lock the row (`FOR UPDATE`), check that stock never goes below 0 (a CHECK constraint backs this), and write the ledger and audit rows in the same commit.
- **Money and GST.** They are `Decimal` on the server and strings in the browser. `Number()` is used for display only.
- **Media path traversal.** It is not possible: the id is a UUID, the path is read from the database, and it is resolved and checked with `is_relative_to`.
- **Media rate limit.** It is checked in middleware before authentication.
- **Login return path.** It comes from router state, not the URL, and the guard rejects `//` and `/\`.
- **XSS.** There is no `dangerouslySetInnerHTML` or `innerHTML` anywhere in `admin/src`.

**Main problems:**

1. CSV import silently overwrites stock, and every other column, with whatever the exported file held when it was downloaded. That is a lost update by design (CR-01).
2. The optimistic-concurrency guard (T-02-43) is defeated whenever the edit page's cached record is refreshed under unsaved edits. The 02-13 re-fetch after a stock change is exactly that case (CR-02). As requested, I assessed it: it does weaken stale-edit detection, and it turns a narrow race into a silent overwrite of another admin's edits, prices included.
3. Several CSV round-trip and robustness gaps:
   - a 500 on a very long number
   - stock above 1,000,000 can be exported but not imported back
   - non-leaf categories break every import
4. Phone JPEGs in MPO form are refused.
5. Two weak spots in the secret guards (`write_admin_env.py` and `check-secrets.mjs`).
6. One flaky Vitest test: it failed 2 of my 4 runs of `npm --prefix admin run test`.

I confirmed WR-01 and WR-04 by running small probes against the real modules (Python 3.12.10, Pillow 13.0.0).

## Narrative Findings (AI reviewer)

## Critical Issues

### CR-01: CSV import overwrites live stock (and every other field) with stale export values

**File:** `backend/app/services/csv_products.py:164`, `:568-579`, `:516-519`
**Issue:** The export writes the current `stock_qty` (line 164). On import, any existing SKU whose file `stock_qty` differs from the live value gets the stock **set** to the file value, with a `csv_import` ledger row (lines 573-578). The same happens to name, price, MRP, GST and the other columns (lines 569-572). The file carries no version, export timestamp or expected-value column. So the designed workflow (D-12: export, edit prices in Excel, import back) reverts every change made since the download:
- stock adjustments by other admins, and from Phase 4, order reservations
- price edits made in the panel

Nothing warns the admin. The dry run only reports counts (`summary.update`); it does not say "stock 40 becomes 50 for SKU X", so the owner cannot spot it. The result is silent inventory corruption, which leads to overselling in Phase 4, and silent price rollbacks. The ledger shows what happened only after the fact.
**Why it matters:** Prices and stock are the two server-authoritative values in this system. A routine admin round trip quietly undoes other people's changes.
**Fix:** Make import compare against the values the file was exported from, not the live ones. For example:
```python
# export: add a read-only column with the row version
COLUMNS = (..., "is_active", "updated_at")   # ISO string, ignored by _differs
# import, inside apply under FOR UPDATE:
if values["updated_at"] is not None and _as_utc(parse(values["updated_at"])) != _as_utc(product.updated_at):
    problems.error(item.row, "updated_at", "changed_elsewhere",
                   f"{product.sku} was changed after this file was exported. Export again.")
```
At the very least, do two things:
- treat `stock_qty` for **existing** SKUs as "set only when the admin changed it from the exported value" (export `stock_qty` and a hidden `stock_qty_exported`, and apply the difference)
- list every per-row stock and price change in the dry-run result, so the owner sees them before confirming

### CR-02: Stale-edit detection (T-02-43) is silently advanced under unsaved edits, so other admins' changes are overwritten

**File:** `admin/src/pages/products/AdjustStockDialog.tsx:164`, `admin/src/pages/products/api.ts:154-159`, `admin/src/pages/products/ProductFormPage.tsx:193-210`, `:331-337`; `admin/src/pages/members/AccountAccessCard.tsx:60-63`, `admin/src/pages/members/MemberFormPage.tsx:276-279`; server side `backend/app/services/stock.py:59` (plus `TimestampMixin.updated_at onupdate=func.now()`, `backend/app/models/base.py:30`)
**Issue:** The edit page sends `expected_updated_at: existing.updated_at`, where `existing` is the live React Query detail entry. `refetchOnWindowFocus: false` and `staleTime: Infinity` stop background refetches. But after a stock adjustment, `invalidateProducts(queryClient, product.id)` invalidates the **active** detail query. Invalidating an active query refetches it even with `staleTime: Infinity`. The refetch replaces `existing` with whatever the server holds now: this admin's stock change, **and any field edits another admin saved since the page opened**. The form is deliberately not reset, so the admin's typed values stay. `fieldsFrom` then sends **every** field, not just the dirty ones, with the new `updated_at`. The server sees a matching version and saves, overwriting the other admin's price or name edit without a 409.

Members have the same defect: deactivate or activate calls `accountChanged`, which runs `setQueryData(memberKeys.one(id), updated)` with the server's full current row. That moves `account.updated_at` forward under unsaved edits. Then `save()` sends every field (MemberFormPage.tsx:276-279).

The 02-13 SUMMARY deviation 2 traded a false 409 for this silent lost update.
**Why it matters:** T-02-43 is the only guard against two admins overwriting each other. It is now off whenever the editing admin also adjusts stock or changes access, which happens often on the edit page. Price is one of the overwritten fields.
**Fix:** Advance the version only when nothing else changed in between (compare and advance). Return the previous and new versions from the stock route, and patch the cache instead of refetching:
```python
# admin_catalogue.py StockAdjustmentOut
updated_at_before: datetime
updated_at: datetime
```
```ts
// AdjustStockDialog.tsx
const result = await adjustStock(product.id, body);
queryClient.setQueryData<ProductDetailAdminOut>(productKeys.detail(product.id), (old) =>
  old && old.updated_at === result.updated_at_before
    ? { ...old, stock_qty: result.stock_qty, stock_status: result.stock_status, updated_at: result.updated_at }
    : old, // someone else changed it: keep the old version so Save gets 409
);
void queryClient.invalidateQueries({ queryKey: productKeys.all }); // lists only
```
Apply the same compare-before-advance rule in `AccountAccessCard.accountChanged`. A simpler alternative is to keep the version the form was **opened** with in a ref inside the form. Do not read it from the live cache entry. Advance it only after this form's own successful save.

## Warnings

### WR-01: A cell with more than 4,300 digits crashes the CSV check with a 500

**File:** `backend/app/services/csv_products.py:229-235` (`_whole`)
**Issue:** `_WHOLE_RE` accepts any run of digits, and then `int(cell)` is called. On Python 3.12, `int()` raises `ValueError` ("Exceeds the limit (4300 digits)"). `_parse_cell` only catches `_Bad`, so the exception escapes `check_products_csv` and the request becomes a generic 500. I confirmed this with a probe: a `moq` cell of 5,000 nines gives `UNCAUGHT ValueError`. The owner gets "Something went wrong" instead of a row and column error. The same path runs for `stock_qty`, `moq` and `qty_step`.
**Fix:** Bound the length before converting:
```python
_WHOLE_RE = re.compile(r"^[0-9]{1,10}$")
```
Or catch `ValueError` in `_whole` and raise `_Bad("invalid_number", ...)`.

### WR-02: The CSV round trip is not lossless for stock above 1,000,000

**File:** `backend/app/services/csv_products.py:115`, `:318-319`; `backend/app/services/stock.py:23`, `:56`
**Issue:** Stock adjustments allow totals up to `MAX_STOCK = 1_000_000_000`: repeated `add`s of up to 1,000,000 each. The export writes that value as it is, but import refuses `stock_qty` above `MAX_NUMBER = 1_000_000` with `invalid_number`. Import is all-or-nothing (D-11), so one such product makes every re-import of an unedited export fail. This breaks D-12.
**Fix:** Use one shared limit for the import range and the stock ceiling (`_whole(column, cell, 0, stock.MAX_STOCK)` for `stock_qty`). Or cap adjustments at `MAX_NUMBER`. A round-trip test should include a product with stock above 1,000,000.

### WR-03: The leaf-category rule is not enforced when a category with products gains a sub-category, which breaks every later CSV import

**File:** `backend/app/services/catalogue.py:422-428`, `:431-434`, `:489-495`; `backend/app/services/csv_products.py:433-440`
**Issue:** Products may only sit in a leaf category (`_require_leaf_category`). But `create_category` with `parent_id=P`, and `update_category` moving a category under `P`, only check that `P` is top-level. They do not check whether `P` already holds products. After that:
- `P`'s products sit in a non-leaf category
- the export writes their `category_slug=P`
- the import refuses each of those rows with `category_not_leaf`, and because import is all-or-nothing, **no** import of an exported file succeeds until someone moves those products by hand

**Fix:** In `_require_top_level_parent` (or the callers), refuse a parent that directly holds products:
```python
if db.scalar(select(exists().where(Product.category_id == parent_id))):
    raise ApiError(422, "Move this category's products into a sub-category first", "category_has_products")
```

### WR-04: Phone photos stored as multi-frame MPO JPEGs are refused as "animated"

**File:** `backend/app/services/images.py:161-162`
**Issue:** Pillow opens many camera JPEGs as `MPO`, for example ones with a gain map, depth map or preview image. `n_frames` is then 2 or more, and the upload is refused with 415 "Upload a JPEG, PNG or WebP photo". I confirmed this with a probe: a 2-frame MPO gives `refused UnsupportedImage animated images are not accepted`, while a single-frame MPO is accepted. The owner will see this on real phone photos (the human check in 02-13 was not run).
**Fix:** Refuse multi-frame images only for formats where frames mean animation, and use the first frame of an MPO:
```python
if image.format == "MPO":
    image.seek(0)
elif getattr(image, "n_frames", 1) > 1:
    raise UnsupportedImage("animated images are not accepted")
```

### WR-05: Resetting a password triggers a false "changed by someone else" on the same edit page

**File:** `backend/app/services/accounts.py:213-219`; `admin/src/pages/members/AccountAccessCard.tsx:65-83`
**Issue:** When `must_change_password` was false, `reset_password` sets it to true and commits, which bumps `profiles.updated_at`. The reset response holds only the temporary password, and `onReset` does not update the cached member. The next **Save** on that page sends the old `expected_updated_at`, gets a 409 `changed_elsewhere`, and the only offered action, "Reload member", throws away the admin's edits.
**Fix:** Return the updated `MemberOut` alongside `temporary_password`, and patch the cache with the compare-and-advance rule from CR-02. Or make the reset write in a way that does not touch the version that detail edits use.

### WR-06: CSV import writes only a summary audit row, so price and GST changes made by import cannot be traced

**File:** `backend/app/services/csv_products.py:584-596`
**Issue:** D-02 requires an `audit_log` row with details for every create and update. A bulk import that reprices hundreds of products records only `{"created": n, "updated": m, ...}` with `entity_id=None`. The stock ledger keeps per-product rows, but price, MRP, GST, name and category changes have no before/after anywhere. The same panel's product edit does record `audit.changed_fields` (catalogue.py:278-282).
**Fix:** Inside the savepoint, record one `product.import_update` / `product.import_create` row per changed product, with `audit.changed_fields(before, after)`. Keep the summary row as well.

### WR-07: `write_admin_env.py` uses a deny-list, so an unknown secret placed in the anon-key slot is copied into the browser bundle

**File:** `backend/scripts/write_admin_env.py:74-77`
**Issue:** The script refuses only these values:
- `sb_secret_…`
- a JWT whose role is `service_role`
- a value equal to the service key

Anything else is written to `admin/.env.local` and so shipped in the public JS. Examples: the legacy JWT signing secret, the DB password, a mistyped key, or a future secret-key format. Its job is to guarantee "public values only", which needs an allow-list.
**Fix:**
```python
role = _jwt_role(anon_key)
if not (anon_key.startswith("sb_publishable_") or role == "anon"):
    return _refuse("SUPABASE_ANON_KEY is not a publishable/anon key.")
```

### WR-08: `check-secrets.mjs` cannot detect a legacy `service_role` JWT in the bundle

**File:** `admin/scripts/check-secrets.mjs:13-18`
**Issue:** All four patterns are plain text. A legacy Supabase service key is a JWT (`eyJ…`), and its `"role":"service_role"` claim is base64url-encoded, so `/service_role/` never matches it. A service JWT pasted into `VITE_SUPABASE_ANON_KEY` would pass `check:secrets`. `write_admin_env.py` decodes JWTs, but `.env.example` also tells people to fill in the values by hand.
**Fix:** Find JWT-shaped strings in `dist/`, decode the payload, and fail on `role === "service_role"`:
```js
for (const m of text.matchAll(/eyJ[A-Za-z0-9_-]+\.([A-Za-z0-9_-]+)\.[A-Za-z0-9_-]+/g)) {
  try { if (JSON.parse(Buffer.from(m[1], "base64url").toString()).role === "service_role") hit(file, "service_role JWT"); } catch {}
}
```

### WR-09: Photo decoding has no concurrency bound and copies a 40-megapixel image several times in memory

**File:** `backend/app/services/images.py:133`, `:150-173`; `backend/app/routers/admin_images.py:71`
**Issue:** `MAX_PIXELS = 40_000_000` is checked, but a highly compressible 40 MP PNG fits easily in the 8 MiB cap. Decoding it allocates about 160 MB (RGBA). `exif_transpose` and `convert` then each make another full-size copy. Uploads run in Starlette's threadpool, about 40 workers, with no semaphore. A handful of parallel uploads from one admin session can push the single VPS, which also runs Postgres, into the OOM killer.
**Fix:** Allow one or two decodes at a time with a module-level `threading.BoundedSemaphore(2)` around `process_upload`. Lower `MAX_PIXELS` to what phone photos need (about 24 MP). Call `full.thumbnail` / `draft` before `exif_transpose` where the format allows it.

### WR-10: A flaky test in `SessionExpiredDialog.test.tsx` makes the admin suite unreliable

**File:** `admin/src/auth/SessionExpiredDialog.test.tsx:209-210`
**Issue:** The test waits for `router.state.location.pathname` to change and then checks **synchronously** that the form has gone. React has not always re-rendered by then. It failed 2 of my 4 runs of `npm --prefix admin run test` ("expected document not to contain element, found <input value="Rice 5kg">"). A red run that passes on retry teaches people to ignore red runs.
**Fix:**
```ts
await waitFor(() => expect(screen.queryByLabelText("Product name")).not.toBeInTheDocument());
```

## Info

### IN-01: The route body caps are hard-coded and ignore the configurable settings

**File:** `backend/app/routers/admin_images.py:28-29`, `:55`; `backend/app/routers/admin_csv.py:26-27`, `:45`
**Issue:** `max_body_size` uses module constants (8 MiB and 2 MiB, plus 1 MiB of margin), while the handlers read `settings.MEDIA_MAX_IMAGE_BYTES` / `CSV_MAX_BYTES`. If either setting is raised, the route limit still refuses larger bodies first, with a generic error.
**Fix:** Derive both from one source: settings, or a constant that Settings validates against.

### IN-02: The query cache is not cleared when the session ends outside an explicit sign-out

**File:** `admin/src/auth/AuthProvider.tsx:124-128`, `:163-164`
**Issue:** These two paths set `signed-out` without calling `queryClient.clear()`:
- the `SIGNED_OUT` listener (refresh failure)
- the "session expired, no dirty form" branch

The member list, settings and similar data stay in memory for whoever signs in next in that tab.
**Fix:** Call `queryClient.clear()` in both branches.

### IN-03: Photos are cacheable on disk for a day

**File:** `backend/app/routers/media.py:355-359`
**Issue:** `Cache-Control: private, max-age=86400` lets the browser keep product photos in its disk cache after sign-out, for example on a shared PC. This matters little for catalogue photos, but it goes against "nobody without a login sees anything".
**Fix:** Send `private, no-store` (or a short `max-age`) for the admin panel. The `AuthImage` Blob cache already avoids repeat fetches within a session.

### IN-04: 403 responses in the middle of a session are not fed back into the auth state

**File:** `admin/src/lib/api.ts:82-90`; `admin/src/auth/AuthProvider.tsx:170-200`
**Issue:** These codes, when they arrive after start-up, surface only as the generic "We could not save" message, and the shell stays in the `admin` state:
- `password_change_required` (for example, another admin reset this admin's password and they re-signed in through SessionExpiredDialog with the temporary password)
- `account_inactive`
- `admin_required`

`reauthSignIn` also does not call `recheck()`.
**Fix:** In `request()`, map these 403 codes to an auth-state event, so the shell sends the admin to `/change-password` or `/login`. Call `recheck()` after a re-sign-in.

### IN-05: Demoting an admin to member through the API can leave a member without the required fields

**File:** `backend/app/services/accounts.py:393-396`
**Issue:** `cleared` only checks required fields that are present in the request and null. A PATCH of `{"role": "member"}` alone demotes an admin with no business name, phone or state code. The panel always sends every field, so only direct API calls are affected.
**Fix:** When `role == "member"`, check the merged values (`values.get(name, getattr(target, name))`).

### IN-06: The CSV download link's object URL is revoked straight after `click()`

**File:** `admin/src/pages/import-export/api.ts:49-60`
**Issue:** Some browsers (older Firefox and Safari) start the download asynchronously, and revoking at once can abort it.
**Fix:** `setTimeout(() => URL.revokeObjectURL(url), 0)` (or a few seconds).

### IN-07: Every `IntegrityError` is reported as `sku_taken` or `changed_elsewhere`

**File:** `backend/app/services/catalogue.py:208-209`, `:284-285`; `backend/app/services/csv_products.py:598-605`
**Issue:** A CHECK or foreign-key violation would show up as "SKU already exists" or "changed by someone else". Today Pydantic blocks those inputs, but a future column rule would give a misleading message.
**Fix:** Check `exc.orig.diag.constraint_name` and map only the SKU unique index to `sku_taken`; re-raise anything else.

### IN-08: Already-defended-elsewhere: the services re-validate what the only caller's Pydantic models already guarantee

**File:** `backend/app/services/stock.py:42-48`; `backend/app/services/catalogue.py:177-180`, `:258-265`, `:484-486`; `backend/app/services/accounts.py:129-134`, `:385-386`
**Category:** necessity
**Issue:** Each service function has exactly one caller, the router, which passes a validated model. The services repeat checks that those models already guarantee:
- the stock `quantity < 0` check (the model has `Field(ge=0)`, admin_catalogue.py:197)
- SKU re-normalisation (`_sku` validator, admin_catalogue.py:112-115)
- the "cannot be cleared" checks (`_no_clearing`, admin_catalogue.py:136-144, :182-190)
- username and phone re-normalisation (admin_members.py:92-95, :116-119)

The only other direct call is one test (`tests/test_admin_members.py:547`), and it also passes a validated model. These could be a deliberate service-layer safety net, so this is a judgment call. The cost is two copies of each rule that can drift apart. For example, the stock check's message differs from Pydantic's.
**Fix:** Either type the service parameters as the Pydantic models and drop the duplicate checks, or write down that the service layer re-validates on purpose because it is a public seam.

### IN-09: The admin panel has no Content-Security-Policy

**File:** `admin/index.html:1-12`
**Issue:** The Supabase session (access and refresh token) is in `sessionStorage`. React escapes output and there is no `dangerouslySetInnerHTML`, but a CSP is the backstop that stops an injected script from reading the token.
**Fix:** Add a strict CSP, either as a meta tag now or a Caddy header in Phase 5: `default-src 'self'; connect-src 'self' <api> <supabase>; img-src 'self' blob:; script-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'`.

---

_Reviewed: 2026-12-09T14:56:57Z_
_Reviewer: Claude (gsd-code-reviewer)_
_Depth: standard_
