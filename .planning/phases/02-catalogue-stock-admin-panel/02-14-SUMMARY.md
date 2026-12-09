---
phase: 02-catalogue-stock-admin-panel
plan: 14
subsystem: ui
tags: [react, react-query, csv, dialog, vitest]

requires:
  - phase: 02-catalogue-stock-admin-panel
    provides: 02-03 categories API, 02-05 CSV import/export API, 02-12 categories query and select helpers, 02-13 dialog pattern
provides:
  - "ImportExportPage: export card plus a three-step import (Choose file, Check file, Import) with row-level problems, warnings and a finished state"
  - "import-export/api.ts: CsvCheckResult, todayStamp, downloadProductsCsv, checkCsv, importCsv"
  - "csvSniff.ts: sniffDelimiter and readFirstLine (browser-side semicolon/tab rejection)"
  - "CategoriesPage: always-expanded category tree with Hidden badge, Sort number, Add sub-category and Edit category"
  - "CategoryDialog {categories, target, onClose}: add or edit name, parent, icon, sort order, visibility; hide confirm; slug, depth and changed-elsewhere handling"
  - "categories/api.ts: createCategory, updateCategory, invalidateCategories"
  - "Routes /categories and /import-export: every sidebar destination is now a real screen (ADM-02)"
affects: []

actuals:
  tokens: 23400
  tasks: 2
  commits: 2
plan_head_before: ac075024c0e5b4c735e3fde35afc90c1c01f17cd
plan_head_after: 55a4aaea2b52c64cb2af5f89257c2fd98a0d7d8c
commits: 2
status: complete

tech-stack:
  added: []
  patterns:
    - "A raw File is the fetch body for the CSV upload, with Content-Type forced to text/csv; charset=utf-8; a 422 csv_invalid is returned as an invalid result instead of thrown, so a check and a refused import share one display path"
    - "Whole-file problems (not_utf8, header_mismatch, too_many_rows, semicolon_separated) arrive as one error with row 1 and a code; the page shows one UI-SPEC message instead of a table"
    - "A form dialog sets the field to focus in a ref and an effect moves focus once the save has finished, because the fields are disabled while a save runs"

key-files:
  created:
    - admin/src/pages/import-export/api.ts
    - admin/src/pages/import-export/csvSniff.ts
    - admin/src/pages/import-export/csvSniff.test.ts
    - admin/src/pages/import-export/ImportExportPage.tsx
    - admin/src/pages/import-export/ImportExportPage.test.tsx
    - admin/src/pages/categories/CategoriesPage.tsx
    - admin/src/pages/categories/CategoryDialog.tsx
    - admin/src/pages/categories/CategoriesPage.test.tsx
  modified:
    - admin/src/pages/categories/api.ts
    - admin/src/router.tsx
    - admin/src/theme.css

key-decisions:
  - "A tab-separated file is rejected in the browser with the same message as a semicolon file (the UI-SPEC and the server use one message for both)"
  - "Hiding only asks for confirmation when an existing, visible category is being switched off; creating a category with Show to retailers off does not ask, because nothing visible is being hidden"
  - "The Hide dialog names the category as stored (before any rename in the same edit)"
  - "Counts are pluralised ('1 problem found', 'Import 1 product') while keeping the UI-SPEC wording for every other number"
  - "A whole-file problem shows its message alone; 'Nothing was imported.' is used only for the row-problem list"
  - "Add category is disabled until the category list has loaded, because the parent choices and the default sort number come from it"

patterns-established:
  - "Server-sent 'valid: false' on an apply (200 or 422) is shown exactly like a failed check"

requirements-completed: [CAT-05, CAT-07, ADM-02]

duration: 16 min
completed: 2026-12-09
---

# Phase 2 Plan 14: Import/Export and Categories screens Summary

**The owner can export every product, check an edited CSV with a no-change dry run and import it all-or-nothing, and can build the category tree (add, edit, sort, hide); every sidebar destination is now a real screen.**

## Performance

- **Duration:** about 16 min
- **Started:** 2026-12-09T14:10:00Z
- **Completed:** 2026-12-09T14:26:00Z
- **Tasks:** 2
- **Files modified:** 11 (8 created, 3 modified)

## Accomplishments

- Import / Export screen (CAT-07): `products-YYYYMMDD.csv` download named by the panel with the Asia/Kolkata date and the object URL released straight after the click; three-step import where Check file is a dry run, problems are listed by spreadsheet row, column and reason (capped at 200 inside a scroll region), warnings do not stop the import, and Import {n} products appears only for a valid file.
- Browser-side guards before upload: `.csv` only, 2 MB, and a first-line delimiter check that refuses semicolon or tab files with the Excel "CSV UTF-8 (Comma delimited)" message and never offers Check file.
- Whole-file messages for not UTF-8, wrong column names (Missing / Not recognised lists), too big (also for a 413) and semicolons.
- Categories screen (CAT-05): top-level rows in sort order with indented sub-categories, "Hidden" badge, "Sort {n}", Add sub-category (top level only) and Edit category; empty, 6-skeleton-row and error states; dialog with parent select (locked with a hint when the category has sub-categories), icon, sort order that defaults to the highest sibling plus one and follows the chosen parent, and Show to retailers.
- Hide asks "Hide {name}?" with "Keep category visible" focused first; slug-taken, depth and changed-elsewhere (Reload categories) errors are mapped.
- 58 new tests (34 import/export, 24 categories); the whole admin suite is 22 files, 347 tests.

## Task Commits

1. **Task 1: end to end import and export (tracer)** - `306b4e1`
2. **Task 2: category tree (TDD, tests written with the screen)** - `55a4aae`

Tracer gate (auto mode): `test`, `build` and `lint` re-run after Task 1, all passed, then expansion continued.

## Verification

- `npm --prefix admin run lint` exit 0 (only the 6 warnings that existed before this plan)
- `npm --prefix admin run build` exit 0
- `npm --prefix admin run test` exit 0: 22 files, 347 tests
- `npm --prefix admin run check:secrets` prints "no secrets found"
- `npm --prefix admin run check:approved` prints "approved: ok"
- Acceptance greps all return 1 or more (Checking does not change any products., Showing the first 200 problems., dry_run, text/csv, Add sub-category, Keep category visible, the top-level hint, CategoriesPage in router.tsx)
- Phase gate, backend: `pytest backend/tests --require-db -q` 610 passed; `db_status.py --expect-head` current=0003 head=0003; `check_supabase.py` ALL CHECKS PASSED; `ruff check backend --no-cache` exits non-zero with 5 pre-existing E501 errors in `backend/scripts/write_admin_env.py` (not touched by this plan, see Issues Encountered and `deferred-items.md`)

## Decisions Made

See `key-decisions` above.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] Focus was lost after a refused category save**
- **Found during:** Task 2 (tests)
- **Issue:** On a server error such as slug_taken the Name field was still disabled (the save was pending) when focus was requested, so focus stayed on the Save button.
- **Fix:** The field to focus is kept in a ref and an effect applies it once the save has finished.
- **Files modified:** admin/src/pages/categories/CategoryDialog.tsx
- **Commit:** 55a4aae

**2. [Rule 2 - Missing] Small CSS sections**
- Added "Import / Export" and "Categories: tree and dialog" sections to `theme.css` (the plan names the file); no shared class was changed.

---

**Total deviations:** 1 auto-fixed (1 Rule 1) plus the CSS note. **Impact:** none on scope.

## Issues Encountered

- `ruff check backend` reports 5 E501 (line too long) errors in `backend/scripts/write_admin_env.py`. This plan did not touch the backend; the file is a secrets helper that is out of scope here and was not opened. Logged in `deferred-items.md`.

## Known Stubs

None.

## Human check (deferred)

The plan's `<human-check>` (add Household / Cleaning in a real browser, hide Household, view at 360px, then export, edit in Excel, check and import) needs a person with the API and panel running; it was not performed here. The tests cover the logic: the hide confirm, the narrow-screen CSS rule (`.category-actions` takes the full row at 640px and below) and the delimiter, size, header and 422 paths.

## Next Phase Readiness

This is the last plan of Phase 2. Phase verification (and the human checks collected in the 02-12, 02-13 and 02-14 summaries) can now run.

## Self-Check: PASSED

- All 8 created files exist; commits `306b4e1` and `55a4aae` are ancestors of HEAD.
