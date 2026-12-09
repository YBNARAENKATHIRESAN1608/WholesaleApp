---
phase: 02-catalogue-stock-admin-panel
plan: 05
subsystem: api
tags: [fastapi, csv, import-export, formula-injection, all-or-nothing, stock-ledger]
status: complete

requires:
  - phase: 02-catalogue-stock-admin-panel
    provides: read_capped_body and the raw-body upload pattern (plan 02-04)
  - phase: 02-catalogue-stock-admin-panel
    provides: normalise_sku, audit.record, stock ledger (plans 02-01, 02-03)
provides:
  - "GET /admin/products/export.csv: every product (hidden too) by SKU, UTF-8 with BOM, products-YYYYMMDD.csv (IST date), formula-injection defence on text cells (CAT-07, D-10, D-12)"
  - "POST /admin/products/import?dry_run=true|false: raw text/csv body up to 2 MiB; dry run returns valid/errors/warnings/summary/truncated; apply re-checks the bytes and imports all or nothing in one transaction (D-11)"
  - "csv_import stock movements with the admin's actor_id and one product.import audit row per import"
  - "ApiError(..., extra=dict): extra fields merged into the error body, detail and code can never be overridden"
affects: [02-14, phase-03]

actuals:
  tokens: 11900
  tasks: 2
  commits: 3
plan_head_before: 9440d57234d41140197acb2dfe1c0602cf14c9da
plan_head_after: 78724b4e72ce7051691caf4fdcb5efa337e733fe
commits: 3

tech-stack:
  added: []
  patterns:
    - "Apply never trusts an earlier dry run: it re-runs the check on the uploaded bytes, then locks matched products ORDER BY id FOR UPDATE and writes inside one savepoint and one commit"
    - "A text cell that starts with = + - @ tab CR LF, the full-width forms or an apostrophe gets one extra leading apostrophe on export; import strips exactly one, so the round trip is lossless"
    - "Whole-file problems (not_utf8, semicolon_separated, header_mismatch, too_many_rows, empty_file, unreadable) return one row-1 error; row problems carry spreadsheet row numbers (header = row 1, blank rows still counted)"

key-files:
  created:
    - backend/app/services/csv_products.py
    - backend/app/routers/admin_csv.py
    - backend/tests/test_csv_products.py
  modified:
    - backend/app/core/config.py
    - backend/app/core/errors.py
    - backend/app/main.py

key-decisions:
  - "The export date in the file name uses a fixed UTC+5:30 offset (India has no daylight saving), so no tzdata lookup is needed"
  - "Blank cells: required for sku, name, category_slug, unit, moq, qty_step, price, gst_rate and is_active; optional for description, pack_size, hsn_code, mrp; blank stock_qty keeps the stock of an existing SKU and is stock_required for a new one"
  - "Text cells are trimmed before the apostrophe is removed (description is not trimmed, matching the product API), and stored empty text and NULL compare as equal, so an export-import round trip reports everything unchanged"
  - "A lost race on a new SKU (unique violation while applying) rolls everything back and answers 409 changed_elsewhere instead of a 500"
  - "A header that is tab separated gets the same semicolon_separated answer as a semicolon one"

patterns-established:
  - "Import route order: admin_csv is included before admin_catalogue so /admin/products/export.csv is not captured by /admin/products/{product_id}"

requirements-completed: [CAT-07]

coverage:
  - id: D1
    description: "Export downloads every product as BOM-prefixed UTF-8 CSV with the fixed header and a dated file name; re-importing the exported file changes nothing"
    requirement: CAT-07
    verification:
      - kind: integration
        ref: "backend/tests/test_csv_products.py#test_export_downloads_every_product_as_utf8_with_a_bom"
        status: pass
      - kind: integration
        ref: "backend/tests/test_csv_products.py#test_exporting_then_importing_the_same_file_changes_nothing"
        status: pass
    human_judgment: false
  - id: D2
    description: "Dry run reports create/update/unchanged without writing; apply creates and updates by SKU with csv_import stock movements and one product.import audit row"
    requirement: CAT-07
    verification:
      - kind: integration
        ref: "backend/tests/test_csv_products.py#test_apply_creates_updates_writes_movements_and_one_audit_row"
        status: pass
    human_judgment: false
  - id: D3
    description: "Every bad file or row is refused with row, column, code and a plain message; nothing is imported when any row is bad; more than 200 problems are cut off and flagged"
    requirement: CAT-07
    verification:
      - kind: integration
        ref: "backend/tests/test_csv_products.py#test_a_bad_cell_is_reported_with_row_column_and_code_and_nothing_is_imported"
        status: pass
      - kind: integration
        ref: "backend/tests/test_csv_products.py#test_more_than_200_problems_are_cut_off_and_marked_truncated"
        status: pass
    human_judgment: false
  - id: D4
    description: "Formula-looking and apostrophe-leading names survive an export and import round trip unchanged"
    requirement: CAT-07
    verification:
      - kind: integration
        ref: "backend/tests/test_csv_products.py#test_names_that_start_with_an_apostrophe_round_trip_exactly"
        status: pass
    human_judgment: false

duration: 75min
completed: 2026-12-09
---

# Phase 2 Plan 05: CSV export and import Summary

**The owner can download every product as an Excel-friendly UTF-8 CSV, check an edited file with a dry run, and import it by SKU all-or-nothing, with stock changes written to the ledger and one audit row per import.**

## Performance

- **Duration:** about 75 min (most of it waiting on the database-backed test runs, about 3 s of seed per test)
- **Completed:** 2026-12-09
- **Tasks:** 2 (a tracer and a TDD task)
- **Files modified:** 6

## Accomplishments

- Export and import share one column list (`COLUMNS`, 14 columns), so an exported file edits and re-imports cleanly.
- Dry run and apply use the same checker; apply always re-checks the uploaded bytes and a refused apply returns 422 `csv_invalid` with the identical error list.
- Excel traps handled: UTF-8 BOM on export, formula-prefix defence including full-width characters, 3/5/7-digit HSN padded back with a warning, `₹1,234.50` accepted as money.
- 76 tests in `test_csv_products.py`; full backend suite 610 passed with nothing skipped; ruff clean.

## Task Commits

1. **Task 1: tracer, export and import end to end** - `688c74a` (feat)
2. **Task 2: bad files and rows refused (TDD)** - RED `f19f8ff` (test, 19 failures seen), GREEN `78724b4` (feat)

**Plan metadata:** added in the docs commit that follows this summary.

## Files Created/Modified

- `backend/app/services/csv_products.py` - `COLUMNS`, `TEXT_COLUMNS`, `DANGEROUS_PREFIXES`, `_safe`/`_unsafe`, `export_products_csv`, `check_products_csv`, `apply_products_csv`
- `backend/app/routers/admin_csv.py` - export and import routes (import declares no body parameter, so the admin check runs before any byte is read)
- `backend/app/core/errors.py` - `ApiError(extra=...)`
- `backend/app/core/config.py` - `CSV_MAX_BYTES`, `CSV_MAX_ROWS`, `CSV_MAX_ERRORS`
- `backend/app/main.py` - mounts `admin_csv` before `admin_catalogue`
- `backend/tests/test_csv_products.py` - round trip, access, whole-file, row matrix, truncation and apostrophe tests

## Decisions Made

See `key-decisions` above. The plan was followed as specified; the choices listed are the gaps the plan left open.

## Deviations from Plan

None - plan executed exactly as written. Task 1 was kept to the happy path and Task 2 added the whole-file checks, length and HSN rules, `column_count` and the 200-error cap after a failing test run, as the plan splits them.

## Issues Encountered

- A scripted edit briefly wrote a literal NUL byte into `csv_products.py` (the `"\x00"` check), which made the module fail to import; fixed before the Task 2 commit, so no committed version carried it.
- Full-suite runs take about 11 minutes because each seeded test spends about 3 s in setup; not a defect of this plan.

## Known Stubs

None.

## Threat Flags

None. The new import and export routes are the surface the plan's threat model (T-02-29 to T-02-32) covers; the import route is admin-only, capped at 2 MiB and 5,000 rows, and mounted under `require_admin`.

## Self-Check: PASSED

- Created files exist: `backend/app/services/csv_products.py`, `backend/app/routers/admin_csv.py`, `backend/tests/test_csv_products.py`
- Commits found: `688c74a`, `f19f8ff`, `78724b4`
