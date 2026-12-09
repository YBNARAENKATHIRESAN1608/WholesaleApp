---
phase: 02-catalogue-stock-admin-panel
verified: 2026-12-09T19:19:12Z
status: passed
score: 5/5 must-haves verified (roadmap success criteria; all plan must-have truths 02-01 to 02-14, decisions D-22 and D-23, and the member-refusal fix also verified)
covered_files:
  - .planning/phases/02-catalogue-stock-admin-panel/02-01-PLAN.md
  - .planning/phases/02-catalogue-stock-admin-panel/02-01-SUMMARY.md
  - .planning/phases/02-catalogue-stock-admin-panel/02-02-PLAN.md
  - .planning/phases/02-catalogue-stock-admin-panel/02-02-SUMMARY.md
  - .planning/phases/02-catalogue-stock-admin-panel/02-03-PLAN.md
  - .planning/phases/02-catalogue-stock-admin-panel/02-03-SUMMARY.md
  - .planning/phases/02-catalogue-stock-admin-panel/02-04-PLAN.md
  - .planning/phases/02-catalogue-stock-admin-panel/02-04-SUMMARY.md
  - .planning/phases/02-catalogue-stock-admin-panel/02-05-PLAN.md
  - .planning/phases/02-catalogue-stock-admin-panel/02-05-SUMMARY.md
  - .planning/phases/02-catalogue-stock-admin-panel/02-06-PLAN.md
  - .planning/phases/02-catalogue-stock-admin-panel/02-06-SUMMARY.md
  - .planning/phases/02-catalogue-stock-admin-panel/02-07-PLAN.md
  - .planning/phases/02-catalogue-stock-admin-panel/02-07-SUMMARY.md
  - .planning/phases/02-catalogue-stock-admin-panel/02-08-PLAN.md
  - .planning/phases/02-catalogue-stock-admin-panel/02-08-SUMMARY.md
  - .planning/phases/02-catalogue-stock-admin-panel/02-09-PLAN.md
  - .planning/phases/02-catalogue-stock-admin-panel/02-09-SUMMARY.md
  - .planning/phases/02-catalogue-stock-admin-panel/02-10-PLAN.md
  - .planning/phases/02-catalogue-stock-admin-panel/02-10-SUMMARY.md
  - .planning/phases/02-catalogue-stock-admin-panel/02-11-PLAN.md
  - .planning/phases/02-catalogue-stock-admin-panel/02-11-SUMMARY.md
  - .planning/phases/02-catalogue-stock-admin-panel/02-12-PLAN.md
  - .planning/phases/02-catalogue-stock-admin-panel/02-12-SUMMARY.md
  - .planning/phases/02-catalogue-stock-admin-panel/02-13-PLAN.md
  - .planning/phases/02-catalogue-stock-admin-panel/02-13-SUMMARY.md
  - .planning/phases/02-catalogue-stock-admin-panel/02-14-PLAN.md
  - .planning/phases/02-catalogue-stock-admin-panel/02-14-SUMMARY.md
  - admin/.env.example
  - admin/.npmrc
  - admin/.oxlintrc.json
  - admin/README.md
  - admin/index.html
  - admin/package-lock.json
  - admin/package.json
  - admin/scripts/check-approved.mjs
  - admin/scripts/check-secrets.mjs
  - admin/scripts/check-secrets.test.mjs
  - admin/src/auth/AuthProvider.tsx
  - admin/src/auth/ChangePasswordPage.test.tsx
  - admin/src/auth/ChangePasswordPage.tsx
  - admin/src/auth/LoginPage.test.tsx
  - admin/src/auth/LoginPage.tsx
  - admin/src/auth/SessionExpiredDialog.test.tsx
  - admin/src/auth/SessionExpiredDialog.tsx
  - admin/src/components/AppShell.test.tsx
  - admin/src/components/AppShell.tsx
  - admin/src/components/AuthImage.test.tsx
  - admin/src/components/AuthImage.tsx
  - admin/src/components/Badge.tsx
  - admin/src/components/Button.tsx
  - admin/src/components/Callout.tsx
  - admin/src/components/ConfirmDialog.test.tsx
  - admin/src/components/ConfirmDialog.tsx
  - admin/src/components/DataTable.test.tsx
  - admin/src/components/DataTable.tsx
  - admin/src/components/EmptyState.tsx
  - admin/src/components/ErrorState.tsx
  - admin/src/components/FilterBar.tsx
  - admin/src/components/FormField.tsx
  - admin/src/components/Icon.tsx
  - admin/src/components/ImageUpload.test.tsx
  - admin/src/components/ImageUpload.tsx
  - admin/src/components/LogoTile.tsx
  - admin/src/components/PageHeader.tsx
  - admin/src/components/Pagination.tsx
  - admin/src/components/PasswordInput.tsx
  - admin/src/components/Skeleton.tsx
  - admin/src/components/Spinner.tsx
  - admin/src/components/Switch.tsx
  - admin/src/components/TempPasswordDialog.test.tsx
  - admin/src/components/TempPasswordDialog.tsx
  - admin/src/components/Toast.test.tsx
  - admin/src/components/Toast.tsx
  - admin/src/hooks/usePageTitle.ts
  - admin/src/hooks/useUnsavedChangesGuard.ts
  - admin/src/lib/api.ts
  - admin/src/lib/formErrors.ts
  - admin/src/lib/format.test.ts
  - admin/src/lib/format.ts
  - admin/src/lib/gstStates.ts
  - admin/src/lib/phone.ts
  - admin/src/lib/supabase.ts
  - admin/src/lib/version.test.ts
  - admin/src/lib/version.ts
  - admin/src/main.tsx
  - admin/src/pages/NotFoundPage.tsx
  - admin/src/pages/categories/CategoriesPage.test.tsx
  - admin/src/pages/categories/CategoriesPage.tsx
  - admin/src/pages/categories/CategoryDialog.tsx
  - admin/src/pages/categories/CategoryOptions.tsx
  - admin/src/pages/categories/api.ts
  - admin/src/pages/import-export/ImportExportPage.test.tsx
  - admin/src/pages/import-export/ImportExportPage.tsx
  - admin/src/pages/import-export/api.ts
  - admin/src/pages/import-export/csvSniff.test.ts
  - admin/src/pages/import-export/csvSniff.ts
  - admin/src/pages/members/AccountAccessCard.tsx
  - admin/src/pages/members/MemberFormPage.test.tsx
  - admin/src/pages/members/MemberFormPage.tsx
  - admin/src/pages/members/MembersListPage.test.tsx
  - admin/src/pages/members/MembersListPage.tsx
  - admin/src/pages/members/api.ts
  - admin/src/pages/products/AdjustStockDialog.test.tsx
  - admin/src/pages/products/AdjustStockDialog.tsx
  - admin/src/pages/products/PhotosCard.test.tsx
  - admin/src/pages/products/PhotosCard.tsx
  - admin/src/pages/products/ProductFormPage.test.tsx
  - admin/src/pages/products/ProductFormPage.tsx
  - admin/src/pages/products/ProductsListPage.test.tsx
  - admin/src/pages/products/ProductsListPage.tsx
  - admin/src/pages/products/StockBadge.tsx
  - admin/src/pages/products/StockCard.tsx
  - admin/src/pages/products/StockHistoryCard.test.tsx
  - admin/src/pages/products/StockHistoryCard.tsx
  - admin/src/pages/products/api.ts
  - admin/src/pages/settings/SettingsPage.test.tsx
  - admin/src/pages/settings/SettingsPage.tsx
  - admin/src/pages/settings/api.ts
  - admin/src/router.tsx
  - admin/src/test/matchMedia.ts
  - admin/src/test/setup.ts
  - admin/src/test/supabaseFake.ts
  - admin/src/test/utils.tsx
  - admin/src/theme.css
  - admin/tsconfig.json
  - admin/vite.config.ts
  - backend/.env.example
  - backend/README.md
  - backend/alembic.ini
  - backend/alembic/env.py
  - backend/alembic/script.py.mako
  - backend/alembic/versions/0001_initial_schema.py
  - backend/alembic/versions/0002_catalogue_orders_settings.py
  - backend/alembic/versions/0003_settings_thresholds_stock_reasons.py
  - backend/app/__init__.py
  - backend/app/core/__init__.py
  - backend/app/core/auth.py
  - backend/app/core/body.py
  - backend/app/core/config.py
  - backend/app/core/db.py
  - backend/app/core/dbsecurity.py
  - backend/app/core/errors.py
  - backend/app/core/logging.py
  - backend/app/core/pagination.py
  - backend/app/core/ratelimit.py
  - backend/app/core/tokens.py
  - backend/app/main.py
  - backend/app/models/__init__.py
  - backend/app/models/base.py
  - backend/app/models/catalogue.py
  - backend/app/models/commerce.py
  - backend/app/models/engagement.py
  - backend/app/models/profile.py
  - backend/app/routers/__init__.py
  - backend/app/routers/admin.py
  - backend/app/routers/admin_catalogue.py
  - backend/app/routers/admin_csv.py
  - backend/app/routers/admin_images.py
  - backend/app/routers/admin_members.py
  - backend/app/routers/admin_settings.py
  - backend/app/routers/catalogue.py
  - backend/app/routers/health.py
  - backend/app/routers/me.py
  - backend/app/routers/media.py
  - backend/app/routers/webhooks.py
  - backend/app/seed/__init__.py
  - backend/app/seed/__main__.py
  - backend/app/seed/data.py
  - backend/app/services/__init__.py
  - backend/app/services/accounts.py
  - backend/app/services/audit.py
  - backend/app/services/auth_admin.py
  - backend/app/services/catalogue.py
  - backend/app/services/csv_products.py
  - backend/app/services/gst_states.py
  - backend/app/services/images.py
  - backend/app/services/passwords.py
  - backend/app/services/profiles.py
  - backend/app/services/stock.py
  - backend/approved-packages.txt
  - backend/constraints.txt
  - backend/pyproject.toml
  - backend/requirements-dev.txt
  - backend/requirements.txt
  - backend/scripts/check_supabase.py
  - backend/scripts/db_status.py
  - backend/scripts/local_auth.py
  - backend/scripts/seed.py
  - backend/scripts/write_admin_env.py
  - backend/tests/__init__.py
  - backend/tests/conftest.py
  - backend/tests/dbutil.py
  - backend/tests/fakes.py
  - backend/tests/test_admin_catalogue.py
  - backend/tests/test_admin_images.py
  - backend/tests/test_admin_members.py
  - backend/tests/test_admin_settings.py
  - backend/tests/test_auth_admin.py
  - backend/tests/test_auth_flow.py
  - backend/tests/test_check_supabase.py
  - backend/tests/test_csv_products.py
  - backend/tests/test_deny_by_default.py
  - backend/tests/test_hardening.py
  - backend/tests/test_jwks_provider.py
  - backend/tests/test_media.py
  - backend/tests/test_member_catalogue.py
  - backend/tests/test_migrations.py
  - backend/tests/test_password_change.py
  - backend/tests/test_schema.py
  - backend/tests/test_seed.py
  - backend/tests/test_stock.py
  - backend/tests/test_tokens.py
  - backend/tests/test_tracer.py
  - backend/tests/test_write_admin_env.py
covered_digest: "v4:sha256:ded38f77e4a0c4d2d2e67dc077ae536a4d2721c9820ffa9a3488284fcee4ebd2"
behavior_unverified: 0
overrides_applied: 0
re_verification:
  previous_status: human_needed
  previous_score: 5/5
  note: "The previous report (verified 2026-12-09T16:17:14Z at HEAD 3f46fc7) was made stale by the owner's in-person test. Fixes 6133a0b..e10d8c1 and c99a3d2 (02-UAT-FIX.md) changed settings validation, the GSTIN check digit, the invoice prefix (D-22), the alert e-mail check, the address PIN rule, the legal-name rule, the order of the /admin role check and the must-change gate, and the CSV export file name. This is a full pass against HEAD c99a3d2."
  gaps_closed: []
  gaps_remaining: []
  regressions: []
gaps: []
deferred: []
advisory:
  - finding: "Two form dialogs (CategoryDialog, AdjustStockDialog) are their own native <dialog> components, not a single shared Dialog component. They share the same .dialog CSS and the same showModal/Esc pattern as ConfirmDialog, TempPasswordDialog and SessionExpiredDialog."
    category: other
    reason: "ADM-02 and SC 1 name a shared dialog component. Every confirmation uses the shared ConfirmDialog, so the intent holds. A shared modal shell would be a tidy-up, not a defect."
    evidence_status: "code read; no failing test"
  - finding: "gsd-tools verify.artifacts reports 02-09 artifact backend/scripts/write_admin_env.py as missing the pattern 'service_role'."
    category: other
    reason: "Tool false positive caused by code-review fix WR-07 (ffbe3d7): the script was rewritten from a deny-list to an allow-list (accepts only sb_publishable_* or a JWT whose role is 'anon'), so the literal word is gone. Its unit tests pass."
    evidence_status: "code read plus passing tests"
  - finding: "The member form (/admin/members) and the seeded demo member's GSTIN (33ABCDE1234F1Z5 in backend/app/seed/data.py) still use only the GSTIN shape check, not the check digit."
    category: other
    reason: "02-UAT-FIX.md scopes D-23 to Settings. The seeded value is not a valid GSTIN by check digit, so re-saving that member with the Settings rule would be refused. Decide in Phase 3 whether the member form should get the same check."
    evidence_status: "code read (gstin_checksum_ok is imported only by admin_settings.py); no failing test"
human_verification: []
human_verified:
  - test: "Admin sign-in, and ramesh refused straight away after the member-refusal fix"
    result: "Passed. Reported by the owner after testing in person."
    recorded_at: 2026-12-10
  - test: "Members: create, reset password, deactivate and reactivate"
    result: "Passed. Reported by the owner after testing in person."
    recorded_at: 2026-12-10
  - test: "Excel round trip with the timestamped download (products-YYYYMMDD-HHMM.csv)"
    result: "Passed. Reported by the owner after testing in person."
    recorded_at: 2026-12-10
  - test: "Two-window 'changed by someone else' warning"
    result: "Passed. Reported by the owner after testing in person."
    recorded_at: 2026-12-10
  - test: "Real phone photos: upright, reorder, remove, maximum of 5"
    result: "Passed. Reported by the owner after testing in person."
    recorded_at: 2026-12-10
  - test: "Real business details in Settings with the new validation (D-23)"
    result: "Passed. Reported by the owner after testing in person."
    recorded_at: 2026-12-10
  - test: "Narrow window, menu drawer and long text"
    result: "Passed. Reported by the owner after testing in person."
    recorded_at: 2026-12-10
  - test: "API stopped shows 'We could not load...' with 'Try loading again'; the empty search state; the visual check"
    result: "Passed. Reported by the owner after testing in person."
    recorded_at: 2026-12-10
decision_coverage:
  honored: 2
  total: 2
  not_honored: []
  skipped: "D-01..D-21 are reflected in the plans' must-haves (verified one by one in the previous report and unchanged since). D-22 and D-23 were checked directly against the code and tests in this run; the decision-coverage tool was not run."
---

# Phase 2: Catalogue, Stock & Admin Panel Verification Report

**Phase Goal:** The owner can log into a custom-built admin panel, create and manage member accounts, build the catalogue with images, CSV and stock, and set business details. The member catalogue API is ready for the app.
**Verified:** 2026-12-09T19:19:12Z (2026-12-10 local, India time)
**Status:** passed
**Re-verification:** Yes. The previous report (status `human_needed`, no gaps) was made stale by the owner's in-person test and the fix commits `6133a0b..e10d8c1` and `c99a3d2` (see `02-UAT-FIX.md`). This is a full pass against the current code on branch `gsd/phase-02-catalogue-stock-admin-panel` (HEAD `c99a3d2`, working tree clean before and after the checks).

All automated checks pass on the current code, and the owner has confirmed all 8 human checks in person on 2026-12-10 (see `human_verified` above). Nothing is left for a person to check.

## Commands Run by the Verifier (not taken from SUMMARY or UAT-FIX)

| Command (from `D:\WholesaleApp`) | Result |
|---|---|
| `backend/.venv/Scripts/python -m pytest backend/tests --require-db -q` | **764 passed, 0 skipped, 0 failed**, 3 warnings (third-party: Pillow decompression-bomb warnings from the photo-limit tests), 760.92 s (12 min 40 s), exit 0 |
| `backend/.venv/Scripts/python -m ruff check backend --no-cache` | `All checks passed!`, exit 0 |
| `npm --prefix admin run lint` | exit 0, 0 errors, 6 warnings (react-hook-form `watch` incompatible-library, `AuthImage` set-state-in-effect, `Toast.test` globals; the same 6 as before) |
| `npm --prefix admin run build` | exit 0; one 809.21 kB chunk over 500 kB (size notice only) |
| `npm --prefix admin run test` | **435 passed (24 files)**, 0 failed, 63 s, exit 0 (run on an idle machine after the backend run, since the suite is load-sensitive) |
| `npm --prefix admin run check:secrets` | `no secrets found` |
| `npm --prefix admin run check:approved` | `approved: ok` |
| `backend/.venv/Scripts/python backend/scripts/check_supabase.py` | 11 of 11 PASS (config, jwks, signup_disabled, anonymous_signin_disabled, admin_api, real_token, ban_and_global_signout, smoke_users_cleaned, postgrest_locked, db_lockdown, seed_present); `ALL CHECKS PASSED`, exit 0 |
| `backend/.venv/Scripts/python backend/scripts/db_status.py --expect-head` | `schema=public current=0003 head=0003 profiles_oid=17706`, exit 0 (no migration was added by the fixes; same oid as Phase 1, so nothing was recreated) |
| Direct call of the `SettingsIn` model with made-up values (no database, `.env` not opened) | See "D-22 and D-23" below |

Test totals: backend 764 (was 648) + admin 435 (was 362) = **1,199 automated tests green**. `git status` was clean after all runs (the build output folder is ignored). `.env` files, `%USERPROFILE%\.wholesale-app`, `write_admin_env.py` and `alembic downgrade` were not touched, no package was installed and no password was changed.

## Goal Achievement

### Observable Truths (ROADMAP Success Criteria, the contract)

| # | Truth | Status | Evidence |
|---|---|---|---|
| 1 | An admin can log into the admin panel with the same login system, and a member account is refused entry. All screens use the same shared table, form, filter, image-upload, dialog and toast components. | VERIFIED | Unchanged from the first report, plus the member-refusal fix. `backend/app/core/auth.py:50-63`: `require_admin_role` (403 `admin_required` for any non-admin) is the first dependency of `require_admin`, which then depends on `get_current_user` (the must-change gate). `main.py:88-99` mounts every `/admin` router under one parent `APIRouter(dependencies=[Depends(require_admin)])`. So a member, even one with a temporary password, gets `admin_required` on every `/admin` route including `GET /admin/session`; an admin with a temporary password still gets `password_change_required`; `POST /me/password` is unchanged. `AuthProvider.tsx` (line 87) treats any refusal as "not an admin" and shows "This account cannot use the admin panel. Ask the owner for an admin account." Tests in `test_deny_by_default.py`: `test_every_admin_route_depends_on_require_admin`, `test_a_member_token_is_refused_on_every_admin_route`, `test_a_must_change_member_is_refused_as_non_admin_on_every_admin_route`, `test_a_must_change_member_is_still_held_at_the_gate_off_admin`, `test_member_with_a_temporary_password_is_refused_on_admin_session`, plus canaries (including `test_canary_must_change_gate_before_the_role_check_is_caught`); `LoginPage.test.tsx:162` "refuses a member who still has a temporary password instead of offering the password screen". All pass. Shared components unchanged (all five screens use `DataTable`, `FilterBar`, `Pagination`, `PageHeader`, `FormField`, `Toast`, `ConfirmDialog`, `Callout`, `Skeleton`, `EmptyState`, `ErrorState`; `ImageUpload` for photos; see Advisory 1). Owner confirmed in person: admin signs in, ramesh is refused straight away. |
| 2 | An admin can create a member account (username, temporary password, business name, contact, phone, GSTIN, address, state); no public sign-up path. Deactivating makes the member's issued login stop working on every API call. Resetting a password sets a new temporary password and forces a change. | VERIFIED | `test_admin_members.py`, `test_auth_admin.py`, `test_password_change.py` and the deny-by-default walkers all pass in the 764-test run; live `check_supabase` `signup_disabled` and `ban_and_global_signout` PASS. Owner confirmed create, reset, deactivate and reactivate in person. The member form's GSTIN rule is unchanged (shape only; Advisory 3). |
| 3 | An admin can create, edit and deactivate categories and sub-categories with a sort order; create and edit products, upload an image (resized on the server), and set stock, with every change recorded as a stock movement; import and export products as CSV with row-level errors. | VERIFIED | `test_admin_catalogue.py`, `test_stock.py`, `test_admin_images.py`, `test_csv_products.py` all pass on the real DB. The export file name is now `products-YYYYMMDD-HHMM.csv` in India time: `admin_csv.py:32-47` (Content-Disposition) and `admin/src/pages/import-export/api.ts:82,108` (`exportStamp`, `link.download`), with tests in `test_csv_products.py` and `ImportExportPage.test.tsx`. Owner confirmed the Excel round trip with the timestamped download, real phone photos (upright, reorder, remove, maximum 5) and the two-window warning in person. |
| 4 | Signed in as `ramesh`, the member catalogue API lists categories, sub-categories, products, in pages. Product detail shows name, SKU, images, unit and pack size, MOQ, quantity step, price ex-GST, MRP, GST rate and stock status. "basmti" finds Basmati Rice; inactive items are hidden from members but kept. | VERIFIED | `test_member_catalogue.py` and `test_media.py` pass. The auth fix did not change the member routes: `main.py:101-106` still mounts them under `get_current_user` only, and the member walkers pass. |
| 5 | An admin can save business details in settings (legal name, GSTIN, address, state code, invoice prefix and alert e-mail). | VERIFIED | `routers/admin_settings.py` `GET/PUT /admin/settings`, now with the D-22 and D-23 rules (below). `test_admin_settings.py` (30 tests) and `SettingsPage.test.tsx` pass. Migration 0003 is live (`db_status` current=head=0003). Owner entered real business details with the new validation in person. |

**Score:** 5/5 roadmap truths verified (0 present, behavior-unverified).

### D-22 and D-23 (owner decisions in `02-CONTEXT.md`) and the member-refusal fix

Checked in the code, and by calling the real `SettingsIn` model directly with made-up values (no database).

| Rule | Status | Evidence |
|---|---|---|
| D-22 invoice prefix is 1 to 5 of A-Z and 0-9, upper-cased; no `/` or `-` | VERIFIED | `admin_settings.py:36` `_PREFIX_RE = ^[A-Z0-9]{1,5}$`; `inv` is saved as `INV`; `INV/1`, `ABCDEF` and `D-1` are each refused with "Invoice prefix is 1 to 5 letters or numbers, for example INV." The panel (`SettingsPage.tsx:122`) uses the same text and the same rule. The DB default `INV` is kept and no migration was added. |
| D-23 GSTIN: length message | VERIFIED | `33ABC` gives "A GSTIN has exactly 15 characters. You typed 5." |
| D-23 GSTIN: shape message with an example whose check digit is right | VERIFIED | `c99a3d2` changed the example to `33ABCDE1234F1Z7` (`admin_settings.py:74`, `gstStates.ts:64`, `SettingsPage.tsx:114`). The verifier computed the check character for `33ABCDE1234F1Z` as `7`, so the example now passes the check digit rule. |
| D-23 GSTIN: official mod-36 check digit | VERIFIED | `gst_states.py:58-74` `gstin_check_char` and `gstin_checksum_ok`, mirrored in `gstStates.ts:71-85`, called from `admin_settings.py:147` and `SettingsPage.tsx:162`. `33ABCDE1234F1Z7` is accepted; `33ABCDE1234F1Z5` is refused with "This GSTIN's last character doesn't match - please check for a typo."; of the 36 possible last characters exactly one is accepted. The state-code-matches-first-two-digits rule is unchanged. |
| D-23 alert e-mail: typo check and stricter domain | VERIFIED | `a@gmial.com` and `a@gmail.comHHHHHH` give "Did you mean a@gmail.com?"; `a@ymail.com` and an empty e-mail are accepted (the field is optional). |
| D-23 address: at least 15 characters and a 6-digit PIN code | VERIFIED | An address with no PIN is refused with "Include the full address with the 6-digit PIN code."; one with a PIN is accepted. Same regex idea on both sides (`SettingsPage.tsx:24`). |
| D-23 legal name: at least 3 characters including a letter | VERIFIED | `12` gives "Legal name needs at least 3 characters, including letters." |
| Member refused on every `/admin` route before the must-change gate | VERIFIED | See truth 1. |
| Seeded settings row and live data untouched | VERIFIED | No migration (`db_status` still 0003), `check_supabase` `seed_present` PASS, no source or data changes by this run. |

### Plan Must-Have Truths (02-01 to 02-14)

Unchanged by the fixes, and re-confirmed by the full green suites (backend 764, admin 435) and the live checks.

| Plan | Area | Status | Evidence |
|---|---|---|---|
| 02-01 | Settings API, migration 0003, approvals record, live upgrade | VERIFIED | `db_status` 0003/0003, same `profiles_oid`; `test_admin_settings.py`, `test_schema.py`, `test_migrations.py`; `check:approved` ok |
| 02-02 | Accounts API, D-03 guards, must-change walker, live ban proof | VERIFIED | `test_admin_members.py`, `test_deny_by_default.py`, `test_auth_admin.py`; live `ban_and_global_signout` PASS |
| 02-03 | Catalogue admin API, stock ledger, member catalogue API | VERIFIED | `test_admin_catalogue.py`, `test_stock.py`, `test_member_catalogue.py` |
| 02-04 | Photos and `/media` | VERIFIED | `test_admin_images.py`, `test_media.py` |
| 02-05 | CSV export/import | VERIFIED | `test_csv_products.py`; export name now timestamped |
| 02-06 | Panel sign-in tracer, approved pins | VERIFIED | `LoginPage.test.tsx`, `check:approved` ok |
| 02-07 | Form components, toasts, forced password change | VERIFIED | `ChangePasswordPage.test.tsx`, `Toast.test.tsx` |
| 02-08 | Office shell, confirm dialog, formats | VERIFIED | `AppShell.test.tsx`, `ConfirmDialog.test.tsx`, `format.test.ts`; owner confirmed the narrow-window drawer |
| 02-09 | Session expiry, unsaved guard, secret scan, lint rules, env writer | VERIFIED | `SessionExpiredDialog.test.tsx`, `check:secrets` ok, `test_write_admin_env.py` |
| 02-10 | Shared list components and Members list | VERIFIED | `DataTable.test.tsx`, `MembersListPage.test.tsx` |
| 02-11 | Member form, one-time password dialog, Settings | VERIFIED | `MemberFormPage.test.tsx`, `TempPasswordDialog.test.tsx`, `SettingsPage.test.tsx` |
| 02-12 | Products list and form | VERIFIED | `ProductsListPage.test.tsx`, `ProductFormPage.test.tsx` |
| 02-13 | Stock adjust, history, photos | VERIFIED | `AdjustStockDialog.test.tsx`, `StockHistoryCard.test.tsx`, `PhotosCard.test.tsx`; owner confirmed real phone photos |
| 02-14 | Import/Export and Categories screens | VERIFIED | `ImportExportPage.test.tsx`, `csvSniff.test.ts`, `CategoriesPage.test.tsx`; owner confirmed the Excel round trip |

### UI-SPEC "UI Considerations"

The six layout and keyboard checks (drawer focus trap at 375px, toast and dialog wrapping, 120-character name truncation, temporary password wrap at 320px, 500-character stock note, category row actions at 360px) were routed to the owner. The owner reported item 7 (narrow window, menu drawer, long text) as passed on 2026-12-10.

### Requirements Coverage

Requirement IDs claimed by the 14 plans (union): AUTH-01, AUTH-04, AUTH-05, AUTH-07, CAT-01 to CAT-07, STK-01, ADM-02, INV-01. This equals the ROADMAP list for Phase 2. No orphaned requirements.

| Requirement | Status | Evidence |
|---|---|---|
| AUTH-01 | SATISFIED | Create-account API and form; no public sign-up (`signup_disabled` live) |
| AUTH-04 | SATISFIED | Deactivate kills issued tokens on every call; live ban check; owner tested deactivate and reactivate |
| AUTH-05 | SATISFIED | Reset sets a temporary password, forces change, signs out sessions; owner tested reset |
| AUTH-07 | SATISFIED | Admin gate via `/admin/session`; member refused before the password gate (new fix); owner tested |
| CAT-01 to CAT-05 | SATISFIED | Member and admin catalogue and category APIs and screens; tests green |
| CAT-06 | SATISFIED | Product and photo APIs and screens; owner tested real phone photos |
| CAT-07 | SATISFIED | CSV API and screen; owner tested the Excel round trip |
| STK-01 | SATISFIED | Stock ledger on every change; `AdjustStockDialog` |
| ADM-02 | SATISFIED | All five sidebar destinations render real screens from the shared components |
| INV-01 | SATISFIED | Settings API and screen with D-22 and D-23; owner entered the real business details |

### Anti-Patterns Found

| File | Line | Pattern | Severity | Impact |
|---|---|---|---|---|
| files changed by the fix commits (`admin_settings.py`, `auth.py`, `main.py`, `admin_csv.py`, `gst_states.py`, `SettingsPage.tsx`, `gstStates.ts`, `ImportExportPage.tsx`, `api.ts`) | - | TBD / FIXME / XXX | none found | - |
| `admin` lint | - | 6 oxlint warnings (existing kinds) | Info | exit 0 |
| `admin` build | - | one 809 kB JS chunk | Info | size notice only |

No blocker anti-patterns.

### Data-Flow Trace (Level 4)

Unchanged by the fixes. Settings values still flow from the form to `PUT /admin/settings` to the `business_settings` row and back through `GET /admin/settings`; the stricter rules sit in the request model on the server and are mirrored in the form. The CSV export is built from live product rows.

### Probe Execution

No `scripts/*/tests/probe-*.sh` exist and no plan declares one. Not applicable. The live scripts `check_supabase.py` and `db_status.py` were run above.

## Human Verification

None outstanding. The owner tested all 8 items in person on 2026-12-10 and reported that all pass (recorded in `human_verified` above).

## Advisories (non-blocking)

1. **Form dialogs are not one shared component.** `CategoryDialog` and `AdjustStockDialog` each own a native `<dialog>` (same `.dialog` CSS and the same Esc and focus pattern). All confirmations use the shared `ConfirmDialog`.
2. **Tool false positive on 02-09.** `verify.artifacts` wants the word `service_role` in `write_admin_env.py`; the WR-07 fix replaced the deny-list with an allow-list, so the word is gone by design.
3. **GSTIN check digit is Settings-only.** The member form still checks only the shape. The seeded demo member GSTIN `33ABCDE1234F1Z5` has a wrong check digit (the right one would be `7`). Decide in Phase 3 whether the member form should use the same rule.
4. **Mode.** ROADMAP marks Phase 2 `Mode: mvp`, but `user-story.validate` returns false for the goal (same as Phase 1), so the MVP user-flow table does not apply.
5. **Phase 4 coupling.** Order reservations will move a product's `updated_at`, so an export goes stale sooner on a busy day. Phase 4 builds invoice numbers to `PREFIX/YY-YY/NNNN` (D-22).
6. **Admin passwords.** `admin` and `ramesh` were not touched by this run.
7. **ROADMAP bookkeeping.** `phase.complete` should tick Phase 2 in ROADMAP.md.
8. **Not run:** `write_admin_env.py` and `alembic downgrade` (forbidden for this run).

## Gaps Summary

No gaps. All 5 roadmap success criteria, the must-haves of all 14 plans, the new D-22 and D-23 rules and the member-refusal fix are backed by code that is present, wired and exercised by tests (764 backend tests on the real Supabase Postgres with 0 skipped, 435 admin tests). Ruff, lint, build, the secret scan, the approved-package scan, the live Supabase checks and the migration-head check all pass. The owner has confirmed all 8 in-person checks.

---

_Verified: 2026-12-09T19:19:12Z_
_Verifier: Claude (gsd-verifier)_
