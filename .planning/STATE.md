---
gsd_state_version: "1.0"
current_phase: 4
current_phase_name: Payments, GST Invoices, Promotions & Dashboard
status: complete
stopped_at: Phase 4 owner checks complete; Phase 5 not yet approved
last_updated: "2026-12-22T17:28:00.532Z"
last_activity: 2026-12-20
last_activity_desc: Owner payment phone test passed; quick branches merged into master
state_head: 2f07b18e498711c751383e9ed0c5ef6350ba705f
progress:
  total_phases: 5
  completed_phases: 3
  total_plans: 55
  completed_plans: 34
  percent: 60
---

# Project State

## Project Reference

See: .planning/PROJECT.md (updated 2026-12-08)

**Core value:** Approved retailers can place correct bulk orders from their phones. Nobody without a valid login can see or call anything.
**Current focus:** Phase 3 — Member App, Cart, Checkout & Orders

## Current Position

Phase: 4 (Payments, GST Invoices, Promotions & Dashboard) — complete, merged into master 2026-12-15; all 6 owner checks passed (04-UAT.md, 2026-12-20)
Plan: —
Status: Phase 4 closed; waiting for the owner to say go on Phase 5 (security hardening and deployment)
Last activity: 2026-12-20 - Owner confirmed all checks fine; Phase 4 UAT complete

Progress: [██████░░░░] 60%

## Performance Metrics

**Velocity:**
- Total plans completed: 34
- Average duration: - min
- Total execution time: 0.0 hours

**By Phase:**

| Phase | Plans | Total | Avg/Plan |
|-------|-------|-------|----------|
| 1 | 3 | - | - |
| 2 | 14 | - | - |
| 3 | 17 | - | - |

**Recent Trend:**
- Last 5 plans: none yet
- Trend: -

*Updated after each plan completion*
**Per-Plan Metrics:**

| Plan | Duration | Tasks | Files |
|------|----------|-------|-------|
| Phase 01 P01 | 1 session | 3 tasks | 39 files |
| Phase 1 P02 | 1 session | 3 tasks | 16 files |
| Phase 1 P03 | 1 session | 3 tasks | 14 files |
| Phase 2 P01 | 8 min | 3 tasks | 14 files |
| Phase 02 P02 | 25min | 3 tasks | 12 files |
| Phase 2 P03 | 55min | 3 tasks | 8 files |
| Phase 2 P04 | 1 session | 3 tasks | 10 files |
| Phase 02 P05 | 75min | 2 tasks | 6 files |
| Phase 02 P06 | 25min | 2 tasks | 15 files |
| Phase 2 P07 | 20min | 2 tasks | 16 files |
| Phase 02 P08 | 25min | 2 tasks | 17 files |
| Phase 02 P09 | 35min | 3 tasks | 12 files |
| Phase 02 P10 | 40min | 2 tasks | 15 files |
| Phase 2 P11 | 55min | 3 tasks | 16 files |
| Phase 02 P12 | 60min | 2 tasks | 16 files |
| Phase 02 P13 | 15min | 3 tasks | 14 files |
| Phase 02 P14 | 16 min | 2 tasks | 11 files |
| Phase 3 P01 | 55min | 3 tasks | 14 files |
| Phase 3 P08 | 15min | 2 tasks | 5 files |
| Phase 03 P02 | 30min | 3 tasks | 12 files |
| Phase 03 P07 | 25min | 3 tasks | 10 files |
| Phase 3 P11 | 2 sessions | 2 tasks | 14 files |
| Phase 3 P03 | 40min | 3 tasks | 7 files |
| Phase 3 P12 | 1 session | 3 tasks | 15 files |
| Phase 3 P04 | 75min | 3 tasks | 12 files |
| Phase 3 P09 | 55min | 3 tasks | 15 files |
| Phase 3 P13 | 2 sessions | 3 tasks | 14 files |
| Phase 3 P05 | 70min | 3 tasks | 12 files |
| Phase 3 P14 | 1 session | 3 tasks | 14 files |
| Phase 3 P06 | 25min | 3 tasks | 7 files |
| Phase 3 P15 | 1 session | 2 tasks | 9 files |
| Phase 03 P10 | 35min | 2 tasks | 13 files |
| Phase 03 P16 | 1 session | 2 tasks | 13 files |
| Phase 03 P17 | 75min | 3 tasks | 8 files |

## Accumulated Context

### Decisions

Decisions are logged in PROJECT.md Key Decisions table.
Recent decisions affecting current work:

- [Roadmap]: Coarse granularity, 5 phases, in the order of the approved build plan (foundation, catalogue + admin, mobile through orders, payments + invoices + promotions, hardening + deploy).
- [Roadmap]: SEC-05 and SEC-08 are built in Phase 1 (rate limit, docs off, CORS), and re-checked on the live server in Phase 5.
- [Roadmap]: The audit-log write helper is built in Phase 2 so every admin change is logged from then on. The browse screen (ADM-03) closes in Phase 4.
- [Roadmap]: The `/home` contract is fixed in Phase 3 with empty promo arrays. Phase 4 fills the promotions in (PRM-03).
- [Roadmap]: Phases are built against mock auth, Razorpay test mode and fake push and e-mail clients. Real-key wiring is a checkpoint, not a blocker.
- [Phase 01]: ENV defaults to production; production refuses AUTH_MODE=local (fail-closed)
- [Phase 01]: Custom RemoteJWKSProvider: 600s cache cap, 60s unknown-kid cooldown, single-flight, failure cooldown, refreshing reset in finally
- [Phase 01]: Revision 0001 frozen and applied live; downgrades refused for every non-test_ schema
- [Phase 1]: 01-02: 0001 stays frozen; 16 remaining tables arrive in migration 0002 with its own _lock_down; pg_trgm in extensions schema
- [Phase 1]: 01-02: seed writes PENDING password line (fsynced) before creating the auth account; --reset-password recovers a lost one; seed refuses ENV=production
- [Phase 1]: POST /me/password lives on its own router outside the must-change gate but behind authenticate; password changed in the auth backend first, flag cleared only afterwards
- [Phase 1]: Default rate limit is one per-client bucket across all routes (slowapi application_limits), enforced by AppWideSlowAPIMiddleware because stock SlowAPIMiddleware exempts include_router routes on FastAPI 0.165
- [Phase 1]: Route walkers use fastapi.routing.iter_route_contexts since app.routes holds lazy included routers on FastAPI 0.165
- [Phase 1]: Webhook fails closed: unset secret, missing or wrong signature give 401; 1 MiB body cap checked before and while reading
- [Phase 2]: 02-01: payment timeout default is 10 minutes (range 10..1440), low-stock default 10, per the owner's 2026-12-09 reply
- [Phase 2]: 02-01: migration 0003 applied to live public schema by upgrade only (profiles_oid 17706 unchanged); Pillow 13.0.0 is the only new Python package; audit.record adds rows with session.add only so the caller's commit is atomic
- [Phase 02]: Temporary passwords are returned once with no-store and never logged or audited; audit details hold username and role only
- [Phase 02]: Guarded account changes lock active admin rows first and the target second (one lock order, no deadlock)
- [Phase 02]: build_auth_admin accepts an optional shared httpx client so check_supabase runs the production adapter in offline tests
- [Phase 2]: 02-03: member and admin product search applies word_similarity >= 0.5 explicitly (pg_trgm <% at 0.6 rejects 'basmti'); wildcard terms use ILIKE only; no session GUC
- [Phase 2]: 02-03: stock_qty changes only via create_product opening stock (admin_set) and adjust_stock (row lock, ledger, audit); PATCH /admin/products rejects stock_qty
- [Phase 2]: Plan 02-04: route-level max_body_size on photo upload is 8 MiB + 1 MiB so read_capped_body still returns image_too_large for ordinary oversize files
- [Phase 2]: Plan 02-04: /media uses its own per-client rate bucket (RATE_LIMIT_MEDIA, 1200/minute) checked before auth and failing closed; it never consumes the app-wide bucket
- [Phase 02]: Product CSV: apply always re-checks the uploaded bytes and imports all-or-nothing in one transaction; blank stock_qty keeps stock
- [Phase 02]: Product CSV export writes one leading apostrophe on formula-looking or apostrophe-leading text cells; import strips exactly one
- [Phase 02]: 02-06: admin session in sessionStorage via supabase-js; panel admits only after GET /admin/session 200; fsevents install-script exception approved by owner (macOS-only optional vite dep)
- [Phase 2]: 02-07: ToastProvider wraps the router inside AuthProvider; useToast throws outside a provider
- [Phase 2]: 02-07: password length limit checked in UTF-8 bytes (API limit 72) with wording '72 characters'; all password fields cleared after any failure
- [Phase 02]: 02-08: ConfirmDialog is controlled (open/pending); useConfirm is ask-and-answer only. Dates built from formatToParts with fixed month names. Drawer sidebar is inert when closed.
- [Phase 02]: 02-09: session-expired listeners get a retry function; with a dirty form the dialog re-signs in and repeats the save once, otherwise /login with notice
- [Phase 02]: 02-09: check-secrets counts sb_secret_ only with 8+ key chars after it (supabase-js contains the bare prefix)
- [Phase 02]: Members list state (search, type, status, sort, page) lives in the address bar; unknown values fall back to defaults and the page size is always sent as 25
- [Phase 02]: DataTable shows ErrorState on error and the emptyState element when there are no rows; Pagination moves focus to the table caption on a page change
- [Phase 02]: Extra test routes replace the real screen with the same path in renderRoutes
- [Phase 02]: 02-12: Low/Out of stock helper line sits under the filter bar, not inside the Stock field, to keep the filter row aligned
- [Phase 02]: 02-12: Category select re-applies its saved value once options load (a select cannot hold a value without an option)
- [Phase 02]: 02-13: Stock adjustments refetch the product detail (server bumps updated_at); photo changes patch the cache in place so the changed-elsewhere check stays exact
- [Phase 02]: 02-13: ImageUpload does type, 8 MB and free-slot checks and returns {accepted, refused, skipped}; uploads run one at a time
- [Phase 02]: 02-14: Hiding a category asks for confirmation only when an existing visible category is switched off; a tab-separated CSV gets the same browser-side message as a semicolon one
- [Phase 3]: 03-01: Cart GST is rounded half-up per line; totals are sums of line values (D-05)
- [Phase 3]: 03-01: Hidden products stay in the cart as unavailable lines; out_of_stock lines do not also report insufficient_stock
- [Phase 3]: 03-08: Settings keeps owner-accepted GSTIN wording; only the Members form adopts UI-SPEC B5
- [Phase 03]: 03-02: a failing cart line reports one reason in the cart's own order; placement locks cart row, products by id, then the counter row
- [Phase 03]: 03-02: GET /home reuses the GET /categories function; make_order stages orders without touching stock or cart
- [Phase 03]: 03-07: GSTIN check digit runs after the format and state checks; write_mobile_env accepts only private or loopback IP literals or localhost as the API address
- [Phase 3]: 03-11: expo-router 57.0.32 peers (reanimated 4.5.1, worklets 0.10.1, gesture-handler 2.32.0, react-dom 19.2.3) and expo-asset 57.0.22 pinned directly; decode-uri-component high advisory is a documented exception until SDK 58
- [Phase 3]: 03-03: admin cancel reuses cancel_order(member_id=None) so member and admin cancel share one stock-restoring path; other status moves lock the order row and use check_transition
- [Phase 3]: 03-03: the order list and the CSV export share one statement builder (admin_orders_statement), so filters and invalid_date_range cannot drift; csvsafe is the single formula-injection writer for product and order CSV
- [Phase 3]: Chunked secure-store session adapter (1,500-char parts, count last, this-device-only); no AsyncStorage
- [Phase 3]: Transient offline or 5xx failures while checking the saved session keep the stored session; only real refusals run endSession
- [Phase 3]: Root Stack.Protected order is (auth), (app), change-password so members open the app and only needs-password-change lands on the forced screen
- [Phase 3]: 03-04: a member cancelling their own order sends no push; an admin cancel does
- [Phase 3]: 03-04: every queued notification runs through run_safely, so nothing a notification raises can surface after a finished order or status change
- [Phase 3]: 03-09: a 409 invalid_transition locks the status buttons until Reload order succeeds; sign-out clears the query cache a second time once the shell has unmounted
- [Phase 3]: 03-13: plural(n, one, many) returns the whole phrase ('1 item'); display name is name + size; Stepper takes a step prop and the screen handles the minimum-order message
- [Phase 3]: 03-05: an orphaned auth user is adopted banned-first (set_banned then update_password), so it never holds a requester's password while unbanned
- [Phase 3]: 03-05: both public account-request routes send Cache-Control no-store; the limiter is each route's first dependency; a public route without a limiter is caught by a walker and canary
- [Phase 3]: 03-14: useSetQuantity debounce is opt-in (debounceMs); only the Cart screen debounces, ADD and Product detail stay immediate
- [Phase 3]: 03-14: online.ts never imports api.ts; api.ts injects the API address and the offline ApiError through configureOnline()
- [Phase 3]: 03-06: reject deletes only an inactive member profile; approve refuses a request whose profile is gone (409 profile_missing)
- [Phase 3]: 03-15: Cancel button follows can_cancel only; a 404 order detail is not retried and shows the neutral not-found state; reorder sends only the order id and keeps skipped items in memory for the Cart notice
- [Phase 03]: 03-10: Requests list keeps Pending as the no-filter status choice so the address carries only accepted, rejected or all
- [Phase 03]: 03-10: Reject on 409 not_pending closes the dialog and shows the Reload request callout in the Decision card; 502 stays inside the open dialog
- [Phase 03]: 03-10: tel: and mailto: links are built from cleaned phone and e-mail values (T-03-55)
- [Phase 03]: 03-16: Log in now and Back to log in use router.dismissTo; Apply again and the unknown-token restart use router.replace; clearRequest removes the token and the saved form
- [Phase 03]: 03-16: the offline banner frame is mounted once in the root layout; the signed-out recovery loop starts there, the member loop stays in (app)/_layout
- [Phase 03]: 03-17: expo-notifications is loaded through one replaceable lazy loader after the Expo Go and device guards (Jest cannot run native import()); eas-cli 27.11.0 recorded as owner-run npx only

### Pending Todos

None yet.

### Blockers/Concerns

- [Phase 1] The database is Supabase-hosted Postgres, with no local install (user decision). It needs the Supabase project URL, keys and database connection strings.
- [Phase 1-2] Supabase project and keys are needed for the real login. Until then the mock auth mode is used.
- [Phase 3] Real-device push and the Razorpay native module need an EAS development build (an Expo account is needed), not Expo Go.
- [Phase 4] Invoices need real business details from the user (legal name, GSTIN, address, state, prefix).
- [Phase 5] Contabo VPS, domain, an off-server backup store and an Apple Developer account are not in place yet. There is no Docker on the dev PC, so the compose setup is only fully verified on the VPS.
- [Open] The mentor has not yet confirmed: prices ex-GST, stock reserved at order placement, credit switch off by default, and no delivery charge. These are kept as settings.

### Quick Tasks Completed

| # | Description | Date | Commit | Directory |
|---|-------------|------|--------|-----------|
| 261218-ins | Upgrade mobile app from Expo SDK 57 to SDK 58 (owner approved; Play Store Expo Go) | 2026-12-18 | 2b46a52 | [261218-ins-upgrade-mobile-app-from-expo-sdk-57-to-s](./quick/261218-ins-upgrade-mobile-app-from-expo-sdk-57-to-s/) |
| 261219-cur | Member notification bell with in-app inbox (owner requested; migration 0006 live 2026-12-19) | 2026-12-19 | cb2bfd2 | [261219-cur-member-notification-bell-with-in-app-inb](./quick/261219-cur-member-notification-bell-with-in-app-inb/) |
| 261219-cut | Reorder on My orders rows; short-stock lines added as reduced (owner requested) | 2026-12-19 | 6a41166 | [261219-cut-re-order-button-copies-a-past-order-into](./quick/261219-cut-re-order-button-copies-a-past-order-into/) |
| 4 | Fix lost first Save click, audit log phone overflow, and mobile npm audit warnings (owner requested) | 2026-12-22 | d64ac72 | — |
| 5 | Admin shows the no-internet message instead of hanging on Saving or keeping old rows (owner requested) | 2026-12-22 | 2f07b18 | — |

## Deferred Items

Items acknowledged and deferred at milestone close, most recent first:

| Category | Item | Status | Deferred At | Milestone |
|----------|------|--------|-------------|-----------|
| *(none)* | | | | |

## Session Continuity

Last session: 2026-12-11T00:39:49.282Z
Stopped at: Phase 4 context gathered
Resume file: .planning/phases/04-payments-gst-invoices-promotions-dashboard/04-CONTEXT.md
