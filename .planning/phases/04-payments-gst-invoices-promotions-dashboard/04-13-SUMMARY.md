---
phase: 04-payments-gst-invoices-promotions-dashboard
plan: 13
subsystem: admin-dashboard
tags: [admin, dashboard, landing-page, stat-cards, notices, polling]
status: complete
requires: [04-08, 04-10]
provides: [DashboardPage, StatCard, DASHBOARD_KEY, getDashboard, useDashboard, dashboardQueryOptions, indiaToday]
affects: [04-21]
tech-stack:
  added: []
  patterns: ["same visible-tab 30 s refetch rule as the sidebar counters", "NavLink end matching for the '/' item"]
key-files:
  created:
    - admin/src/pages/dashboard/api.ts
    - admin/src/pages/dashboard/StatCard.tsx
    - admin/src/pages/dashboard/DashboardPage.tsx
    - admin/src/pages/dashboard/dashboard.css
    - admin/src/pages/dashboard/DashboardPage.test.tsx
  modified:
    - admin/src/router.tsx
    - admin/src/components/AppShell.tsx
    - admin/src/auth/LoginPage.tsx
    - admin/src/auth/ChangePasswordPage.tsx
    - admin/src/components/AppShell.test.tsx
    - admin/src/auth/LoginPage.test.tsx
    - admin/src/auth/ChangePasswordPage.test.tsx
    - admin/src/pages/products/ProductsListPage.test.tsx
key-decisions:
  - "DASHBOARD_KEY is defined again in pages/dashboard/api.ts as the same literal [\"dashboard\"] that 04-11 invalidates from orders/api.ts (no import between the two, so no cycle); 04-21 can make orders/api.ts import it."
  - "The Orders today card links to /orders?from={today}&to={today}, because the Orders list reads its date range from the from and to URL params, not placed_from and placed_to as the plan text says."
  - "indiaToday() (Intl en-CA, Asia/Kolkata) gives the date for that link, so the range is India's today whatever the browser time zone is."
  - "The 'Updated {time}' line shows when the data was last read (query dataUpdatedAt, India time), and only the owner's own press of Refresh dashboard shows 'Refreshing…', not the quiet 30 s reads."
  - "A count the server does not send hides its card, and payments_configured or business_details_complete missing hides their notice (UI-SPEC contract note); notices test for === false."
requirements-completed: [ADM-01]
actuals:
  tokens: 36000
  tasks: 2
  commits: 2
plan_head_before: 950eb3efde63bd2c7d20bfdeb834007340c4c730
plan_head_after: 37269c9d4d5e086cc8f108c2d2bb0778f63af1c4
completed: 2026-12-12
---

# Phase 4 Plan 13: Admin Dashboard as the landing page Summary

The owner now lands on a Dashboard at "/" showing four numbers (new, pending, today's orders and payments to review), three conditional notices and the ten newest orders, refreshed every 30 seconds while the tab is visible.

## Accomplishments

- **Landing and navigation:** the index route renders `DashboardPage`; sign-in (default return path), the forced password change success and `RequirePasswordChange` all go to "/". "Dashboard" (home icon) is the first sidebar item and uses `end` matching so it is active only on "/". The breadcrumb for "/" shows just "Dashboard". `AuthProvider.tsx` was not touched, so the mid-session 403 re-check and re-auth re-check from commit 08d11c8 are unchanged.
- **Query (`api.ts`):** `GET /admin/dashboard` through `useDashboard()` with key `["dashboard"]`, `refetchInterval: COUNTERS_REFETCH_MS`, `refetchIntervalInBackground: false`, `refetchOnWindowFocus: true`, no retry loop.
- **Stat cards:** `StatCard` is one focusable link (whole card, hover tint `#fffaf5`) with title, Display 28/600 number (`aria-live="off"`), muted help line and the warning Badge "Needs your attention" under New orders and Payments to review only when above 0. Zeros still show as 0 cards. Grid is 4 columns from 1024, 2 from 640, 1 below, in a section labelled "Today at a glance".
- **Notices:** payments to review (warning, singular "1 payment needs your attention." or plural, with "Review payments"), business details incomplete (warning, "Open Settings"), online payment not set up (info, no link), stacked above the cards in that fixed order, none when all is well.
- **Recent orders card:** h2 "Recent orders", "See all orders" link, compact `DataTable` with Order (link plus status badge), Placed, Business (hidden below 768), Total, Payment (`PaymentBadge` plus review badge, hidden below 1024). Empty shows "No orders yet" and its sentence.
- **States:** loading shows 4 skeleton cards and a 5-row skeleton table; a failed load shows "We could not load the dashboard. Check your internet connection and try again." with "Try loading again" (refetches); "Refresh dashboard" shows "Refreshing…" while it runs and updates "Updated {time}".
- **Tests:** 15 dashboard tests (tracer plus notices, states, refresh, and the 30 s refetch with fake timers: a second request after 30 s while visible, none while the document is hidden). Landing-path assertions in LoginPage, ChangePasswordPage and AppShell tests, and the nav list, now start with Dashboard.

## Verification

- `npx vitest run src/pages/dashboard src/auth src/components/AppShell.test.tsx` passed (75 tests before Task 2, 15 dashboard tests after).
- Full admin suite: 596 tests, all pass after the one extra landing-test fix below.
- `npx tsc --noEmit -p tsconfig.json` clean; `npm run build` built; `npm run lint` exit 0 (only the existing warnings, none in dashboard files).
- `theme.css` untouched; dashboard styles are in `dashboard.css` using existing variables only.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] Orders today link used the wrong date parameter names**
- **Found during:** Task 1
- **Issue:** The plan and UI-SPEC give `/orders?placed_from={today}&placed_to={today}`, but `OrdersListPage` reads its date range from `from` and `to` in the URL, so that link would have shown all orders instead of today's.
- **Fix:** The card links to `/orders?from={today}&to={today}` (India date). The test pins the real params.
- **Files modified:** `admin/src/pages/dashboard/DashboardPage.tsx`, `DashboardPage.test.tsx`
- **Commit:** 5ddaa5a

**2. [Rule 3 - Blocking] A test outside the plan's file list pinned the old landing page**
- **Found during:** Task 2 (full admin suite run)
- **Issue:** `ProductsListPage.test.tsx` "is the page the owner lands on" rendered "/" and expected a redirect to /products, which the new index route removes.
- **Fix:** Reworded to assert "/" stays on the Dashboard and does not redirect to Products.
- **Files modified:** `admin/src/pages/products/ProductsListPage.test.tsx`
- **Commit:** 37269c9

**3. [Process note]** One attempted `sed -i` edit of a test file was blocked by the permission classifier (the run rules allow Edit/Write only); the same change was made with the Edit tool. No file was changed by the blocked call.

## Auth gates

None.

## Known Stubs

None. Every number, notice and row comes from `GET /admin/dashboard`.

## Threat Flags

None. No new endpoint, auth path or trust boundary; the page only reads the admin-only API inside `RequireAdmin` (T-04-100, T-04-101, T-04-102 mitigations are as planned: no background polling, route inside `RequireAdmin`, notice plus card badge from the server's one needs-review count).

## Notes for later plans

- 04-21 may make `orders/api.ts` import `DASHBOARD_KEY` from `pages/dashboard/api.ts` (both literals are `["dashboard"]` today).
- The sidebar still lacks Promotions and Audit log; their plans add them.
- Human check still open from the plan: grid breakpoints (4/2/1 columns) and visual focus need a look in a browser on the owner's PC.
- An untracked `admin/tsconfig.tsbuildinfo` was already present before this plan and is not committed.

## Self-Check: PASSED

- Files exist: api.ts, StatCard.tsx, DashboardPage.tsx, dashboard.css, DashboardPage.test.tsx under `admin/src/pages/dashboard/`.
- Commits found in history: 5ddaa5a, 37269c9.
