"""Pay later on credit (PAY-04, D-07, D-10) through the real API on a test_ schema.

Reference cart: 24 Premium Tea at 100.00 + 24 Basmati Rice at 95.00, both 5% GST: total 4914.00.
"""

from __future__ import annotations

import uuid
from decimal import Decimal

import pytest
from sqlalchemy import func, select

from app.models import AuditLog, Invoice, Order, Payment, Product, StockMovement
from app.services import numbering
from app.services.catalogue import now_utc
from app.services.invoices import format_invoice_no

pytestmark = pytest.mark.db


# ---- helpers ----------------------------------------------------------------------------------


def first_invoice_no() -> str:
    start_year, _ = numbering.financial_year(now_utc())
    return format_invoice_no("INV", start_year, 1)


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
def headers(member, member_headers):
    return member_headers(member)


@pytest.fixture
def tea(make_product):
    return make_product(sku="TEA-250", name="Premium Tea", price=Decimal("100.00"))


@pytest.fixture
def rice(make_product):
    return make_product(sku="RIC-BAS", name="Basmati Rice", price=Decimal("95.00"))


def put_cart(client, headers, product, quantity):
    response = client.put(
        f"/cart/items/{product.id}", json={"quantity": quantity}, headers=headers
    )
    assert response.status_code == 200, response.text


def fill_cart(client, headers, tea, rice):
    put_cart(client, headers, tea, 24)
    put_cart(client, headers, rice, 24)


def set_credit(client, admin_headers, member, allowed: bool):
    return client.patch(
        f"/admin/members/{member.id}/credit",
        json={"credit_allowed": allowed},
        headers=admin_headers,
    )


def place(client, headers, method: str = "credit", key: str | None = None):
    extra = {"Idempotency-Key": key} if key else {}
    return client.post(
        "/orders", json={"payment_method": method}, headers={**headers, **extra}
    )


def confirm(client, admin_headers, order_id):
    return client.post(
        f"/admin/orders/{order_id}/status", json={"status": "confirmed"}, headers=admin_headers
    )


def audit_count(db_session, action: str, entity_id: str | None = None) -> int:
    stmt = select(func.count()).select_from(AuditLog).where(AuditLog.action == action)
    if entity_id is not None:
        stmt = stmt.where(AuditLog.entity_id == entity_id)
    return db_session.scalar(stmt)


# ---- the tracer: allowed, ordered, confirmed (invoice), settled offline -----------------------


def test_the_owner_allows_credit_the_member_orders_on_credit_and_it_is_settled_offline(
    db_client, db_session, admin, admin_headers, member, headers, tea, rice
):
    assert member.credit_allowed is False

    switched = set_credit(db_client, admin_headers, member, True)
    assert switched.status_code == 200, switched.text
    assert switched.json()["credit_allowed"] is True
    on = db_session.scalars(select(AuditLog).where(AuditLog.action == "member.credit_on")).one()
    assert on.actor_id == admin.id
    assert on.entity_type == "profile"
    assert on.entity_id == str(member.id)
    assert on.details["username"] == member.username
    assert on.details["business_name"] == "Test Traders"

    fill_cart(db_client, headers, tea, rice)
    placed = place(db_client, headers)
    assert placed.status_code == 201, placed.text
    order = placed.json()
    assert order["payment_method"] == "credit"
    assert order["payment_status"] == "pending"
    assert order["payment_state"] == "credit_unpaid"
    assert order["payment_due_at"] is None
    assert order["can_pay"] is False
    assert order["total"] == "4914.00"
    assert db_session.scalar(select(func.count()).select_from(Invoice)) == 0

    # Confirming issues the invoice in the same step (D-10).
    moved = confirm(db_client, admin_headers, order["id"])
    assert moved.status_code == 200, moved.text
    assert moved.json()["invoice"]["number"] == first_invoice_no()
    invoice = db_session.scalars(select(Invoice)).one()
    assert invoice.invoice_no == first_invoice_no()
    assert invoice.snapshot["payment"]["method"] == "credit"
    assert invoice.snapshot["payment"]["label"].startswith("On credit")

    # The owner takes the money at the shop.
    paid = db_client.post(
        f"/admin/orders/{order['id']}/mark-paid",
        json={"note": "Cash received on 12 Dec", "expected_payment_state": "credit_unpaid"},
        headers=admin_headers,
    )
    assert paid.status_code == 200, paid.text
    body = paid.json()
    assert body["payment_state"] == "paid"
    assert body["payment_status"] == "paid"
    assert body["payment"]["provider"] == "offline"
    assert body["payment"]["status"] == "paid"
    assert body["payment"]["note"] == "Cash received on 12 Dec"
    assert body["payment"]["amount"] == "4914.00"
    assert body["invoice"]["number"] == first_invoice_no()  # still the one invoice

    row = db_session.scalars(
        select(AuditLog).where(AuditLog.action == "payment.mark_paid")
    ).one()
    assert row.actor_id == admin.id
    assert row.entity_type == "payment"
    assert row.entity_id == order["id"]
    assert row.details["note"] == "Cash received on 12 Dec"
    assert db_session.scalar(select(func.count()).select_from(Invoice)) == 1


# ---- the credit switch ------------------------------------------------------------------------


def test_credit_is_off_by_default_and_the_member_is_refused_before_any_stock_moves(
    db_client, db_session, member, headers, tea, rice
):
    fill_cart(db_client, headers, tea, rice)
    stock_before = db_session.scalar(select(func.sum(Product.stock_qty)))

    response = place(db_client, headers)

    assert response.status_code == 403
    assert response.json()["code"] == "credit_not_allowed"
    assert db_session.scalar(select(func.count()).select_from(Order)) == 0
    assert db_session.scalar(select(func.count()).select_from(StockMovement)) == 0
    assert db_session.scalar(select(func.sum(Product.stock_qty))) == stock_before
    # The cart is untouched: an online order still works.
    assert place(db_client, headers, "online").status_code == 201


def test_credit_cannot_be_given_to_an_admin_and_unknown_ids_are_404(
    db_client, admin, admin_headers
):
    refused = set_credit(db_client, admin_headers, admin, True)
    assert refused.status_code == 409
    assert refused.json()["code"] == "not_a_member"

    unknown = db_client.patch(
        f"/admin/members/{uuid.uuid4()}/credit",
        json={"credit_allowed": True},
        headers=admin_headers,
    )
    assert unknown.status_code == 404


def test_a_member_token_cannot_switch_credit_and_the_body_is_strict(
    db_client, admin_headers, member, headers
):
    response = set_credit(db_client, headers, member, True)
    assert response.status_code == 403
    assert response.json()["code"] == "admin_required"

    extra = db_client.patch(
        f"/admin/members/{member.id}/credit",
        json={"credit_allowed": True, "role": "admin"},
        headers=admin_headers,
    )
    assert extra.status_code == 422


def test_the_same_value_twice_writes_one_audit_row_and_off_is_audited(
    db_client, db_session, admin_headers, member
):
    assert set_credit(db_client, admin_headers, member, True).status_code == 200
    assert set_credit(db_client, admin_headers, member, True).status_code == 200
    assert audit_count(db_session, "member.credit_on") == 1

    assert set_credit(db_client, admin_headers, member, False).status_code == 200
    assert set_credit(db_client, admin_headers, member, False).status_code == 200
    assert audit_count(db_session, "member.credit_off") == 1
    db_session.refresh(member)
    assert member.credit_allowed is False


# ---- a credit order is never payable online ---------------------------------------------------


def test_a_credit_order_cannot_open_a_payment_session_and_survives_credit_being_turned_off(
    db_client, db_session, admin_headers, member, headers, tea, rice
):
    assert set_credit(db_client, admin_headers, member, True).status_code == 200
    fill_cart(db_client, headers, tea, rice)
    order = place(db_client, headers).json()

    session = db_client.post(
        f"/orders/{order['id']}/payment-session",
        json={"return_url": "wholesale://payment-result"},
        headers=headers,
    )
    assert session.status_code == 409
    assert session.json()["code"] == "not_payable"
    assert db_session.scalar(select(func.count()).select_from(Payment)) == 0

    assert set_credit(db_client, admin_headers, member, False).status_code == 200
    again = db_client.get(f"/orders/{order['id']}", headers=headers)
    assert again.json()["payment_method"] == "credit"
    assert again.json()["payment_state"] == "credit_unpaid"

    # With credit off the member cannot place another one.
    fill_cart(db_client, headers, tea, rice)
    assert place(db_client, headers).status_code == 403


def test_an_idempotent_replay_returns_the_original_order_whatever_method_it_names(
    db_client, db_session, admin_headers, member, headers, tea, rice
):
    assert set_credit(db_client, admin_headers, member, True).status_code == 200
    fill_cart(db_client, headers, tea, rice)
    first = place(db_client, headers, "credit", key="key-credit-0001")
    assert first.status_code == 201

    replay = place(db_client, headers, "online", key="key-credit-0001")
    assert replay.status_code == 200
    assert replay.json()["id"] == first.json()["id"]
    assert replay.json()["payment_method"] == "credit"
    assert db_session.scalar(select(func.count()).select_from(Order)) == 1


def test_an_online_order_is_not_invoiced_by_a_confirm(
    db_client, db_session, admin_headers, member, headers, tea, rice
):
    fill_cart(db_client, headers, tea, rice)
    order = place(db_client, headers, "online").json()
    assert confirm(db_client, admin_headers, order["id"]).status_code == 200
    assert db_session.scalar(select(func.count()).select_from(Invoice)) == 0


def test_an_unknown_payment_method_is_refused(db_client, headers, tea, rice):
    fill_cart(db_client, headers, tea, rice)
    assert place(db_client, headers, "cheque").status_code == 422

