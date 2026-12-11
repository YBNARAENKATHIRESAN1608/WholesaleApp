"""The member's checkout page and its confirm call (PAY-01, PAY-02, D-01, D-03).

Nothing here reaches Razorpay: the gateway is ``FakeRazorpay``, the page is checked as text, and the
checkout signature is computed here with the test key secret.
"""

from __future__ import annotations

import hashlib
import hmac
import re

import pytest
from sqlalchemy import func, select

from app.models import Invoice, Order, Payment, PaymentSession
from tests import test_payments as shared
from tests.conftest import TEST_RAZORPAY_KEY_SECRET
from tests.test_payments import TOTAL_PAISE, first_invoice_no, open_session, razorpay_order_id_of

pytestmark = pytest.mark.db

# The reference order and its seller are the payment tests' fixtures.
seller = shared.seller
reference_order = shared.reference_order

PAYMENT_ID = "pay_TEST000001"


def checkout_signature(
    razorpay_order_id: str, payment_id: str = PAYMENT_ID, secret: str = TEST_RAZORPAY_KEY_SECRET
) -> str:
    return hmac.new(
        secret.encode(), f"{razorpay_order_id}|{payment_id}".encode(), hashlib.sha256
    ).hexdigest()


def confirm_body(
    razorpay_order_id: str, payment_id: str = PAYMENT_ID, signature: str | None = None
) -> dict:
    return {
        "razorpay_payment_id": payment_id,
        "razorpay_order_id": razorpay_order_id,
        "razorpay_signature": signature or checkout_signature(razorpay_order_id, payment_id),
    }


def script_nonce(page: str) -> str:
    match = re.search(r'<script nonce="([^"]+)">', page)
    assert match, "the page has no inline script with a nonce"
    return match.group(1)


# ---- the tracer ---------------------------------------------------------------------------------


def test_the_page_loads_razorpay_and_a_signed_confirm_pays_the_reference_order(
    db_client, db_session, member_headers, reference_order
):
    member, order = reference_order
    opened = open_session(db_client, member_headers(member), order)
    assert opened.status_code == 201
    path = opened.json()["path"]
    token = path.removeprefix("/pay/")

    # No Authorization header: the session token in the address is the only identity.
    page = db_client.get(path)
    assert page.status_code == 200
    assert page.headers["content-type"].startswith("text/html")
    html = page.text
    assert "<title>Pay for order " + order.order_no + "</title>" in html
    assert "Test Wholesale Pvt Ltd" in html
    for expected in (
        "rzp_test_fake",
        str(TOTAL_PAISE),
        "order_FAKE0001",
        "₹4,914.00",
        "Pay ₹4,914.00 now",
        "Return to the app",
        "Payments are handled by Razorpay. The shop never sees your card details.",
        "https://checkout.razorpay.com/v1/checkout.js",
        f"/pay/{token}/confirm",
    ):
        assert expected in html

    # The nonce in the policy is the nonce on the page's own script.
    policy = page.headers["content-security-policy"]
    nonce = script_nonce(html)
    assert f"script-src 'nonce-{nonce}' https://checkout.razorpay.com" in policy

    # Not paid yet.
    db_session.refresh(order)
    assert order.payment_status == "pending"

    razorpay_order_id = razorpay_order_id_of(db_session, order)
    assert razorpay_order_id == "order_FAKE0001"
    confirmed = db_client.post(f"{path}/confirm", json=confirm_body(razorpay_order_id))
    assert confirmed.status_code == 200
    assert confirmed.json() == {"result": "paid"}
    assert confirmed.headers["cache-control"] == "no-store"

    db_session.refresh(order)
    assert order.payment_status == "paid"
    assert db_session.scalar(select(func.count()).select_from(Order)) == 1
    invoice = db_session.scalars(select(Invoice)).one()
    assert invoice.invoice_no == first_invoice_no()
    payment = db_session.scalars(select(Payment).where(Payment.order_id == order.id)).one()
    assert (payment.status, payment.razorpay_payment_id) == ("paid", PAYMENT_ID)
    session = db_session.scalars(select(PaymentSession)).one()
    assert session.used_at is not None
