"""Online payment end to end: payment session, signed webhook, order paid, invoice numbered.

The gateway is ``FakeRazorpay`` (injected through ``make_app``): no test reaches Razorpay.
Reference order: 24 Premium Tea at 100.00 + 24 Basmati Rice at 95.00, both 5% GST:
subtotal 4680.00, GST 234.00 (120.00 + 114.00), total 4914.00.
"""

from __future__ import annotations

import hashlib
import hmac
import json
import re
from decimal import Decimal

import pytest
from sqlalchemy import func, select

from app.models import AuditLog, BusinessSettings, Invoice, Order, Payment, PaymentSession
from app.services import numbering
from app.services.catalogue import now_utc
from app.services.invoices import format_invoice_no
from tests.conftest import TEST_WEBHOOK_SECRET

pytestmark = pytest.mark.db

TOTAL = Decimal("4914.00")
TOTAL_PAISE = 491400
RETURN_URL = "wholesale://payment-result"


# ---- helpers ------------------------------------------------------------------------------------


def first_invoice_no() -> str:
    """The label of invoice number 1 in today's financial year (``INV/26-27/0001`` in 2026-27)."""
    start_year, _ = numbering.financial_year(now_utc())
    return format_invoice_no("INV", start_year, 1)


@pytest.fixture
def seller(db_session):
    row = BusinessSettings(
        legal_name="Test Wholesale Pvt Ltd",
        gstin="33AAAAA0000A1Z5",
        address="9 Market Road, Chennai",
        state="Tamil Nadu",
        state_code="33",
    )
    db_session.add(row)
    db_session.flush()
    return row


@pytest.fixture
def reference_order(db_session, make_member, make_product, make_order, seller):
    member = make_member()
    tea = make_product(name="Premium Tea", unit="250 g", price=Decimal("100.00"), hsn_code="0902")
    rice = make_product(name="Basmati Rice", unit="5 kg", price=Decimal("95.00"), hsn_code="1006")
    order = make_order(member, [(tea, 24), (rice, 24)])
    assert order.total == TOTAL
    return member, order


def captured_event(razorpay_order_id: str, payment_id: str = "pay_TEST0001", **overrides) -> dict:
    entity = {
        "id": payment_id,
        "order_id": razorpay_order_id,
        "amount": TOTAL_PAISE,
        "currency": "INR",
        "status": "captured",
    }
    entity.update(overrides)
    return {"event": "payment.captured", "payload": {"payment": {"entity": entity}}}


def order_paid_event(razorpay_order_id: str, payment_id: str = "pay_TEST0001") -> dict:
    return {
        "event": "order.paid",
        "payload": {
            "payment": {"entity": {"id": payment_id, "order_id": razorpay_order_id}},
            "order": {
                "entity": {"id": razorpay_order_id, "amount_paid": TOTAL_PAISE, "currency": "INR"}
            },
        },
    }


def sign(body: bytes, secret: str = TEST_WEBHOOK_SECRET) -> str:
    return hmac.new(secret.encode(), body, hashlib.sha256).hexdigest()


def post_event(client, event, *, raw: bytes | None = None):
    body = raw if raw is not None else json.dumps(event).encode()
    return client.post(
        "/webhooks/razorpay", content=body, headers={"X-Razorpay-Signature": sign(body)}
    )


def open_session(client, headers, order, return_url: str = RETURN_URL):
    return client.post(
        f"/orders/{order.id}/payment-session", json={"return_url": return_url}, headers=headers
    )


def razorpay_order_id_of(db_session, order) -> str:
    return db_session.scalar(select(Payment.razorpay_order_id).where(Payment.order_id == order.id))


def audit_actions(db_session, action: str) -> int:
    return db_session.scalar(
        select(func.count()).select_from(AuditLog).where(AuditLog.action == action)
    )


# ---- the tracer ---------------------------------------------------------------------------------


def test_a_member_pays_the_reference_order_and_gets_the_first_invoice(
    db_client, db_app, db_session, member_headers, reference_order
):
    member, order = reference_order

    response = open_session(db_client, member_headers(member), order)
    assert response.status_code == 201
    assert response.headers["Cache-Control"] == "no-store"
    body = response.json()
    assert re.fullmatch(r"/pay/[A-Za-z0-9_-]{43}", body["path"])
    assert body["expires_at"]

    gateway = db_app.state.razorpay
    assert gateway.orders_created == [
        {
            "amount_paise": TOTAL_PAISE,
            "currency": "INR",
            "receipt": order.order_no,
            "notes": {"order_id": str(order.id)},
        }
    ]
    razorpay_order_id = razorpay_order_id_of(db_session, order)
    assert razorpay_order_id == "order_FAKE0001"

    # Only the hash of the token is stored.
    token = body["path"].removeprefix("/pay/")
    stored = db_session.scalars(select(PaymentSession)).one()
    assert stored.token_hash == hashlib.sha256(token.encode()).hexdigest()
    assert token not in (stored.token_hash, stored.return_url, stored.razorpay_order_id)

    # Not paid before the webhook.
    db_session.refresh(order)
    assert order.payment_status == "pending"
    assert db_session.scalar(select(func.count()).select_from(Invoice)) == 0

    assert post_event(db_client, captured_event(razorpay_order_id)).status_code == 200

    db_session.refresh(order)
    assert order.payment_status == "paid"
    assert order.status == "placed"

    payment = db_session.scalars(select(Payment).where(Payment.order_id == order.id)).one()
    assert payment.status == "paid"
    assert payment.razorpay_payment_id == "pay_TEST0001"
    assert payment.paid_at is not None

    invoice = db_session.scalars(select(Invoice)).one()
    assert invoice.invoice_no == first_invoice_no()
    assert invoice.seq == 1
    assert invoice.tax_type == "cgst_sgst"
    assert (invoice.cgst, invoice.sgst, invoice.igst) == (
        Decimal("117.00"),
        Decimal("117.00"),
        Decimal("0.00"),
    )
    assert (invoice.taxable_value, invoice.total) == (Decimal("4680.00"), TOTAL)
    snapshot = invoice.snapshot
    assert snapshot["invoice_no"] == invoice.invoice_no
    assert snapshot["order_no"] == order.order_no
    assert len(snapshot["lines"]) == 2
    assert snapshot["totals"] == {
        "taxable": "4680.00",
        "cgst": "117.00",
        "sgst": "117.00",
        "igst": "0.00",
        "total": "4914.00",
    }
    assert snapshot["seller"]["legal_name"] == "Test Wholesale Pvt Ltd"
    assert snapshot["seller_complete"] is True
    assert snapshot["payment"] == {"method": "online", "label": "Paid online (Razorpay)"}

    assert audit_actions(db_session, "payment.paid") == 1
    assert audit_actions(db_session, "invoice.issue") == 1
    assert db_session.scalar(select(func.count()).select_from(Order)) == 1
