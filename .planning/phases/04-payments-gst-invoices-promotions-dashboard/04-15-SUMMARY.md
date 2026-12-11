---
phase: 04-payments-gst-invoices-promotions-dashboard
plan: 15
subsystem: admin-promotions
tags: [admin, promotions, featured, product-of-the-day, dialog, react]
status: complete

requires:
  - phase: 04-payments-gst-invoices-promotions-dashboard
    provides: featured API under /admin/promotions/featured with 409 overlap, 422 product_inactive / invalid_date_range (04-06); Promotions page, SegmentedTabs, EntityPicker, api.ts helpers (04-14)
provides:
  - "Featured products" tab on /promotions (?tab=featured) with its own primary button "Add featured product"
  - Featured table (25 a page, Product / Type / Label / Dates / Status / Show) with Show switch, rollback and toasts, and the always-visible label note
  - FeaturedDialog (480 wide): add, edit, remove; overlap Callout; validation; Leave without saving? guard
  - api.ts helpers putFeaturedInLists, overlapProductName, overlapMessage
affects: [04-21]

plan_head_before: e19975f61df8b3178ae54829365ecafc3d91383a
plan_head_after: a53f50fb7ba157210edd38dbfe0fa8ac7269316d
actuals:
  tokens: 14500
  tasks: 2
  commits: 3

tech-stack:
  added: []
  patterns:
    - "Dialog state lives in PromotionsPage (header button and table name both open it); the dialog is keyed by entry id so each open starts from the saved values"
    - "Dirty check compares the form with a snapshot taken on mount; Esc and scrim ask only when they differ"

key-files:
  created:
    - admin/src/pages/promotions/FeaturedTab.tsx
    - admin/src/pages/promotions/FeaturedDialog.tsx
    - admin/src/pages/promotions/FeaturedTab.test.tsx
    - admin/src/pages/promotions/FeaturedDialog.test.tsx
  modified:
    - admin/src/pages/promotions/PromotionsPage.tsx
    - admin/src/pages/promotions/api.ts
    - admin/src/pages/promotions/promotions.css
    - admin/src/test/promotionFixtures.ts

key-decisions:
  - "Show as defaults to Featured, not Product of the day: a product of the day takes the top box of the home screen and is refused when another is set, so the owner chooses it on purpose."
  - "The product name in the table is a button styled as a link, not an anchor, because the dialog is not a route."
  - "The overlap name is read from the top level of the 409 body (product_name), which is how the backend's ApiError extra is serialised; body.extra.product_name is also accepted."
  - "A product of the day keeps its saved sort_order on edit (the Order field is hidden for it); new ones send 0."
  - "Switching an entry on in the table that would overlap another product of the day is refused with the same named message, shown as an error toast, and the switch rolls back."
  - "Back to featured products closes at once (like the category dialog); only Esc and the scrim ask Leave without saving?."

requirements-completed: [PRM-02]
---

# Phase 4 Plan 15: Admin Promotions Featured tab and dialog Summary

**Featured products tab and add/edit/remove dialog on the Promotions screen: product of the day or featured with an optional tag label, dates and order, a named overlap refusal, and a leave guard.**

## Performance

- **Tasks:** 2 of 2 (Task 1 tracer, Task 2 TDD)
- **Commits:** 3 (`3f3f020` feat tracer, `ff8ab75` test, `a53f50f` feat)

## Accomplishments

- Second tab "Featured products" in `?tab=featured`; the header button switches to "Add featured product" and is the only primary button.
- Table: sticky Product (48 thumbnail, name button, SKU), Type badge (accent star "Product of the day" or neutral star "Featured"), Label or "None" (hidden below 768), Dates (hidden below 1024, sortable), Status (`Product hidden` warning badge for an inactive product), Show switch with "Featured product shown." / "Featured product hidden." and rollback on failure. The note "The label is only a tag. It does not change the price the retailer pays." is always under the table. Empty and load-failed states use the spec wording.
- Dialog: Product (EntityPicker, required), Show as radio cards with help text, Label (20 max), Start and End date, Order (0-999, Featured only), Show on the home screen switch, "Save featured product" and "Back to featured products"; edit adds "Remove from featured" on the left.
- Errors: 409 overlap Callout "Another product of the day is already set for these dates ({product}). Change the dates or switch that one off." at the top with the dialog kept open; reversed dates, label over 20 and a missing product are refused with no request; 422 product_inactive and invalid_date_range land on their fields; 409 changed_elsewhere and 404 offer "Reload featured products".
- Remove asks "Remove {product} from featured?" with "Keep featured" focused first, then toasts "Featured product removed."; save toasts "Featured product saved."; edit saves send `expected_updated_at`.
- Esc or scrim on an edited dialog asks "Leave without saving?"; on an unedited one it closes and focus returns to the opener.

## Task Commits

1. **Task 1 (tracer):** `3f3f020` - tab, create dialog, tracer test (Premium Tea as product of the day with "10% OFF" shows Live).
2. **Task 2 RED:** `ff8ab75` - dialog behaviour tests (10 failing against the Task 1 dialog) and table status and switch tests.
3. **Task 2 GREEN:** `a53f50f` - overlap, validation, edit, remove, leave guard, name button.

## Verification

- `npx vitest run src/pages/promotions`: 4 files, 69 tests pass (FeaturedTab 9, FeaturedDialog 14, plus 04-14's 46).
- `npx tsc --noEmit -p tsconfig.json`: exit 0. `npm run build`: built. `npm run lint`: no errors (only the existing warnings in other files).
- Not run: the plan's human-check (375 px and 1280 px in a browser, keyboard feel of the picker). It needs a person with a browser.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] Shared test fixtures added**
- **Found during:** Task 1
- **Issue:** the plan lists only the two featured test files, but both need a featured row and a product row builder, and `bannerPage` was typed for banners only.
- **Fix:** added `featured()` and `productRow()` to `admin/src/test/promotionFixtures.ts` and made `bannerPage` generic.
- **Files modified:** admin/src/test/promotionFixtures.ts
- **Commit:** 3f3f020

**2. [Rule 2 - Missing critical] Stale and gone entries handled**
- **Issue:** the plan did not name 409 changed_elsewhere or 404 on an edit, but an edit sends `expected_updated_at` and the entry can be removed by another admin.
- **Fix:** a Callout with "Reload featured products" and a disabled Save, same pattern as the category dialog.
- **Commit:** a53f50f

**3. [Rule 1 - Bug] Overlap on the table switch**
- **Issue:** switching an entry on can hit the server's 409 overlap; the generic toast would hide the reason.
- **Fix:** the toast uses the named overlap message and the switch rolls back.
- **Commit:** 3f3f020

None of these changed scope or needed a decision.

## Known Stubs

None.

## Threat Flags

None. No new endpoints or trust boundaries; label text is rendered as React text only (T-04-109), the note and field hint are always shown (T-04-107), removal asks first with the safe button focused (T-04-108).

## Next Phase Readiness

PRM-02 admin side is done. Not browser-checked at 375 px and 1280 px (human-check in Task 2).

## Self-Check: PASSED

- FOUND: FeaturedTab.tsx, FeaturedDialog.tsx, FeaturedTab.test.tsx, FeaturedDialog.test.tsx in admin/src/pages/promotions
- FOUND commits: 3f3f020, ff8ab75, a53f50f (all ancestors of HEAD)
