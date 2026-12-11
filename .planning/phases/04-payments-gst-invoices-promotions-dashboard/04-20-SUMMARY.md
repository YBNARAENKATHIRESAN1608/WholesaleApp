---
phase: 04-payments-gst-invoices-promotions-dashboard
plan: 20
subsystem: ui
tags: [react-native, expo, home, banners, promotions, consent]

requires:
  - phase: 04-payments-gst-invoices-promotions-dashboard
    provides: "04-06 GET /home with banners, product_of_the_day, featured and discount_label; 04-08 privacy_notice_version allow-list"
provides:
  - "Live BannerSlot pager on member Home that opens the linked product or category"
  - "ProductOfTheDay card and DiscountTag pill; featured ProductCards carry the tag"
  - "Home layout: banners, product of the day, categories, featured (or Products fallback), 144-high first-load banner skeleton"
  - "privacy_notice_version 2026-12-10 sent with every account request"
affects: [04-verification, member-app-home]

actuals:
  tokens: 21000
  tasks: 3
  commits: 5
plan_head_before: 729c05c05bd8434eaf6053117293c3ae87cbc3b3
plan_head_after: 80471d03cf6d99c6637834377a78779be76eded4
commits: 5

tech-stack:
  added: []
  patterns:
    - "Banner images use the same authenticated expo-image source as ProductImage (Bearer header, token-free cacheKey)"
    - "Discount label is display text only, drawn beside the server price, never replacing or striking it"

key-files:
  created: []
  modified:
    - mobile/src/api/catalogue.ts
    - mobile/src/components/catalogue.tsx
    - mobile/app/(app)/(tabs)/index.tsx
    - mobile/src/components/catalogue.test.tsx
    - mobile/app/(auth)/request-account.tsx
    - mobile/src/api/requests.ts
    - mobile/src/auth/requests.test.tsx

key-decisions:
  - "A banner link to a category opens /category/{id} only for a parent that has sub-categories; a leaf or sub-category opens Products filtered, the way the Home category tiles do"
  - "A discount label of 8 characters or fewer sits top right of the Product of the day card; a longer one sits on the price line so a 20-character label stays on one line without squeezing the name"
  - "PRIVACY_NOTICE_VERSION is exported from request-account.tsx beside the notice text and passed through the body type into the POST body"

patterns-established:
  - "Home sections take callbacks (onOpen) from the screen; components never call the router"

requirements-completed: [PRM-03]

coverage:
  - id: D1
    description: "Home shows the owner's live banners in a snapping pager that opens the linked product or category"
    requirement: PRM-03
    verification:
      - kind: unit
        ref: "mobile/src/components/catalogue.test.tsx#tracer: a live banner opens its product"
        status: pass
      - kind: unit
        ref: "mobile/src/components/catalogue.test.tsx#Banners (A6)"
        status: pass
    human_judgment: false
  - id: D2
    description: "Product of the day card and featured grid with discount tags, price never replaced"
    requirement: PRM-03
    verification:
      - kind: unit
        ref: "mobile/src/components/catalogue.test.tsx#Product of the day (A6), Featured products (A6, D-16)"
        status: pass
    human_judgment: false
  - id: D3
    description: "Account request carries privacy_notice_version 2026-12-10"
    verification:
      - kind: unit
        ref: "mobile/src/auth/requests.test.tsx#sends the ten fields ..., after Apply again ..."
        status: pass
    human_judgment: false
  - id: D4
    description: "Snap feel, text over photos and a 20-character label at 130% font on a 360dp phone"
    verification: []
    human_judgment: true
    rationale: "Snap feel, legibility over real photos and font scaling need a real device"

duration: 40min
completed: 2026-12-11
status: complete
---

# Phase 4 Plan 20: Member Home promotions and consent version Summary

**Member Home now draws the owner's live banners, product of the day and featured products with discount tags from the one /home call, and every account request sends privacy_notice_version "2026-12-10".**

## Performance

- **Duration:** about 40 min
- **Tasks:** 3 of 3
- **Files modified:** 7 (no new files, no new package)

## Accomplishments

- `BannerSlot` is live: horizontal snapping `FlatList` (88% wide, 144 high, radius 24, 12 gap, `decelerationRate="fast"`, no auto-advance). Images use the member's session (Bearer header, token-free cache key). Dark `rgba(20,32,51,0.72)` strip only when there is text; peach card with ink text when the image is missing or fails; dots only for 2 or more (active `#c2410c`, idle `#dfe6f1`); renders `null` with no gap when empty. Linked banners are buttons labelled "{title}. Opens {name}"; unlinked ones are `image` role; untitled ones say "Offer from the shop"; the pager announces "Banner n of m".
- `ProductOfTheDay` (white card, 72 tile, name, real price with "+ 5% GST", StockChip when not in stock, tag pill, label "Product of the day: {name}, {price}, {label}") and `DiscountTag` (accent pill, white Label 14/700, radius 8, min 28 high).
- Featured `ProductCard`s carry the tag 8 from the top-left of the image tile; the label is the last words of the card's spoken label and the tag itself is hidden from TalkBack. The price text is never changed or struck through (D-16, T-04-127).
- Home order: header, banners, Product of the day, Shop by category, Featured products (admin order, up to 8) or the Phase 3 Products grid, See all products. A 144-high banner skeleton shows on first load. The product of the day also in featured shows in both places. The app does no date filtering.
- `PRIVACY_NOTICE_VERSION = "2026-12-10"` beside `PRIVACY_NOTICE`, added to the request body type and POST body; "Apply again" still never pre-ticks the box (D-20).

## Task Commits

1. Task 1 (tracer): `a225b42` feat(04-20): live banner pager on Home that opens the linked product or category
2. Task 2 RED: `cf667e6` test(04-20): failing tests for product of the day, featured tags, banner edge cases and skeleton
3. Task 2 GREEN: `18f4279` feat(04-20): product of the day, featured grid with discount tags and the banner skeleton on Home
4. Task 3 RED: `445642c` test(04-20): failing tests for privacy_notice_version in the account request body
5. Task 3 GREEN: `80471d0` feat(04-20): send the privacy notice version with each account request

## Verification

- `npx jest src/components/catalogue.test.tsx src/auth/requests.test.tsx --runInBand`: 107 passed. Full mobile suite: 374 passed in 11 suites.
- `npx tsc --noEmit` and `npm run lint`: exit 0.
- Acceptance greps: stub line gone (0), "Offer from the shop" 1, "Product of the day" in index 1, `function DiscountTag` 1, `privacy_notice_version` in requests.ts 2, `PRIVACY_NOTICE_VERSION` in request-account.tsx 2.
- Tracer gate (auto mode or interactive end-of-phase with automated verify): re-ran the verify end to end before expanding; passed.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] Category banner for a sub-category would open an empty Category screen**
- **Found during:** Task 1
- **Issue:** The plan says a category banner opens `/category/{link_id}`. That screen only knows top-level categories; a banner pointing at a sub-category would show "No categories yet".
- **Fix:** Home resolves the link with the categories it already has: a parent with sub-categories opens `/category/{id}`; anything else opens `/products` filtered by that category, exactly like the category tiles.
- **Files modified:** `mobile/app/(app)/(tabs)/index.tsx`
- **Commit:** a225b42

**2. [Rule 2 - Missing critical] Long discount label would squeeze the product name**
- **Found during:** Task 2
- **Issue:** A fixed top-right pill with a 20-character label at 130% font leaves about 0 width for the name on a 360dp phone, and the plan's backstop wants one line beside the price.
- **Fix:** Labels of 8 characters or fewer sit top right (the spec position); longer ones sit on the price line (wrapping below the price if needed) in a single-line pill. On a featured card the pill may wrap to 2 lines inside the image tile.
- **Files modified:** `mobile/src/components/catalogue.tsx`
- **Commit:** 18f4279

**Total deviations:** 2 auto-fixed. **Impact:** none on scope; both keep the screen readable and match the UI-SPEC intent.

## Authentication Gates

None.

## Known Stubs

None. The Phase 3 `BannerSlot` stub is replaced.

## Threat Flags

None. No new endpoint, auth path or schema; banner images use the existing authenticated media route.

## Issues Encountered

None.

## Human check still open

On the owner's phone in Expo Go (normal and largest font): two live banners (one long title), a product of the day labelled "Special price 20 off", four featured products. Check snap feel, text on the dark strip, the dots, one-line tag beside the price, and the look against prototype v5. Not testable in Jest.

## Self-Check: PASSED

- Files exist: all 7 modified files present; commits a225b42, cf667e6, 18f4279, 445642c, 80471d0 are ancestors of HEAD.
- STATE.md and ROADMAP.md untouched (orchestrator owns them).
