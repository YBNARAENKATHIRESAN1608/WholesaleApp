---
phase: 02-catalogue-stock-admin-panel
plan: 10
subsystem: ui
tags: [react, datatable, pagination, filters, react-query, react-router, vitest]

requires:
  - phase: 02-catalogue-stock-admin-panel
    provides: 02-02 GET /admin/members, 02-06 apiJson and AuthProvider, 02-07 Button/Callout/Icon, 02-08 test helpers, 02-09 session handling
provides:
  - "DataTable<T>, CellText, Pagination, FilterBar, Badge, PageHeader, Skeleton, EmptyState, ErrorState shared list components (ADM-02)"
  - "pages/members/api.ts: MemberOut, Page<T>, listMembers, getMember, memberKeys"
  - "Members list screen at /members (AUTH-01 list)"
affects: [02-11, 02-12, 02-13, 02-14]

actuals:
  tokens: 14000
  tasks: 2
  commits: 3
plan_head_before: a8e23ef5ff2a111f92910208f5498c6356be8595
plan_head_after: b7890b33d7952aa8f8e743201a0a31adabfcd992
commits: 3
status: complete

tech-stack:
  added: []
  patterns:
    - "List state lives in the address bar (q, type, status, sort, page); unknown values fall back to defaults; default sort and page 1 are left out of the address"
    - "Sort strings are server sort keys: 'name' ascending, '-name' descending; a header press flips it"
    - "FilterBar.onChange(name, value): name is 'search' for the text box (sent 300 ms after typing stops) or the select's name; a changed filter resets page to 1"
    - "DataTable shows ErrorState on error and the emptyState element on no rows; caption carries data-table-caption so Pagination can move focus to it"
    - "Page size is always sent (25); the server default for members is 20"

key-files:
  created:
    - admin/src/components/DataTable.tsx
    - admin/src/components/Pagination.tsx
    - admin/src/components/FilterBar.tsx
    - admin/src/components/Badge.tsx
    - admin/src/components/PageHeader.tsx
    - admin/src/components/Skeleton.tsx
    - admin/src/components/EmptyState.tsx
    - admin/src/components/ErrorState.tsx
    - admin/src/components/DataTable.test.tsx
    - admin/src/pages/members/api.ts
    - admin/src/pages/members/MembersListPage.tsx
    - admin/src/pages/members/MembersListPage.test.tsx
  modified:
    - admin/src/router.tsx
    - admin/src/theme.css
    - admin/src/test/utils.tsx

key-decisions:
  - "DataTable gained optional props beyond the plan's list: things (plural noun for the error text), captionId"
  - "Admin badge uses the sliders icon, Member the users icon, You the neutral circle: the UI-SPEC fixes tone but not icon"
  - "A page number past the last page in the address is replaced by the last page"

patterns-established:
  - "Later lists define Column<T>[] with sticky first column and hideBelow, then DataTable + Pagination + FilterBar in a .page-content div under a PageHeader"

requirements-completed: [AUTH-01, ADM-02]

duration: 40min
completed: 2026-12-09
---

# Phase 2 Plan 10: Shared list components and the Members list Summary

**The owner opens Members and sees every account, 25 per page, in a shared accessible table with search, Account type and Status filters, sortable columns, Member/Admin and Active/Deactivated badges, a You badge and "Has not signed in yet", all kept in the address bar.**

## Performance

- **Duration:** about 40 min
- **Tasks:** 2 (task 1 tracer, task 2 as RED then GREEN)
- **Commits:** 3 (measured from the ledger)

## Accomplishments
- `DataTable`: visually hidden caption, `th scope="col"`, sortable headers as buttons with `aria-sort` (ascending, descending, none), keyboard-reachable scroll region, sticky first column, `hideBelow` 768/1024 columns, 48px rows, 5 skeleton rows with `aria-busy` on first load, 60% opacity rows with `aria-busy` while paging, one-line truncation with the full text in `title` (`CellText`).
- `Pagination`: "Showing 26–50 of 134 members", singular for one row, "Page 2 of 6", "Previous page" and "Next page" disabled at the ends, focus moves to the table caption on a page change.
- `FilterBar` (300 ms debounce, labelled search, labelled selects, "Clear filters" only while a filter is active), `EmptyState`, `ErrorState` ("We could not load members." + "Try loading again").
- Members screen: columns, badges, You (matched to `useAuth().username`), "Has not signed in yet", both empty states ("No retailers yet" with Add member, "No members found" with Clear filters), load-error state that refetches.
- 31 new tests; full admin suite 136 passed.

## Task Commits

1. Task 1 (tracer): 2764a57 feat - members list in a shared paged table with badges and pager
2. Task 2 RED: 910dd62 test - search, type, status and list states (8 tests failing for the right reason)
3. Task 2 GREEN: b7890b3 feat - FilterBar, EmptyState, ErrorState and the Members filters

Tracer gate: the tracer slice's verify is automated-only (test and build); both re-ran green before the expansion task.

## Deviations from Plan

**1. [Rule 3 - Blocking] Extra test routes did not replace the real screen**
- **Found during:** Task 1
- **Issue:** `renderRoutes(..., { extraRoutes })` appended stand-in routes after the real children. Once the real `members` route exists, a stand-in with the same path (used by the AppShell tests) would lose to it.
- **Fix:** an extra route now replaces the real child with the same path.
- **Files modified:** admin/src/test/utils.tsx
- **Commit:** 2764a57

**2. [Rule 2 - Missing critical] Page past the last page**
- A pasted address like `?page=99` would show an empty table and a confusing pager. The page now replaces it with the last page once the total is known. Not in the plan.
- **Commit:** 2764a57

No other deviations. The unit `type="tracer"` task 1 deliberately left error/empty handling to task 2, as the plan splits them.

## Issues Encountered
- None blocking. `npm run lint` still reports the 2 pre-existing warnings from 02-09 (Toast.test.tsx, ChangePasswordPage.tsx); none from this plan's files.

## Known Stubs
None.

## Threat Flags
None. T-02-53: filter and sort values from the address are narrowed to known choices before the request, and the server validates them again; no packages were added (T-02-SC).

## Human check pending
The UI-SPEC "long text" backstop (a 120-character business name ending in an ellipsis with the full text on hover) and the 360px layout (sticky Username column, hidden Phone and Created columns, action button below the title) need a look in a real browser. The unit tests check the `title` and the column classes only, not the rendered ellipsis.

## Verification
- `npm --prefix admin run lint` exit 0 (2 pre-existing warnings), `build` exit 0, `test` 136 passed (9 files), `check:secrets` "no secrets found", `check:approved` "approved: ok".

## Self-Check: PASSED
- Files found: DataTable.tsx, Pagination.tsx, FilterBar.tsx, Badge.tsx, PageHeader.tsx, Skeleton.tsx, EmptyState.tsx, ErrorState.tsx, members/api.ts, MembersListPage.tsx and both test files.
- Commits found in HEAD: 2764a57, 910dd62, b7890b3.
