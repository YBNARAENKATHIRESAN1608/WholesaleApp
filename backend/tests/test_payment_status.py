"""One payment-state rule for every response, filter and export (PAY-03, PAY-02, D-03, D-06).

The gateway is ``FakeRazorpay``: no test reaches Razorpay. Reference order: 24 Premium Tea at
100.00 + 24 Basmati Rice at 95.00, both 5% GST, total 4914.00.
"""

from __future__ import annotations

import csv
import hashlib
import hmac
import io
import json
import uuid
from datetime import UTC, datetime, timedelta
from decimal import Decimal

import pytest
from sqlalchemy import func, select

from app.models import AuditLog, BusinessSettings, Invoice, Payment
from app.services import order_expiry, payments
from app.services.catalogue import now_utc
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


# ---- more helpers ---------------------------------------------------------------------------


@pytest.fixture
def tea(make_product):
    return make_product(sku="TEA-250", name="Premium Tea", price=Decimal("100.00"))


@pytest.fixture
def member(make_member):
    return make_member()


@pytest.fixture
def make_payment(db_session):
    """A payment row for ``order`` (a direct write, as the webhook would leave it)."""

    def _make(order, status: str, **fields) -> Payment:
        suffix = uuid.uuid4().hex[:10]
        fields.setdefault("razorpay_order_id", f"order_T{suffix}")
        if status in ("paid", "refunded"):
            fields.setdefault("razorpay_payment_id", f"pay_T{suffix}")
            fields.setdefault("paid_at", order.placed_at + timedelta(minutes=2))
        row = Payment(order_id=order.id, amount=order.total, status=status, **fields)
        db_session.add(row)
        db_session.flush()
        return row

    return _make


def admin_detail(client, headers, order) -> dict:
    response = client.get(f"/admin/orders/{order.id}", headers=headers)
    assert response.status_code == 200, response.text
    return response.json()


def member_detail(client, headers, order) -> dict:
    response = client.get(f"/orders/{order.id}", headers=headers)
    assert response.status_code == 200, response.text
    return response.json()


def cancelled(db_session, order, at=None):
    order.cancelled_at = at or order.placed_at + timedelta(minutes=1)
    db_session.flush()
    return order


# ---- the state rule, case by case -------------------------------------------------------------


def test_the_state_table(
    db_client, db_session, admin_headers, member, make_order, make_payment, tea
):
    def state_of(order) -> tuple[str, bool, str | None]:
        body = admin_detail(db_client, admin_headers, order)
        return body["payment_state"], body["needs_review"], body["needs_review_reason"]

    online_pending = make_order(member, [(tea, 12)])
    assert state_of(online_pending) == ("pending", False, None)

    online_failed = make_order(member, [(tea, 12)], payment_status="failed")
    assert state_of(online_failed) == ("failed", False, None)

    online_paid = make_order(member, [(tea, 12)], payment_status="paid")
    make_payment(online_paid, "paid")
    assert state_of(online_paid) == ("paid", False, None)

    credit = make_order(member, [(tea, 12)], status="confirmed", payment_method="credit")
    assert state_of(credit) == ("credit_unpaid", False, None)

    refunded = make_order(member, [(tea, 12)], payment_status="refunded")
    make_payment(refunded, "refunded", refunded_at=refunded.placed_at + timedelta(days=1))
    assert state_of(refunded) == ("refunded", False, None)

    never_paid = make_order(member, [(tea, 12)], status="cancelled")
    assert state_of(never_paid) == ("none", False, None)

    # Paid after the cancel: the payment row is paid but the order was left alone.
    late = cancelled(db_session, make_order(member, [(tea, 12)], status="cancelled"))
    make_payment(late, "paid", paid_at=late.cancelled_at + timedelta(minutes=5))
    assert state_of(late) == ("paid", True, "late_payment")

    # Paid first, cancelled afterwards.
    after_payment = cancelled(
        db_session,
        make_order(member, [(tea, 12)], status="cancelled", payment_status="paid"),
        at=datetime.now(UTC),
    )
    make_payment(after_payment, "paid", paid_at=after_payment.cancelled_at - timedelta(hours=1))
    assert state_of(after_payment) == ("paid", True, "cancelled_after_payment")

    # A refund closes the review: the payment row is no longer paid.
    closed = cancelled(
        db_session,
        make_order(member, [(tea, 12)], status="cancelled", payment_status="refunded"),
    )
    make_payment(closed, "refunded", refunded_at=closed.cancelled_at + timedelta(days=1))
    assert state_of(closed) == ("refunded", False, None)


def test_the_member_sees_the_same_state_but_no_admin_only_fields(
    db_client, db_session, member, member_headers, make_order, make_payment, tea
):
    late = cancelled(db_session, make_order(member, [(tea, 12)], status="cancelled"))
    make_payment(late, "paid", paid_at=late.cancelled_at + timedelta(minutes=5), note="ask owner")

    body = member_detail(db_client, member_headers(member), late)

    assert (body["payment_state"], body["needs_review"]) == ("paid", True)
    assert body["can_pay"] is False
    assert body["payment_due_at"] is None
    assert body["paid_at"] is not None
    for hidden in ("payment", "needs_review_reason"):
        assert hidden not in body


def test_the_member_list_carries_the_state(
    db_client, db_session, member, member_headers, make_order, make_payment, tea
):
    failed = make_order(member, [(tea, 12)], payment_status="failed")
    late = cancelled(db_session, make_order(member, [(tea, 12)], status="cancelled"))
    make_payment(late, "paid", paid_at=late.cancelled_at + timedelta(minutes=5))

    response = db_client.get("/orders", headers=member_headers(member))

    assert response.status_code == 200
    rows = {row["id"]: row for row in response.json()["items"]}
    assert rows[str(failed.id)]["payment_state"] == "failed"
    assert rows[str(failed.id)]["payment_method"] == "online"
    assert rows[str(failed.id)]["needs_review"] is False
    assert rows[str(late.id)]["payment_state"] == "paid"
    assert rows[str(late.id)]["needs_review"] is True
    assert set(rows[str(late.id)]) == {
        "id", "order_no", "status", "payment_method", "payment_status", "payment_state",
        "needs_review", "cancel_reason", "total", "item_count", "placed_at",
    }


# ---- the payment deadline ---------------------------------------------------------------------


def test_payment_due_at_only_while_an_online_order_is_waiting(
    db_client, member, member_headers, make_order, make_payment, tea, monkeypatch
):
    headers = member_headers(member)
    minutes = payments.DEFAULT_TIMEOUT_MINUTES

    waiting = make_order(member, [(tea, 12)])
    body = member_detail(db_client, headers, waiting)
    assert datetime.fromisoformat(body["payment_due_at"]) == waiting.placed_at + timedelta(
        minutes=minutes
    )
    assert body["can_pay"] is True

    expired = make_order(member, [(tea, 12)], placed_at=now_utc() - timedelta(minutes=minutes + 5))
    # The order read cancels a due order first (plan 04-09). With that sweep switched off the
    # deadline rule itself shows: still waiting on paper, but no longer payable.
    with monkeypatch.context() as patch:
        patch.setattr(order_expiry, "expire_due_orders", lambda *args, **kwargs: 0)
        body = member_detail(db_client, headers, expired)
    assert body["payment_due_at"] is not None
    assert body["can_pay"] is False  # the deadline passed
    # With the sweep on, the same read cancels it and nothing is waiting any more.
    body = member_detail(db_client, headers, expired)
    assert body["status"] == "cancelled"
    assert body["payment_due_at"] is None
    assert body["can_pay"] is False

    for fields in (
        {"payment_method": "credit"},
        {"payment_status": "paid"},
        {"status": "confirmed"},
        {"status": "cancelled"},
    ):
        order = make_order(member, [(tea, 12)], **fields)
        body = member_detail(db_client, headers, order)
        assert body["payment_due_at"] is None, fields
        assert body["can_pay"] is False, fields


# ---- cancel reason ----------------------------------------------------------------------------


def test_cancel_reason_is_member_or_admin(
    db_client, member, member_headers, admin_headers, make_order, tea
):
    by_member = make_order(member, [(tea, 12)])
    by_admin = make_order(member, [(tea, 12)])

    mine = db_client.post(f"/orders/{by_member.id}/cancel", headers=member_headers(member))
    theirs = db_client.post(
        f"/admin/orders/{by_admin.id}/status", json={"status": "cancelled"}, headers=admin_headers
    )

    assert mine.status_code == 200 and theirs.status_code == 200
    assert mine.json()["cancel_reason"] == "member"
    assert theirs.json()["cancel_reason"] == "admin"
    assert admin_detail(db_client, admin_headers, by_member)["cancel_reason"] == "member"
    live = make_order(member, [(tea, 12)])
    assert member_detail(db_client, member_headers(member), live)["cancel_reason"] is None


# ---- the invoice -------------------------------------------------------------------------------


def test_the_invoice_is_printable_only_when_the_seller_details_are_complete(
    db_client, db_session, make_member, make_product, make_order, member_headers
):
    incomplete = BusinessSettings(legal_name="Test Wholesale Pvt Ltd", state_code="33")
    db_session.add(incomplete)
    db_session.flush()
    member = make_member()
    product = make_product(name="Premium Tea", price=Decimal("100.00"), hsn_code="0902")
    order = make_order(member, [(product, 24)])
    started = db_client.post(
        f"/orders/{order.id}/payment-session",
        json={"return_url": RETURN_URL},
        headers=member_headers(member),
    )
    assert started.status_code == 201
    razorpay_order_id = db_session.scalar(
        select(Payment.razorpay_order_id).where(Payment.order_id == order.id)
    )
    entity = captured_event(razorpay_order_id)["payload"]["payment"]["entity"]
    entity["amount"] = int(order.total * 100)
    event = {"event": "payment.captured", "payload": {"payment": {"entity": entity}}}
    assert post_event(db_client, event).status_code == 200

    body = member_detail(db_client, member_headers(member), order)
    invoice = body["invoice"]
    assert invoice["number"].startswith("INV/")
    assert invoice["number"].endswith("/0001")
    assert invoice["total"] == str(order.total)
    assert invoice["printable"] is False

    incomplete.gstin = "33AAAAA0000A1Z5"
    incomplete.address = "9 Market Road, Chennai"
    incomplete.state = "Tamil Nadu"
    db_session.flush()

    assert member_detail(db_client, member_headers(member), order)["invoice"]["printable"] is True


def test_an_order_without_an_invoice_reports_none(
    db_client, member, member_headers, make_order, tea
):
    order = make_order(member, [(tea, 12)])
    assert member_detail(db_client, member_headers(member), order)["invoice"] is None


# ---- the failed webhook ---------------------------------------------------------------------


def test_a_duplicate_failed_event_counts_once_and_a_new_payment_id_counts_again(
    db_client, db_session, started
):
    _, order, razorpay_order_id = started

    for _ in range(2):
        assert post_event(db_client, failed_event(razorpay_order_id)).status_code == 200
    assert payment_row(db_session, order).attempts == 1
    assert audit_count(db_session, "payment.failed") == 1

    assert post_event(db_client, failed_event(razorpay_order_id, "pay_FAIL0002")).status_code == 200
    assert payment_row(db_session, order).attempts == 2
    assert audit_count(db_session, "payment.failed") == 2

    # The first id, delivered again after the second, is still the same attempt.
    assert post_event(db_client, failed_event(razorpay_order_id)).status_code == 200
    row = payment_row(db_session, order)
    assert row.attempts == 2
    assert row.razorpay_payment_id == "pay_FAIL0002"
    assert audit_count(db_session, "payment.failed") == 2


def test_a_failed_event_never_downgrades_a_paid_payment(db_client, db_session, started):
    _, order, razorpay_order_id = started
    assert post_event(db_client, captured_event(razorpay_order_id)).status_code == 200

    assert post_event(db_client, failed_event(razorpay_order_id, "pay_FAIL0009")).status_code == 200

    row = payment_row(db_session, order)
    db_session.refresh(order)
    assert (row.status, row.attempts, row.failure_reason) == ("paid", 0, None)
    assert row.razorpay_payment_id == "pay_TEST0001"
    assert order.payment_status == "paid"
    assert audit_count(db_session, "payment.failed") == 0


def test_a_paid_event_after_a_failed_one_pays_the_order(db_client, db_session, started):
    _, order, razorpay_order_id = started
    assert post_event(db_client, failed_event(razorpay_order_id)).status_code == 200

    assert post_event(db_client, captured_event(razorpay_order_id)).status_code == 200

    db_session.refresh(order)
    row = payment_row(db_session, order)
    assert (order.payment_status, row.status, row.attempts) == ("paid", "paid", 1)


def test_the_failure_text_is_cleaned_and_capped(db_client, db_session, started):
    _, order, razorpay_order_id = started

    noisy = "Bank  said:\x00\n\t no <b>funds</b>\x7f " + "x" * 400
    response = post_event(db_client, failed_event(razorpay_order_id, description=noisy))
    assert response.status_code == 200

    reason = payment_row(db_session, order).failure_reason
    assert len(reason) <= 300
    assert reason.startswith("Bank said: no <b>funds</b> xxx")
    assert not any(ord(char) < 32 or ord(char) == 127 for char in reason)


def test_a_failure_without_text_gets_the_default_sentence(db_client, db_session, started):
    _, order, razorpay_order_id = started
    event = failed_event(razorpay_order_id)
    del event["payload"]["payment"]["entity"]["error_description"]

    assert post_event(db_client, event).status_code == 200

    assert payment_row(db_session, order).failure_reason == "The bank declined the payment."


def test_a_failed_event_for_an_unknown_order_or_without_ids_changes_nothing(
    db_client, db_session, started
):
    _, order, razorpay_order_id = started

    assert post_event(db_client, failed_event("order_UNKNOWN")).status_code == 200
    broken = failed_event(razorpay_order_id)
    del broken["payload"]["payment"]["entity"]["id"]
    assert post_event(db_client, broken).status_code == 200

    row = payment_row(db_session, order)
    assert (row.status, row.attempts) == ("created", 0)
    assert audit_count(db_session, "payment.failed") == 0


def test_a_failed_attempt_on_a_cancelled_order_is_recorded_but_not_the_order(
    db_client, db_session, started, member_headers
):
    member, order, razorpay_order_id = started
    cancel = db_client.post(f"/orders/{order.id}/cancel", headers=member_headers(member))
    assert cancel.status_code == 200

    assert post_event(db_client, failed_event(razorpay_order_id)).status_code == 200

    db_session.refresh(order)
    assert order.payment_status == "pending"
    assert payment_row(db_session, order).status == "failed"
    body = member_detail(db_client, member_headers(member), order)
    assert body["payment_state"] == "none"
    assert body["needs_review"] is False


# ---- admin filters ----------------------------------------------------------------------------


@pytest.fixture
def mixed(db_session, member, make_order, make_payment, tea):
    """One order in every interesting state, by name."""
    orders = {
        "pending": make_order(member, [(tea, 12)]),
        "failed": make_order(member, [(tea, 12)], payment_status="failed"),
        "paid": make_order(member, [(tea, 12)], payment_status="paid"),
        "confirmed_pending": make_order(member, [(tea, 12)], status="confirmed"),
        "credit": make_order(member, [(tea, 12)], status="confirmed", payment_method="credit"),
        "refunded": make_order(member, [(tea, 12)], payment_status="refunded"),
        "none": make_order(member, [(tea, 12)], status="cancelled"),
        "late": cancelled(db_session, make_order(member, [(tea, 12)], status="cancelled")),
        "after": cancelled(
            db_session, make_order(member, [(tea, 12)], status="cancelled", payment_status="paid")
        ),
        "packed": make_order(member, [(tea, 12)], status="packed", payment_status="paid"),
    }
    make_payment(orders["paid"], "paid")
    make_payment(orders["refunded"], "refunded")
    make_payment(orders["late"], "paid", paid_at=orders["late"].cancelled_at + timedelta(hours=1))
    make_payment(orders["after"], "paid", paid_at=orders["after"].cancelled_at - timedelta(hours=1))
    return orders


def names(response, mixed) -> set[str]:
    assert response.status_code == 200, response.text
    by_id = {str(order.id): name for name, order in mixed.items()}
    return {by_id[row["id"]] for row in response.json()["items"]}


def listing(client, headers, **params):
    return client.get("/admin/orders", params=params, headers=headers)


def test_the_payment_filters_mirror_the_state_rule(db_client, admin_headers, mixed):
    def got(**params):
        return names(listing(db_client, admin_headers, **params), mixed)

    assert got(payment="needs_review") == {"late", "after"}
    assert got(payment="credit_unpaid") == {"credit"}
    assert got(payment="pending") == {"pending", "confirmed_pending"}  # never the cancelled ones
    assert got(payment="failed") == {"failed"}
    assert got(payment="refunded") == {"refunded"}
    assert got(payment="paid") == {"paid", "late", "after", "packed"}
    assert got(status="pending") == {"pending", "failed", "paid", "confirmed_pending", "credit",
                                     "refunded"}
    assert got(status="pending", payment="credit_unpaid") == {"credit"}
    assert got(status="cancelled", payment="needs_review") == {"late", "after"}


def test_every_row_state_agrees_with_its_filter(db_client, admin_headers, mixed):
    rows = listing(db_client, admin_headers, page_size=100).json()["items"]
    by_name = {name: str(order.id) for name, order in mixed.items()}
    state_by_id = {row["id"]: (row["payment_state"], row["needs_review"]) for row in rows}
    assert state_by_id[by_name["late"]] == ("paid", True)
    assert state_by_id[by_name["after"]] == ("paid", True)
    assert state_by_id[by_name["none"]] == ("none", False)
    assert state_by_id[by_name["credit"]] == ("credit_unpaid", False)
    assert state_by_id[by_name["failed"]] == ("failed", False)
    for state in ("pending", "paid", "failed", "refunded", "credit_unpaid"):
        filtered = listing(db_client, admin_headers, payment=state, page_size=100).json()["items"]
        assert filtered, state
        for row in filtered:
            if state == "paid":
                assert row["payment_state"] == "paid"
            else:
                assert row["payment_state"] == state


def test_an_unknown_payment_or_status_filter_is_422(db_client, admin_headers):
    assert listing(db_client, admin_headers, payment="maybe").status_code == 422
    assert listing(db_client, admin_headers, status="shipped").status_code == 422
    assert db_client.get(
        "/admin/orders/export.csv?payment=maybe", headers=admin_headers
    ).status_code == 422


def test_the_payment_filter_is_admin_only(db_client, member, member_headers):
    response = db_client.get("/admin/orders?payment=paid", headers=member_headers(member))
    assert response.status_code == 403


def test_the_row_carries_the_invoice_number_only_when_invoiced(
    db_client, db_session, admin_headers, member, make_order, tea, seller
):
    invoiced = make_order(member, [(tea, 12)], payment_status="paid")
    plain = make_order(member, [(tea, 12)])
    db_session.add(
        Invoice(
            invoice_no="INV/26-27/0042",
            order_id=invoiced.id,
            financial_year="2026-27",
            seq=42,
            tax_type="cgst_sgst",
            total=invoiced.total,
            snapshot={"seller_complete": True},
        )
    )
    db_session.flush()

    rows = {
        row["id"]: row for row in listing(db_client, admin_headers).json()["items"]
    }

    assert rows[str(invoiced.id)]["invoice_number"] == "INV/26-27/0042"
    assert rows[str(plain.id)]["invoice_number"] is None


# ---- the CSV export ---------------------------------------------------------------------------


def read_csv(response):
    assert response.status_code == 200, response.text
    text = response.content.decode("utf-8-sig")
    return list(csv.reader(io.StringIO(text, newline="")))


def test_the_csv_has_the_payment_columns_and_uses_the_payment_filter(
    db_client, db_session, admin_headers, make_member, make_order, make_payment, tea
):
    hostile = make_member(username="mallory", business_name="=SUM(1+1)")
    paid = make_order(hostile, [(tea, 12)], payment_status="paid")
    make_payment(paid, "paid")
    make_order(hostile, [(tea, 12)])  # pending, filtered out below
    credit = make_order(hostile, [(tea, 12)], status="confirmed", payment_method="credit")
    db_session.add(
        Invoice(
            invoice_no="INV/26-27/0007",
            order_id=paid.id,
            financial_year="2026-27",
            seq=7,
            tax_type="cgst_sgst",
            total=paid.total,
            snapshot={},
        )
    )
    db_session.flush()

    rows = read_csv(db_client.get("/admin/orders/export.csv?payment=paid", headers=admin_headers))

    assert rows[0][-3:] == ["Payment method", "Payment", "Invoice number"]
    assert len(rows) == 2
    row = dict(zip(rows[0], rows[1], strict=True))
    assert row["order_no"] == paid.order_no
    assert (row["Payment method"], row["Payment"], row["Invoice number"]) == (
        "online", "Paid", "INV/26-27/0007",
    )
    assert row["business_name"] == "'=SUM(1+1)"  # still neutralised

    everything = read_csv(db_client.get("/admin/orders/export.csv", headers=admin_headers))
    labels = {
        dict(zip(everything[0], line, strict=True))["order_no"]: dict(
            zip(everything[0], line, strict=True)
        )
        for line in everything[1:]
    }
    assert labels[credit.order_no]["Payment method"] == "credit"
    assert labels[credit.order_no]["Payment"] == "Credit - unpaid"
    assert labels[credit.order_no]["Invoice number"] == ""
