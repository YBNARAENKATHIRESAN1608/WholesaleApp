---
phase: 04-payments-gst-invoices-promotions-dashboard
reviewed: 2026-12-11T00:00:00Z
depth: standard
files_reviewed: 68
files_reviewed_list:
  - backend/.env.example
  - backend/README.md
  - backend/alembic/versions/0005_payments_invoices_promotions.py
  - backend/app/core/config.py
  - backend/app/core/logging.py
  - backend/app/core/ratelimit.py
  - backend/app/main.py
  - backend/app/models/__init__.py
  - backend/app/models/commerce.py
  - backend/app/models/engagement.py
  - backend/app/models/profile.py
  - backend/app/routers/account_requests.py
  - backend/app/routers/admin_account_requests.py
  - backend/app/routers/admin_audit_log.py
  - backend/app/routers/admin_dashboard.py
  - backend/app/routers/admin_members.py
  - backend/app/routers/admin_orders.py
  - backend/app/routers/admin_promotions.py
  - backend/app/routers/home.py
  - backend/app/routers/invoices.py
  - backend/app/routers/media.py
  - backend/app/routers/orders.py
  - backend/app/routers/pay.py
  - backend/app/routers/webhooks.py
  - backend/app/services/account_requests.py
  - backend/app/services/accounts.py
  - backend/app/services/amount_words.py
  - backend/app/services/audit.py
  - backend/app/services/audit_actions.py
  - backend/app/services/audit_log.py
  - backend/app/services/checkout_page.py
  - backend/app/services/dashboard.py
  - backend/app/services/images.py
  - backend/app/services/invoice_pdf.py
  - backend/app/services/invoices.py
  - backend/app/services/order_expiry.py
  - backend/app/services/orders.py
  - backend/app/services/orders_csv.py
  - backend/app/services/payments.py
  - backend/app/services/promotions.py
  - backend/app/services/razorpay.py
  - backend/scripts/fix_invoice_prefix.py
  - backend/tests/conftest.py
  - backend/tests/fakes.py
  - backend/tests/test_account_requests.py
  - backend/tests/test_admin_dashboard.py
  - backend/tests/test_admin_members.py
  - backend/tests/test_admin_orders.py
  - backend/tests/test_admin_payments.py
  - backend/tests/test_admin_settings.py
  - backend/tests/test_amount_words.py
  - backend/tests/test_audit_log.py
  - backend/tests/test_audit_sweep.py
  - backend/tests/test_consent.py
  - backend/tests/test_credit.py
  - backend/tests/test_deny_by_default.py
  - backend/tests/test_home.py
  - backend/tests/test_invoice_pdf.py
  - backend/tests/test_invoices.py
  - backend/tests/test_late_payments.py
  - backend/tests/test_order_expiry.py
  - backend/tests/test_orders.py
  - backend/tests/test_pay_page.py
  - backend/tests/test_payment_status.py
  - backend/tests/test_payments.py
  - backend/tests/test_pdf_toolchain.py
  - backend/tests/test_promotions.py
  - backend/tests/test_schema.py
findings:
  critical: 0
  warning: 5
  info: 13
  total: 18
  necessity: 0
status: issues_found
---

# Phase 4 (backend): Code Review Report

**Reviewed:** 2026-12-11
**Depth:** standard (source files read in full; service call chains followed where the focus areas needed it; tests skimmed for reliability only)
**Files Reviewed:** 68
**Status:** issues_found

## Summary

The payment core is well built. The signature checks are constant-time and fail closed. The webhook body is size-capped before any work, and the checkout signature is verified against the session's own Razorpay order id. Amount and currency are compared with the order's own total, and `mark_paid` is idempotent under one fixed lock order (payment, order, invoice counter). The invoice number comes from the same transaction as the payment, so it stays gap-free. Public-route exposure is pinned by the deny-by-default test. Order, invoice and banner file paths go through a `resolve()` plus `is_relative_to` check. The checkout page escapes every value (HTML escaping plus a JSON block with `<>&` escaped, nonce CSP). The IST boundaries I traced (financial year, day filters, banner windows, dashboard "today") are all correct.

I found no critical defect. The five warnings are money or tax-document accuracy problems and one deployment-gating availability problem:

- Invoices for owner-settled online orders say "Paid online (Razorpay)".
- A Razorpay payment can be silently collected on top of an offline settlement, and can flip a refunded order back to paid.
- Any `refund.processed` event, including a partial refund, is recorded as a full refund.
- The per-IP rate limits become one global bucket behind the reverse proxy.
- The Razorpay HTTP call runs while the order row is locked.

Necessity (standard depth): the rubric was read; no necessity findings (`necessity: 0`).

## Warnings

### WR-01: Invoice says "Paid online (Razorpay)" for an online order the owner settled by hand

**File:** `backend/app/services/invoices.py:77-80` (reached from `backend/app/services/payments.py:546`)
**Issue:** `_payment_label` looks only at `order.payment_method`. When the owner uses "mark paid" on an online order (the admin moved it past Placed and it is still unpaid, which `_mark_paid_offline` allows), the new `Payment` row has `provider="offline"`. The invoice snapshot, frozen from then on, still prints `Payment: Paid online (Razorpay)`. That is a false statement on a legal tax invoice. It cannot be corrected later, because the snapshot is immutable once the seller details are complete. The same applies to an online order paid by Razorpay and then refunded and re-recorded. The label should follow the real payment row, not the method chosen at checkout.
**Fix:** Pass the provider into `issue_for_order` and choose the label from it.
```python
def _payment_label(order: Order, provider: str | None) -> str:
    if provider == "razorpay":
        return LABEL_PAID_ONLINE
    if order.payment_status == "paid":
        return LABEL_PAID_SHOP
    return LABEL_ON_CREDIT
# _mark_paid passes "razorpay"; _mark_paid_offline passes "offline"; credit confirm passes None.
```

### WR-02: `mark_paid` does not look at the order's existing money state, so a second collection is silent and a refund can be undone

**File:** `backend/app/services/payments.py:417-441` (and `:545` for the offline side)
**Issue:** `_mark_paid` guards only on this payment row's status (`paid` or `refunded`) and on `order.status == "cancelled"`. It never checks `order.payment_status`.

Scenario A (double charge, no flag):
1. The member has a live payment page open (sessions last 15 minutes, confirm has a 30-minute grace).
2. The owner confirms the order and uses "mark paid" for an offline payment. This creates an offline `Payment` row and sets `payment_status="paid"`.
3. The member then finishes the Razorpay payment. The Razorpay `Payment` row is still `created`, so `_mark_paid` sets it to `paid` and returns `"paid"`.
4. The order now holds two paid rows with real money collected twice. Nothing is flagged: `needs_review` only fires for cancelled orders, and the dashboard "payments to review" count does not include it. Only an audit row `payment.paid` exists.

Scenario B (refund undone): after offline settlement, a refund is recorded with `mark_refunded`. That flips only rows that are `paid`, so the still-`created` Razorpay row stays open. A late capture for it then sets `order.payment_status` from `"refunded"` back to `"paid"`.

**Fix:** In `_mark_paid`, after the cancelled check, treat an order whose `payment_status` is already `paid` or `refunded` (from another `Payment` row) as a payment that needs review. Record the Razorpay row as paid, leave the order's state alone, write a distinct audit code such as `payment.duplicate`, and return a new result so it surfaces in `payments_to_review`. Do not assign `order.payment_status = "paid"` over `"refunded"`. A cheap complementary guard is to close any `created` or `failed` Razorpay rows when `mark_paid_offline` succeeds.

### WR-03: `refund.processed` marks the payment fully refunded whatever the amount

**File:** `backend/app/services/payments.py:641-676` (the amount is parsed at `:986` and then only logged)
**Issue:** `refund_from_webhook` takes `amount_paise` but never compares it with the payment's amount. A partial refund (for example a goodwill refund of ₹100 on a ₹4,914 order) sets the payment to `refunded` and `order.payment_status` to `refunded`. From then on the app treats the order as fully refunded. It drops out of `needs_review`, the owner has no way to see that most of the money is still held, and no further `refund.processed` event is processed because the row is already `refunded`. The data about the actual refunded amount is also lost, since only the audit row keeps it.
**Fix:** Compare with the payment amount and ignore (with an audit note) a partial refund unless the owner decides otherwise.
```python
if amount_paise is None or amount_paise != to_paise(payment.amount):
    audit.record(db, None, "payment.refund_partial", "payment", str(order.id), {...})
    db.commit()
    return "ignored"
```
This needs a new audit code in `audit_actions.py`. Cumulative partial refunds that add up to the full amount would need a running total; if that is out of scope, at least keep the partial case out of the "refunded" state.

### WR-04: Public-route and webhook rate limits become one shared bucket behind the Caddy proxy

**File:** `backend/app/core/ratelimit.py:180-189` (and the app-wide limiter at `:65-76`)
**Issue:** All limits key on `request.client.host`, the socket peer address. The module docstring defers trusted-proxy handling to Phase 5. Phase 4 adds two flows that depend on this working. Behind Caddy (Phase 5), every client has the same address:
- `GET /pay/{token}` and `POST /pay/{token}/confirm` share one 30/minute bucket for all members together. Roughly 10 members paying at once will start getting 429 on the page and on the confirm call. A 429 on confirm turns a successful payment into "We could not confirm your payment yet", so the order only updates when the webhook arrives.
- `POST /webhooks/razorpay` goes through the app-wide 120/minute per-address limiter, shared with all member and admin traffic. A busy minute makes Razorpay's delivery get 429, and Razorpay then backs off its retries.

This is not wrong while the API is run directly on a port, but it is a hard gate for the Phase 5 deployment.
**Fix:** Before production, resolve the real client address from a trusted `X-Forwarded-For` (uvicorn `--proxy-headers --forwarded-allow-ips=<caddy ip>`) so `request.client.host` is the real peer. Exempt `/webhooks/razorpay` from the app-wide limiter (its HMAC is the gate and it already has a 1 MiB cap). Add this to the Phase 5 checklist so it is not forgotten.

### WR-05: The Razorpay HTTP call is made while the order row is locked and a database transaction is open

**File:** `backend/app/services/payments.py:262-304` (call at `:293`; client timeout in `backend/app/services/razorpay.py:22`)
**Issue:** `_start_payment_session` takes `SELECT ... FOR UPDATE` on the order, then calls `gateway.create_order` (up to 10 seconds, no retry) inside the same transaction and request. For that time the pooled database connection is held and the order is locked. Every competing writer on that order (member cancel, admin status change, mark paid) uses a 5-second `lock_timeout`, so they get `503 busy_try_again` while Razorpay is slow. The expiry sweep skips the row, which is fine. The fix is small and removes a class of stuck requests when Razorpay is degraded.
**Fix:** Decide in a short first transaction (lock, check payability, look for an existing Razorpay order), commit, call Razorpay with no lock held, then take the lock again and insert the `Payment` row only if no other request inserted one in the meantime (the unique `razorpay_order_id` plus a re-check makes this safe). If the extra complexity is not wanted, at least lower `TIMEOUT_SECONDS` for order creation and document the trade-off.

## Info

### IN-01: Model and migration disagree on `ck_stock_movements_reason`

**File:** `backend/app/models/commerce.py:223-228`
**Issue:** Migration 0005 widens the check with `order_expired` (`0005_...py:54,180-183`), but the model's `CheckConstraint` still lists only the 0003 reasons. Tests build the schema from migrations, so nothing fails today, but a future `alembic revision --autogenerate` will propose dropping `order_expired`, and anyone using the metadata to create a schema gets a table that refuses expiry stock rows.
**Fix:** Add `'order_expired'` to the model's constraint text.

### IN-02: Checkout confirm trusts the signature and never checks that the payment was captured

**File:** `backend/app/services/payments.py:908-930`
**Issue:** The checkout handler's signature proves Razorpay issued the payment id for this order. It does not prove the payment is captured. If automatic capture is ever turned off in the Razorpay account, an authorised-only payment would still mark the order paid and issue an invoice, and Razorpay would later release the money. The README step 4 tells the owner to enable automatic capture, which covers the normal case, and the webhook path does check amount and currency. This is a decision (D-03) rather than a defect.
**Fix:** Either keep the README step and add a line to the Phase 5 launch checklist, or have the confirm path call Razorpay's fetch-payment API and require `status == "captured"` before `mark_paid`.

### IN-03: An unpaid online order the admin confirms can never be paid online or expire

**File:** `backend/app/services/payments.py:67-75`, `backend/app/services/order_expiry.py:58-72`
**Issue:** `payment_due_at` and the sweep both require `status == "placed"`. The admin Orders screen offers "Confirm" on a Placed order that is still awaiting online payment. Doing so makes the order un-payable by the member (`409 not_payable`, `can_pay=False`) and invisible to the sweep, so it sits unpaid until the owner marks it paid by hand. That is the intended D-08 behaviour, but nothing in the backend warns the admin, and `allowed_next` offers the transition without condition.
**Fix:** Confirm in the admin UI (or add a warning field to the order response) that confirming an order that is still waiting for online payment means the member can no longer pay it online.

### IN-04: The "late" outcome shows the member a misleading page

**File:** `backend/app/services/checkout_page.py:173-178, 310-316` (result produced at `payments.py:432-435`)
**Issue:** When the payment arrives after the order was cancelled or expired, `confirm` returns `"late"`. The page treats anything other than `paid` or `already_paid` as "We could not confirm your payment yet ... If the money was taken, your order will update on its own." It will not: the order stays cancelled and the owner has to refund it. The member is told to wait for something that will not happen.
**Fix:** Add a distinct client state for `late` ("Your payment arrived after the order ended. The shop will refund it, or call them") and show it for that result.

### IN-05: No void or credit-note path for invoices of cancelled or refunded orders

**File:** `backend/app/services/orders.py:519-522`, `backend/app/services/payments.py:560-615`
**Issue:** A credit order's invoice is issued when the owner confirms it. An online order's invoice is issued when it is paid. A later cancel (by the member on a Placed paid order, or by the admin) or refund leaves the invoice, and its number, standing. For GST this normally needs a credit note. The gap-free numbering rule is respected, but nothing marks the invoice as cancelled or links a credit note.
**Fix:** Out of scope for this phase if the owner handles it outside the app; record it as a follow-up and mention it in the owner guide.

### IN-06: CGST and SGST can differ by one paisa on a line

**File:** `backend/app/services/invoices.py:55-62`
**Issue:** CGST is rounded half-up and SGST takes the remainder, so a ₹0.05 line GST prints CGST 0.03 and SGST 0.02. The sum is exact, which is the right trade-off, but the two halves are unequal and some GST validators expect equal halves.
**Fix:** Keep as is and note it, or compute the split on the invoice total and distribute any odd paisa deterministically. No change is needed unless the owner's accountant objects.

### IN-07: Payments can be "configured" without a webhook secret

**File:** `backend/app/core/config.py:407-410`
**Issue:** `payments_configured` needs only the key id and secret. With `RAZORPAY_WEBHOOK_SECRET` unset, every webhook delivery is answered 401 (fails closed, correct) and orders are paid only through the member's return trip, so a member who closes the app mid-payment is never marked paid. Nothing warns at startup.
**Fix:** Log a warning at startup (and show it in the dashboard `payments_configured` area) when the key is set but the webhook secret is not.

### IN-08: Payment sessions are never cleaned up and are unbounded per order

**File:** `backend/app/services/payments.py:315-326`
**Issue:** Every `POST /orders/{id}/payment-session` inserts a new `payment_sessions` row. There is no cap per order, and no job removes expired rows. A member retrying after every cancelled payment page, or a script, only fills the table; it does not break anything because the app-wide rate limit applies.
**Fix:** Delete expired sessions in the expiry sweep, or reuse the session when an unexpired unused one exists for the order.

### IN-09: The session token will appear in reverse-proxy access logs

**File:** `backend/app/core/logging.py:35-36`
**Issue:** `_PAY_TOKEN` redaction covers the application's own logs. The token is also the path segment of `GET /pay/{token}`, so Caddy's access log (Phase 5) will store it. A token is only useful for at most 15 minutes and only to see the order total, but `POST /pay/{token}/confirm` also still needs a valid signature, so the exposure is small.
**Fix:** In the Caddy config, set the log format to drop or hash the `/pay/` path, or turn off access logging for that prefix.

### IN-10: Cross-module coupling that the circular import forces

**File:** `backend/app/services/orders.py:296-298, 339, 549, 571, 630`; `backend/app/services/audit_log.py:31`; `backend/app/services/promotions.py:26`; `backend/app/services/dashboard.py:50`
**Issue:** `payments` imports the lock helpers from `orders` (`_busy`, `_is_lock_timeout`, `_set_lock_timeout`, all private), and `orders` imports `payments` inside five functions to avoid a cycle. `IST` is defined twice (`numbering.py:19`, `orders.py:31`), and `audit_log` and `promotions` import it from `orders`, which pulls the whole order service into the audit log. `dashboard` calls `orders._admin_row`, another private function.
**Fix:** Move the three lock helpers into a small `services/locking.py` and `IST` into `numbering` (or a `timeutil` module), import them from there, and make `_admin_row` public. The deferred imports then go away.

### IN-11: The orders CSV has two payment-method columns

**File:** `backend/app/services/orders_csv.py:21-38, 68, 78`
**Issue:** `payment_method` is written at position 4 and again as `"Payment method"` at position 14. Existing spreadsheets expect the older columns, so the duplicate is probably a side effect of appending the new set.
**Fix:** Drop the repeated column from the new group.

### IN-12: One-off live fix script is left in the repo

**File:** `backend/scripts/fix_invoice_prefix.py:32-33`
**Issue:** The script hardcodes the old test value `INVJIHJJIH`. Its job (the owner chose INV before migration 0005) is done: the migration is live. Leaving it means a future reader may run it, and any stray settings row with that value gets rewritten.
**Fix:** Delete it after recording the result in the phase summary, or move it to a `scripts/done/` folder.

### IN-13: A missing invoice font surfaces as a generic 500, and a GET can write on behalf of the member

**File:** `backend/app/routers/invoices.py:35-38`, `backend/app/services/invoices.py:333-336`
**Issue:** Two small points on the invoice download path. First, `InvoiceFontMissing` (a `RuntimeError`) is not caught, so a corrupt or missing font file gives the generic 500 with no hint to the owner; the other not-ready case is a clear 409. Second, the first download of an invoice whose seller details were completed later runs `complete_seller_if_ready`, which writes an audit row attributed to whoever downloaded it, so a member's id appears on `invoice.seller_filled`.
**Fix:** Catch `InvoiceFontMissing` in `_pdf_response` and return a 503 with a clear message. Pass `None` as the actor in `invoice_pdf_bytes` when the caller is a member.

---

_Reviewed: 2026-12-11_
_Reviewer: Claude (gsd-code-reviewer)_
_Depth: standard_
