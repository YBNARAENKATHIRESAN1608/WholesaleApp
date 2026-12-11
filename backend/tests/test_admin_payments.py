"""The owner's payment records: mark paid, mark refunded, and the refund webhook (PAY-03, PAY-04).

No refund API is ever called (D-05): a refund is something the owner did elsewhere and now records.
Orders are built straight in the database so each state is exact; the routes are driven over HTTP.
"""

from __future__ import annotations

import uuid
from datetime import timedelta
from decimal import Decimal

import pytest
from sqlalchemy import func, select

from app.models import AuditLog, Invoice, Payment
from app.services.catalogue import now_utc
from tests.test_payments import post_event

pytestmark = pytest.mark.db

STALE = "payment_changed"
NOT_ALLOWED = "payment_action_not_allowed"


@pytest.fixture
def admin(make_profile):
    return make_profile(role="admin", username="owner")


@pytest.fixture
def admin_headers(admin, member_headers):
    return member_headers(admin)


@pytest.fixture
def member(make_member):
    return make_member()


@pytest.fixture
def tea(make_product):
    return make_product(sku="TEA-250", name="Premium Tea", price=Decimal("100.00"))


# ---- helpers ------------------------------------------------------------------------------------


def paid_row(order, *, provider="razorpay", payment_id="pay_REFUND0001") -> Payment:
    return Payment(
        order_id=order.id,
        provider=provider,
        razorpay_payment_id=payment_id if provider == "razorpay" else None,
        amount=order.total,
        currency="INR",
        status="paid",
        paid_at=now_utc(),
    )


@pytest.fixture
def paid_online_order(db_session, member, tea, make_order):
    """An online order the admin confirmed and the member paid through Razorpay."""
    order = make_order(member, [(tea, 24)], status="confirmed", payment_status="paid")
    db_session.add(paid_row(order))
    db_session.flush()
    return order


def mark_paid(client, headers, order, expected, note=None):
    body = {"expected_payment_state": expected}
    if note is not None:
        body["note"] = note
    return client.post(f"/admin/orders/{order.id}/mark-paid", json=body, headers=headers)


def mark_refunded(client, headers, order, expected, note=None):
    body = {"expected_payment_state": expected}
    if note is not None:
        body["note"] = note
    return client.post(f"/admin/orders/{order.id}/mark-refunded", json=body, headers=headers)


def audit_rows(db_session, action: str) -> list[AuditLog]:
    return list(db_session.scalars(select(AuditLog).where(AuditLog.action == action)))


def refund_event(payment_id: str, refund_id: str = "rfnd_TEST0001", amount: int = 491400) -> dict:
    return {
        "event": "refund.processed",
        "payload": {
            "refund": {
                "entity": {
                    "id": refund_id,
                    "payment_id": payment_id,
                    "amount": amount,
                    "currency": "INR",
                    "status": "processed",
                }
            },
            "payment": {"entity": {"id": payment_id, "amount_refunded": amount}},
        },
    }


# ---- mark paid ----------------------------------------------------------------------------------


def test_mark_paid_with_a_stale_state_changes_nothing(
    db_client, db_session, admin_headers, member, tea, make_order
):
    order = make_order(member, [(tea, 24)], status="confirmed", payment_method="credit")

    response = mark_paid(db_client, admin_headers, order, "pending")

    assert response.status_code == 409
    assert response.json()["code"] == STALE
    assert db_session.scalar(select(func.count()).select_from(Payment)) == 0
    assert db_session.scalar(select(func.count()).select_from(Invoice)) == 0
    assert audit_rows(db_session, "payment.mark_paid") == []
    db_session.refresh(order)
    assert order.payment_status == "pending"


def test_an_online_order_that_is_still_placed_cannot_be_marked_paid_by_hand(
    db_client, db_session, admin_headers, member, tea, make_order
):
    order = make_order(member, [(tea, 24)])  # online, placed, pending: the member can still pay

    response = mark_paid(db_client, admin_headers, order, "pending")

    assert response.status_code == 409
    assert response.json()["code"] == NOT_ALLOWED
    assert db_session.scalar(select(func.count()).select_from(Payment)) == 0


def test_an_unpaid_online_order_the_admin_moved_past_placed_can_be_marked_paid_once(
    db_client, db_session, admin, admin_headers, member, tea, make_order
):
    order = make_order(member, [(tea, 24)], status="confirmed")

    response = mark_paid(db_client, admin_headers, order, "pending", note="  Bank transfer  ")

    assert response.status_code == 200, response.text
    body = response.json()
    assert body["payment_state"] == "paid"
    assert body["payment"]["provider"] == "offline"
    assert body["payment"]["note"] == "Bank transfer"
    assert body["invoice"] is not None
    assert db_session.scalar(select(func.count()).select_from(Invoice)) == 1
    row = audit_rows(db_session, "payment.mark_paid")[0]
    assert row.actor_id == admin.id
    assert row.details["order_no"] == order.order_no

    second = mark_paid(db_client, admin_headers, order, "pending")
    assert second.status_code == 409
    assert second.json()["code"] == STALE
    assert len(audit_rows(db_session, "payment.mark_paid")) == 1
    assert db_session.scalar(select(func.count()).select_from(Payment)) == 1


def test_an_online_order_settled_by_hand_gets_an_invoice_that_says_so(
    db_client, db_session, admin_headers, member, tea, make_order
):
    """BE-WR-01: the invoice's payment line follows the real settlement, not the checkout method."""
    order = make_order(member, [(tea, 24)], status="confirmed")
    assert order.payment_method == "online"

    response = mark_paid(db_client, admin_headers, order, "pending")

    assert response.status_code == 200, response.text
    snapshot = db_session.scalars(select(Invoice)).one().snapshot
    assert snapshot["payment"] == {"method": "online", "label": "Paid (settled by the shop)"}


def test_a_cancelled_order_with_no_payment_cannot_be_marked_paid(
    db_client, admin_headers, member, tea, make_order
):
    order = make_order(member, [(tea, 24)], status="cancelled", cancel_reason="admin")

    response = mark_paid(db_client, admin_headers, order, "none")

    assert response.status_code == 409
    assert response.json()["code"] == NOT_ALLOWED


# ---- mark refunded ------------------------------------------------------------------------------


def test_a_paid_online_order_can_be_marked_refunded(
    db_client, db_session, admin, admin_headers, paid_online_order
):
    order = paid_online_order

    response = mark_refunded(db_client, admin_headers, order, "paid", note="Refunded from the app")

    assert response.status_code == 200, response.text
    body = response.json()
    assert body["payment_state"] == "refunded"
    assert body["payment_status"] == "refunded"
    assert body["refunded_at"] is not None
    assert body["payment"]["status"] == "refunded"
    assert body["payment"]["note"] == "Refunded from the app"
    row = audit_rows(db_session, "payment.mark_refunded")[0]
    assert row.actor_id == admin.id
    assert row.entity_id == str(order.id)

    again = mark_refunded(db_client, admin_headers, order, "paid")
    assert again.status_code == 409
    assert again.json()["code"] == STALE
    assert len(audit_rows(db_session, "payment.mark_refunded")) == 1


def test_a_late_payment_on_a_cancelled_order_is_cleared_by_mark_refunded(
    db_client, db_session, admin_headers, member, tea, make_order
):
    order = make_order(member, [(tea, 24)], status="cancelled", cancel_reason="admin")
    late = paid_row(order)
    late.paid_at = now_utc() + timedelta(minutes=5)
    db_session.add(late)
    db_session.flush()

    before = db_client.get(f"/admin/orders/{order.id}", headers=admin_headers).json()
    assert before["needs_review"] is True
    assert before["payment_state"] == "paid"

    response = mark_refunded(db_client, admin_headers, order, "paid")

    assert response.status_code == 200, response.text
    after = response.json()
    assert after["needs_review"] is False
    assert after["payment_state"] == "refunded"
    assert after["status"] == "cancelled"


def test_mark_refunded_needs_a_paid_payment_and_a_current_screen(
    db_client, db_session, admin_headers, member, tea, make_order
):
    unpaid = make_order(member, [(tea, 24)], status="confirmed")

    refused = mark_refunded(db_client, admin_headers, unpaid, "pending")
    assert refused.status_code == 409
    assert refused.json()["code"] == NOT_ALLOWED

    stale = mark_refunded(db_client, admin_headers, unpaid, "paid")
    assert stale.status_code == 409
    assert stale.json()["code"] == STALE
    assert audit_rows(db_session, "payment.mark_refunded") == []


def test_the_note_is_at_most_200_characters_and_blank_means_none(
    db_client, db_session, admin_headers, paid_online_order
):
    order = paid_online_order

    too_long = mark_refunded(db_client, admin_headers, order, "paid", note="x" * 201)
    assert too_long.status_code == 422
    assert db_session.scalars(select(Payment)).one().status == "paid"

    blank = mark_refunded(db_client, admin_headers, order, "paid", note="   ")
    assert blank.status_code == 200
    assert blank.json()["payment"]["note"] is None


def test_unknown_fields_and_states_are_refused(db_client, admin_headers, paid_online_order):
    order = paid_online_order
    extra = db_client.post(
        f"/admin/orders/{order.id}/mark-refunded",
        json={"expected_payment_state": "paid", "amount": "1.00"},
        headers=admin_headers,
    )
    assert extra.status_code == 422
    assert mark_refunded(db_client, admin_headers, order, "maybe").status_code == 422
    missing = db_client.post(
        f"/admin/orders/{order.id}/mark-paid", json={}, headers=admin_headers
    )
    assert missing.status_code == 422


def test_only_an_admin_can_use_the_payment_routes_and_unknown_orders_are_404(
    db_client, admin_headers, member, member_headers, paid_online_order
):
    order = paid_online_order
    headers = member_headers(member)
    for action in (mark_paid, mark_refunded):
        response = action(db_client, headers, order, "paid")
        assert response.status_code == 403
        assert response.json()["code"] == "admin_required"
    for route in ("mark-paid", "mark-refunded"):
        unknown = db_client.post(
            f"/admin/orders/{uuid.uuid4()}/{route}",
            json={"expected_payment_state": "paid"},
            headers=admin_headers,
        )
        assert unknown.status_code == 404


# ---- the refund webhook -------------------------------------------------------------------------


def test_a_signed_refund_processed_event_refunds_the_paid_payment_once(
    db_client, db_session, member, member_headers, paid_online_order
):
    order = paid_online_order

    first = post_event(db_client, refund_event("pay_REFUND0001"))
    second = post_event(db_client, refund_event("pay_REFUND0001"))

    assert first.status_code == 200 and second.status_code == 200
    db_session.refresh(order)
    assert order.payment_status == "refunded"
    payment = db_session.scalars(select(Payment)).one()
    assert payment.status == "refunded"
    assert payment.refunded_at is not None
    rows = audit_rows(db_session, "payment.refunded")
    assert len(rows) == 1
    assert rows[0].actor_id is None
    assert rows[0].details["refund_id"] == "rfnd_TEST0001"
    assert rows[0].details["order_no"] == order.order_no

    seen = db_client.get(f"/orders/{order.id}", headers=member_headers(member)).json()
    assert seen["payment_state"] == "refunded"
    assert seen["refunded_at"] is not None


def test_a_refund_for_an_unknown_or_unpaid_payment_changes_nothing(
    db_client, db_session, member, tea, make_order
):
    unpaid = make_order(member, [(tea, 24)], status="confirmed")
    db_session.add(
        Payment(
            order_id=unpaid.id,
            provider="razorpay",
            razorpay_order_id="order_UNPAID",
            razorpay_payment_id="pay_NEVERPAID",
            amount=unpaid.total,
            currency="INR",
            status="created",
        )
    )
    db_session.flush()

    assert post_event(db_client, refund_event("pay_DOES_NOT_EXIST")).status_code == 200
    assert post_event(db_client, refund_event("pay_NEVERPAID")).status_code == 200

    db_session.refresh(unpaid)
    assert unpaid.payment_status == "pending"
    assert db_session.scalars(select(Payment)).one().status == "created"
    assert audit_rows(db_session, "payment.refunded") == []


def test_a_refund_event_missing_its_ids_is_ignored(db_client, db_session, paid_online_order):
    event = refund_event("pay_REFUND0001")
    del event["payload"]["refund"]["entity"]["id"]

    assert post_event(db_client, event).status_code == 200

    assert db_session.scalars(select(Payment)).one().status == "paid"
    assert audit_rows(db_session, "payment.refunded") == []


def test_an_admin_record_after_a_webhook_refund_is_a_stale_screen(
    db_client, db_session, admin_headers, paid_online_order
):
    order = paid_online_order
    assert post_event(db_client, refund_event("pay_REFUND0001")).status_code == 200

    response = mark_refunded(db_client, admin_headers, order, "paid")

    assert response.status_code == 409
    assert response.json()["code"] == STALE
    assert audit_rows(db_session, "payment.mark_refunded") == []
