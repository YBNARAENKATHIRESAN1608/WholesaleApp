"""Late payments end to end (PAY-05, D-09).

A payment that proves itself after the sweep cancelled the order is recorded on the payment row,
flagged for the owner and never revives the order or re-reserves its stock. Both proof paths are
driven over HTTP: the signed Razorpay webhook and the checkout page's confirm call. The reference
order is the payment tests' (24 Premium Tea + 24 Basmati Rice, total 4914.00).
"""

from __future__ import annotations

from datetime import timedelta

import pytest
from sqlalchemy import func, select

from app.models import AuditLog, Invoice, OrderItem, Payment, Product
from app.services import order_expiry
from app.services.catalogue import now_utc
from tests import test_payments as shared
from tests.test_admin_payments import mark_refunded
from tests.test_pay_page import confirm_body
from tests.test_payments import captured_event, open_session, post_event, razorpay_order_id_of

pytestmark = pytest.mark.db

seller = shared.seller
reference_order = shared.reference_order


@pytest.fixture
def admin_headers(make_profile, member_headers):
    return member_headers(make_profile(role="admin", username="owner"))


@pytest.fixture
def expired(db_client, db_session, member_headers, reference_order):
    """The reference order, its payment page open, then expired by the sweep.

    Returns ``(member, order, razorpay_order_id, path, stock)``: ``stock`` maps each product id
    to the shelf quantity after the order was cancelled.
    """
    member, order = reference_order
    for item in db_session.scalars(select(OrderItem).where(OrderItem.order_id == order.id)):
        product = db_session.get(Product, item.product_id)
        product.stock_qty = product.stock_qty - item.quantity  # the reservation placement made
    opened = open_session(db_client, member_headers(member), order)
    assert opened.status_code == 201
    razorpay_order_id = razorpay_order_id_of(db_session, order)

    order.placed_at = now_utc() - timedelta(minutes=11)  # the owner's 10 minutes have passed
    db_session.flush()
    assert order_expiry.expire_due_orders(db_session) == 1
    db_session.refresh(order)
    assert order.status == "cancelled" and order.cancel_reason == "expired"
    stock = {
        item.product_id: db_session.get(Product, item.product_id).stock_qty
        for item in db_session.scalars(select(OrderItem).where(OrderItem.order_id == order.id))
    }
    return member, order, razorpay_order_id, opened.json()["path"], stock


def audit_count(db_session, action: str) -> int:
    return db_session.scalar(
        select(func.count()).select_from(AuditLog).where(AuditLog.action == action)
    )


def assert_flagged(db_client, db_session, member_headers, admin_headers, member, order, stock):
    """The effects every late payment has, whichever proof path delivered it."""
    db_session.refresh(order)
    assert order.status == "cancelled"
    assert order.payment_status == "pending"  # the order's own payment status is not rewritten
    payment = db_session.scalars(select(Payment).where(Payment.order_id == order.id)).one()
    assert payment.status == "paid"
    assert payment.paid_at is not None
    for product_id, quantity in stock.items():  # the late payment did not touch the shelf
        assert db_session.get(Product, product_id).stock_qty == quantity
    assert audit_count(db_session, "payment.late") == 1
    assert audit_count(db_session, "payment.paid") == 0
    assert db_session.scalar(select(func.count()).select_from(Invoice)) == 0

    detail = db_client.get(f"/admin/orders/{order.id}", headers=admin_headers).json()
    assert detail["status"] == "cancelled"
    assert detail["needs_review"] is True
    assert detail["needs_review_reason"] == "late_payment"
    assert detail["payment_state"] == "paid"

    listed = db_client.get("/admin/orders?payment=needs_review", headers=admin_headers).json()
    assert [row["id"] for row in listed["items"]] == [str(order.id)]

    dashboard = db_client.get("/admin/dashboard", headers=admin_headers).json()
    assert dashboard["payments_to_review"] == 1

    mine = db_client.get(f"/orders/{order.id}", headers=member_headers(member)).json()
    assert mine["needs_review"] is True
    assert mine["status"] == "cancelled"


def test_a_webhook_after_the_sweep_is_recorded_flagged_and_refundable(
    db_client, db_session, member_headers, admin_headers, expired
):
    member, order, razorpay_order_id, _, stock = expired

    response = post_event(db_client, captured_event(razorpay_order_id))

    assert response.status_code == 200
    assert_flagged(db_client, db_session, member_headers, admin_headers, member, order, stock)

    refunded = mark_refunded(db_client, admin_headers, order, "paid", note="Refunded in Razorpay")

    assert refunded.status_code == 200, refunded.text
    detail = db_client.get(f"/admin/orders/{order.id}", headers=admin_headers).json()
    assert detail["needs_review"] is False
    assert detail["needs_review_reason"] is None
    assert detail["payment_state"] == "refunded"
    assert db_client.get("/admin/dashboard", headers=admin_headers).json()[
        "payments_to_review"
    ] == 0
    listed = db_client.get("/admin/orders?payment=needs_review", headers=admin_headers).json()
    assert listed["items"] == []
    mine = db_client.get(f"/orders/{order.id}", headers=member_headers(member)).json()
    assert mine["needs_review"] is False


def test_a_checkout_confirm_after_the_sweep_is_late_with_the_same_effects(
    db_client, db_session, member_headers, admin_headers, expired
):
    member, order, razorpay_order_id, path, stock = expired

    response = db_client.post(f"{path}/confirm", json=confirm_body(razorpay_order_id))

    assert (response.status_code, response.json()) == (200, {"result": "late"})
    assert_flagged(db_client, db_session, member_headers, admin_headers, member, order, stock)

    refunded = mark_refunded(db_client, admin_headers, order, "paid")
    assert refunded.status_code == 200, refunded.text
    assert db_client.get("/admin/dashboard", headers=admin_headers).json()[
        "payments_to_review"
    ] == 0


def test_a_repeated_webhook_for_a_late_payment_changes_nothing(
    db_client, db_session, member_headers, admin_headers, expired
):
    member, order, razorpay_order_id, _, stock = expired

    assert post_event(db_client, captured_event(razorpay_order_id)).status_code == 200
    assert post_event(db_client, captured_event(razorpay_order_id)).status_code == 200

    assert audit_count(db_session, "payment.late") == 1
    assert_flagged(db_client, db_session, member_headers, admin_headers, member, order, stock)


def test_a_payment_that_wins_the_race_with_the_deadline_is_a_normal_paid_order(
    db_client, db_session, member_headers, reference_order
):
    """The contrast: paid before the sweep ran, the order is simply paid and is never expired."""
    member, order = reference_order
    opened = open_session(db_client, member_headers(member), order)
    razorpay_order_id = razorpay_order_id_of(db_session, order)
    assert opened.status_code == 201
    order.placed_at = now_utc() - timedelta(minutes=11)
    db_session.flush()

    assert post_event(db_client, captured_event(razorpay_order_id)).status_code == 200
    assert order_expiry.expire_due_orders(db_session) == 0

    db_session.refresh(order)
    assert (order.status, order.payment_status) == ("placed", "paid")
    assert audit_count(db_session, "payment.late") == 0
    assert audit_count(db_session, "order.expire") == 0
