---
phase: 02-catalogue-stock-admin-panel
plan: 12
subsystem: ui
tags: [react, react-hook-form, zod, react-query, vitest, object-url, optgroup]

requires:
  - phase: 02-catalogue-stock-admin-panel
    provides: 02-03 catalogue and stock API, 02-04 media route, 02-06 to 02-11 admin shell, shared list and form components, settings query
provides:
  - "Products screen at /products (the landing page): search, category/status/stock filters, five sorts, 25 per page, URL state, photo and stock badge"
  - "ProductFormPage at /products/new and /products/:productId: add, edit and hide a product with field-level server errors and a changed_elsewhere guard"
  - "AuthImage {imageId, size, alt, icon, px}: Bearer-fetched photo, Blob cached per image id, object URL per instance revoked on unmount"
  - "Switch {label, checked, onChange, hint}: role=switch with On/Off text"
  - "pages/categories/api.ts (CategoryOut, listCategories, categoriesKey, categoryOptions) and CategoryOptions (optgroup renderer)"
  - "pages/products/api.ts (types, productKeys, listProducts, getProduct, createProduct, updateProduct, invalidateProducts, imageIdFromUrl) and StockBadge"
  - "lib/format.ts: formatGst, parseGstInput (string-only)"
affects: [02-13, 02-14]

actuals:
  tokens: 26700
  tasks: 2
  commits: 2
plan_head_before: a9bd68d0623dd12b0a04b741ebc384bd5bc1dd7e
plan_head_after: b1e4c6160dcd8f4519719c239ed52d4124dc0b0e
commits: 2
status: complete

tech-stack:
  added: []
  patterns:
    - "Photos need the Bearer token, so AuthImage fetches the bytes through apiFetch and shows them from an object URL; the Blob is cached by image id (staleTime Infinity), each instance makes and revokes its own URL"
    - "Money and GST stay strings: parseMoneyInput / parseGstInput (string operations) on input, formatMoney / formatGst on display; counts use digit-only parseInt; no parseFloat in admin/src"
    - "A select whose options load after the form opens gets its saved value put back with setValue once the options exist"
    - "Create navigates only after reset() has made the form clean (effect on createdId and isDirty), so the unsaved-changes guard does not ask"
    - "FilterBar select accepts extraOptions (option/optgroup elements) after its plain options"

key-files:
  created:
    - admin/src/components/AuthImage.tsx
    - admin/src/components/AuthImage.test.tsx
    - admin/src/components/Switch.tsx
    - admin/src/pages/categories/api.ts
    - admin/src/pages/categories/CategoryOptions.tsx
    - admin/src/pages/products/api.ts
    - admin/src/pages/products/StockBadge.tsx
    - admin/src/pages/products/ProductsListPage.tsx
    - admin/src/pages/products/ProductsListPage.test.tsx
    - admin/src/pages/products/ProductFormPage.tsx
    - admin/src/pages/products/ProductFormPage.test.tsx
  modified:
    - admin/src/components/FilterBar.tsx
    - admin/src/lib/format.ts
    - admin/src/lib/format.test.ts
    - admin/src/router.tsx
    - admin/src/theme.css

key-decisions:
  - "The Low stock / Out of stock helper line sits directly under the filter bar rather than inside the Stock field, because a hint inside one filter would misalign the others in the flex row"
  - "Edit mode shows no side column yet; Photos, Stock and Stock history are added by Plan 02-13. Create mode shows the disabled Photos card"
  - "AuthImage with alt=\"\" is decorative (aria-hidden); the list uses it because the product name is written next to the photo"
  - "Category filter: each parent that has sub-categories is an optgroup that starts with 'All of {parent}' (the server includes sub-categories when a parent id is filtered); in the form parents with sub-categories are only group labels"

patterns-established:
  - "Page title for edit screens comes from the form (the product name, shown in the breadcrumb); loader states use a small Title component so the loader does not override it"

requirements-completed: [CAT-06, ADM-02]

duration: 60min
completed: 2026-12-09
---

# Phase 2 Plan 12: Products list and product form Summary

**The owner lands on a Products screen that finds any product by name, SKU, category, status or stock level (photo or emoji placeholder, stock badge, URL state), and can add, edit and hide products with every field checked, money kept as strings, field-level server errors and a block against overwriting another admin's change.**

## Performance

- **Duration:** about 60 min
- **Tasks:** 2 (task 1 tracer)
- **Commits:** 2 (measured from the ledger)

## Accomplishments
- Products list: 48px photo or emoji/neutral placeholder, name link (SKU as a second line below 768px), SKU, "Parent › Sub", price `₹1,234.50`, GST `18%` / `5.5%`, stock quantity with In stock / Low stock / Out of stock, Active/Hidden, last updated; sort by name (default), SKU, price, stock and updated; 25 per page; search, category (optgroups), status and stock filters all in the address bar; helper lines for Low stock (saved threshold from `["settings"]`) and Out of stock; both empty states, error state with "Try loading again", five skeleton rows, 60% rows while paging; horizontal scroll region with the name column sticky.
- AuthImage: Bearer fetch through `apiFetch`, Blob cached per image id, own object URL per instance revoked on unmount, spinner placeholder while loading, emoji or neutral image icon on failure or no photo; no retry on 4xx.
- Product form: all UI-SPEC fields and hints; SKU auto-upper-cased; Unit datalist; counter on Description from 1,800; `₹` and `%` affixes; price typed with `₹` and commas becomes `"1234.50"`; GST `"5"` becomes `"5.00"`; blank optionals sent as null; create sends opening stock, edit sends `expected_updated_at` and never `stock_qty`.
- Errors: 409 `sku_taken` and 422 `loc` and `category_not_leaf` land on their fields (focus moves there); anything else shows in a red Callout at the top; 409 `changed_elsewhere` shows "Reload product" and disables "Save product" until reloaded.
- Create page: disabled Photos card ("Save the product first, then add photos."), no Stock or History cards; after create the app goes to `/products/:id` with "Product added. You can now add photos."; "Back to products" asks "Leave without saving?" only when edited; "Show to retailers" is a `role="switch"` with On/Off text, turning it off and saving hides the product with no extra confirm.

## Task Commits

1. Task 1 (tracer): products list, photos, filters - `eb662a2`
2. Task 2: add and edit product form - `b1e4c61`

## Verification
- `npm --prefix admin run lint` exit 0 (existing react-hook-form "incompatible-library" warnings, one in Toast.test, and one new `set-state-in-effect` warning in AuthImage), `build` exit 0, `test` 15 files / 250 tests pass, `check:secrets` prints "no secrets found".
- `grep -rn parseFloat admin/src` finds nothing. Acceptance greps: `revokeObjectURL` in AuthImage, `optgroup` in categories/api.ts and CategoryOptions.tsx, "No products yet", "Low stock means", `role="switch"`, "Save the product first, then add photos.", "Reload product" all present.
- Tracer gate: the Task 1 verify (test, build) was re-run end to end after the slice was wired and passed before Task 2 started.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] Small additions to shared files not in files_modified**
- **Found during:** Task 1
- **Issue:** `FilterBar` could not render `<optgroup>` (the category filter needs it); a shared `<option>`/`<optgroup>` renderer is needed by both the list filter and the form select; display of the GST percent needed a string-only formatter; the Updated column and the placeholder need CSS.
- **Fix:** `FilterBar` select gains an optional `extraOptions` node; new `pages/categories/CategoryOptions.tsx`; `formatGst` and `parseGstInput` in `lib/format.ts` with tests; CSS appended to `theme.css`.
- **Files modified:** admin/src/components/FilterBar.tsx, admin/src/pages/categories/CategoryOptions.tsx, admin/src/lib/format.ts, admin/src/lib/format.test.ts, admin/src/theme.css
- **Commits:** eb662a2, b1e4c61

**2. [Rule 2 - Missing critical] "Updated" column added to the list**
- **Issue:** The plan lists "last updated" as a sort but gives no column, and the shared `DataTable` can only sort from a column header, so the sort would have been unreachable.
- **Fix:** Added a sortable "Updated" column (hidden below 1024px).
- **Commit:** eb662a2

**3. [Rule 1 - Bug] Category select lost its saved value on edit**
- **Found during:** Task 2 tests
- **Issue:** The category options load after the form opens; a select cannot hold a value with no option yet, so the edit page showed "Choose category" while the form state held the real category.
- **Fix:** Once the categories arrive the saved value is set again with `setValue` (not marked dirty). Tested.
- **Commit:** b1e4c61

**4. Helper text placement**
- The Low stock / Out of stock helper is placed under the filter bar, not inside the Stock field (see key decisions).

**5. TDD note**
- Task 2 is marked `tdd="true"`; tests were written alongside the implementation and committed together, not as a separate failing-test commit first.

## Known Stubs
None that block the plan goal. Two intentional hand-offs: the "Import from CSV" empty-state link points to `/import-export` (built in Plan 02-14, until then it shows the not-found page), and the create page's Photos card is a disabled placeholder by design (the real gallery is Plan 02-13). The list has no "Adjust stock" column yet (Plan 02-13, with its dialog).

## Threat Flags
None. T-02-42 (no float parsing of money, gated by grep), T-02-43 (`expected_updated_at` plus changed_elsewhere block) and T-02-44 (Blob cached per image id, object URL per instance revoked on unmount, Bearer token only) are mitigated and tested.

## Human checks still open
- Visual pass of the list at 360px, 768px and 1024px widths (column hiding, sticky name, SKU under the name) and of the two-column form layout.
- Real photo thumbnails once images exist (Plan 02-13 adds upload).

## Self-Check: PASSED
- Files exist: AuthImage.tsx, Switch.tsx, categories/api.ts, CategoryOptions.tsx, products/api.ts, StockBadge.tsx, ProductsListPage.tsx, ProductFormPage.tsx and their tests.
- Commits eb662a2 and b1e4c61 are ancestors of HEAD.
