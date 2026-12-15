---
phase: 04-payments-gst-invoices-promotions-dashboard
plan: 03
subsystem: payments
tags: [razorpay, checkout-page, csp, signature-verification, rate-limit, deny-by-default, log-redaction]
status: complete

requires:
  - phase: 04-payments-gst-invoices-promotions-dashboard
    provides: payment session, mark_paid, checkout_signature_ok, PaymentSession table (plan 04-01)
provides:
  - GET /pay/{token} (self-contained Razorpay checkout page) and POST /pay/{token}/confirm
  - payments.page_context, payments.confirm_checkout, PageContext, CONFIRM_GRACE
  - services/checkout_page.py (render_checkout_page, content_security_policy, STATE_HTTP_STATUS)
  - enforce_payment_page_rate_limit and app.state.payment_page_limiter
  - /pay/<token> redaction in log lines
  - PUBLIC_ROUTES pinned at six reviewed routes
  - empty mounted routers: invoices (member_router, admin_router), admin_promotions, admin_dashboard, admin_audit_log
affects: [04-04, 04-05 invoices routes, 04-06 promotions, 04-08 dashboard and audit log, mobile payment screen]

plan_head_before: 689a222b42b9592d810e82a091da32373412cf44
plan_head_after: 5c02310d7b9914aca9c5becb2148e01a8ec94902
actuals:
  tokens: 26000
  tasks: 3
  commits: 3

key-files:
  created:
    - backend/app/routers/pay.py
    - backend/app/services/checkout_page.py
    - backend/app/routers/invoices.py
    - backend/app/routers/admin_promotions.py
    - backend/app/routers/admin_dashboard.py
    - backend/app/routers/admin_audit_log.py
    - backend/tests/test_pay_page.py
  modified:
    - backend/app/services/payments.py
    - backend/app/core/ratelimit.py
    - backend/app/core/logging.py
    - backend/app/main.py
    - backend/tests/test_deny_by_default.py

key-decisions:
  - "The confirm signature is always checked against the session's own Razorpay order id; a client order id that differs is refused as invalid_signature."
  - "A late confirm (order cancelled) and a failed confirm both show the page's 'could not confirm' copy; only paid and already_paid show 'Payment received'."
  - "Stopped pages (expired, not payable, not set up) keep the app link of a known session, so a stopped payment still returns to the app (including Expo Go links outside production)."

requirements-completed: [PAY-01, PAY-02]
---

# Phase 4 Plan 03: Checkout page and signed confirm Summary

A member can now pay from the phone: the backend serves one small nonce-protected Razorpay checkout page at `/pay/{token}`, and the page's success callback marks the order paid (with its invoice) only after the checkout signature is verified on the server.

## What was built

- **Task 1 (tracer, `aeb63c2`)**: `GET /pay/{token}` renders the page for the reference order (title, business name, order number, "₹4,914.00", "Pay ₹4,914.00 now", the Razorpay footer, "Return to the app", checkout.js as the only outside script). `POST /pay/{token}/confirm` pays the order, issues invoice `INV/26-27/0001` and closes the session in one commit. The tracer test proves it end to end with no network.
- **Task 2 (`2a0419a`)**: every Surface C state, the five security headers (a fresh nonce per response equal to the nonce on the inline script), HTML escaping and an escaped JSON data block, public-only data (no key secret, webhook secret, token hash or Bearer), and the refusals: wrong signature, signature for another payment, signature for another Razorpay order, extra field (422), body over 4096 bytes (413), unknown token (410), confirm 31 minutes after expiry (410) versus 5 minutes after (paid), late payment on a cancelled order (`late`, audited), repeated confirm and confirm after a webhook (`already_paid`). `redact()` now turns `/pay/<token>` into `/pay/[REDACTED]`.
- **Task 3 (`5c02310`)**: `PUBLIC_ROUTES` is exactly six reviewed routes; both /pay routes have `enforce_payment_page_rate_limit` as their first dependency and never depend on `authenticate`; the four empty Phase 4 routers are mounted (admin routers and `invoices.admin_router` under `admin_only`, `invoices.member_router` under `protected` with `require_member`).

## Resumed work

The earlier attempt left uncommitted edits in `core/ratelimit.py` (limiter function) and `services/payments.py` (`PageContext`, `page_context`, `confirm_checkout`). I reviewed them against the plan and kept them. Only one change was made (see deviations).

## Deviations from Plan

**1. [Rule 2 - Missing critical functionality] Stopped pages keep the app link**
- **Found during:** Task 1, while writing the page for the expired, not payable and not set up states.
- **Issue:** `page_context` returned no order id or return URL for those states, so "Return to the app" could only use a fixed fallback link (wrong for Expo Go links outside production).
- **Fix:** For a known session the context carries the session's own `order_id` and `return_url`; an unknown token still falls back to `wholesale://payment-result`. The server-rendered "Return to the app" link uses `result=dismissed`.
- **Files modified:** `backend/app/services/payments.py`, `backend/app/services/checkout_page.py`
- **Commit:** `aeb63c2`

**2. [Test structure] Shared fixtures reused**
`test_pay_page.py` reuses the `seller` and `reference_order` fixtures of `test_payments.py` by assigning them at module level (avoids a redefinition lint error). No change to `conftest.py`.

No other deviations. No package was installed; migrations 0001 to 0005 were not touched; the live database was not touched.

## Verification

- `pytest backend/tests/test_pay_page.py backend/tests/test_payments.py backend/tests/test_deny_by_default.py --require-db`: 143 passed, 0 skipped.
- `pytest backend/tests/test_hardening.py`: 71 passed (redaction change broke nothing).
- `ruff check backend`: All checks passed.
- Acceptance greps: `exactly_the_six_reviewed_routes` 1, `exactly_the_four_reviewed_routes` 0, `admin_promotions.router` 1, `invoices.member_router` 1, `/pay/{token}` in main.py 2.

## Known limits and follow-ups

- The page is verified as text only (per plan); it has not been opened in a real browser or in the Razorpay test window. The owner or plan 04-04's device check should open it once on a phone. checkout.js may try to reach Razorpay hosts beyond `api.razorpay.com` and `checkout.razorpay.com` (for example analytics beacons); the CSP given in the plan blocks those, which should be harmless, but a real-device test should confirm the payment window still opens and completes.
- The rate limiter is in-process memory (`RATE_LIMIT_STORAGE_URI`), the same as the other public limiters.
- `admin/tsconfig.tsbuildinfo` was already untracked before this plan and was left alone.

## Known Stubs

None.

## Threat Flags

None beyond the plan's threat register (T-04-20 to T-04-27 are all mitigated and covered by tests).

## Self-Check: PASSED

- Files exist: `pay.py`, `checkout_page.py`, `test_pay_page.py`, the four router modules.
- Commits exist on the branch: `aeb63c2`, `2a0419a`, `5c02310`.
