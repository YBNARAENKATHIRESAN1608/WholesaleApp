---
phase: 02-catalogue-stock-admin-panel
plan: 01
subsystem: api
tags: [fastapi, alembic, postgres, audit-log, gst, pillow]

requires:
  - phase: 01-foundation-auth
    provides: 17-table schema (migrations 0001, 0002), require_admin, get_db, ApiError, test_ schema fixtures
provides:
  - "Migration 0003: business_settings.low_stock_threshold and payment_timeout_minutes with CHECKs, 11 stock-movement reasons, GST range 0..40"
  - "GET/PUT /admin/settings (INV-01) with GSTIN/state validation, changed_elsewhere conflict check and audit row per save"
  - "app.services.audit.record / changed_fields (the audit write helper every admin change uses)"
  - "app.services.gst_states: GST_STATES, state_name, GSTIN_RE"
  - "Pillow 13.0.0 installed and pinned; owner approval record 02-APPROVALS.md"
  - "Live Supabase public schema at 0003 (upgrade only)"
affects: [02-02, 02-03, 02-04, 02-06, 02-11, phase-03, phase-04]

actuals:
  tokens: 8500
  tasks: 3
  commits: 3

tech-stack:
  added: [pillow==13.0.0]
  patterns:
    - "audit.record adds the AuditLog row with session.add only, so the caller's single commit makes change and audit atomic"
    - "Optimistic concurrency via expected_updated_at under a row lock, error code changed_elsewhere"
    - "Cross-field validation (GSTIN prefix vs state code) as a field_validator reading info.data so the 422 loc points at gstin"

key-files:
  created:
    - backend/alembic/versions/0003_settings_thresholds_stock_reasons.py
    - backend/app/services/audit.py
    - backend/app/services/gst_states.py
    - backend/app/routers/admin_settings.py
    - backend/tests/test_admin_settings.py
    - .planning/phases/02-catalogue-stock-admin-panel/02-APPROVALS.md
  modified:
    - backend/app/models/engagement.py
    - backend/app/models/catalogue.py
    - backend/app/models/commerce.py
    - backend/app/main.py
    - backend/tests/test_schema.py
    - backend/approved-packages.txt
    - backend/requirements.txt
    - backend/constraints.txt

key-decisions:
  - "Payment timeout default is 10 minutes (range 10..1440), per the owner's reply of 2026-12-09"
  - "Settings row is created on first PUT; GET with no row returns the defaults (INV, 10, 10) without writing"
  - "Naive expected_updated_at values are treated as UTC before comparing with the stored timestamp"

patterns-established:
  - "Admin routers mount under protected with Depends(require_admin); the Phase 1 deny-by-default walkers pick them up automatically"
  - "Every admin write calls audit.record in the same commit as the change"

requirements-completed: [INV-01, STK-01]

coverage:
  - id: D1
    description: "Admin reads and saves business details, low-stock level and payment timeout through GET/PUT /admin/settings with validation"
    requirement: INV-01
    verification:
      - kind: integration
        ref: "backend/tests/test_admin_settings.py (25 tests, real test_ schema)"
        status: pass
    human_judgment: false
  - id: D2
    description: "Every settings save writes one audit row with actor and changed fields; secret keys are dropped"
    verification:
      - kind: integration
        ref: "backend/tests/test_admin_settings.py#test_every_save_writes_one_audit_row and #test_audit_record_drops_secret_keys_and_converts_decimals"
        status: pass
    human_judgment: false
  - id: D3
    description: "Migration 0003 (columns, CHECKs, 11 stock reasons, GST up to 40) incl. downgrade round trip on a test schema"
    requirement: STK-01
    verification:
      - kind: integration
        ref: "backend/tests/test_schema.py#test_settings_defaults_and_ranges, #test_every_stock_reason_is_accepted_and_bogus_is_refused, #test_gst_rate_goes_up_to_40, #test_downgrade_to_0002_and_upgrade_again"
        status: pass
    human_judgment: false
  - id: D4
    description: "Live Supabase public schema moved 0002 to 0003 by upgrade only"
    verification:
      - kind: other
        ref: "backend/scripts/db_status.py --expect-head (current=0003 head=0003, profiles_oid=17706) and backend/scripts/check_supabase.py (ALL CHECKS PASSED)"
        status: pass
    human_judgment: false
  - id: D5
    description: "Owner approval of 2026-12-09 recorded; Pillow 13.0.0 the only new Python package, freeze equals constraints.txt"
    verification:
      - kind: other
        ref: "02-APPROVALS.md; pip freeze vs constraints.txt check; approved-packages check"
        status: pass
    human_judgment: false

duration: 8min
completed: 2026-12-09
status: complete
plan_head_before: 0fa2fa287570a1fd8ffc3379c10832cbbdd1df39
plan_head_after: 19033ec7fbd1143f518c4762709261576892610f
commits: 3
---

# Phase 2 Plan 01: Business settings, migration 0003 and live upgrade Summary

**Admin business-settings API (GSTIN/state validated, optimistic-concurrency, audited) on migration 0003, which also adds the low-stock level, 10-minute payment timeout, 11 stock reasons and GST up to 40%, applied live by upgrade only.**

## Performance

- **Duration:** 8 min (2026-12-09T07:57Z to 08:05Z)
- **Tasks:** 3 (1 tracer, 2 auto)
- **Files:** 14 plan files changed plus this summary

## Accomplishments

- Migration 0003 (down_revision 0002): `low_stock_threshold` (default 10, CHECK 0..100000) and `payment_timeout_minutes` (default 10, CHECK 10..1440) on `business_settings`; `ck_stock_movements_reason` widened to 11 reasons; `ck_products_gst_rate_range` widened to 0..40. No extension, no index, no table. 0001 and 0002 untouched.
- `GET/PUT /admin/settings`: GSTIN format and state-code prefix check, GST state list (state name filled by the server), invoice prefix, optional e-mail, numeric ranges, `extra="forbid"`. A stale `expected_updated_at` returns 409 `changed_elsewhere` and changes nothing. Member token gets 403 `admin_required`, no token 401.
- `audit.record` and `changed_fields`: one `settings.update` audit row per save with actor and `[old, new]` changes, written in the same commit; keys containing password, token or secret are dropped.
- Owner approval of 2026-12-09 recorded in `02-APPROVALS.md` and `approved-packages.txt` before any install or live change; Pillow 13.0.0 installed (the only new distribution); freeze equals `constraints.txt`.
- Live public schema upgraded 0002 to 0003 (forward only).

## Task Commits

1. **Task 1: settings API and migration 0003** - `a168dae`
2. **Task 2: record the owner's approval** - `7dbce39`
3. **Task 3: Pillow, 0003 schema tests, live upgrade** - `19033ec`

## Live upgrade evidence

| Step | Result |
|------|--------|
| check_supabase before | ALL CHECKS PASSED |
| db_status before | `schema=public current=0002 head=0003 profiles_oid=17706` |
| 0001/0002 diff vs 0f6e570 | unchanged (exit 0) |
| `alembic upgrade head` | exit 0, no output |
| db_status after (`--expect-head`) | `schema=public current=0003 head=0003 profiles_oid=17706` (same oid) |
| check_supabase after | ALL CHECKS PASSED |

## Verification

- `pytest backend/tests --require-db -q`: 304 passed, 0 skipped
- `pytest backend/tests/test_admin_settings.py`: 25 passed; `test_deny_by_default.py` + `test_schema.py`: 52 passed at Task 1, `test_schema.py` 18 passed after Task 3 additions
- `ruff check backend --no-cache`: All checks passed
- All acceptance greps pass (down_revision, no `create extension`, model mirrors, router mount, `SECRET_KEY_PARTS`, no multipart pin)

## Deviations from Plan

None - plan executed exactly as written.

Notes (not deviations):
- The plan lists 13 dev npm pins plus 8 runtime pins (21 total), and 02-APPROVALS.md records exactly those. The orchestrator's question to the owner said "14 build/test packages"; the plan's named list of 21 pins is what was recorded and is the enforced list.
- `ruff format --check` reports 14 files that would be reformatted. That is not part of the plan's checks and pre-existing files are affected too, so it was left alone.

## Auth gates

None.

## Known Stubs

None.

## Threat Flags

None. The new `/admin/settings` route is the plan's own threat-model surface (T-02-02 to T-02-06).

## Next Phase Readiness

Ready for 02-02. `audit.record`, `GSTIN_RE`, `GST_STATES`, the widened stock reasons and the GST 40% range are available, and the live database is at 0003. Merge and push of Phase 2 stay on hold until the owner has tested in person.

## Self-Check: PASSED

- Files exist: migration 0003, audit.py, gst_states.py, admin_settings.py, test_admin_settings.py, 02-APPROVALS.md
- Commits a168dae, 7dbce39, 19033ec are ancestors of HEAD
