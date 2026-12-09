---
phase: 02-catalogue-stock-admin-panel
plan: 13
subsystem: ui
tags: [react, react-query, dialog, file-upload, optimistic-update, vitest]

requires:
  - phase: 02-catalogue-stock-admin-panel
    provides: 02-03 stock API, 02-04 images API, 02-12 products list and product form, AuthImage, ConfirmDialog, DataTable, Pagination
provides:
  - "AdjustStockDialog {product, onClose}: add, remove or set exact count, required reason, optional note, live preview, server refusals inside the dialog"
  - "StockCard: read-only stock number, status badge, low-stock and minimum-order helper lines, Adjust stock button"
  - "StockHistoryCard {productId}: signed changes, reason labels, who and when, 10 per page, empty, loading and error states"
  - "ImageUpload {remaining, onFiles, disabled}: shared Add photo tile, picker plus drag and drop, type and 8 MB pre-check"
  - "PhotosCard {product}: up to 5 photos, sequential uploads, optimistic reorder with rollback, confirmed removal"
  - "api.ts: adjustStock, listMovements, uploadImage, deleteImage, reorderImages, putProductImages, setProductImages, productKeys.movements"
  - "Adjust stock button in the Actions column of the Products list"
affects: [02-14]

actuals:
  tokens: 21900
  tasks: 3
  commits: 3
plan_head_before: 8a9cdbe1aab781238add698fab6fd8d599352b16
plan_head_after: 86c3c8627fc524be8f708e04f8fd31007c6e32e2
commits: 3
status: complete

tech-stack:
  added: []
  patterns:
    - "A dialog that owns a form is rendered only while it should be open and opens itself with showModal() in a layout effect; closing goes through dialog.close() so the browser returns focus to the opener, and the native close event tells the parent to stop rendering it"
    - "Photo changes update the cached product detail with setQueryData (putProductImages) and refresh only the lists, so the product's own updated_at, and with it the changed-elsewhere check, is not moved forward"
    - "Optimistic reorder: show the new order at once, send it, put the previous order back and toast an error if the server refuses; focus is put back on the moved photo's button (or its twin at an end)"
    - "Sequential uploads: a for-loop awaits each POST; per-file failures are collected and the loop continues"

key-files:
  created:
    - admin/src/pages/products/AdjustStockDialog.tsx
    - admin/src/pages/products/AdjustStockDialog.test.tsx
    - admin/src/pages/products/StockCard.tsx
    - admin/src/pages/products/StockHistoryCard.tsx
    - admin/src/pages/products/StockHistoryCard.test.tsx
    - admin/src/pages/products/PhotosCard.tsx
    - admin/src/pages/products/PhotosCard.test.tsx
    - admin/src/components/ImageUpload.tsx
    - admin/src/components/ImageUpload.test.tsx
  modified:
    - admin/src/pages/products/api.ts
    - admin/src/pages/products/ProductFormPage.tsx
    - admin/src/pages/products/ProductsListPage.tsx
    - admin/src/components/DataTable.tsx
    - admin/src/theme.css

key-decisions:
  - "After a stock adjustment the product detail is refetched (invalidated), because the server bumps the product's updated_at on a stock change; without that the next Save product would wrongly say 'changed by someone else'. The cost is that an edit made by someone else between the page opening and the stock change is no longer detected by this tab"
  - "Photo changes do not refetch the product detail: the server does not touch the product's updated_at for photos, so the cache is patched in place and the changed-elsewhere check stays exact (T-02-43)"
  - "ImageUpload does the type, size and free-slot checks itself and hands back {accepted, refused, skipped}; the card only shows the messages and the warning toast"
  - "Move buttons stay clickable-but-ignored while a reorder or removal is in flight (instead of being disabled) so keyboard focus is never lost on a disabled button"
  - "The 'N photos were not added' toast reads '1 photo was not added' for a single skipped file"

patterns-established:
  - "Edit page side column order: Photos, Stock, Stock history; the create page keeps only the disabled Photos card"

requirements-completed: [STK-01, CAT-06, ADM-02]

duration: 15min
completed: 2026-12-09
---

# Phase 2 Plan 13: Stock and photos screens Summary

**The owner adjusts a product's stock with a reason (add, remove or set exact count, never below 0) from the list or the product page, reads every change in a per-product stock history, and adds, reorders and removes up to five server-resized photos per product.**

## Performance

- **Duration:** about 15 min
- **Tasks:** 3 (1 tracer, 2 auto/TDD)
- **Files modified:** 14 (9 created)

## Accomplishments

- Adjust stock dialog (480px): "What are you doing?" radios, Quantity relabelled per mode, a polite live preview ("Stock after this change: 25"), red "below 0" and "same as current" messages that disable Save, required Reason, 500-character Note with counter and an "Other" hint, "Keep current stock" closes without a request. 409 `stock_negative` and 422 `stock_unchanged` show inside the dialog with the inputs kept. Success closes, toasts "Stock updated. {name} now has {n}." and refreshes the list row, the Stock card and the history.
- Stock card (edit page) with the 28px count, "In stock now", status badge and the D-21 helper lines; "Adjust stock for {name}" button on every Products list row.
- Stock history: When (India time), signed Change in green or red, Stock after, Reason label (all 11 codes), Note clamped to 3 lines with the full text in `title`, By; 10 per page; "No stock changes yet", 3 skeleton rows and a small "Try loading again" error inside the card.
- ImageUpload (ADM-02) and PhotosCard: placeholder tile at 0, "Main photo" badge, "n of 5 photos", Add tile replaced at 5 by "You have added the maximum of 5 photos.", sequential uploads with an "Uploading…" tile, per-file refusal messages with the other files continuing, skipped-files warning toast, earlier/later buttons (disabled at the ends) with optimistic save, rollback, announcement and focus kept, and "Remove this photo?" with "Keep photo" focused first.

## Task Commits

1. **Task 1 (tracer): adjust stock with a reason from the list and the product page** - `40ae063`
2. **Task 2: stock history card** - `1e740c6`
3. **Task 3: product photos card with upload, move and remove** - `86c3c86`

Tracer gate (auto mode): `npm test` and `npm run build` re-run after Task 1, both passed, then expansion continued.

## Verification

- `npm --prefix admin run lint` exit 0 (only the 6 warnings that existed before this plan)
- `npm --prefix admin run build` exit 0
- `npm --prefix admin run test` exit 0: 19 files, 289 tests (39 new: Adjust stock 9, Stock history 6, ImageUpload 8, Photos card 16)
- `npm --prefix admin run check:secrets` prints "no secrets found"
- Acceptance greps all return 1 or more (Stock after this change, Keep current stock, Adjust stock for, No stock changes yet, Stock count correction, stock-movements, Main photo, maximum of 5 photos, image/jpeg,image/png,image/webp, PhotosCard)

## Decisions Made

See `key-decisions` above.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] DataTable could only show 5 skeleton rows**
- **Found during:** Task 2
- **Issue:** UI-SPEC wants 3 skeleton rows in Stock history; the shared DataTable had a fixed 5.
- **Fix:** Added an optional `skeletonRows` prop (default 5, so every other table is unchanged).
- **Files modified:** admin/src/components/DataTable.tsx
- **Commit:** 40ae063

**2. [Rule 1 - Bug] Stock change made the open form think another admin had edited the product**
- **Found during:** Task 1
- **Issue:** The server bumps `updated_at` on a stock change, so Save product after Adjust stock would have been refused with "changed by someone else".
- **Fix:** The product detail is invalidated after an adjustment so the form carries the new version (edits typed in the form are kept; the form is not reset). Photo changes patch the cache in place instead, because the server does not bump `updated_at` for photos.
- **Files modified:** admin/src/pages/products/AdjustStockDialog.tsx, admin/src/pages/products/api.ts
- **Commit:** 40ae063, 86c3c86

**3. [Rule 2 - Missing] Added small shared UI classes**
- `.button-small`, `.icon-button`, `.add-tile`, `.photo-*`, `.radio-*`, `.stock-*`, `.change-up/down`, `.cell-note` in theme.css, since none existed for these elements.

---

**Total deviations:** 3 auto-fixed (1 Rule 1, 1 Rule 2, 1 Rule 3). **Impact:** none on scope.

## Issues Encountered

None.

## Known Stubs

None.

## Human check (deferred)

The plan's `<human-check>` (real phone photos incl. portrait EXIF, two-tab concurrent edit, visual wrap of a 500-character note) needs a person with the API and panel running; it was not performed here. The tests cover the logic: 500-character note keeps the full text in `title` and uses the 3-line clamp class, and the changed-elsewhere guard is unchanged from Plan 02-12.

## Next Phase Readiness

Plan 02-14 can build on `ImageUpload` and the stock and photo helpers in `pages/products/api.ts`. No blockers.

## Self-Check: PASSED

- All 9 created files exist; commits `40ae063`, `1e740c6`, `86c3c86` are ancestors of HEAD.
