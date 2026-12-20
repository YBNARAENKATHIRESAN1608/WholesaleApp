"""Online payment end to end: payment session, signed webhook, order paid, invoice numbered.

The gateway is ``FakeRazorpay`` (injected through ``make_app``): no test reaches Razorpay.
Reference order: 24 Premium Tea at 100.00 + 24 Basmati Rice at 95.00, both 5% GST:
subtotal 4680.00, GST 234.00 (120.00 + 114.00), total 4914.00.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import re
import threading
import uuid
from datetime import UTC, datetime
from decimal import Decimal

import httpx
import pytest
from sqlalchemy import func, select
from sqlalchemy.exc import OperationalError
from sqlalchemy.orm import Session

from app.core.db import make_engine
from app.core.errors import ApiError
from app.models import (
    AuditLog,
    BusinessSettings,
    Category,
    Invoice,
    Order,
    OrderItem,
    Payment,
    PaymentSession,
    Product,
)
from app.models import Profile as ProfileModel
from app.services import numbering, payments
from app.services.catalogue import now_utc
from app.services.invoices import format_invoice_no
from app.services.razorpay import HttpRazorpay, RazorpayError
from tests import dbutil
from tests.conftest import TEST_RAZORPAY_KEY_ID, TEST_RAZORPAY_KEY_SECRET, TEST_WEBHOOK_SECRET
from tests.fakes import FakeRazorpay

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


# ---- more helpers -------------------------------------------------------------------------------


@pytest.fixture
def started(db_client, db_session, member_headers, reference_order):
    """The reference order with its payment session open: ``(member, order, razorpay_order_id)``."""
    member, order = reference_order
    assert open_session(db_client, member_headers(member), order).status_code == 201
    return member, order, razorpay_order_id_of(db_session, order)


def count(db_session, model) -> int:
    return db_session.scalar(select(func.count()).select_from(model))


def payment_of(db_session, order) -> Payment:
    return db_session.scalars(select(Payment).where(Payment.order_id == order.id)).one()


# ---- duplicates ---------------------------------------------------------------------------------


def test_the_same_webhook_twice_pays_once(db_client, db_session, started):
    _, order, razorpay_order_id = started
    event = captured_event(razorpay_order_id)

    assert post_event(db_client, event).status_code == 200
    assert post_event(db_client, event).status_code == 200

    db_session.refresh(order)
    assert order.payment_status == "paid"
    assert payment_of(db_session, order).status == "paid"
    assert count(db_session, Invoice) == 1
    assert audit_actions(db_session, "payment.paid") == 1
    assert audit_actions(db_session, "invoice.issue") == 1


def test_an_order_paid_event_after_payment_captured_changes_nothing(
    db_client, db_session, started
):
    _, order, razorpay_order_id = started
    assert post_event(db_client, captured_event(razorpay_order_id)).status_code == 200
    assert post_event(db_client, order_paid_event(razorpay_order_id)).status_code == 200

    assert count(db_session, Invoice) == 1
    assert audit_actions(db_session, "payment.paid") == 1
    assert payment_of(db_session, order).razorpay_payment_id == "pay_TEST0001"


def test_an_order_paid_event_alone_pays_the_order(db_client, db_session, started):
    _, order, razorpay_order_id = started
    assert post_event(db_client, order_paid_event(razorpay_order_id)).status_code == 200
    db_session.refresh(order)
    assert order.payment_status == "paid"
    assert count(db_session, Invoice) == 1


# ---- mismatches and junk ------------------------------------------------------------------------


@pytest.mark.parametrize(
    "overrides", [{"amount": 491300}, {"currency": "USD"}, {"amount": 491400, "currency": "usd"}]
)
def test_a_wrong_amount_or_currency_never_pays(db_client, db_session, started, overrides):
    _, order, razorpay_order_id = started
    response = post_event(db_client, captured_event(razorpay_order_id, **overrides))
    assert response.status_code == 200  # Razorpay must stop retrying

    db_session.refresh(order)
    assert order.payment_status == "pending"
    assert payment_of(db_session, order).status == "created"
    assert count(db_session, Invoice) == 0
    assert audit_actions(db_session, "payment.amount_mismatch") == 1
    assert audit_actions(db_session, "payment.paid") == 0


def test_an_unknown_razorpay_order_is_accepted_and_writes_nothing(db_client, db_session, started):
    assert post_event(db_client, captured_event("order_UNKNOWN")).status_code == 200
    assert count(db_session, Invoice) == 0
    assert audit_actions(db_session, "payment.paid") == 0
    assert audit_actions(db_session, "payment.amount_mismatch") == 0


@pytest.mark.parametrize(
    "raw",
    [
        b"not json at all",
        b"\xff\xfe",
        b"[1, 2, 3]",
        b'{"event": "payment.captured"}',
        b'{"event": "payment.captured", "payload": {"payment": {"entity": {"id": "pay_X"}}}}',
        b'{"event": "payment.captured", "payload": {"payment": {"entity": '
        b'{"id": "pay_X", "order_id": "order_FAKE0001", "amount": "491400", "currency": "INR"}}}}',
        b'{"event": "payment.refunded", "payload": {}}',
        b'{"event": 7}',
    ],
)
def test_malformed_or_unhandled_signed_events_are_accepted_and_write_nothing(
    db_client, db_session, started, raw
):
    _, order, _ = started
    response = post_event(db_client, None, raw=raw)
    assert response.status_code == 200
    assert response.json() == {"status": "accepted"}
    db_session.refresh(order)
    assert order.payment_status == "pending"
    assert payment_of(db_session, order).status == "created"
    assert count(db_session, Invoice) == 0
    assert audit_actions(db_session, "payment.amount_mismatch") == 0


def test_an_unsigned_or_wrongly_signed_webhook_is_401_and_pays_nothing(
    db_client, db_session, started
):
    _, order, razorpay_order_id = started
    body = json.dumps(captured_event(razorpay_order_id)).encode()
    assert db_client.post("/webhooks/razorpay", content=body).status_code == 401
    wrong = db_client.post(
        "/webhooks/razorpay",
        content=body,
        headers={"X-Razorpay-Signature": sign(body, "another-secret")},
    )
    assert wrong.status_code == 401
    db_session.refresh(order)
    assert order.payment_status == "pending"


# ---- a cancelled order (D-09) -------------------------------------------------------------------


def stock_of(db_session, order) -> list[int]:
    return list(
        db_session.scalars(
            select(Product.stock_qty)
            .join(OrderItem, OrderItem.product_id == Product.id)
            .where(OrderItem.order_id == order.id)
            .order_by(Product.id)
        )
    )


def test_a_payment_for_a_cancelled_order_is_recorded_and_flagged(
    db_client, db_session, started
):
    _, order, razorpay_order_id = started
    stock_before = stock_of(db_session, order)
    order.status = "cancelled"
    order.cancelled_at = now_utc()
    db_session.flush()

    assert post_event(db_client, captured_event(razorpay_order_id)).status_code == 200

    db_session.refresh(order)
    assert order.status == "cancelled"
    assert order.payment_status == "pending"  # untouched
    payment = payment_of(db_session, order)
    assert payment.status == "paid"
    assert payment.razorpay_payment_id == "pay_TEST0001"
    assert payment.paid_at is not None
    assert count(db_session, Invoice) == 0
    assert stock_of(db_session, order) == stock_before  # no stock moves
    assert audit_actions(db_session, "payment.late") == 1
    assert audit_actions(db_session, "payment.paid") == 0

    # A repeat delivery adds nothing.
    assert post_event(db_client, captured_event(razorpay_order_id)).status_code == 200
    assert audit_actions(db_session, "payment.late") == 1


# ---- tax split (D-12) ---------------------------------------------------------------------------


def test_an_inter_state_buyer_gets_igst(
    db_client, db_session, member_headers, make_member, make_product, make_order, seller
):
    member = make_member(state="Karnataka", state_code="29")
    tea = make_product(name="Premium Tea", price=Decimal("100.00"))
    rice = make_product(name="Basmati Rice", price=Decimal("95.00"))
    order = make_order(member, [(tea, 24), (rice, 24)])  # buyer_state_code "29" from the member
    assert open_session(db_client, member_headers(member), order).status_code == 201
    razorpay_order_id = razorpay_order_id_of(db_session, order)

    assert post_event(db_client, captured_event(razorpay_order_id)).status_code == 200

    invoice = db_session.scalars(select(Invoice)).one()
    assert invoice.tax_type == "igst"
    assert (invoice.cgst, invoice.sgst, invoice.igst) == (
        Decimal("0.00"),
        Decimal("0.00"),
        Decimal("234.00"),
    )
    assert invoice.snapshot["place_of_supply"]["state_code"] == "29"
    assert invoice.snapshot["tax_type"] == "igst"


def test_split_tax_halves_add_up_to_the_line_gst():
    from app.services.invoices import split_tax

    assert split_tax(Decimal("0.05"), True) == (Decimal("0.03"), Decimal("0.02"), Decimal("0.00"))
    assert split_tax(Decimal("0.05"), False) == (Decimal("0.00"), Decimal("0.00"), Decimal("0.05"))
    for cents in range(0, 400):
        gst = Decimal(cents) / 100
        for intra in (True, False):
            assert sum(split_tax(gst, intra)) == gst, (gst, intra)


def test_every_snapshot_line_splits_to_its_gst(db_client, db_session, started):
    _, _, razorpay_order_id = started
    post_event(db_client, captured_event(razorpay_order_id))
    invoice = db_session.scalars(select(Invoice)).one()
    for line in invoice.snapshot["lines"]:
        gst = Decimal(line["amount"]) - Decimal(line["taxable"])
        assert Decimal(line["cgst"]) + Decimal(line["sgst"]) + Decimal(line["igst"]) == gst
    assert [line["n"] for line in invoice.snapshot["lines"]] == [1, 2]


def test_an_invoice_is_issued_even_when_the_seller_details_are_missing(
    db_client, db_session, started, seller
):
    from app.services.invoices import seller_details_missing

    _, _, razorpay_order_id = started
    seller.gstin = None
    seller.address = ""
    db_session.flush()
    assert seller_details_missing(seller) == ["gstin", "address"]
    assert seller_details_missing(None) == ["legal_name", "gstin", "address", "state_code"]

    assert post_event(db_client, captured_event(razorpay_order_id)).status_code == 200
    invoice = db_session.scalars(select(Invoice)).one()
    assert invoice.snapshot["seller_complete"] is False  # D-13: the number is still reserved


def test_format_invoice_no_and_to_paise():
    from app.services.razorpay import to_paise

    assert format_invoice_no("INV", 2026, 1) == "INV/26-27/0001"
    assert format_invoice_no("GST26", 2099, 12345) == "GST26/99-00/12345"
    assert to_paise(Decimal("4914.00")) == 491400
    assert to_paise(Decimal("0.01")) == 1
    with pytest.raises(ValueError):
        to_paise(Decimal("1.005"))


# ---- the payment-session route ------------------------------------------------------------------


def row_counts(db_session) -> tuple[int, int]:
    return count(db_session, Payment), count(db_session, PaymentSession)


def test_without_gateway_keys_the_session_is_503_and_writes_nothing(
    db_client, db_app, db_session, member_headers, reference_order
):
    member, order = reference_order
    db_app.state.razorpay = None
    response = open_session(db_client, member_headers(member), order)
    assert response.status_code == 503
    assert response.json()["code"] == "payments_not_configured"
    assert row_counts(db_session) == (0, 0)


def test_a_gateway_without_a_key_secret_in_settings_is_503(
    make_settings, db_session, reference_order
):
    from app.core.errors import ApiError
    from app.services import payments
    from tests.fakes import FakeRazorpay

    member, order = reference_order
    settings = make_settings()  # no Razorpay keys
    assert settings.payments_configured is False
    gateway = FakeRazorpay()
    with pytest.raises(ApiError) as caught:
        payments.start_payment_session(
            db_session, gateway, settings, member.id, order.id, RETURN_URL
        )
    assert (caught.value.status_code, caught.value.code) == (503, "payments_not_configured")
    assert gateway.orders_created == []
    assert row_counts(db_session) == (0, 0)


def test_a_gateway_failure_is_502_and_writes_nothing(
    db_client, db_app, db_session, member_headers, reference_order
):
    member, order = reference_order
    db_app.state.razorpay = FakeRazorpay(fail=True)
    response = open_session(db_client, member_headers(member), order)
    assert response.status_code == 502
    assert response.json()["code"] == "payment_gateway_error"
    assert row_counts(db_session) == (0, 0)


def test_another_members_order_is_404(
    db_client, db_session, member_headers, make_member, reference_order
):
    _, order = reference_order
    stranger = make_member()
    response = open_session(db_client, member_headers(stranger), order)
    assert response.status_code == 404
    assert response.json()["code"] == "not_found"
    assert row_counts(db_session) == (0, 0)


def test_an_unknown_order_is_404(db_client, member_headers, make_member):
    member = make_member()
    response = db_client.post(
        f"/orders/{uuid.uuid4()}/payment-session",
        json={"return_url": RETURN_URL},
        headers=member_headers(member),
    )
    assert response.status_code == 404


@pytest.mark.parametrize(
    "case", ["credit", "cancelled", "paid", "past_deadline", "confirmed"]
)
def test_an_order_that_cannot_be_paid_online_is_409(
    db_client, db_session, member_headers, make_member, make_product, make_order, case
):
    from datetime import timedelta

    member = make_member()
    product = make_product()
    fields: dict = {}
    status = "placed"
    if case == "credit":
        fields["payment_method"] = "credit"
    elif case == "cancelled":
        status = "cancelled"
    elif case == "paid":
        fields["payment_status"] = "paid"
    elif case == "past_deadline":
        fields["placed_at"] = now_utc() - timedelta(minutes=11)  # the timeout is 10 by default
    elif case == "confirmed":
        status = "confirmed"
    order = make_order(member, [(product, 12)], status=status, **fields)

    response = open_session(db_client, member_headers(member), order)
    assert response.status_code == 409
    assert response.json()["code"] == "not_payable"
    assert row_counts(db_session) == (0, 0)


def test_a_failed_payment_order_can_be_paid_again_within_the_window(
    db_client, db_session, member_headers, make_member, make_product, make_order
):
    member = make_member()
    order = make_order(member, [(make_product(), 12)], payment_status="failed")
    assert open_session(db_client, member_headers(member), order).status_code == 201


@pytest.mark.parametrize(
    "url",
    [
        "https://evil.example",
        "http://evil.example/x",
        "javascript:alert(1)",
        "wholesale:payment-result",
        "//evil.example",
        "wholesale://payment result",
        "wholesale://pay\nment",
        "wholesale://x" + "a" * 290,  # 303 characters
        "",
    ],
)
def test_a_bad_return_url_is_422(db_client, db_session, member_headers, reference_order, url):
    member, order = reference_order
    response = open_session(db_client, member_headers(member), order, return_url=url)
    assert response.status_code == 422
    assert row_counts(db_session) == (0, 0)


def test_a_301_character_return_url_is_422_and_300_characters_is_fine(
    db_client, db_session, member_headers, reference_order
):
    member, order = reference_order
    prefix = "wholesale://"
    too_long = prefix + "a" * (301 - len(prefix))
    assert len(too_long) == 301
    assert open_session(db_client, member_headers(member), order, return_url=too_long
                        ).status_code == 422
    just_fits = prefix + "a" * (300 - len(prefix))
    assert open_session(db_client, member_headers(member), order, return_url=just_fits
                        ).status_code == 201


def test_an_unknown_body_field_is_refused(db_client, member_headers, reference_order):
    member, order = reference_order
    response = db_client.post(
        f"/orders/{order.id}/payment-session",
        json={"return_url": RETURN_URL, "amount": 1},
        headers=member_headers(member),
    )
    assert response.status_code == 422


def test_expo_go_links_are_accepted_outside_production_only(make_settings):
    from types import SimpleNamespace

    from app.services.payments import check_return_url

    url = "exp://192.168.1.5:8081/--/payment-result"
    assert check_return_url(url, make_settings(ENV="development")) == url
    assert check_return_url("exps://host/--/x", make_settings(ENV="test")) == "exps://host/--/x"
    production = SimpleNamespace(is_production=True)
    for refused in (url, "exps://host/--/x"):
        with pytest.raises(ApiError) as caught:
            check_return_url(refused, production)
        assert caught.value.code == "invalid_return_url"
    assert check_return_url(RETURN_URL, production) == RETURN_URL


def test_a_second_session_reuses_the_razorpay_order(
    db_client, db_app, db_session, member_headers, reference_order
):
    member, order = reference_order
    first = open_session(db_client, member_headers(member), order).json()
    second = open_session(db_client, member_headers(member), order).json()

    assert first["path"] != second["path"]
    assert len(db_app.state.razorpay.orders_created) == 1
    assert count(db_session, Payment) == 1
    sessions = list(db_session.scalars(select(PaymentSession)))
    assert len(sessions) == 2
    by_hash = {row.token_hash: row for row in sessions}
    for body in (first, second):
        token = body["path"].removeprefix("/pay/")
        row = by_hash[hashlib.sha256(token.encode()).hexdigest()]
        assert row.razorpay_order_id == "order_FAKE0001"
        assert row.return_url == RETURN_URL
    # The raw tokens are stored nowhere in the database rows.
    stored_text = " ".join(
        f"{row.token_hash} {row.return_url} {row.razorpay_order_id}" for row in sessions
    )
    assert first["path"].removeprefix("/pay/") not in stored_text


def test_the_session_never_outlives_the_payment_deadline(
    db_client, db_session, member_headers, make_member, make_product, make_order
):
    from datetime import timedelta

    member = make_member()
    placed_at = now_utc() - timedelta(minutes=7)  # three minutes left of the ten
    order = make_order(member, [(make_product(), 12)], placed_at=placed_at)
    assert open_session(db_client, member_headers(member), order).status_code == 201
    row = db_session.scalars(select(PaymentSession)).one()
    assert row.expires_at == placed_at + timedelta(minutes=10)


def test_the_session_route_needs_a_member_login(db_client, reference_order):
    _, order = reference_order
    response = db_client.post(
        f"/orders/{order.id}/payment-session", json={"return_url": RETURN_URL}
    )
    assert response.status_code == 401


# ---- the checkout signature ---------------------------------------------------------------------


def test_checkout_signature_ok():
    from pydantic import SecretStr

    from app.services.razorpay import checkout_signature_ok

    secret = SecretStr("key-secret")
    good = hmac.new(b"key-secret", b"order_X|pay_Y", hashlib.sha256).hexdigest()
    assert checkout_signature_ok("order_X", "pay_Y", good, secret) is True
    other = hmac.new(b"other-secret", b"order_X|pay_Y", hashlib.sha256).hexdigest()
    assert checkout_signature_ok("order_X", "pay_Y", other, secret) is False
    assert checkout_signature_ok("pay_Y", "order_X", good, secret) is False  # swapped ids
    assert checkout_signature_ok("order_X", "pay_Y", "café" + good[4:], secret) is False
    assert checkout_signature_ok("order_X", "pay_Y", "", secret) is False
    assert checkout_signature_ok("order_X", "pay_Y", None, secret) is False
    assert checkout_signature_ok("order_X", "pay_Y", good, None) is False
    assert checkout_signature_ok("order_X", "pay_Y", good, SecretStr("")) is False


def test_webhook_signature_ok():
    from pydantic import SecretStr

    from app.services.razorpay import webhook_signature_ok

    body = b'{"event":"payment.captured"}'
    secret = SecretStr("whsec")
    good = hmac.new(b"whsec", body, hashlib.sha256).hexdigest()
    assert webhook_signature_ok(body, good, secret) is True
    assert webhook_signature_ok(body + b" ", good, secret) is False
    assert webhook_signature_ok(body, good, None) is False
    assert webhook_signature_ok(body, "é" * 64, secret) is False


# ---- settings -----------------------------------------------------------------------------------


def test_payment_settings_are_validated(make_settings):
    assert make_settings().payments_configured is False
    only_id = make_settings(RAZORPAY_KEY_ID="rzp_test_abcdef")
    assert only_id.payments_configured is False
    both = make_settings(RAZORPAY_KEY_ID="rzp_live_abcdef123", RAZORPAY_KEY_SECRET="s3cret")
    assert both.payments_configured is True
    assert "s3cret" not in repr(both)
    for bad in ("rzp_test_", "key_abcdef", "rzp_test_ab cd12"):
        with pytest.raises(ValueError):
            make_settings(RAZORPAY_KEY_ID=bad)
    for name, value in (
        ("PAYMENT_SESSION_MINUTES", 4),
        ("PAYMENT_SESSION_MINUTES", 61),
        ("EXPIRY_SWEEP_SECONDS", 5),
        ("EXPIRY_SWEEP_SECONDS", 3601),
        ("RATE_LIMIT_PAYMENT_PAGE", "30/minute;5/second"),
        ("RATE_LIMIT_PAYMENT_PAGE", "often"),
    ):
        with pytest.raises(ValueError):
            make_settings(**{name: value})
    assert make_settings(EXPIRY_SWEEP_SECONDS=0).EXPIRY_SWEEP_SECONDS == 0
    assert make_settings().PAYMENT_SESSION_MINUTES == 15


def test_the_invoice_folder_must_be_outside_the_media_folder(make_settings, tmp_path):
    media = tmp_path / "media"
    with pytest.raises(ValueError, match="INVOICE_ROOT must be outside MEDIA_ROOT"):
        make_settings(MEDIA_ROOT=media, INVOICE_ROOT=media / "invoices")
    with pytest.raises(ValueError, match="INVOICE_ROOT must be outside MEDIA_ROOT"):
        make_settings(MEDIA_ROOT=media, INVOICE_ROOT=media)
    ok = make_settings(MEDIA_ROOT=media, INVOICE_ROOT=tmp_path / "private" / "invoices")
    assert ok.INVOICE_ROOT == tmp_path / "private" / "invoices"
    default = make_settings()
    assert default.INVOICE_ROOT.is_absolute()
    assert default.INVOICE_ROOT != default.MEDIA_ROOT


# ---- concurrency and gap-free numbers (own schema, real commits) --------------------------------

JOIN_SECONDS = 30


@pytest.fixture(scope="module")
def race_engine(test_database_url):
    schema = dbutil.new_schema_name()
    engine = make_engine(test_database_url, schema, pool_size=4, max_overflow=0)
    try:
        with engine.connect() as conn:
            dbutil.create_schema(conn, schema)
            dbutil.migrate(conn, schema)
        with Session(engine) as db:
            db.add(BusinessSettings(legal_name="Race Wholesale", gstin="33AAAAA0000A1Z5",
                                    address="1 Race Road", state="Tamil Nadu", state_code="33"))
            db.commit()
        yield engine
    finally:
        try:
            with engine.connect() as conn:
                dbutil.drop_schema(conn, schema)
        finally:
            engine.dispose()


def seed_payable_order(engine) -> str:
    """A committed placed online order (105.00) with a created payment; returns its Razorpay id."""
    suffix = uuid.uuid4().hex[:10]
    razorpay_order_id = f"order_RACE{suffix}"
    with Session(engine, expire_on_commit=False) as db:
        parent = Category(slug=f"pay-parent-{suffix}", name=f"Pay parent {suffix}")
        db.add(parent)
        db.flush()
        leaf = Category(slug=f"pay-leaf-{suffix}", name=f"Pay leaf {suffix}", parent_id=parent.id)
        db.add(leaf)
        db.flush()
        product = Product(
            category_id=leaf.id, sku=f"PAY-{suffix.upper()}", name=f"Pay product {suffix}",
            price=Decimal("100.00"), gst_rate=Decimal("5.00"), moq=1, qty_step=1, stock_qty=50,
        )
        member = ProfileModel(
            id=uuid.uuid4(), username=f"pay{suffix}", role="member", business_name="Pay Traders",
            contact_name="Owner", phone="9876543210", address="1 Pay Street", state="Tamil Nadu",
            state_code="33", must_change_password=False,
        )
        db.add_all([product, member])
        db.flush()
        order = Order(
            order_no=f"ORD-PAY-{suffix}", member_id=member.id, subtotal=Decimal("100.00"),
            gst_total=Decimal("5.00"), total=Decimal("105.00"), delivery_address="1 Pay Street",
            buyer_state_code="33",
        )
        db.add(order)
        db.flush()
        db.add(OrderItem(
            order_id=order.id, product_id=product.id, sku=product.sku, product_name=product.name,
            unit_price=Decimal("100.00"), quantity=1, gst_rate=Decimal("5.00"),
            line_subtotal=Decimal("100.00"), line_gst=Decimal("5.00"), line_total=Decimal("105.00"),
        ))
        db.add(Payment(order_id=order.id, provider="razorpay", razorpay_order_id=razorpay_order_id,
                       amount=Decimal("105.00"), currency="INR", status="created"))
        db.commit()
    return razorpay_order_id


def pay(engine, razorpay_order_id, payment_id, now=None) -> str:
    with Session(engine, expire_on_commit=False) as db:
        return payments.mark_paid(
            db, razorpay_order_id=razorpay_order_id, razorpay_payment_id=payment_id,
            amount_paise=10500, currency="INR", source="webhook", now=now,
        )


def invoices_of(engine, razorpay_order_id) -> list[str]:
    with Session(engine) as db:
        return list(
            db.scalars(
                select(Invoice.invoice_no)
                .join(Payment, Payment.order_id == Invoice.order_id)
                .where(Payment.razorpay_order_id == razorpay_order_id)
                .order_by(Invoice.seq)
            )
        )


def test_two_sessions_paying_the_same_payment_at_once_issue_one_invoice(race_engine):
    razorpay_order_id = seed_payable_order(race_engine)
    barrier = threading.Barrier(2)
    results: list = []

    def worker():
        try:
            barrier.wait(timeout=JOIN_SECONDS)
            results.append(pay(race_engine, razorpay_order_id, "pay_RACE1"))
        except Exception as exc:  # noqa: BLE001 - surfaced by the assertion below
            results.append(("crash", type(exc).__name__, str(exc)[:200]))

    threads = [threading.Thread(target=worker) for _ in range(2)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join(JOIN_SECONDS)
        assert not thread.is_alive(), "a payment thread did not finish"

    assert sorted(results) == ["already_paid", "paid"], results
    assert len(invoices_of(race_engine, razorpay_order_id)) == 1
    with Session(race_engine) as db:
        assert db.scalar(
            select(func.count()).select_from(AuditLog).where(
                AuditLog.action == "payment.paid",
                AuditLog.entity_id == str(
                    db.scalar(
                        select(Payment.order_id).where(
                            Payment.razorpay_order_id == razorpay_order_id
                        )
                    )
                ),
            )
        ) == 1


def test_a_rolled_back_payment_leaves_no_gap_in_the_invoice_numbers(race_engine, monkeypatch):
    at = datetime(2061, 5, 1, 9, 0, tzinfo=UTC)  # financial year 2061-62, used by no other test
    failing = seed_payable_order(race_engine)
    second = seed_payable_order(race_engine)
    third = seed_payable_order(race_engine)

    real_record = payments.audit.record

    def record_or_fail(db, actor_id, action, *args, **kwargs):
        if action == "payment.paid":
            raise RuntimeError("the commit never happened")  # after next_number was taken
        return real_record(db, actor_id, action, *args, **kwargs)

    monkeypatch.setattr(payments.audit, "record", record_or_fail)
    with pytest.raises(RuntimeError):
        pay(race_engine, failing, "pay_GAP0", now=at)
    monkeypatch.setattr(payments.audit, "record", real_record)

    assert invoices_of(race_engine, failing) == []
    with Session(race_engine) as db:
        assert db.scalar(
            select(Payment.status).where(Payment.razorpay_order_id == failing)
        ) == "created"

    assert pay(race_engine, second, "pay_GAP1", now=at) == "paid"
    assert pay(race_engine, third, "pay_GAP2", now=at) == "paid"
    assert invoices_of(race_engine, second) == [format_invoice_no("INV", 2061, 1)]
    assert invoices_of(race_engine, third) == [format_invoice_no("INV", 2061, 2)]
    assert format_invoice_no("INV", 2061, 1) == "INV/61-62/0001"


# ---- the Razorpay call runs without the order lock (BE-WR-05) -----------------------------------


def seed_unpaid_order(engine) -> tuple[uuid.UUID, uuid.UUID]:
    """A committed placed online order with no payment yet: ``(order_id, member_id)``."""
    razorpay_order_id = seed_payable_order(engine)
    with Session(engine) as db:
        payment = db.scalars(
            select(Payment).where(Payment.razorpay_order_id == razorpay_order_id)
        ).one()
        ids = (payment.order_id, db.get(Order, payment.order_id).member_id)
        db.delete(payment)
        db.commit()
    return ids


class ProbingGateway(FakeRazorpay):
    """A gateway that, while ``create_order`` runs, tries to lock the order row from another
    connection (``NOWAIT``) and then runs ``during`` (a competing write on that connection)."""

    def __init__(self, engine, order_id, during=None) -> None:
        super().__init__()
        self.engine = engine
        self.order_id = order_id
        self.during = during
        self.lock_was_free: list[bool] = []

    def create_order(self, **kwargs):
        with Session(self.engine) as other:
            try:
                other.execute(
                    select(Order.id).where(Order.id == self.order_id).with_for_update(nowait=True)
                ).scalar_one()
                self.lock_was_free.append(True)
            except OperationalError:
                self.lock_was_free.append(False)
        if self.during is not None:
            self.during()
        return super().create_order(**kwargs)


def start_session(engine, gateway, make_settings, member_id, order_id):
    settings = make_settings(
        RAZORPAY_KEY_ID=TEST_RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET=TEST_RAZORPAY_KEY_SECRET
    )
    with Session(engine) as db:
        return payments.start_payment_session(
            db, gateway, settings, member_id, order_id, RETURN_URL
        )


def test_the_order_is_not_locked_while_razorpay_is_called(race_engine, make_settings):
    order_id, member_id = seed_unpaid_order(race_engine)
    gateway = ProbingGateway(race_engine, order_id)

    token, _ = start_session(race_engine, gateway, make_settings, member_id, order_id)

    assert token
    assert gateway.lock_was_free == [True]
    with Session(race_engine) as db:
        payment = db.scalars(select(Payment).where(Payment.order_id == order_id)).one()
        assert payment.razorpay_order_id == "order_FAKE0001"
        assert payment.status == "created"
        assert db.scalars(select(PaymentSession).where(PaymentSession.order_id == order_id)).one()


def test_a_tap_that_saved_its_razorpay_order_first_wins_the_race(race_engine, make_settings):
    order_id, member_id = seed_unpaid_order(race_engine)

    def other_tap_saves_first():
        with Session(race_engine) as db:
            db.add(
                Payment(
                    order_id=order_id,
                    provider="razorpay",
                    razorpay_order_id="order_OTHERTAP",
                    amount=Decimal("105.00"),
                    currency="INR",
                    status="created",
                )
            )
            db.commit()

    gateway = ProbingGateway(race_engine, order_id, during=other_tap_saves_first)

    start_session(race_engine, gateway, make_settings, member_id, order_id)

    with Session(race_engine) as db:
        payment = db.scalars(select(Payment).where(Payment.order_id == order_id)).one()
        assert payment.razorpay_order_id == "order_OTHERTAP"  # ours was not saved twice
        session = db.scalars(
            select(PaymentSession).where(PaymentSession.order_id == order_id)
        ).one()
        assert session.razorpay_order_id == "order_OTHERTAP"


def test_an_order_cancelled_during_the_razorpay_call_is_not_given_a_payment(
    race_engine, make_settings
):
    order_id, member_id = seed_unpaid_order(race_engine)

    def cancelled_meanwhile():
        with Session(race_engine) as db:
            order = db.get(Order, order_id)
            order.status = "cancelled"
            order.cancel_reason = "admin"
            db.commit()  # works only because no lock is held across the Razorpay call

    gateway = ProbingGateway(race_engine, order_id, during=cancelled_meanwhile)

    with pytest.raises(ApiError) as caught:
        start_session(race_engine, gateway, make_settings, member_id, order_id)

    assert caught.value.code == "not_payable"
    with Session(race_engine) as db:
        assert db.scalars(select(Payment).where(Payment.order_id == order_id)).all() == []
        assert db.scalars(
            select(PaymentSession).where(PaymentSession.order_id == order_id)
        ).all() == []


# ---- asking Razorpay directly: the backstop for a webhook that never arrived --------------------


def failed_attempt(payment_id: str = "pay_FAILED01", **overrides) -> dict:
    attempt = {
        "id": payment_id,
        "status": "failed",
        "amount": TOTAL_PAISE,
        "currency": "INR",
        "error_description": "Payment failed",
    }
    attempt.update(overrides)
    return attempt


def captured_attempt(payment_id: str = "pay_TEST0001", **overrides) -> dict:
    attempt = {
        "id": payment_id,
        "status": "captured",
        "amount": TOTAL_PAISE,
        "currency": "INR",
    }
    attempt.update(overrides)
    return attempt


def sync(db_client, headers, order):
    return db_client.post(f"/orders/{order.id}/payment-sync", headers=headers)


def test_a_failed_payment_is_recorded_by_the_sync_when_no_webhook_arrived(
    db_client, db_app, db_session, member_headers, started
):
    member, order, razorpay_order_id = started
    db_app.state.razorpay.attempts = [failed_attempt()]

    response = sync(db_client, member_headers(member), order)

    assert response.status_code == 200
    assert response.headers["Cache-Control"] == "no-store"
    assert response.json() == {"result": "failed"}
    assert db_app.state.razorpay.payments_asked == [razorpay_order_id]
    db_session.refresh(order)
    assert order.payment_status == "failed"
    assert order.status == "placed"
    payment = payment_of(db_session, order)
    assert payment.status == "failed"
    assert payment.attempts == 1
    assert payment.failure_reason == "Payment failed"
    assert audit_actions(db_session, "payment.failed") == 1
    # The member's own order read now says failed, and the order can still be paid.
    body = db_client.get(f"/orders/{order.id}", headers=member_headers(member)).json()
    assert (body["payment_state"], body["can_pay"]) == ("failed", True)

    # Asking again counts nothing twice.
    assert sync(db_client, member_headers(member), order).json() == {
        "result": "already_failed"
    }
    assert payment_of(db_session, order).attempts == 1
    assert audit_actions(db_session, "payment.failed") == 1


def test_a_captured_payment_is_recorded_by_the_sync_and_issues_the_invoice(
    db_client, db_app, db_session, member_headers, started
):
    member, order, razorpay_order_id = started
    db_app.state.razorpay.attempts = [captured_attempt(), failed_attempt()]

    response = sync(db_client, member_headers(member), order)

    assert response.json() == {"result": "paid"}
    db_session.refresh(order)
    assert order.payment_status == "paid"
    assert payment_of(db_session, order).status == "paid"
    assert count(db_session, Invoice) == 1
    assert audit_actions(db_session, "payment.paid") == 1

    # Once settled, Razorpay is not asked again and nothing is counted twice.
    assert sync(db_client, member_headers(member), order).json() == {
        "result": "already_paid"
    }
    assert db_app.state.razorpay.payments_asked == [razorpay_order_id]
    assert count(db_session, Invoice) == 1


def test_a_captured_payment_with_the_wrong_amount_never_pays_the_order(
    db_client, db_app, db_session, member_headers, started
):
    member, order, _ = started
    db_app.state.razorpay.attempts = [captured_attempt(amount=TOTAL_PAISE - 100)]

    assert sync(db_client, member_headers(member), order).json() == {"result": "ignored"}
    db_session.refresh(order)
    assert order.payment_status == "pending"
    assert count(db_session, Invoice) == 0
    assert audit_actions(db_session, "payment.amount_mismatch") == 1


def test_a_captured_payment_without_its_amount_is_not_trusted(
    db_client, db_app, db_session, member_headers, started
):
    member, order, _ = started
    db_app.state.razorpay.attempts = [captured_attempt(amount=None)]

    assert sync(db_client, member_headers(member), order).json() == {"result": "ignored"}
    db_session.refresh(order)
    assert order.payment_status == "pending"
    assert count(db_session, Invoice) == 0


def test_another_members_order_cannot_be_synced(
    db_client, db_app, member_headers, make_member, started
):
    _, order, _ = started
    other = make_member()

    response = sync(db_client, member_headers(other), order)

    assert response.status_code == 404
    assert response.json()["code"] == "not_found"
    assert db_app.state.razorpay.payments_asked == []


def test_a_razorpay_error_leaves_the_order_unchanged(
    db_client, db_app, db_session, member_headers, started
):
    member, order, _ = started
    db_app.state.razorpay.fail_reads = True

    response = sync(db_client, member_headers(member), order)

    assert response.status_code == 200
    assert response.json() == {"result": "unavailable"}
    db_session.refresh(order)
    assert order.payment_status == "pending"
    assert count(db_session, Invoice) == 0


def test_the_http_gateway_reads_the_orders_payments_with_basic_auth():
    seen: dict[str, str] = {}

    def handler(request):
        seen["method"] = request.method
        seen["url"] = str(request.url)
        seen["auth"] = request.headers.get("authorization", "")
        return httpx.Response(
            200, json={"entity": "collection", "count": 1, "items": [failed_attempt()]}
        )

    gateway = HttpRazorpay(
        "rzp_test_fake123",
        "key-secret-value",
        client=httpx.Client(transport=httpx.MockTransport(handler)),
    )

    assert gateway.order_payments("order_FAKE0001") == [failed_attempt()]
    assert seen["method"] == "GET"
    assert seen["url"] == "https://api.razorpay.com/v1/orders/order_FAKE0001/payments"
    expected = base64.b64encode(b"rzp_test_fake123:key-secret-value").decode()
    assert seen["auth"] == f"Basic {expected}"


def test_the_http_gateway_refuses_a_malformed_order_id_without_calling_razorpay():
    def handler(request):
        raise AssertionError("Razorpay must not be called")

    gateway = HttpRazorpay(
        "rzp_test_fake123",
        "key-secret-value",
        client=httpx.Client(transport=httpx.MockTransport(handler)),
    )

    with pytest.raises(RazorpayError):
        gateway.order_payments("../orders/evil")


@pytest.mark.parametrize(
    "answer",
    [
        httpx.Response(500),
        httpx.Response(200, text="not json"),
        httpx.Response(200, json={"items": "nope"}),
        httpx.Response(200, json={"items": ["not a dict"]}),
    ],
)
def test_the_http_gateway_refuses_bad_answers(answer):
    gateway = HttpRazorpay(
        "rzp_test_fake123",
        "key-secret-value",
        client=httpx.Client(transport=httpx.MockTransport(lambda request: answer)),
    )

    with pytest.raises(RazorpayError):
        gateway.order_payments("order_FAKE0001")

