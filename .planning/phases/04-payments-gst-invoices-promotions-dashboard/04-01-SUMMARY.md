---
phase: 04-payments-gst-invoices-promotions-dashboard
plan: 01
subsystem: payments
tags: [razorpay, webhook, hmac, gst-invoice, alembic, fastapi, sqlalchemy]
status: complete

requires:
  - phase: 03-member-app-cart-checkout-orders
    provides: orders, order_items, number_counters, audit log, member-owned order access
provides:
  - Migration 0005 with every Phase 4 schema change (payment_sessions, cancel_reason, payment/invoice detail columns, order_expired reason, invoice-prefix CHECK, consent columns)
  - Razorpay gateway adapter (HttpRazorpay, build_razorpay, to_paise, checkout/webhook signature checks)
  - payments.start_payment_session / mark_paid / apply_webhook_event
  - invoices.issue_for_order with frozen snapshot, gap-free numbers, CGST/SGST/IGST split
  - POST /orders/{id}/payment-session and a webhook that pays orders on a verified signature
  - FakeRazorpay test double and make_app(razorpay=)
affects: [04-02 live migration apply, 04-03 payment page, 04-04 payment.failed, 04-07 refunds, invoice PDF plans, expiry sweep]

plan_head_before: 879e4b96a334902503539624b9a3a289818a44a4
plan_head_after: 67afce3ee398f550786adb059599cf816d56e3a6
actuals:
  tokens: 26600
  tasks: 3
  commits: 3

tech-stack:
  added: []
  patterns:
    - "Gateway adapter Protocol + httpx implementation + build_* returning None when unconfigured (like auth_admin)"
    - "One idempotent mark_paid for every proof path; locks payment row, order row, invoice counter in that order; one commit"
    - "Webhook route: signature verification is the first dependency, database session second"

key-files:
  created:
    - backend/alembic/versions/0005_payments_invoices_promotions.py
    - backend/app/services/razorpay.py
    - backend/app/services/payments.py
    - backend/app/services/invoices.py
    - backend/tests/test_payments.py
  modified:
    - backend/app/models/commerce.py
    - backend/app/models/__init__.py
    - backend/app/core/config.py
    - backend/app/routers/orders.py
    - backend/app/routers/webhooks.py
    - backend/app/main.py
    - backend/tests/fakes.py
    - backend/tests/conftest.py
    - backend/tests/test_schema.py
    - backend/tests/test_deny_by_default.py

key-decisions:
  - "mark_paid takes an optional keyword-only now so invoice numbering can be tested in a fixed financial year; the webhook never passes it"
  - "Unknown seller or buyer state is treated as intra-state (CGST+SGST); only two known, different state codes give IGST"
  - "A second payment id on an already paid or refunded Razorpay order is logged and answered already_paid, never re-paid"
  - "The payment route does not roll back the session when the gateway fails (nothing was written yet), so a test savepoint session keeps its data"

requirements-completed: [PAY-01, PAY-02, INV-03]

coverage:
  - id: D1
    description: "Member opens a payment session for an online order; backend creates the Razorpay order once and stores only the token hash"
    requirement: PAY-01
    verification:
      - kind: integration
        ref: "backend/tests/test_payments.py#test_a_member_pays_the_reference_order_and_gets_the_first_invoice"
        status: pass
  - id: D2
    description: "Order becomes paid only on a verified signed webhook with matching amount and currency; duplicates and mismatches change nothing; late payment on a cancelled order is flagged"
    requirement: PAY-02
    verification:
      - kind: integration
        ref: "backend/tests/test_payments.py (duplicate, mismatch, junk, late, race tests)"
        status: pass
  - id: D3
    description: "Gap-free invoice number per financial year issued in the payment transaction, with snapshot and tax split"
    requirement: INV-03
    verification:
      - kind: integration
        ref: "backend/tests/test_payments.py#test_a_rolled_back_payment_leaves_no_gap_in_the_invoice_numbers"
        status: pass
  - id: D4
    description: "Migration 0005 round trip 0005 -> 0004 -> 0005 with lock-down on a test_ schema"
    verification:
      - kind: integration
        ref: "backend/tests/test_schema.py#test_downgrade_to_0004_and_upgrade_again"
        status: pass
---

# Phase 4 Plan 01: Razorpay payment tracer, migration 0005 and GST invoice numbering Summary

**A member's online order is paid only by a signed Razorpay webhook, and in the same transaction it gets a gap-free, snapshotted GST invoice (INV/26-27/0001, CGST 117.00 + SGST 117.00 on the 4914.00 reference order); migration 0005 carries every Phase 4 schema change and is tested on a test_ schema only.**

## What was built

- **Migration 0005** (down_revision 0004; 0001-0004 byte-for-byte unchanged): `payment_sessions` with the RLS lock-down; `orders.cancel_reason`; `payments.paid_at/refunded_at/failure_reason/attempts/note`; `invoices.snapshot`; `order_expired` stock reason; `ck_business_settings_invoice_prefix` (the upgrade counts violating rows first and stops with a clear error instead of changing data); `account_requests.privacy_accepted_at/privacy_notice_version`. Models mirror all of it (`PaymentSession` added). Not applied to the live schema (plan 04-02).
- **Settings:** `RAZORPAY_KEY_ID` (validated), `RAZORPAY_KEY_SECRET`, `PAYMENT_SESSION_MINUTES`, `RATE_LIMIT_PAYMENT_PAGE`, `EXPIRY_SWEEP_SECONDS`, `INVOICE_ROOT` (refused inside `MEDIA_ROOT`), `payments_configured`. `.env.example` is left to plan 04-02, as planned.
- **`services/razorpay.py`:** gateway Protocol, `HttpRazorpay` (httpx, basic auth, 10 s timeout, errors carry only method, path template and status), `build_razorpay`, `to_paise`, `checkout_signature_ok`, `webhook_signature_ok` (constant-time, ASCII-only, fail closed).
- **`services/payments.py`:** payment window helpers, `check_return_url`, `start_payment_session`, `mark_paid`, `apply_webhook_event`.
- **`services/invoices.py`:** `format_invoice_no`, `seller_details_missing`, `split_tax`, `issue_for_order`, `invoice_for_order`; snapshot v1 as specified.
- **HTTP:** `POST /orders/{id}/payment-session` (201, `Cache-Control: no-store`, relative `/pay/<token>` path); `POST /webhooks/razorpay` now verifies the signature as its first dependency (unsigned stays 401 with no database; a signed delivery with no database is 503 `db_unavailable` so Razorpay retries; every verified delivery answers 200).
- **Tests:** `FakeRazorpay`, `make_app(razorpay=)`, `make_order` setdefaults; `test_payments.py` (53 tests incl. a two-session race and a rollback-without-gap proof on a real schema); `test_schema.py` updated for 0005; the two webhook-with-database tests in `test_deny_by_default.py` now expect 503.

## Verification

- `pytest tests/test_payments.py tests/test_deny_by_default.py` -> 113 passed, 0 skipped
- `pytest tests/test_schema.py` -> 35 passed, 0 skipped
- `pytest tests/test_check_supabase.py tests/test_migrations.py` -> 42 passed (run because a model table was added)
- `ruff check .` (backend) -> All checks passed
- Migrations 0001-0004 unchanged against a585639; no network in any test; backend/.env never read.
- The full backend suite was not run (planned for 04-21).

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] Test key id could not satisfy its own validator**
- **Found during:** Task 1
- **Issue:** The plan fixes `TEST_RAZORPAY_KEY_ID = "rzp_test_fake"`, but the plan's validator `^rzp_(test|live)_[A-Za-z0-9]{6,40}$` needs 6+ characters after the prefix, so `Settings` refused it.
- **Fix:** `TEST_RAZORPAY_KEY_ID = "rzp_test_fake123"` in `tests/conftest.py`. `FakeRazorpay`'s own default `key_id` stays `"rzp_test_fake"` (it is never validated).
- **Files modified:** backend/tests/conftest.py
- **Commit:** 8bad880

**2. [Rule 3 - Blocking] Webhook-without-database tests moved into Task 1**
- **Found during:** Task 1
- **Issue:** Making the webhook depend on the database made two existing `test_deny_by_default.py` tests fail; leaving them red for a whole commit is worse than updating them early.
- **Fix:** Updated both tests (correct signature, exactly 1 MiB body) to expect 503 `db_unavailable` in the Task 1 commit instead of Task 2. Every unsigned / wrong-signature / oversize test is unchanged.
- **Commit:** 8bad880

**3. [Rule 2 - Missing functionality] `now` parameter on `mark_paid`**
- **Issue:** Invoice numbers follow the clock's financial year, so a stable "INV/26-27/0001" assertion cannot be written against the real clock after 31 March 2027.
- **Fix:** Added an optional keyword-only `now` to `mark_paid` (default clock). The gap-free test uses a fixed year; the tracer builds its expected label from `numbering.financial_year(now_utc())` (the plan allowed either). Also exported `PaymentSession` from `app.models`.

**4. [Process] Tests written alongside the code in Task 2**
- Task 2 is marked `tdd="true"`, but `payments.py` / `invoices.py` already existed from the tracer, so the behaviour tests were added against existing code rather than watched failing first. All behaviours in the plan's `<behavior>` list have a test.

## Known Stubs

None.

## Threat Flags

None beyond the plan's threat model (T-04-01 to T-04-08 are implemented and tested: webhook HMAC first, amount/currency check, idempotent locked mark_paid, secrets never logged, ownership 404, return-URL allow-list, gap-free numbering, token stored hashed).

## Notes for later plans

- `payment.failed` (04-04) and `refund.processed` (04-07) extend `apply_webhook_event`; the checkout-page confirmation should call `mark_paid(..., source="checkout")`.
- The `BusinessSettings` model still lacks the `ck_business_settings_invoice_prefix` CheckConstraint (plan 04-06) and `AccountRequest` the two consent columns (plan 04-08); the migration is the authority.
- `INVOICE_ROOT`, `EXPIRY_SWEEP_SECONDS`, `PAYMENT_SESSION_MINUTES` and the Razorpay keys must be documented in `.env.example` (plan 04-02).
- `admin/tsconfig.tsbuildinfo` is an untracked build artifact from before this plan; left alone.

## Self-Check: PASSED

- Files exist: 0005 migration, razorpay.py, payments.py, invoices.py, test_payments.py (all committed).
- Commits exist: 8bad880, 7e6fb21, 67afce3 (3 measured by `rev-list` from 879e4b9).
