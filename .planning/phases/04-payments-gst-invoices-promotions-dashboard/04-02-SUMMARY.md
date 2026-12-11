---
phase: 04-payments-gst-invoices-promotions-dashboard
plan: 02
subsystem: payments
tags: [reportlab, pypdf, noto-sans, approvals, alembic, live-migration, env-example]
status: complete

requires:
  - phase: 04-payments-gst-invoices-promotions-dashboard
    provides: migration 0005 written and tested on test_ schemas (plan 04-01)
provides:
  - 04-APPROVALS.md (autonomy-rule record for live 0005, Python and mobile pins, font asset)
  - reportlab==5.1.2, charset-normalizer==3.5.3, pypdf==7.2.0 installed and pinned
  - Noto Sans Regular/Bold fonts with OFL licence under backend/app/assets/fonts
  - test_pdf_toolchain.py (rupee glyph, PDF text round trip, deterministic bytes)
  - Phase 4 settings documented in backend/.env.example; backend/private/ git-ignored
affects: [04-05 invoice PDF, 04-17 mobile pins, live schema apply (still pending)]

plan_head_before: 0fcc24b528276ed2b8bdbc9a0ba954b5598647e6
plan_head_after: 9c1af45186554f216dd4e11373f4bfe6472e2645
actuals:
  tokens: 9000
  tasks: 1.5
  commits: 2

key-files:
  created:
    - .planning/phases/04-payments-gst-invoices-promotions-dashboard/04-APPROVALS.md
    - backend/app/assets/fonts/NotoSans-Regular.ttf
    - backend/app/assets/fonts/NotoSans-Bold.ttf
    - backend/app/assets/fonts/OFL.txt
    - backend/tests/test_pdf_toolchain.py
  modified:
    - backend/approved-packages.txt
    - backend/requirements.txt
    - backend/requirements-dev.txt
    - backend/constraints.txt
    - backend/.env.example
    - .gitignore

key-decisions:
  - "Wheels were downloaded to an isolated scratch folder, SHA-256 checked against the plan, and installed with --no-index --find-links so the verified files are the installed files"

requirements-completed: [INV-02]
---

# Phase 4 Plan 02: Approvals, PDF toolchain and live migration Summary

**Task 1 (approvals, ReportLab/pypdf pins, Noto Sans rupee font, toolchain test) and the documentation half of Task 2 are done and committed; the live upgrade to 0005 was STOPPED by the migration's own safety check (one business_settings row has an invoice_prefix the new CHECK would reject), and the live database is unchanged at 0004.**

## What was built

- **04-APPROVALS.md** written before any install or live change (live 0005 safeguards, Python pins with hashes, mobile pins for 04-17, font asset, no Razorpay SDK, no WebView).
- **Python pins:** `reportlab==5.1.2`, `charset-normalizer==3.5.3` (constraints only), `pypdf==7.2.0` (requirements-dev). All three wheel SHA-256 values matched the plan exactly. pip installed exactly those three distributions; `pip freeze` equals `constraints.txt`.
- **Fonts:** NotoSans-Regular.ttf (`478c558e...3823`), NotoSans-Bold.ttf (`1df075a3...a913`) and OFL.txt (`cee9892f...061a`) matched their SHA-256 values in an isolated scratch folder before being copied to `backend/app/assets/fonts/`.
- **test_pdf_toolchain.py:** 5 tests pass (fonts committed, U+20B9 in both cmaps, pypdf reads back the rupee amount `₹4,914.00` and "Rupees Four Thousand Nine Hundred Fourteen Only", two renders are byte-identical).
- **.env.example:** Razorpay group (`RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET` empty; `PAYMENT_SESSION_MINUTES`, `RATE_LIMIT_PAYMENT_PAGE`, `EXPIRY_SWEEP_SECONDS`, `INVOICE_ROOT` as commented defaults), each with a plain-English comment. Empty values are ignored by Settings (`env_ignore_empty`).
- **.gitignore:** `backend/private/` ignored.

## Live migration: STOPPED (no live change made)

| Step | Result |
|---|---|
| a. `check_supabase.py --allow-pending-upgrade` | ALL CHECKS PASSED; `INFO db_lockdown: live schema at 0004, code head 0005: upgrade pending (tables waiting: payment_sessions)` |
| b. `db_status.py` | `schema=public current=0004 head=0005 profiles_oid=17706` |
| c. diff of migrations 0001-0004 against a585639 | exit 0 (unchanged) |
| d. `alembic upgrade head` | **FAILED** at the 0005 pre-check: `RuntimeError: 1 business_settings row(s) hold an invoice_prefix that is not 1 to 5 capital letters or digits. Correct it in Settings, then run this migration again.` |
| after the failure | `db_status.py` still `current=0004 head=0005 profiles_oid=17706`; `check_supabase.py --allow-pending-upgrade` ALL CHECKS PASSED. Nothing was changed; steps e and f not run. |

Per the plan's hard rule, live data was not altered and no manual SQL or retry was attempted.

## Deviations from Plan

None in code. The plan assumed the live invoice prefix already satisfied the new CHECK; it does not (the single business_settings row). This is a plan-level blocker, not a bug in the migration (the migration did what it is designed to do).

## Needs a decision (owner/orchestrator)

The live `business_settings.invoice_prefix` must become 1 to 5 capital letters or digits before 0005 can apply. Options: (1) the owner corrects it in the admin Settings screen (the existing, validated path), then plan 04-02 steps d-f are re-run; or (2) a guarded, idempotent one-row fix script with an audit row, in the style of `fix_demo_gstin.py`, run between two `check_supabase` runs. The value itself was not read (no ad-hoc SQL on live data was run).

## Known Stubs

None.

## Threat Flags

None.

## Self-Check: PASSED (for what was done)

- Files exist and are committed: 04-APPROVALS.md, three font files, test_pdf_toolchain.py, pins, .env.example, .gitignore.
- Commits: a262bea (Task 1), 9c1af45 (Task 2 documentation half); 2 measured by `rev-list` from 0fcc24b.
- Not done: Task 2 steps d-f (live upgrade), blocked as above.

## Resolution (2026-12-11, orchestrator, owner decision)

The owner chose the invoice prefix `INV`. `backend/scripts/fix_invoice_prefix.py` changed the one
live row from the Phase 2 test value `INVJIHJJIH` to `INV` (guarded on the exact old value, one
`settings.update` audit row). Then Task 2 steps a–f ran:

- a. `check_supabase.py --allow-pending-upgrade`: `INFO db_lockdown: live schema at 0004, code head 0005: upgrade pending (tables waiting: payment_sessions)`, `ALL CHECKS PASSED`
- b. `db_status.py`: `schema=public current=0004 head=0005 profiles_oid=17706`
- c. 0001–0004 unchanged against a585639 (exit 0)
- d. `alembic upgrade head`: completed
- e. `db_status.py --expect-head`: `schema=public current=0005 head=0005 profiles_oid=17706` (same oid)
- f. `check_supabase.py`: `ALL CHECKS PASSED`, no upgrade-pending line

Migration 0005 is live.
