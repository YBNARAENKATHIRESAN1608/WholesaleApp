---
phase: 04-payments-gst-invoices-promotions-dashboard
plan: 16
subsystem: admin-ui
status: complete
tags: [audit-log, react, react-query, admin-panel, labels, vitest]

requires:
  - phase: 04-payments-gst-invoices-promotions-dashboard
    provides: GET /admin/audit-log, /filters and /{id} plus audit_actions.py (48 codes) from 04-08; the Promotions screen and nav state from 04-14
provides:
  - /audit-log screen with URL-state filters, sortable When column, 25 a page, skeleton, empty and error states
  - AuditDetail dialog (640 wide, ?entry= deep link, field table, raw JSON disclosure)
  - lib/auditLabels.ts (AUDIT_LABELS, auditPhrase, ENTITY_TYPE_LABELS, entityTypeLabel, itemHref) with a test that reads the backend code list
  - "Audit log" sidebar item (history icon) between Import / Export and Settings
affects: [04-21 phase gate]

plan_head_before: b8cd347a680f0c9fa0d7ba33fb6d64a776f4ebc1
plan_head_after: d9e9863e4752b47a8b6e29f197b6ef8137699534
actuals:
  tokens: 36000
  tasks: 2
  commits: 2

tech-stack:
  added: []
  patterns:
    - "A frontend test reads a backend source file (audit_actions.py) so the two lists cannot drift apart"
    - "Dialog opened by a URL param (?entry=) with focus returned to the opener button on close"

key-files:
  created:
    - admin/src/lib/auditLabels.ts
    - admin/src/lib/auditLabels.test.ts
    - admin/src/pages/audit-log/api.ts
    - admin/src/pages/audit-log/AuditLogPage.tsx
    - admin/src/pages/audit-log/AuditDetail.tsx
    - admin/src/pages/audit-log/audit-log.css
    - admin/src/pages/audit-log/AuditLogPage.test.tsx
  modified:
    - admin/src/router.tsx
    - admin/src/components/AppShell.tsx
    - admin/src/components/AppShell.test.tsx

key-decisions:
  - "The page builds its own filter row (same filter-bar classes) instead of the shared FilterBar, because FilterBar always shows a search box and the audit log has no search."
  - "The Action select lists every phrase in AUDIT_LABELS plus any extra code the server reports in /filters, so a new backend action is still filterable (shown by its raw code) before a phrase is added."
  - "Nested details are flattened to one row per value, named by dotted path (changed.title) and indented by depth; a list of plain values stays on one row joined by commas."
  - "Address-bar values (actor, action, type, dates) are checked against a pattern or the known list before being sent; anything else is ignored."
  - "Test reads audit_actions.py via import.meta.dirname because the jsdom test environment gives import.meta.url an http address."

requirements-completed: [ADM-03]

duration: 25min
completed: 2026-12-11
---

# Phase 4 Plan 16: Admin Audit log screen Summary

The owner can open Audit log, filter by who, action, item type and dates (all kept in the address bar), read each change in plain English, and open an entry to see exactly what changed; a test fails if the backend adds an audit code that has no phrase.

## Accomplishments

- **Tracer (Task 1):** `/audit-log` with the table (When, Who, Action, Item, Details), five filters, pagination, and the detail dialog. The tracer test selects "Marked order paid" and checks the request carries `action=payment.mark_paid`, the address bar too, the row shows the phrase, "owner" and an "Order ORD/26-27/00001" link to `/orders/o1`, "View details" opens the dialog with the note under "What changed", and "Close details" returns focus to the button.
- **Labels:** `auditLabels.ts` has phrases for all 48 backend codes, the five "order.status" special phrases, entity type names and `itemHref` (link only while the item exists). `auditLabels.test.ts` reads `backend/app/services/audit_actions.py`, extracts the `AUDIT_ACTIONS` and `AUDIT_ENTITY_TYPES` literals, and fails if a code or item type has no label (or a label exists for a code the backend does not have).
- **States (Task 2):** System entries (clock icon, `actor=system` filter), deleted items as plain text, unknown codes shown raw, reversed dates (message and no request), both empty states with "Clear filters", skeleton loading, error with "Try loading again", past-the-end page redirect, `?entry=` deep link, "We could not find that entry." for a 404, nested and 5,000-character values shown in full, raw JSON in a focusable `pre` labelled "Raw details" rendered as text, Esc and scrim close with focus returned.
- All values are rendered as React text; no `dangerouslySetInnerHTML` (T-04-110). The page has no write action (T-04-113).

## Verification

- `npx vitest run src/pages/audit-log src/lib/auditLabels.test.ts src/components/AppShell.test.tsx`: 3 files, 57 tests pass (run twice).
- `npx tsc --noEmit -p tsconfig.json`: exit 0. `npm run build`: exit 0. `npm run lint`: exit 0, only the warnings that existed before this plan (none in the new files).

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] AppShell test listed nine sidebar sections**
- **Found during:** Task 1
- **Issue:** Adding the "Audit log" nav item changes the sidebar list asserted by `AppShell.test.tsx`.
- **Fix:** Added "Audit log" (before "Settings") to the expected list and changed the test name to "ten sections".
- **Files modified:** admin/src/components/AppShell.test.tsx
- **Commit:** ce1ce70

**2. [Rule 3 - Blocking] jsdom gives `import.meta.url` an http address**
- **Found during:** Task 1
- **Issue:** The plan says to resolve the backend file from `import.meta.url`; `fileURLToPath` rejected it under jsdom, and the node test environment cannot load the shared setup file (it needs `window`).
- **Fix:** Resolve from `import.meta.dirname` (the file's folder), three levels up to the repository root.
- **Files modified:** admin/src/lib/auditLabels.test.ts
- **Commit:** ce1ce70

**3. [Design choice] No shared FilterBar**
- FilterBar always renders a search box, which the audit log has no use for (the backend has no search). The page uses the same `filter-bar` / `filter-select` classes with its own selects. No shared component was changed.

## Threat Flags

None. No new endpoint, auth path or schema; the page only reads the three existing audit-log routes.

## Known Stubs

None.

## Items for the owner (not automated)

- The plan's human check: open /audit-log in a real browser after some Phase 4 actions, open an entry with a long value, and confirm the dialog body scrolls while "Close details" stays visible. The CSS reuses the shared `.dialog` layout (scrolling body, fixed footer) but jsdom cannot prove it.

## Self-Check: PASSED

- Files exist: auditLabels.ts, auditLabels.test.ts, audit-log/api.ts, AuditLogPage.tsx, AuditDetail.tsx, audit-log.css, AuditLogPage.test.tsx (all created and committed).
- Commits exist: ce1ce70 (Task 1), d9e9863 (Task 2).
