---
phase: 04-payments-gst-invoices-promotions-dashboard
plan: 06
subsystem: promotions
tags: [banners, product-of-the-day, featured, discount-label, ist-dates, media, home]
status: complete

requires:
  - phase: 04-payments-gst-invoices-promotions-dashboard
    provides: admin_promotions router mounted under admin_only (04-03), Promotion and FeaturedProduct tables (migration 0005 / Phase 1 models)
provides:
  - services.promotions (India-day bounds, banner_status, banner_is_live, featured_status, live_banners, home_featured, banner and featured CRUD with audit, overlap check)
  - /admin/promotions/banners and /admin/promotions/featured routes (BannerIn, BannerPatch, BannerAdminOut, FeaturedIn, FeaturedPatch, FeaturedAdminOut)
  - GET /media/banners/{banner_id}/{thumb|full}
  - images.store_banner_image
  - /home filled: banners (with link_name), product_of_the_day and featured as FeaturedCard (with discount_label)
affects: [04-14, 04-15 admin promotion screens, 04-20 mobile Home screen]

plan_head_before: 170198afb36d8f13b831d74aa13b09ff7336e3d4
plan_head_after: 0fc77f4b8eaa880714ef57d143cd8e64d1b7377a
actuals:
  tokens: 31000
  tasks: 3
  commits: 3

tech-stack:
  added: []
  patterns:
    - "Dates stored as 00:00 IST of the first day and 00:00 IST of the day after the last day (exclusive); one window_status function serves banners and featured rows"
    - "promotions.now() is the single clock, called through the module so tests can pin it"
    - "Product-of-the-day overlap check runs under a transaction advisory lock so two admins cannot both pass it"
    - "Card building is injected (home_featured takes a to_card callable) so the service never imports a router"

key-files:
  created:
    - backend/app/services/promotions.py
    - backend/tests/test_promotions.py
  modified:
    - backend/app/routers/admin_promotions.py
    - backend/app/routers/home.py
    - backend/app/routers/media.py
    - backend/app/services/images.py
    - backend/app/models/engagement.py
    - backend/tests/test_home.py

key-decisions:
  - "home_featured(db, at, to_card) takes a card-building callable instead of returning FeaturedCard objects, because FeaturedCard lives in routers/home.py and a service must not import a router."
  - "A banner whose linked product or category is hidden from members still shows with link_type and link_id unchanged, but link_name is null so a hidden product's name is not revealed."
  - "The overlap check ignores product-of-the-day entries that have already ended, so a new open-ended entry is not refused because of last month's finished one."
  - "Picture upload error codes follow the plan contract: 415 unsupported_media_type for a wrong content type, 422 image_unreadable for an empty or undecodable body, 413 image_too_large."
  - "Admin list sorts use Postgres null ordering (empty dates last ascending, first descending); parse_sort was left unchanged."

requirements-completed: [PRM-01, PRM-02, PRM-03]
---

# Phase 4 Plan 06: Promotions Summary

Banners, a product of the day and featured products with 20-character discount labels and India-day dates, shown to members through the one `/home` call with real prices; banner pictures load through an authenticated media route that hides off and out-of-date banners from members.

## What was built

- **Task 1 (tracer, `b805add`)**
  - `services/promotions.py`: IST day helpers, `banner_status`, `banner_is_live`, link validation (`link_invalid`), banner create, patch (row lock, `expected_updated_at`, audit code selection), picture set (old files removed after commit) and delete, `live_banners` with `link_name`.
  - `routers/admin_promotions.py`: list (`sort_order`, `starts_at`, either direction), create, read, patch, `PUT .../image` (raw body, allow-list, capped read, threadpool decode) and delete, all behind `require_admin`.
  - `images.store_banner_image` writes `promotions/<banner_id>/<image_id>-full.webp` and `-thumb.webp` atomically with cleanup on error.
  - `GET /media/banners/{banner_id}/{size}`: a member needs a live banner, an admin sees any banner with a picture; the `/media/` limiter covers it.
  - `/home` banners filled; `BannerOut` gains `link_name`.
  - `BusinessSettings` model gains `ck_business_settings_invoice_prefix` to mirror migration 0005 (plan step 3b). `test_schema.py` stays green.
- **Task 2 (`e316b5d`)**: featured service (`featured_status` with `product_hidden`, overlap check over `[starts_at, ends_at)` with open ends as infinite, create, update, delete with audit), the five featured routes, `FeaturedCard(ProductCard)` with `discount_label`, `/home` `product_of_the_day` (first live entry whose product members can see) and `featured` (up to 8, admin order). `test_home.py` updated: the empty-parts test is kept for an empty state and a new test covers the filled shape.
- **Task 3 (`0fc77f4`)**: banner rule tests only; the implementation from Tasks 1 and 2 passed them without changes.

## Verification

- `pytest tests/test_promotions.py tests/test_home.py tests/test_media.py --require-db`: 43 passed, 0 skipped. Also green: `test_deny_by_default.py`, `test_admin_images.py`, `test_schema.py` (136 passed together). All on test_ schemas, no network, the live database untouched.
- `ruff check` over the plan's source and test files: clean.
- Acceptance greps: `/media/banners` in media.py 2, `def store_banner_image` 1, `def live_banners` 1, `discount_label` in home.py 2, `banners=[]` in home.py 0, `product_hidden` in promotions.py 3, `banner.hide` in promotions.py 1, `link_invalid` in test_promotions.py 7.
- Tests cover: the tracer (create, PUT picture, member `/home`, member picture fetch, audit rows); overlap 409 naming the other product, a switch-on PATCH overlapping, separate and touching date ranges; label length, blank to null; inactive product 422 and a product hidden later dropping off `/home` with admin status `product_hidden`; a banner linking to a hidden product still showing; 10 featured entries returning 8 in admin order with real prices; the cart charging the real price for a labelled product; scheduled and ended statuses, an end date still live at 23:00 IST and gone at 00:00 IST next day, a start date live from 00:00 IST; validation and `invalid_date_range`; banners without a picture hidden; list statuses and sorting; audit codes `banner.create/update/hide/show/image/delete` and `featured.create/update/hide/show/delete`; stale edit 409; picture replace keeping the id and removing old files; bad, empty, wrong-type, GIF and oversized pictures leaving the old one; delete removing files; member 404 versus admin 200 on off, ended and scheduled banner pictures; members getting 403 `admin_required` on every promotion admin route.

## Deviations from Plan

### Auto-fixed Issues

None required for correctness. Two choices differ from the literal plan text:

**1. [Interface] `home_featured` signature**
- **Issue:** The plan lists `home_featured(db, now) -> (FeaturedCard | None, list[FeaturedCard])`, but `FeaturedCard` is defined in `routers/home.py` (artifact table), which would make the service import a router and create an import cycle.
- **Fix:** `home_featured(db, at, to_card)` receives the card builder, the same pattern as `list_member_products`. `routers/home.py` passes `_featured_card`, built on `catalogue_routes._card_fields`. Behaviour is as specified.
- **Files:** `backend/app/services/promotions.py`, `backend/app/routers/home.py`

**2. [Rule 2 - hidden data] `link_name` is null for a hidden link target**
- **Issue:** Returning the name of a product members cannot see would disclose it.
- **Fix:** `link_name` is null in that case; `link_type` and `link_id` stay unchanged as the plan requires.

**Test note:** tests that sort audit rows compare sorted code lists, because every row of a test shares the single test transaction time.

## Known Stubs

None.

## Threat Flags

None. All new routes sit under `admin_only` plus `require_admin`; the new member routes (`/home`, `/media/banners/*`) return live items only.

## Self-Check: PASSED

- Files present: `backend/app/services/promotions.py`, `backend/tests/test_promotions.py`, and the modified routers, model and tests.
- Commits present in history: `b805add`, `e316b5d`, `0fc77f4`.
- STATE.md and ROADMAP.md not touched.
