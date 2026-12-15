"""The invoice renderer on its own: snapshot dicts in, PDF bytes out. No database, no Settings."""

from __future__ import annotations

import copy
import io
import re
from decimal import Decimal

import pytest
from pypdf import PdfReader

from app.services import invoice_pdf
from app.services.amount_words import format_inr


def read(data: bytes) -> list[str]:
    return [page.extract_text() for page in PdfReader(io.BytesIO(data)).pages]


def squashed(text: str) -> str:
    return re.sub(r"\s+", "", text)


def line(n: int, name: str = "Premium Tea 250 g", *, igst: bool = False) -> dict:
    return {
        "n": n,
        "description": name,
        "hsn": "0902",
        "quantity": 24,
        "rate": "100.00",
        "taxable": "2400.00",
        "gst_rate": "5.00",
        "cgst": "0.00" if igst else "60.00",
        "sgst": "0.00" if igst else "60.00",
        "igst": "120.00" if igst else "0.00",
        "amount": "2520.00",
    }


def snapshot(*, igst: bool = False, lines: list[dict] | None = None, total=None) -> dict:
    rows = (
        lines
        if lines is not None
        else [line(1, igst=igst), line(2, "Basmati Rice 5 kg", igst=igst)]
    )
    count = len(rows)
    taxable = Decimal("2400.00") * count
    gst = Decimal("120.00") * count
    return {
        "version": 1,
        "invoice_no": "INV/26-27/0001",
        "issued_at": "2026-12-08T20:00:00+00:00",  # 9 Dec 2026, 01:30 in India
        "order_no": "ORD/26-27/00001",
        "seller": {
            "legal_name": "Test Wholesale Pvt Ltd",
            "gstin": "33AAAAA0000A1Z5",
            "address": "9 Market Road\nChennai 600001",
            "state_code": "33",
            "state_name": "Tamil Nadu",
        },
        "seller_complete": True,
        "buyer": {
            "business_name": "Test Traders",
            "address": "1 Test Street, Chennai",
            "gstin": None,
            "state_code": "29" if igst else "33",
            "state_name": "Karnataka" if igst else "Tamil Nadu",
        },
        "place_of_supply": {
            "state_code": "29" if igst else "33",
            "state_name": "Karnataka" if igst else "Tamil Nadu",
        },
        "tax_type": "igst" if igst else "cgst_sgst",
        "lines": rows,
        "totals": {
            "taxable": str(taxable),
            "cgst": "0.00" if igst else str(gst / 2),
            "sgst": "0.00" if igst else str(gst / 2),
            "igst": str(gst) if igst else "0.00",
            "total": total or str(taxable + gst),
        },
        "payment": {"method": "online", "label": "Paid online (Razorpay)"},
    }


def test_an_inter_state_invoice_has_one_igst_column_and_no_cgst_or_sgst():
    text = "\n".join(
        read(
            invoice_pdf.render_invoice_pdf(
                snapshot(
                    igst=True,
                    lines=[
                        line(1, igst=True),
                    ],
                )
            )
        )
    )
    assert "IGST" in text
    assert "₹120.00" in text
    assert "CGST" not in text
    assert "SGST" not in text
    assert "Karnataka (29)" in text


def test_the_reference_amounts_use_cgst_and_sgst():
    reference = snapshot(
        lines=[line(1, "Premium Tea 250 g"), line(2, "Basmati Rice 5 kg")],
        total="4914.00",
    )
    reference["totals"] = {
        "taxable": "4680.00",
        "cgst": "117.00",
        "sgst": "117.00",
        "igst": "0.00",
        "total": "4914.00",
    }
    pages = read(invoice_pdf.render_invoice_pdf(reference))
    assert len(pages) == 1
    text = pages[0]
    for expected in (
        "₹4,680.00",
        "₹117.00",
        "₹4,914.00",
        "Rupees Four Thousand Nine Hundred Fourteen Only",
    ):
        assert expected in text
    assert "IGST" not in text


def test_the_header_the_dates_and_the_party_blocks():
    text = read(invoice_pdf.render_invoice_pdf(snapshot()))[0]
    assert "TAX INVOICE" in text
    assert "9 Dec 2026" in text  # India date, not the UTC date
    assert "Sold by" in text
    assert "Bill to" in text
    assert "GSTIN: Not registered" in text
    assert "State: Tamil Nadu (33)" in text
    assert "Place of supply: Tamil Nadu (33)" in text
    assert "For Test Wholesale Pvt Ltd" in text
    assert "Payment: Paid online (Razorpay)" in text


def test_amounts_use_indian_grouping_and_words_use_lakh_and_crore():
    big = line(1)
    big.update(rate="123456.50", taxable="123456.50", cgst="0.00", sgst="0.00", amount="123456.50")
    doc = snapshot(lines=[big], total="123456.50")
    doc["totals"].update(taxable="123456.50", cgst="0.00", sgst="0.00")
    text = "\n".join(read(invoice_pdf.render_invoice_pdf(doc)))
    assert format_inr(Decimal("123456.50")) == "₹1,23,456.50"
    assert "₹1,23,456.50" in text
    assert (
        "Rupees One Lakh Twenty Three Thousand Four Hundred Fifty Six and Fifty Paise Only" in text
    )


def test_sixty_lines_continue_on_a_second_page_with_the_header_repeated():
    rows = [line(n, f"Item number {n}") for n in range(1, 61)]
    pages = read(invoice_pdf.render_invoice_pdf(snapshot(lines=rows)))
    assert len(pages) >= 2
    assert "Page 1 of" in pages[0]
    assert f"Page 2 of {len(pages)}" in pages[1]
    assert "Description" in pages[1]  # the table header repeats
    assert "Item number 60" in squashed("".join(pages[1:])) or "Itemnumber60" in squashed(
        "".join(pages[1:])
    )
    # The totals block is kept together on the last page.
    last = pages[-1]
    assert "Total" in last
    assert "Amount in words" in last
    assert "For Test Wholesale Pvt Ltd" in last


def test_a_long_description_wraps_and_is_never_cut():
    words = " ".join(f"word{n:03d}" for n in range(1, 43))  # about 300 characters
    assert len(words) >= 300
    text = "\n".join(read(invoice_pdf.render_invoice_pdf(snapshot(lines=[line(1, words)]))))
    assert squashed(words) in squashed(text)


def test_markup_in_user_text_is_printed_as_text():
    doc = snapshot()
    doc["buyer"]["business_name"] = "A & B <b>Traders</b>"
    text = "\n".join(read(invoice_pdf.render_invoice_pdf(doc)))
    assert "A & B <b>Traders</b>" in text


def test_the_same_snapshot_gives_identical_bytes():
    doc = snapshot()
    assert invoice_pdf.render_invoice_pdf(copy.deepcopy(doc)) == invoice_pdf.render_invoice_pdf(doc)


def test_the_pdf_carries_no_razorpay_id_and_no_rs_fallback():
    text = "\n".join(read(invoice_pdf.render_invoice_pdf(snapshot())))
    assert "pay_" not in text
    assert "Rs." not in text


def test_a_missing_font_raises_instead_of_printing_rs(monkeypatch, tmp_path):
    monkeypatch.setattr(invoice_pdf, "FONT_DIR", tmp_path)
    with pytest.raises(invoice_pdf.InvoiceFontMissing):
        invoice_pdf.render_invoice_pdf(snapshot())
    with pytest.raises(invoice_pdf.InvoiceFontMissing):
        invoice_pdf.register_fonts()


def test_registering_the_fonts_twice_is_harmless():
    invoice_pdf.register_fonts()
    invoice_pdf.register_fonts()
