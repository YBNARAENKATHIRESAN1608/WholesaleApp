---
phase: 02-catalogue-stock-admin-panel
plan: 03
subsystem: api
tags: [fastapi, catalogue, stock-ledger, pg-trgm, search, pagination]

requires:
  - phase: 02-catalogue-stock-admin-panel
    provides: audit.record / changed_fields, BusinessSettings.low_stock_threshold and the widened stock reason list (plan 02-01); Page, paginate, like_escape, parse_sort (plan 02-02)
  - phase: 01-foundation-auth
    provides: get_current_user / require_admin, deny-by-default walkers
provides:
  - "POST/GET/PATCH /admin/categories and /admin/products with allow-listed sort, filters and typo-tolerant search (CAT-05, CAT-06)"
  - "POST /admin/products/{id}/stock-adjustments and GET .../stock-movements: stock changes only through a row-locked, ledgered adjustment (STK-01, D-09)"
  - "Member GET /categories, /products, /products/{id} with stock status only, hidden items excluded (CAT-01..CAT-04)"
  - "app.services.catalogue: stock_status, member_visible_products, apply_product_search, first_images (reused by Plans 04 and 05)"
affects: [02-04, 02-05, 02-10, 02-12, 02-13, 02-14, phase-03]

actuals:
  tokens: 24000
  tasks: 3
  commits: 3

tech-stack:
  added: []
  patterns:
    - "One member_visible_products() select builder behind list, search and detail, so every hidden case is excluded the same way"
    - "Savepoint (begin_nested) around the flush that can hit a unique constraint, with the edit made inside it, so a lost SKU or slug race becomes a 409 and the session stays usable"
    - "Ledger rows carry a Python-side created_at, so rows written in one transaction still order newest first"

key-files:
  created:
    - backend/app/services/catalogue.py
    - backend/app/services/stock.py
    - backend/app/routers/admin_catalogue.py
    - backend/app/routers/catalogue.py
    - backend/tests/test_stock.py
    - backend/tests/test_admin_catalogue.py
    - backend/tests/test_member_catalogue.py
  modified:
    - backend/app/main.py

key-decisions:
  - "Search applies word_similarity >= 0.5 as an explicit comparison instead of the <% operator, because pg_trgm's own 0.6 cut-off rejects the required 'basmti' (score 0.571); no session setting is touched"
  - "A search term holding %, _ or backslash is matched by ILIKE only, never fuzzily, so it is literal"
  - "Stock ceiling of 1,000,000,000 per product on adjustments, so repeated 'add' cannot overflow the integer column"
  - "stock_qty is not a field of ProductUpdateIn (extra=forbid), so the only writers are create_product (opening stock, admin_set) and adjust_stock"

patterns-established:
  - "Admin list services take a to_item callback and build the Page themselves when per-row data (first image) needs a second query"
  - "Member Pydantic models are separate classes with no stock_qty; tests assert the field name never appears in any member response text"

requirements-completed: [CAT-01, CAT-02, CAT-03, CAT-04, CAT-05, CAT-06, STK-01]

coverage:
  - id: D1
    description: "Admin creates a product with opening stock; opening stock above 0 writes an admin_set movement with the admin as actor; every create is audited"
    requirement: CAT-06
    verification:
      - kind: integration
        ref: "backend/tests/test_stock.py#test_create_with_opening_stock_records_a_movement_and_an_audit_row"
        status: pass
    human_judgment: false
  - id: D2
    description: "Stock adjusts by add, remove or set with a required reason; movement and audit in the same commit; never below 0 (409 stock_negative, nothing written); a no-op is 422 stock_unchanged"
    requirement: STK-01
    verification:
      - kind: integration
        ref: "backend/tests/test_stock.py (every reason, stock_negative, stock_unchanged, set 0, invalid bodies, newest-first ledger)"
        status: pass
    human_judgment: false
  - id: D3
    description: "PATCH cannot change stock (422); a stale expected_updated_at is 409 changed_elsewhere; SKU clashes are 409, including a lost race"
    requirement: CAT-06
    verification:
      - kind: integration
        ref: "backend/tests/test_admin_catalogue.py#test_patch_cannot_change_stock, #test_a_stale_product_edit_is_409, #test_a_lost_race_on_the_sku_during_edit_is_still_409"
        status: pass
    human_judgment: false
  - id: D4
    description: "Categories: server slugs that never change, one-level depth (422 category_depth), hide and show, sort order, optimistic concurrency"
    requirement: CAT-05
    verification:
      - kind: integration
        ref: "backend/tests/test_admin_catalogue.py (slug, depth, move, hide, stale edit tests)"
        status: pass
    human_judgment: false
  - id: D5
    description: "Admin list pages 25, filters by text, category (parent includes children), active and stock (low/out), sorts only by allow-listed columns with an id tiebreaker"
    requirement: CAT-06
    verification:
      - kind: integration
        ref: "backend/tests/test_admin_catalogue.py (list, filter, sort and unsafe-parameter tests)"
        status: pass
    human_judgment: false
  - id: D6
    description: "As ramesh: category tree, 20-per-page product list, full detail, 'basmti' finds Basmati Rice first, 'RIC' finds the rice SKUs, % and _ are literal"
    requirement: CAT-03
    verification:
      - kind: integration
        ref: "backend/tests/test_member_catalogue.py (tree, paging, detail, search, wildcard tests)"
        status: pass
    human_judgment: false
  - id: D7
    description: "Hidden product, product in a hidden sub-category and product under a hidden parent are missing from lists and 404 on detail, rows kept; members never see stock_qty"
    requirement: CAT-04
    verification:
      - kind: integration
        ref: "backend/tests/test_member_catalogue.py#test_a_hidden_product_is_hidden_but_kept, #test_a_product_in_a_hidden_sub_category_is_hidden, #test_a_product_under_a_hidden_parent_is_hidden, #test_no_response_ever_contains_the_exact_stock"
        status: pass
    human_judgment: false
  - id: D8
    description: "Every new route is behind the token, admin and must-change gates (walkers) and a member token gets 403 on each admin route"
    verification:
      - kind: integration
        ref: "backend/tests/test_deny_by_default.py walkers plus the member-403 and walker-sees-route tests in the three new test files"
        status: pass
    human_judgment: false

duration: 55min
completed: 2026-12-09
status: complete
plan_head_before: 7ae2769052ffd741921c6db8de9f16bbc7e4c90c
plan_head_after: d09b65671986fbea8db84dbbabc5cdfc5e26ad17
commits: 3
---

# Phase 2 Plan 03: Catalogue and stock API Summary

**Admin-only `/admin/categories` and `/admin/products` (create, edit, hide, filter, typo-tolerant search, row-locked stock adjustments with a ledger), plus the read-only member `/categories`, `/products` and `/products/{id}` API that shows a stock status and never the exact stock.**

## Performance

- **Duration:** about 55 min
- **Tasks:** 3 (1 tracer, 2 auto/tdd)
- **Files:** 8 plan files (7 created, 1 modified), plus this summary

## Accomplishments

- Stock status follows D-21 in one function (`out_of_stock` when stock is below the MOQ, `low_stock` at or under the saved threshold, else `in_stock`); admin lists show the number and the status, members see only the status.
- `create_product` records opening stock as an `admin_set` movement with the admin's id and audits `product.create`. `adjust_stock` locks the product row, then writes the new count, the `StockMovement` and the `stock.adjust` audit row in one commit; below 0 is 409 `stock_negative` with nothing written, a no-op is 422 `stock_unchanged`, and only the five D-09 reasons are accepted from the API.
- `ProductUpdateIn` has no `stock_qty`, so a stock change outside the ledger is a 422. Stale `expected_updated_at` is 409 `changed_elsewhere`; duplicate SKUs are 409 `sku_taken`, including a lost race at the unique index (the insert or edit sits in a savepoint).
- Categories: slugs generated by the server and never changed (CSV refers to them), one level of depth (`category_depth`), explicit `parent_id: null` lifts a sub-category to the top, default sort order is highest sibling plus one.
- Admin product list: 25 per page, filter by text, category (a parent includes its sub-categories), shown/hidden and stock low/out, allow-listed sorts with an id tiebreaker; relevance order when searching without an explicit sort; first photo per page in one extra query.
- Member API: one `member_visible_products()` builder excludes inactive products, products in inactive sub-categories and products under an inactive parent, for list, search and detail alike. Responses use separate models with no `stock_qty`; a test asserts the field name never appears in any member response. No photo gives `thumb_url: null` and `images: []`; photos are `/media/{id}/thumb` and `/full` URLs (the media route comes in Plan 04).

## Task Commits

1. **Task 1 (tracer): product create with opening stock, stock adjustments, ledger** - `66a6600`
2. **Task 2: categories, product edit, searchable admin list** - `6165295`
3. **Task 3: member catalogue API** - `d09b656`

The tracer gate ran in auto mode: `test_stock.py` (46 tests) and the deny-by-default walkers passed end to end before Task 2 started.

## Verification

- `pytest backend/tests --require-db -q`: 480 passed, 0 skipped
- `ruff check backend --no-cache`: All checks passed
- Roadmap SC 4 against the seeded catalogue as ramesh: "basmti" returns Basmati Rice first; hidden items are absent but the rows remain
- Acceptance greps all meet their minimums: `admin_catalogue.router` (1), `catalogue.router` (2), `with_for_update` in stock.py (1), `stock_negative` (1), `admin_set` (1), `category_depth` (1), `word_similarity` (3), `changed_elsewhere` (3), `member_visible_products` (3), `stock_status` in the member router (2), `basmti` in the member tests (3); `set pg_trgm` (case-insensitive) is 0
- backend/.env and the seeded ramesh/admin passwords were not read or changed; tests ran only on a throwaway `test_` schema

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] Search uses `word_similarity(...) >= 0.5` instead of the `<%` operator**
- **Found during:** Task 2 (search test for "basmti" returned nothing)
- **Issue:** The research estimated `word_similarity('basmti', 'Basmati Rice')` at about 0.71, but the live database returns 0.571. The `<%` operator uses pg_trgm's 0.6 threshold, so the required typo search failed. Lowering the threshold would need a session setting, which the plan forbids on pooled connections.
- **Fix:** an explicit `func.word_similarity(term, name) >= 0.5` in the WHERE clause (`WORD_SIMILARITY_MIN`), with the reason in a code comment. Trade-off: the GIN trigram index on `name` is not used for this clause, which is fine at this catalogue size (hundreds of rows).
- **Files modified:** backend/app/services/catalogue.py
- **Commit:** 6165295

**2. [Rule 1 - Bug] Terms with `%`, `_` or a backslash are matched literally only**
- **Found during:** Task 2 (`q=ri_` matched two rice products)
- **Issue:** trigram similarity ignores non-alphanumeric characters, so `ri_` fuzzily matched "Rice" even though the `_` was escaped in the ILIKE parts.
- **Fix:** the fuzzy clause is skipped when the term holds a wildcard character; ILIKE (escaped) still runs. Terms of 3+ characters use a substring match, 1-2 characters a prefix match.
- **Files modified:** backend/app/services/catalogue.py (also corrected again in Task 3, commit d09b656, after a literal `100%` search showed the wildcard branch had lost the substring match)
- **Commit:** 6165295, d09b656

**3. [Rule 1 - Bug] Product edit moved inside a savepoint**
- **Found during:** Task 2 (lost-SKU-race test returned 500)
- **Issue:** `begin_nested()` flushes on entry, so a pending edit that violated the unique SKU index failed outside the savepoint and poisoned the session.
- **Fix:** the attribute changes, audit row and flush all happen inside the savepoint; the unique violation becomes 409 `sku_taken`.
- **Files modified:** backend/app/services/catalogue.py
- **Commit:** 6165295

**4. [Rule 2 - Missing critical functionality] Stock ceiling**
- **Issue:** repeated "add" adjustments could overflow the 32-bit stock column and surface as a 500.
- **Fix:** adjustments that would exceed 1,000,000,000 are 422 `validation_error`.
- **Files modified:** backend/app/services/stock.py
- **Commit:** 66a6600

Notes (not deviations, interface shape choices):
- Ledger rows get a Python-side `created_at` (`now_utc()`), because `now()` is the transaction start time and rows written in one transaction would otherwise tie in the newest-first ordering (and in the tests, which run in one transaction).
- Stock routes live in `admin_catalogue.py` as the plan directed (no separate `admin_stock.py`); the service is `services/stock.py`.
- `ProductCreateIn` normalises the SKU at validation time (422 `validation_error` through Pydantic); the service normalises again for safety.
- Money fields are `Decimal` with `max_digits`/`decimal_places`; created and edited products are refreshed after commit so JSON shows `"95.00"`, not `"95"`.

## Auth gates

None.

## Known Stubs

None. Photo URLs point at the `/media/...` route that Plan 04 builds; until then products have no images, so `thumb_url` is null and `images` is `[]`, which is the specified no-photo behaviour (D-06), not a stub.

## Threat Flags

None. The new admin and member routes are the plan's own threat-model entries (T-02-15 to T-02-21).

## Next Phase Readiness

Ready for 02-04 (photos can attach to `ProductImage`; `member_visible_products()` and `first_images()` are in `app.services.catalogue` for the media route) and 02-05 (CSV import can reuse `adjust_stock`'s ledger rule and `normalise_sku`). The admin panel plans can code against the contract in this plan's interfaces block. The member JSON shape is the contract for the Phase 3 app.

## Self-Check: PASSED

- Files exist: services/catalogue.py, services/stock.py, routers/admin_catalogue.py, routers/catalogue.py, tests/test_stock.py, tests/test_admin_catalogue.py, tests/test_member_catalogue.py
- Commits 66a6600, 6165295, d09b656 are ancestors of HEAD
