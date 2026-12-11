"""One payment-state rule for every response, filter and export (PAY-03, PAY-02, D-03, D-06).

The gateway is ``FakeRazorpay``: no test reaches Razorpay. Reference order: 24 Premium Tea at
100.00 + 24 Basmati Rice at 95.00, both 5% GST, total 4914.00.
"""

from __future__ import annotations

import hashlib
import hmac
import json
from datetime import datetime, timedelta
from decimal import Decimal

import pytest
from sqlalchemy import func, select

from app.models import AuditLog, BusinessSettings, Invoice, Payment
from app.services import payments
from tests.conftest import TEST_WEBHOOK_SECRET

pytestmark = pytest.mark.db

TOTAL_PAISE = 491400
RETURN_URL = "wholesale://payment-result"


# ---- helpers ------------------------------------------------------------------------------------


def sign(body: bytes) -> str:
    return hmac.new(TEST_WEBHOOK_SECRET.encode(), body, hashlib.sha256).hexdigest()


def post_event(client, event: dict):
    body = json.dumps(event).encode()
    return client.post(
        "/webhooks/razorpay", content=body, headers={"X-Razorpay-Signature": sign(body)}
    )


def failed_event(razorpay_order_id: str, payment_id: str = "pay_FAIL0001", description="Failed"):
    entity = {
        "id": payment_id,
        "order_id": razorpay_order_id,
        "amount": TOTAL_PAISE,
        "currency": "INR",
        "status": "failed",
        "error_description": description,
    }
    return {"event": "payment.failed", "payload": {"payment": {"entity": entity}}}


def captured_event(razorpay_order_id: str, payment_id: str = "pay_TEST0001") -> dict:
    entity = {
        "id": payment_id,
        "order_id": razorpay_order_id,
        "amount": TOTAL_PAISE,
        "currency": "INR",
        "status": "captured",
    }
    return {"event": "payment.captured", "payload": {"payment": {"entity": entity}}}


def audit_count(db_session, action: str) -> int:
    return db_session.scalar(
        select(func.count()).select_from(AuditLog).where(AuditLog.action == action)
    )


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
def admin(make_profile):
    return make_profile(role="admin", username="owner")


@pytest.fixture
def admin_headers(admin, member_headers):
    return member_headers(admin)


@pytest.fixture
def reference_order(make_member, make_product, make_order, seller):
    member = make_member()
    tea = make_product(name="Premium Tea", unit="250 g", price=Decimal("100.00"), hsn_code="0902")
    rice = make_product(name="Basmati Rice", unit="5 kg", price=Decimal("95.00"), hsn_code="1006")
    return member, make_order(member, [(tea, 24), (rice, 24)])


@pytest.fixture
def started(db_client, db_session, member_headers, reference_order):
    """The reference order with its payment session open: ``(member, order, razorpay_order_id)``."""
    member, order = reference_order
    response = db_client.post(
        f"/orders/{order.id}/payment-session",
        json={"return_url": RETURN_URL},
        headers=member_headers(member),
    )
    assert response.status_code == 201
    razorpay_order_id = db_session.scalar(
        select(Payment.razorpay_order_id).where(Payment.order_id == order.id)
    )
    return member, order, razorpay_order_id


def payment_row(db_session, order) -> Payment:
    return db_session.scalars(select(Payment).where(Payment.order_id == order.id)).one()


# ---- the tracer ---------------------------------------------------------------------------------


def test_a_failed_payment_shows_as_failed_to_the_member_and_the_admin(
    db_client, db_session, started, member_headers, admin_headers
):
    member, order, razorpay_order_id = started

    response = post_event(
        db_client, failed_event(razorpay_order_id, description="Your bank declined this payment")
    )
    assert response.status_code == 200

    seen = db_client.get(f"/orders/{order.id}", headers=member_headers(member))
    assert seen.status_code == 200
    body = seen.json()
    assert body["payment_state"] == "failed"
    assert body["payment_status"] == "failed"
    assert body["can_pay"] is True  # a failed attempt leaves the order payable until its deadline
    expected_due = order.placed_at + timedelta(minutes=payments.DEFAULT_TIMEOUT_MINUTES)
    assert datetime.fromisoformat(body["payment_due_at"]) == expected_due
    assert body["needs_review"] is False
    assert "payment" not in body  # members never see the payment block (T-04-31)
    assert "needs_review_reason" not in body

    detail = db_client.get(f"/admin/orders/{order.id}", headers=admin_headers).json()
    assert detail["payment_state"] == "failed"
    assert detail["payment"]["status"] == "failed"
    assert detail["payment"]["failure_reason"] == "Your bank declined this payment"
    assert detail["payment"]["attempts"] == 1
    assert detail["payment"]["razorpay_payment_id"] == "pay_FAIL0001"
    assert detail["needs_review_reason"] is None

    assert audit_count(db_session, "payment.failed") == 1
    row = payment_row(db_session, order)
    assert (row.status, row.attempts) == ("failed", 1)
    assert db_session.scalar(select(func.count()).select_from(Invoice)) == 0
