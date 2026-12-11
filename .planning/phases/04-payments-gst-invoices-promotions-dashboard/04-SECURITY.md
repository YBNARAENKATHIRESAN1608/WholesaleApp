---
phase: 04-payments-gst-invoices-promotions-dashboard
status: verified
asvs_level: 1
block_on: high
register_authored_at_plan_time: true
threats_total: 100
threats_closed: 100
threats_open: 0
audited: 2026-12-11
---

# Phase 4 Security: Threat Verification

Register taken from the 21 PLAN `<threat_model>` blocks (T-04-01 … T-04-133 plus the shared T-04-SC).
Every SUMMARY `## Threat Flags` section is "None" / "None new". The gsd-security-auditor read the cited
code and tests for every row (read-only; no `.env` read; no live-database commands).

## Result

| Measure | Count |
|---|---|
| Unique threats | 100 |
| Closed by mitigation found in code | 96 |
| Closed as accepted risk | 3 (T-04-92, T-04-95, T-04-124) + accept part of T-04-SC |
| Open (blocking, high+) | 0 |
| Open (non-blocking) | 0 |

## Threat register (all CLOSED)

High-severity rows with their evidence; every other row was verified the same way (evidence in the audit trail below).

| ID | Threat | Evidence |
|---|---|---|
| T-04-01 | Forged Razorpay webhook | webhooks.py:48-61 signature first, before DB; razorpay.py:98-117 HMAC + compare_digest, fails closed |
| T-04-02 | Underpaid / wrong currency | payments.py:467-485 amount + currency vs order total; checkout path bound by signature over the server-created Razorpay order |
| T-04-03 | Replay pays/invoices twice | payments.py row locks + already_paid; unique razorpay_payment_id and invoice constraints |
| T-04-04 | Keys in logs/app | SecretStr; error text without secrets; page context public values only |
| T-04-05 | Session for another member's order | payments.py:303-310 member filter → 404 |
| T-04-07 | Invoice number gaps/duplicates | numbering in the payment transaction; unique (financial_year, seq) |
| T-04-10 / T-04-11 | Live migration 0005 / Supabase API exposure | forward-only, public downgrade refused, RLS + revokes on payment_sessions; 04-02 SUMMARY a–f |
| T-04-13 / T-04-131 / T-04-133 | Keys in .env.example, README, bundles | empty example values; check:secrets "no secrets found" (admin + mobile) |
| T-04-20 / T-04-21 / T-04-22 | Forged callback, secrets on public page, script injection | signature vs session's own order id; escaped page with nonce CSP |
| T-04-26 | New public route escapes deny-by-default | PUBLIC_ROUTES pinned to 6; limiter first |
| T-04-30 | payment.failed downgrades a paid order | row locked; paid/refunded ignored |
| T-04-40 / T-04-41 / T-04-123 | Other member's invoice / files without login | get_member_order before lookup; only authenticated readers |
| T-04-43 | Invoice changes after issue | render from frozen snapshot; seller fill once, audited |
| T-04-50 / T-04-127 | Discount label changes price | no discount_label read in cart/order code; test proves real price charged |
| T-04-53 / T-04-73 / T-04-101 | Member reaches admin routes/screens | admin_only parent + require_admin; RequireAdmin route |
| T-04-60 / T-04-120 | Credit without permission | profile re-read in placement transaction → 403 |
| T-04-64 | Forged refund webhook | same signature-first dependency; only a paid payment flips |
| T-04-71 | Editing audit entries | GET-only routes; table locked down |
| T-04-80 / T-04-82 | Late payment revives order / sweep race | late branch audits only; skip_locked + FOR UPDATE |
| T-04-114 / T-04-115 | Crafted deep link / token in checkout address | Confirmation only from server order state; one-time /pay token, no Authorization data |
| T-04-130 | Mutating admin route without audit | test_audit_sweep.py: 28 routes, registry equality, canaries |
| T-04-SC | Supply chain | only reportlab 5.1.2, pypdf 7.2.0, charset-normalizer 3.5.3, expo-web-browser 57.0.3, expo-file-system 57.0.7, expo-sharing 57.0.27 added; exact pins; check:approved ok; audit gate no unexpected high/critical |

Post-plan review fixes (BE-WR-02 duplicate payment, BE-WR-03 partial refunds, BE-WR-05 lock-free gateway
call) fall under T-04-03, T-04-34, T-04-64 and T-04-91; re-verified in code; new audit codes registered.

## Accepted risks log

| Ref | Threat | Rationale | Verified |
|---|---|---|---|
| AR-17 | T-04-92 Payment details cached in the admin browser | No new browser storage added in Phase 4 (the Phase 2 Supabase session stays in tab-scoped sessionStorage) | admin/src/lib/supabase.ts:17; no new storage |
| AR-18 | T-04-95 Invoice PDF left in browser memory | Object URL revoked in `finally`, as the CSV export does; no storage | admin/src/pages/orders/api.ts |
| AR-19 | T-04-124 Invoice file left on the phone | App cache folder only, shared on the member's own action; the member owns the document | mobile/src/lib/invoice.ts:31-35 |
| AR-20 | T-04-SC (19 plans) | Those plans install no package; checkout.js pinned to Razorpay's host by CSP | manifest diff; checkout_page.py CSP |

## Carried to Phase 5 (transfer)

- **BE-WR-04 / weakens T-04-25 and Phase 3 AR-16:** rate limits key on the socket peer; behind Caddy all clients share one bucket. Phase 5 must: run uvicorn with `--proxy-headers --forwarded-allow-ips=<caddy ip>`; exempt `/webhooks/razorpay` from the app-wide per-address limiter; re-check `/pay/{token}` limits behind Caddy. (Added to ROADMAP Phase 5.)
- Phase 3 carry-forwards still open: shared limiter store, trusted-proxy setting, AR-15 decode-uri-component re-check at SDK 58, IN-13 live check of ban on create.

## Advisories (not blocking)

1. The full suites in 04-21 ran before the review-fix commits; re-run the full gate before ship (done next, see audit trail). BE-WR-02/03 change money-state logic: include them in the owner's checks.
2. `PAYMENT_SESSION_MINUTES` default 15, validator allows 5–60; the session never outlives the payment deadline.

## Security Audit 2026-12-11

| Field | Value |
|---|---|
| Threats found | 100 |
| Closed | 100 |
| Open | 0 |
| Auditor | gsd-security-auditor (ASVS L1, block on high) |
