---
phase: 03-member-app-cart-checkout-orders
plan: 10
subsystem: admin
tags: [react, tanstack-query, react-router, vitest, requests, account-requests, counters]

requires:
  - phase: 03-member-app-cart-checkout-orders
    provides: admin account-request API (list, detail, approve, reject) from 03-06; counters hook, nav badge and inbox icon from 03-09
provides:
  - Admin Requests list at /requests (status and search in the address bar, 25 per page, sort by Business and Requested)
  - Request detail at /requests/:requestId with the Request card, the Decision card, accept and reject
  - RejectRequestDialog (480px, required reason, counter from 400, Keep request pending focused first)
  - Requests sidebar item (inbox icon) between Members and Import / Export with the pending-requests badge
  - requests api client (listRequests, getRequest, approveRequest, rejectRequest, invalidateRequests, REQUEST_STATUS_LABEL)
affects: [03-13 and later verification, end-of-phase owner test]

actuals:
  tokens: 15000
  tasks: 2
  commits: 2
plan_head_before: 12d39b17d63efcd29fc5cb87fb95c7df61ee3d7c
plan_head_after: cfd0b3cae7de823a3f3bd6296a9ebe0a41e7ed41

tech-stack:
  added: []
  patterns:
    - "Pending is the 'no filter' choice of the Requests status select, so it is absent from the address; all, approved and rejected are written to it"
    - "The reject dialog is remounted with a fresh key each time it is asked for, so the reason field starts empty without an effect"
    - "A decision error goes through one handler: 409 not_pending closes the dialog and shows the Reload request callout, 404 refreshes to the not found state, anything else shows the mapped message inside the open dialog"

key-files:
  created:
    - admin/src/pages/requests/api.ts
    - admin/src/pages/requests/RequestStatus.tsx
    - admin/src/pages/requests/RequestsListPage.tsx
    - admin/src/pages/requests/RequestsListPage.test.tsx
    - admin/src/pages/requests/RequestDetailPage.tsx
    - admin/src/pages/requests/RequestDetailPage.test.tsx
    - admin/src/pages/requests/RejectRequestDialog.tsx
    - admin/src/test/requestFixtures.ts
  modified:
    - admin/src/router.tsx
    - admin/src/components/AppShell.tsx
    - admin/src/components/AppShell.test.tsx
    - admin/src/auth/LoginPage.test.tsx
    - admin/src/theme.css

key-decisions:
  - "The list always sends status explicitly (pending when the address has none) and sends sort only when the address has one, so the server keeps choosing oldest-first for Pending and newest-first for the rest"
  - "tel: links are built from the digits and a leading + of the typed phone, and mailto: only when the e-mail has no spaces, quotes or angle brackets; the shown text is the stored text"
  - "A decided request with no admin name or no time drops that part of the sentence (Accepted on ... / Accepted by owner.) instead of printing a blank"

patterns-established:
  - "Request status badge reuses the existing tones: Pending warning with clock, Accepted success with check, Rejected danger with close"

requirements-completed: []
requirements-partial: [AUTH-08]  # NOT ticked, as instructed; the app screens for requesting an account and checking status remain

coverage:
  - id: D1
    description: "Sidebar Requests item (inbox icon) between Members and Import / Export; link name 'Requests, {n} new', badge hidden from screen readers, 99+ above 99, same counters query as Orders"
    requirement: "AUTH-08"
    verification:
      - kind: unit
        ref: "admin/src/components/AppShell.test.tsx (new-requests counter) and RequestDetailPage.test.tsx (tracer)"
        status: pass
    human_judgment: false
  - id: D2
    description: "Requests list: Pending default, status and search in the address and the request, 25 per page, sort, columns with Phone and E-mail hidden classes, sticky Business link, status badges, unknown address values fall back"
    requirement: "AUTH-08"
    verification:
      - kind: unit
        ref: "admin/src/pages/requests/RequestsListPage.test.tsx"
        status: pass
    human_judgment: false
  - id: D3
    description: "List empty states (No requests waiting / No requests found with Clear filters), loading, error with retry, paging"
    requirement: "AUTH-08"
    verification:
      - kind: unit
        ref: "admin/src/pages/requests/RequestsListPage.test.tsx"
        status: pass
    human_judgment: false
  - id: D4
    description: "Detail: every field the retailer sent, tel: and mailto: links, Not provided for an empty GSTIN, address line breaks, no password anywhere, request text rendered as text only; accepted and rejected decision text with admin and time, quoted reason or none, not found and load error"
    requirement: "AUTH-08"
    verification:
      - kind: unit
        ref: "admin/src/pages/requests/RequestDetailPage.test.tsx (Request detail: cards)"
        status: pass
    human_judgment: false
  - id: D5
    description: "Accept asks first, posts approve only after confirming, toasts 'has been e-mailed' or 'E-mail is not set up yet' by email_queued, shows the decision and refetches the counters"
    requirement: "AUTH-08"
    verification:
      - kind: unit
        ref: "admin/src/pages/requests/RequestDetailPage.test.tsx (tracer)"
        status: pass
    human_judgment: false
  - id: D6
    description: "Reject dialog: empty or blank reason shows the field error and sends nothing, trimmed reason posted as {reason}, success toast, counter from 400 and cap at 500, Keep request pending focused first, both buttons disabled and Esc ignored while sending, reason empty on each reopen"
    requirement: "AUTH-08"
    verification:
      - kind: unit
        ref: "admin/src/pages/requests/RequestDetailPage.test.tsx (Request detail: reject)"
        status: pass
    human_judgment: false
  - id: D7
    description: "409 not_pending on accept or reject shows 'This request was already handled' with Reload request and locks the buttons until the reload; 502 shows the sign-in service message inside the open dialog with the typed reason kept"
    requirement: "AUTH-08"
    verification:
      - kind: unit
        ref: "admin/src/pages/requests/RequestDetailPage.test.tsx (reject and accept failures)"
        status: pass
    human_judgment: false
  - id: D8
    description: "Requests table keeps the shared scroll region and sticky Business column at 375px wide"
    requirement: "AUTH-08"
    verification:
      - kind: manual
        ref: "Not run: needs a browser window 375px wide (plan human-check at end of phase). Only the hide-below classes and the col-sticky class are asserted in tests"
        status: not-run
    human_judgment: true
  - id: D9
    description: "End-to-end against the live API: a real request from the app accepted or rejected from this screen, then a phone sign-in"
    requirement: "AUTH-08"
    verification:
      - kind: manual
        ref: "Not run: needs the app (03-16) and a running backend; first real use is the end-of-phase owner test"
        status: not-run
    human_judgment: true

duration: 35min
completed: 2026-12-10
status: complete
---

# Phase 3 Plan 10: Admin Requests screens Summary

**The owner can open Requests from the sidebar (with a live count of waiting requests), list and search them, open one and accept it (toast depends on whether an e-mail was queued) or reject it with a required reason the retailer will read, with the already-handled and sign-in-service failures handled.**

## Performance

- **Duration:** about 35 min
- **Completed:** 2026-12-10
- **Tasks:** 2 (1 tracer, 1 TDD-marked)
- **Files:** 13 (8 created, 5 modified) plus this SUMMARY

## Accomplishments

- `/requests`: shared `DataTable` with Business (sticky link), Contact person, Phone (hidden below 768px), E-mail (hidden below 1024px), Requested and the status badge. Status select (Pending, Accepted, Rejected, All) and search live in the address bar; empty states and the load error follow the UI-SPEC.
- `/requests/:requestId`: a Request card with every field (links for phone and e-mail, "Not provided", address line breaks) and a Decision card with the pending buttons or the decided text. Accept opens "Accept {business}?" first.
- Reject opens the 480px dialog; an empty reason shows "Enter a reason the retailer can read." and sends nothing.
- Every decision refreshes the lists, the request and the sidebar counters; the Requests badge uses the same counters query as Orders.
- No package added; `admin/package.json` and the lock file are unchanged against `2e2ba0b`.

## Task Commits

1. **Task 1 (tracer):** `63db1d7` feat: Requests reachable from the sidebar, a request opened and accepted
2. **Task 2:** `cfd0b3c` test: reject with a reason, list filters and states, 409 and 502 failures

**Plan metadata:** the docs commit that holds this SUMMARY, STATE.md, state.json and ROADMAP.md.

## Verification

- `npm --prefix admin run test`: 29 files, 513 tests pass (run twice in a row after the last change)
- `npm --prefix admin run lint`: exit 0 (only the warnings that were already there)
- `npm --prefix admin run build`: exit 0
- `npm --prefix admin run check:secrets`: no secrets found
- `npm --prefix admin run check:approved`: approved: ok
- `git diff --quiet 2e2ba0b -- admin/package.json admin/package-lock.json`: exit 0
- Acceptance greps: `requests/:requestId` in the router, `pending_requests` in AppShell, `E-mail is not set up yet` and `Reload request` in the detail page, `Enter a reason the retailer can read.` in the dialog, `No requests waiting` in the list page, all present
- No `dangerouslySetInnerHTML`; `admin/.env.local` never read

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] Existing tests listed the old six sidebar links**
- **Found during:** Task 1
- **Fix:** `AppShell.test.tsx` and `LoginPage.test.tsx` now expect Requests between Members and Import / Export. `LoginPage.test.tsx` is not in the plan's file list.
- **Committed in:** 63db1d7

### Plan structure

**2. Files beyond the plan's list:** `RequestStatus.tsx` (the status badge, shared by list and detail), `admin/src/test/requestFixtures.ts` (shared fixtures so the two test files do not import each other, as in 03-09), the `.reject-dialog` and `.request-reason` rules in `theme.css`, and `LoginPage.test.tsx` above. Total 13 files.

**3. The reject dialog and the decision error handling landed in Task 1.** The detail page imports `RejectRequestDialog`, and the single decision error handler covers accept as well as reject, so both were written with the tracer. Task 2 then added the tests for them. As a result the Task 2 tests passed on first run (one failure came from a wrong assertion in my own test, and one flaky wait in the list test that I fixed), so there is no failing-first test commit for this plan, unlike 03-09. The behaviours are pinned all the same: every item in the plan's `<behavior>` block has a test.

## Deliberate choices

- Reject on a 409 closes the dialog and shows the red Callout in the Decision card with the buttons locked, the same as the order status conflict in 03-09. A 502 on either action stays inside the open dialog with the typed reason kept.
- The reason is trimmed before sending; spaces alone count as empty.
- The list asks the server for `status=pending` explicitly, so the screen does not depend on the server default.

## Known Stubs

None.

## Threat Flags

None. T-03-55 (React text only, no `dangerouslySetInnerHTML`, `tel:` and `mailto:` links built from cleaned values; a test renders markup-like text and finds it as text), T-03-56 (409 not_pending shows the Reload request callout and locks the buttons), T-03-57 (the Decision card shows the deciding admin and the time from the server) are all covered by tests.

## Self-Check: PASSED

- Files: api.ts, RequestStatus.tsx, RequestsListPage.tsx and test, RequestDetailPage.tsx and test, RejectRequestDialog.tsx, requestFixtures.ts all present
- Commits 63db1d7 and cfd0b3c are ancestors of HEAD
