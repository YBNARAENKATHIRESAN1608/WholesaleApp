"""The invoice PDF routes: download, ownership, caching and the missing-details path.

Reference order: 24 Premium Tea at 100.00 + 24 Basmati Rice at 95.00, both 5% GST: taxable 4680.00,
GST 234.00 (CGST 117.00 + SGST 117.00), total 4914.00. The gateway is ``FakeRazorpay``; the PDF is
read back with pypdf. Invoice files go to a temporary INVOICE_ROOT.
"""

from __future__ import annotations

import hashlib
import hmac
import io
import json
import re
from decimal import Decimal

import pytest
from pypdf import PdfReader
from sqlalchemy import func, select

from app.models import AuditLog, BusinessSettings, Invoice, Payment
from app.services import numbering
from app.services.catalogue import now_utc
from app.services.invoices import format_invoice_no
from tests.conftest import TEST_WEBHOOK_SECRET

pytestmark = pytest.mark.db

RETURN_URL = "wholesale://payment-result"
TOTAL = Decimal("4914.00")
ADMIN_MESSAGE = "Add your business details in Settings to print invoices."
MEMBER_MESSAGE = "The invoice is not ready yet. Please call the shop."


# ---- helpers ------------------------------------------------------------------------------------


def invoice_no_of(seq: int = 1) -> str:
    start_year, _ = numbering.financial_year(now_utc())
    return format_invoice_no("INV", start_year, seq)


def order_no_of(order) -> str:
    return order.order_no


def pdf_text(data: bytes) -> str:
    return "\n".join(page.extract_text() for page in PdfReader(io.BytesIO(data)).pages)


def squashed(text: str) -> str:
    return re.sub(r"\s+", "", text)


def post_captured(client, razorpay_order_id: str, amount_paise: int) -> None:
    entity = {
        "id": "pay_TEST0001",
        "order_id": razorpay_order_id,
        "amount": amount_paise,
        "currency": "INR",
        "status": "captured",
    }
    body = json.dumps(
        {"event": "payment.captured", "payload": {"payment": {"entity": entity}}}
    ).encode()
    signature = hmac.new(TEST_WEBHOOK_SECRET.encode(), body, hashlib.sha256).hexdigest()
    response = client.post(
        "/webhooks/razorpay", content=body, headers={"X-Razorpay-Signature": signature}
    )
    assert response.status_code == 200


def pay(client, db_session, headers, member, order) -> None:
    """Open a payment session and deliver the signed captured webhook: the order is paid."""
    started = client.post(
        f"/orders/{order.id}/payment-session",
        json={"return_url": RETURN_URL},
        headers=headers(member),
    )
    assert started.status_code == 201
    razorpay_order_id = db_session.scalar(
        select(Payment.razorpay_order_id).where(Payment.order_id == order.id)
    )
    post_captured(client, razorpay_order_id, int(order.total * 100))


def audit_count(db_session, action: str) -> int:
    return db_session.scalar(
        select(func.count()).select_from(AuditLog).where(AuditLog.action == action)
    )


def complete_settings(row: BusinessSettings, state_code: str = "33", state: str = "Tamil Nadu"):
    row.legal_name = "Test Wholesale Pvt Ltd"
    row.gstin = "33AAAAA0000A1Z5"
    row.address = "9 Market Road, Chennai"
    row.state = state
    row.state_code = state_code


# ---- fixtures -----------------------------------------------------------------------------------


@pytest.fixture(autouse=True)
def invoice_root(db_app, tmp_path):
    root = (tmp_path / "invoices").resolve()
    db_app.state.settings.INVOICE_ROOT = root
    return root


@pytest.fixture
def settings_row(db_session):
    row = BusinessSettings()
    complete_settings(row)
    db_session.add(row)
    db_session.flush()
    return row


@pytest.fixture
def admin(make_profile):
    return make_profile(role="admin", username="owner")


@pytest.fixture
def tea(make_product):
    return make_product(name="Premium Tea", unit="250 g", price=Decimal("100.00"), hsn_code="0902")


@pytest.fixture
def rice(make_product):
    return make_product(name="Basmati Rice", unit="5 kg", price=Decimal("95.00"), hsn_code="1006")


@pytest.fixture
def reference_order(make_member, make_order, tea, rice):
    member = make_member()
    order = make_order(member, [(tea, 24), (rice, 24)])
    assert order.total == TOTAL
    return member, order


# ---- the tracer ---------------------------------------------------------------------------------


def test_the_member_downloads_the_reference_orders_gst_invoice(
    db_client, db_session, member_headers, settings_row, reference_order
):
    member, order = reference_order
    pay(db_client, db_session, member_headers, member, order)

    response = db_client.get(f"/orders/{order.id}/invoice", headers=member_headers(member))

    assert response.status_code == 200
    assert response.headers["content-type"] == "application/pdf"
    assert response.headers["cache-control"] == "no-store"
    assert response.headers["x-content-type-options"] == "nosniff"
    assert response.content.startswith(b"%PDF")

    text = pdf_text(response.content)
    flat = squashed(text)
    for expected in (
        "TAX INVOICE",
        invoice_no_of(),
        order_no_of(order),
        "0902",
        "1006",
        "₹4,680.00",
        "CGST",
        "SGST",
        "₹117.00",
        "₹4,914.00",
        "Rupees Four Thousand Nine Hundred Fourteen Only",
        "Test Wholesale Pvt Ltd",
        "GSTIN: 33AAAAA0000A1Z5",
        "Test Traders",
        "Place of supply: Tamil Nadu (33)",
        "Paid online (Razorpay)",
        "This is a computer-generated invoice and needs no signature.",
        "Page 1 of 1",
    ):
        assert squashed(expected) in flat, expected
    assert "IGST" not in text
    assert "Rs." not in text
    assert "pay_TEST0001" not in text  # no Razorpay id on the invoice

    invoice = db_session.scalars(select(Invoice)).one()
    assert response.headers["content-disposition"] == (
        f'attachment; filename="{invoice.invoice_no.replace("/", "-")}.pdf"'
    )
