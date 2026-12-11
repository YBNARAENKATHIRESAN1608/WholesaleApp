"""Automatic expiry of unpaid online orders (PAY-05, D-08).

Orders are built straight in the database (``make_order``) with a ``placed_at`` in the past; the
member reads go over HTTP, because that is where the opportunistic sweep lives. The background
task is never started here unless a test builds an app for it on purpose.
"""

from __future__ import annotations

from datetime import timedelta
from decimal import Decimal

import pytest
from sqlalchemy import select

from app.models import AuditLog, StockMovement
from app.services.catalogue import now_utc

pytestmark = pytest.mark.db


@pytest.fixture
def member(make_member):
    return make_member()


@pytest.fixture
def tea(make_product):
    return make_product(sku="TEA-250", name="Premium Tea", price=Decimal("100.00"))


# ---- the tracer ---------------------------------------------------------------------------------


def test_an_unpaid_online_order_past_the_timeout_is_cancelled_and_its_stock_returned(
    db_client, db_session, member_headers, member, tea, make_order
):
    tea.stock_qty = 96  # 120 on the shelf, 24 reserved by the order below
    order = make_order(member, [(tea, 24)], placed_at=now_utc() - timedelta(minutes=11))
    db_session.flush()

    response = db_client.get(f"/orders/{order.id}", headers=member_headers(member))

    assert response.status_code == 200
    body = response.json()
    assert body["status"] == "cancelled"
    assert body["cancel_reason"] == "expired"
    assert body["payment_state"] == "none"
    assert body["cancelled_at"] is not None
    db_session.refresh(tea)
    assert tea.stock_qty == 120
    movement = db_session.scalars(
        select(StockMovement).where(StockMovement.order_id == order.id)
    ).one()
    assert (movement.reason, movement.change, movement.stock_after) == ("order_expired", 24, 120)
    assert movement.actor_id is None
    audit = db_session.scalars(select(AuditLog).where(AuditLog.action == "order.expire")).one()
    assert audit.actor_id is None
    assert audit.entity_id == str(order.id)
    assert audit.details["order_no"] == order.order_no
    assert audit.details["timeout_minutes"] == 10
    db_session.refresh(order)
    assert order.status == "cancelled"
