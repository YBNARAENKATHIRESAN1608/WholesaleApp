---
phase: 04-payments-gst-invoices-promotions-dashboard
plan: 05
subsystem: payments
tags: [gst-invoice, reportlab, pdf, noto-sans, indian-numbering, cgst-sgst-igst, pypdf]
status: complete

requires:
  - phase: 04-payments-gst-invoices-promotions-dashboard
    provides: invoices.issue_for_order and the frozen snapshot (04-01), reportlab, pypdf and the Noto Sans files (04-02), member and admin invoice router mount points (04-03), printable flag and payment state (04-04)
provides:
  - amount_words.rupees_in_words and format_inr (Indian grouping, lakh and crore, paise form)
  - invoice_pdf.render_invoice_pdf, register_fonts, InvoiceFontMissing, FONT_DIR
  - invoices.invoice_file_name, complete_seller_if_ready, InvoiceNotPrintable, invoice_pdf_bytes
  - GET /orders/{order_id}/invoice (member, own order only) and GET /admin/orders/{order_id}/invoice (admin)
affects: [04-12 and later admin and mobile screens that link to the invoice download, 04-07 refunds (invoice stays frozen)]

plan_head_before: 70d5e352fe4eb9c397bee93523e53a1c95cfa2e3
plan_head_after: 1468cb12ada70e806dfd74e83862a207469a4ca0
actuals:
  tokens: 13100
  tasks: 2
  commits: 2

tech-stack:
  added: []
  patterns:
    - "PDF rendered from the frozen snapshot only, ReportLab invariant mode plus a two-pass numbered canvas, so the same snapshot gives the same bytes"
    - "First render cached atomically (temp file + os.replace) under INVOICE_ROOT as <financial_year>/<invoice_id>.pdf; the stored path is relative and re-checked with an is_relative_to guard on every read"
    - "One-time, row-locked, audited completion of the seller block when Settings were incomplete at payment"

key-files:
  created:
    - backend/app/services/amount_words.py
    - backend/app/services/invoice_pdf.py
    - backend/tests/test_amount_words.py
    - backend/tests/test_invoice_pdf.py
    - backend/tests/test_invoices.py
  modified:
    - backend/app/services/invoices.py
    - backend/app/routers/invoices.py

key-decisions:
  - "complete_seller_if_ready locks the invoice row (FOR UPDATE, populate_existing) and re-checks seller_complete, so two simultaneous downloads fill the seller block and write the invoice.seller_filled audit row once."
  - "If the PDF cannot be written to INVOICE_ROOT (OSError), the bytes are still returned and the failure is logged; pdf_path stays empty and the next download renders again. A disk problem never blocks a member from getting their invoice."
  - "The member route resolves the order with orders.get_member_order before any invoice lookup, so another member's order id is a plain 404 whether or not an invoice exists."
  - "The audit actor of seller_filled is whoever triggered the first printable download (member or admin)."

requirements-completed: [INV-02, INV-03, INV-04]
---

# Phase 4 Plan 05: GST invoice PDF Summary

Each issued invoice snapshot now renders to a text-searchable A4 GST tax invoice (Noto Sans with the rupee sign, Indian digit grouping, amount in words with lakh and crore, CGST + SGST or one IGST column), downloadable by the owning member and by an admin, and refused with a clear 409 while the owner's business details are missing.

## What was built

- **Task 1 (tracer, `190db56`)**
  - `amount_words.py`: `rupees_in_words` (Decimal only, half-up to the paisa, "Rupees ... and ... Paise Only", crore repeats above 99 so 9,999,999,999.99 works) and `format_inr`.
  - `invoice_pdf.py`: the UI-SPEC Surface D layout (36 pt margins, 8/10/12/18 pt, ink, muted and hairline colours, no brand colour). Title row with invoice number, India-time date and order number; Sold by and Bill to with a 1 pt hairline; place of supply; items table with repeated header, rows that never split and wrapping descriptions; kept-together totals, amount in words, payment line and "For {legal name}" with 36 pt of space; footer on every page with "Page n of m". `register_fonts` is idempotent and raises `InvoiceFontMissing` for a missing or unreadable font file, so "Rs." is never printed.
  - `invoices.py`: `invoice_file_name`, `complete_seller_if_ready`, `InvoiceNotPrintable`, `invoice_pdf_bytes` (cache read with escape guard, atomic write, relative `pdf_path`).
  - `routers/invoices.py`: the two routes returning `application/pdf` with `Content-Disposition: attachment; filename="INV-26-27-0001.pdf"`, `Cache-Control: no-store` and `X-Content-Type-Options: nosniff`; 404 `not_found`; 409 `business_details_missing` with the member text "The invoice is not ready yet. Please call the shop." or the admin text "Add your business details in Settings to print invoices."
  - Tracer test: the reference order is paid through the signed fake webhook, the member downloads the PDF and pypdf finds TAX INVOICE, the invoice and order numbers, both HSN codes, ₹4,680.00, CGST, SGST, ₹117.00, ₹4,914.00, the words, seller and buyer blocks, place of supply and the payment line, with no IGST, no "Rs." and no Razorpay id.
- **Task 2 (`1468cb1`)**: `test_amount_words.py` (words, grouping, rounding, refusals), `test_invoice_pdf.py` (IGST column set, India date, Indian grouping and lakh words, 60 lines over two pages with header repeat and totals on the last page, a 300-character description wrapped and uncut, markup printed as text, identical bytes, missing font), and route tests in `test_invoices.py` (ownership 404, admin same bytes, 403 `admin_required` for a member token, 404 without an invoice or for an unknown order, 401 without login, 409 on both routes until Settings are completed, number reserved at payment, exactly one `invoice.seller_filled` row after two downloads, snapshot frozen afterwards, a late seller state of Karnataka turning the assumed CGST + SGST into IGST 120.00 on the invoice row, cache read back with the renderer called once, a `../escape.pdf` path ignored and re-rendered, a deleted cache file re-rendered).

## Verification

- `pytest tests/test_amount_words.py tests/test_invoice_pdf.py tests/test_invoices.py tests/test_deny_by_default.py tests/test_pdf_toolchain.py --require-db`: 122 passed, 0 skipped. Before that, `test_invoices.py test_payments.py test_payment_status.py`: 77 passed. All on test_ schemas, no network, the live database untouched.
- `ruff check` and `ruff format --check` on the seven plan files: clean.
- Acceptance greps: `def render_invoice_pdf` 1, `def rupees_in_words` 1, `application/pdf` in the router 1, `InvoiceFontMissing` 5, `invoice.seller_filled` 1, `Lakh` in test_amount_words.py 4.
- PDF text was checked with pypdf in every test, not by eye.

## Deviations from Plan

None - plan executed exactly as written. (Minor: the `ruff check` in Task 1's verify lists `test_amount_words.py` and `test_invoice_pdf.py`, which the plan creates in Task 2; Task 1 was linted on the files that existed, and both commands pass for the full list after Task 2.)

**Total deviations:** 0. **Impact:** none.

## Pending human check

Plan Task 2 lists a visual check that cannot be done by text extraction: open one downloaded PDF of the paid reference order in a PDF viewer and print it to a black-and-white printer or "Microsoft Print to PDF". Expected: the rupee sign prints everywhere (no "Rs." or box), CGST and SGST columns line up, the totals block is on one page, and the page reads as a plain black-and-white tax invoice. Not done by the executor; left for the owner or the verifier.

## Known Stubs

None.

## Threat Flags

None. Both routes and the INVOICE_ROOT file access are the surfaces the plan's threat model (T-04-40 to T-04-45) already covers: ownership check before any invoice lookup, files outside MEDIA_ROOT served only through the two authenticated routes, relative stored path with an `is_relative_to` guard, PDF rendered only from the frozen snapshot, tax split recomputed once and audited, first render cached.

## Self-Check: PASSED

- Files present: amount_words.py, invoice_pdf.py, invoices.py, routers/invoices.py, test_amount_words.py, test_invoice_pdf.py, test_invoices.py.
- Commits `190db56` and `1468cb1` are on the branch (2 commits since `70d5e35`).
