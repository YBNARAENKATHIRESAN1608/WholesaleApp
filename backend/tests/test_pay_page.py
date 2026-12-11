"""The member's checkout page and its confirm call (PAY-01, PAY-02, D-01, D-03).

Nothing here reaches Razorpay: the gateway is ``FakeRazorpay``, the page is checked as text, and the
checkout signature is computed here with the test key secret.
"""

from __future__ import annotations

import hashlib
import hmac
import json
import re
from datetime import timedelta

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select

from app.core.db import get_db
from app.core.logging import redact
from app.models import AuditLog, Invoice, Order, Payment, PaymentSession
from app.services.catalogue import now_utc
from tests import test_payments as shared
from tests.conftest import TEST_RAZORPAY_KEY_ID, TEST_RAZORPAY_KEY_SECRET, TEST_WEBHOOK_SECRET
from tests.test_payments import (
    TOTAL_PAISE,
    captured_event,
    first_invoice_no,
    open_session,
    post_event,
    razorpay_order_id_of,
)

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


# ---- helpers for the states ---------------------------------------------------------------------


@pytest.fixture
def started(db_client, db_session, member_headers, reference_order):
    """The reference order with its payment page open: ``(order, razorpay_order_id, path)``."""
    member, order = reference_order
    opened = open_session(db_client, member_headers(member), order)
    assert opened.status_code == 201
    return order, razorpay_order_id_of(db_session, order), opened.json()["path"]


def session_of(db_session) -> PaymentSession:
    return db_session.scalars(select(PaymentSession)).one()


def audit_count(db_session, action: str) -> int:
    return db_session.scalar(
        select(func.count()).select_from(AuditLog).where(AuditLog.action == action)
    )


def assert_headers(response) -> None:
    headers = response.headers
    assert headers["cache-control"] == "no-store"
    assert headers["referrer-policy"] == "no-referrer"
    assert headers["x-frame-options"] == "DENY"
    assert headers["x-content-type-options"] == "nosniff"
    policy = headers["content-security-policy"]
    nonce = re.search(r"script-src 'nonce-([^']+)' https://checkout.razorpay.com;", policy)
    assert nonce, policy
    assert "frame-ancestors 'none'" in policy
    assert "frame-src https://api.razorpay.com https://checkout.razorpay.com;" in policy
    assert "connect-src 'self' https://api.razorpay.com https://checkout.razorpay.com;" in policy
    assert "default-src 'none'" in policy


EXPIRED_COPY = ("This payment link has expired", "Go back to the app and tap Pay again.")
NOT_PAYABLE_COPY = (
    "This order cannot be paid",
    "It may have been cancelled or already paid. Check My orders in the app.",
)
NOT_SET_UP_COPY = ("Online payment is not set up yet", "Please call the shop to pay.")


# ---- page states --------------------------------------------------------------------------------


def test_an_unknown_token_is_410_with_the_expired_page(db_client):
    page = db_client.get("/pay/" + "A" * 43)
    assert page.status_code == 410
    for text in (*EXPIRED_COPY, "Return to the app"):
        assert text in page.text
    assert_headers(page)


def test_a_malformed_token_is_a_validation_error_not_a_page(db_client):
    assert db_client.get("/pay/short").status_code == 422


def test_a_token_past_its_expiry_is_410(db_client, db_session, started):
    _, _, path = started
    session_of(db_session).expires_at = now_utc() - timedelta(seconds=1)
    db_session.flush()

    page = db_client.get(path)
    assert page.status_code == 410
    for text in EXPIRED_COPY:
        assert text in page.text
    assert_headers(page)


def test_a_used_token_is_410_and_keeps_the_apps_link(db_client, db_session, started):
    order, razorpay_order_id, path = started
    confirmed = db_client.post(f"{path}/confirm", json=confirm_body(razorpay_order_id))
    assert confirmed.status_code == 200

    page = db_client.get(path)
    assert page.status_code == 410
    for text in EXPIRED_COPY:
        assert text in page.text
    assert f'href="wholesale://payment-result?order={order.id}&amp;result=dismissed"' in page.text


@pytest.mark.parametrize("change", ["cancelled", "paid", "past_deadline"])
def test_an_order_that_cannot_be_paid_any_more_is_409(db_client, db_session, started, change):
    order, _, path = started
    if change == "cancelled":
        order.status = "cancelled"
        order.cancelled_at = now_utc()
    elif change == "paid":
        order.payment_status = "paid"
    else:
        order.placed_at = now_utc() - timedelta(days=2)
    db_session.flush()

    page = db_client.get(path)
    assert page.status_code == 409
    for text in NOT_PAYABLE_COPY:
        assert text in page.text
    assert_headers(page)


def test_without_a_gateway_or_key_secret_the_page_says_payment_is_not_set_up(
    db_client, db_app, started, make_settings
):
    _, _, path = started
    gateway = db_app.state.razorpay
    db_app.state.razorpay = None
    page = db_client.get(path)
    assert page.status_code == 503
    for text in (*NOT_SET_UP_COPY, "Return to the app"):
        assert text in page.text
    assert_headers(page)

    db_app.state.razorpay = gateway
    db_app.state.settings = make_settings(DATABASE_URL=None)  # no key id or secret
    page = db_client.get(path)
    assert page.status_code == 503
    assert NOT_SET_UP_COPY[0] in page.text


def test_every_client_state_and_its_copy_is_on_the_page(db_client, started):
    _, _, path = started
    html = db_client.get(path).text
    for text in (
        "Opening secure payment…",
        "Finish the payment in the window. If it closed, tap the button.",
        "Payment not completed",
        "No money was taken. Your order is still waiting.",
        "Pay ₹4,914.00 now",
        "The payment did not go through",
        "If money left your account, your bank will return it, usually in 5 to 7 working days.",
        "Try payment again",
        "Confirming your payment…",
        "Payment received",
        "Taking you back to the app…",
        "We could not confirm your payment yet",
        "Do not pay again. Go back to the app. If the money was taken, your order will update "
        "on its own.",
        "We could not load the payment window",
        "Check your internet connection.",
        "Reload payment page",
        "Payment needs JavaScript. Turn it on in your browser, or call the shop.",
        "Pay with UPI, cards or net banking.",
        'lang="en-IN"',
        "aria-live=\"polite\"",
    ):
        assert text in html, text
    # Razorpay's own error text is never printed: the failed state is fixed copy.
    assert "error.description" not in html
    assert ".description" not in html.replace('"description"', "")


def test_the_page_holds_no_secret_and_no_login(db_client, db_session, started):
    _, _, path = started
    html = db_client.get(path).text
    token_hash = session_of(db_session).token_hash
    for secret in (TEST_RAZORPAY_KEY_SECRET, TEST_WEBHOOK_SECRET, token_hash, "Bearer", "eyJ"):
        assert secret not in html
    # The raw token appears only inside the confirm path.
    token = path.removeprefix("/pay/")
    assert html.count(token) == html.count(f"/pay/{token}/confirm")


def test_a_business_name_with_markup_is_escaped_everywhere(db_client, db_session, started, seller):
    _, _, path = started
    seller.legal_name = "<script>alert(1)</script> & Co"
    db_session.flush()

    html = db_client.get(path).text
    assert "<script>alert(1)</script>" not in html
    assert "&lt;script&gt;alert(1)&lt;/script&gt; &amp; Co" in html
    block = re.search(r'<script type="application/json" id="pay-data">(.*?)</script>', html, re.S)
    assert block
    assert "<" not in block.group(1) and ">" not in block.group(1) and "&" not in block.group(1)
    assert json.loads(block.group(1))["name"] == "<script>alert(1)</script> & Co"


def test_the_business_name_falls_back_to_wholesale(db_client, db_session, started, seller):
    _, _, path = started
    seller.legal_name = "   "
    db_session.flush()
    assert '<p class="biz">Wholesale</p>' in db_client.get(path).text


def test_the_data_block_carries_only_public_values(db_client, db_session, started):
    order, razorpay_order_id, path = started
    html = db_client.get(path).text
    block = re.search(r'<script type="application/json" id="pay-data">(.*?)</script>', html, re.S)
    data = json.loads(block.group(1))
    assert data == {
        "key": "rzp_test_fake",
        "amount": 491400,
        "currency": "INR",
        "name": "Test Wholesale Pvt Ltd",
        "order_no": order.order_no,
        "order_id": str(order.id),
        "razorpay_order_id": razorpay_order_id,
        "timeout": data["timeout"],
        "confirm_path": f"{path}/confirm",
        "return_url": "wholesale://payment-result",
    }
    assert 60 <= data["timeout"] <= 600


def test_every_response_has_the_five_headers_and_each_page_a_new_nonce(db_client, started):
    _, _, path = started
    first, second = db_client.get(path), db_client.get(path)
    for page in (first, second):
        assert page.status_code == 200
        assert_headers(page)
    assert script_nonce(first.text) != script_nonce(second.text)
    assert first.headers["content-security-policy"] != second.headers["content-security-policy"]


# ---- confirm refusals ---------------------------------------------------------------------------


def unchanged(db_session, order) -> None:
    db_session.refresh(order)
    assert order.payment_status == "pending"
    assert db_session.scalar(select(func.count()).select_from(Invoice)) == 0
    assert session_of(db_session).used_at is None
    assert audit_count(db_session, "payment.paid") == 0


def test_a_wrong_signature_is_400_and_changes_nothing(db_client, db_session, started):
    order, razorpay_order_id, path = started
    for bad in ("0" * 64, checkout_signature(razorpay_order_id, secret="not-the-key-secret")):
        response = db_client.post(
            f"{path}/confirm", json=confirm_body(razorpay_order_id, signature=bad)
        )
        assert response.status_code == 400
        assert response.json()["code"] == "invalid_signature"
    unchanged(db_session, order)


def test_a_signature_for_another_payment_is_400(db_client, db_session, started):
    order, razorpay_order_id, path = started
    signed_for_other_payment = checkout_signature(razorpay_order_id, "pay_OTHER00001")
    response = db_client.post(
        f"{path}/confirm", json=confirm_body(razorpay_order_id, signature=signed_for_other_payment)
    )
    assert response.status_code == 400
    assert response.json()["code"] == "invalid_signature"
    unchanged(db_session, order)


def test_a_valid_signature_for_another_razorpay_order_is_400(db_client, db_session, started):
    order, _, path = started
    body = confirm_body("order_OTHER0001", "pay_X000001")
    response = db_client.post(f"{path}/confirm", json=body)
    assert response.status_code == 400
    assert response.json()["code"] == "invalid_signature"
    unchanged(db_session, order)


def test_a_body_with_an_extra_field_or_bad_shape_is_422(db_client, started):
    _, razorpay_order_id, path = started
    good = confirm_body(razorpay_order_id)
    for body in (
        {**good, "amount": 1},
        {**good, "razorpay_signature": "xyz"},
        {"razorpay_order_id": "order_X000001"},
    ):
        assert db_client.post(f"{path}/confirm", json=body).status_code == 422


def test_a_confirm_body_over_4096_bytes_is_413(db_client, started):
    _, razorpay_order_id, path = started
    body = json.dumps({**confirm_body(razorpay_order_id), "padding": "x" * 5000}).encode()
    response = db_client.post(
        f"{path}/confirm", content=body, headers={"Content-Type": "application/json"}
    )
    assert response.status_code == 413


def test_an_unknown_token_confirm_is_410_session_expired(db_client, db_session, started):
    order, razorpay_order_id, _ = started
    response = db_client.post(f"/pay/{'B' * 43}/confirm", json=confirm_body(razorpay_order_id))
    assert response.status_code == 410
    assert response.json()["code"] == "session_expired"
    unchanged(db_session, order)


def test_a_confirm_31_minutes_after_expiry_is_410_and_5_minutes_after_still_pays(
    db_client, db_session, started
):
    order, razorpay_order_id, path = started
    session = session_of(db_session)
    session.expires_at = now_utc() - timedelta(minutes=31)
    db_session.flush()
    response = db_client.post(f"{path}/confirm", json=confirm_body(razorpay_order_id))
    assert response.status_code == 410
    assert response.json()["code"] == "session_expired"
    unchanged(db_session, order)

    session.expires_at = now_utc() - timedelta(minutes=5)
    db_session.flush()
    response = db_client.post(f"{path}/confirm", json=confirm_body(razorpay_order_id))
    assert (response.status_code, response.json()) == (200, {"result": "paid"})
    db_session.refresh(order)
    assert order.payment_status == "paid"


def test_a_confirm_after_the_order_was_cancelled_is_late_and_flagged(
    db_client, db_session, started
):
    order, razorpay_order_id, path = started
    order.status = "cancelled"
    order.cancelled_at = now_utc()
    db_session.flush()

    response = db_client.post(f"{path}/confirm", json=confirm_body(razorpay_order_id))
    assert (response.status_code, response.json()) == (200, {"result": "late"})
    db_session.refresh(order)
    assert order.status == "cancelled"
    assert order.payment_status == "pending"
    payment = db_session.scalars(select(Payment).where(Payment.order_id == order.id)).one()
    assert payment.status == "paid"
    assert audit_count(db_session, "payment.late") == 1
    assert audit_count(db_session, "payment.paid") == 0
    assert session_of(db_session).used_at is not None
    assert db_session.scalar(select(func.count()).select_from(Invoice)) == 0


def test_a_second_confirm_is_already_paid_and_a_later_webhook_changes_nothing(
    db_client, db_session, started
):
    order, razorpay_order_id, path = started
    body = confirm_body(razorpay_order_id)
    assert db_client.post(f"{path}/confirm", json=body).json() == {"result": "paid"}

    again = db_client.post(f"{path}/confirm", json=body)
    assert (again.status_code, again.json()) == (200, {"result": "already_paid"})

    assert post_event(db_client, captured_event(razorpay_order_id, PAYMENT_ID)).status_code == 200
    assert db_session.scalar(select(func.count()).select_from(Invoice)) == 1
    assert audit_count(db_session, "payment.paid") == 1
    db_session.refresh(order)
    assert order.payment_status == "paid"


def test_a_confirm_after_the_webhook_paid_the_order_is_already_paid(
    db_client, db_session, started
):
    order, razorpay_order_id, path = started
    assert post_event(db_client, captured_event(razorpay_order_id, PAYMENT_ID)).status_code == 200

    response = db_client.post(f"{path}/confirm", json=confirm_body(razorpay_order_id))
    assert (response.status_code, response.json()) == (200, {"result": "already_paid"})
    assert session_of(db_session).used_at is not None
    assert db_session.scalar(select(func.count()).select_from(Invoice)) == 1
    assert audit_count(db_session, "payment.paid") == 1


# ---- rate limit and log redaction ---------------------------------------------------------------


def test_the_third_page_request_in_a_minute_is_429_and_confirm_shares_the_limit(
    make_app, db_session
):
    app = make_app(
        DATABASE_URL=None,
        RAZORPAY_KEY_ID=TEST_RAZORPAY_KEY_ID,
        RAZORPAY_KEY_SECRET=TEST_RAZORPAY_KEY_SECRET,
        RATE_LIMIT_PAYMENT_PAGE="2/minute",
    )
    app.dependency_overrides[get_db] = lambda: db_session
    client = TestClient(app)
    path = "/pay/" + "C" * 43
    assert client.get(path).status_code == 410
    assert client.get(path).status_code == 410
    limited = client.get(path)
    assert limited.status_code == 429
    assert limited.json()["code"] == "rate_limited"
    assert client.post(f"{path}/confirm", json={}).status_code == 429


def test_a_failing_limiter_fails_closed_with_503(db_client, db_app):
    class Broken:
        def hit(self, key):
            raise RuntimeError("storage down")

    db_app.state.payment_page_limiter = Broken()
    response = db_client.get("/pay/" + "D" * 43)
    assert response.status_code == 503
    assert response.json()["code"] == "rate_limit_unavailable"


def test_a_session_token_never_reaches_a_log_line():
    token = "AbCdEf0123456789xyz_-AAA"
    for line in (
        f"GET /pay/{token} HTTP/1.1",
        f"POST /pay/{token}/confirm HTTP/1.1",
        f'"GET /pay/{token}?x=1 HTTP/1.1" 200',
    ):
        cleaned = redact(line)
        assert token not in cleaned
        assert "/pay/[REDACTED]" in cleaned
    assert redact("GET /payments/health") == "GET /payments/health"
