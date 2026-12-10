"""Member orders (ORD-01..ORD-04, STK-03, SEC-03, SEC-04, CART-04) on a real test_ schema."""

from __future__ import annotations

from datetime import UTC, datetime
from decimal import Decimal

import pytest
from sqlalchemy import func, select

from app.models import CartItem, Order, StockMovement
from app.services import orders

pytestmark = pytest.mark.db

PLACED_AT = datetime(2026, 12, 10, 10, 0, tzinfo=UTC)


@pytest.fixture(autouse=True)
def frozen_clock(monkeypatch):
    monkeypatch.setattr(orders, "now_utc", lambda: PLACED_AT)


@pytest.fixture
def tea(make_product):
    return make_product(sku="TEA-250", name="Premium Tea", price=Decimal("100.00"))


@pytest.fixture
def rice(make_product):
    return make_product(sku="RIC-BAS", name="Basmati Rice", price=Decimal("95.00"))


@pytest.fixture
def member(make_member):
    return make_member()


@pytest.fixture
def headers(member, member_headers):
    return member_headers(member)


def put_cart(client, headers, product, quantity):
    response = client.put(
        f"/cart/items/{product.id}", json={"quantity": quantity}, headers=headers
    )
    assert response.status_code == 200, response.text


# ---- the tracer: the reference cart becomes ORD/26-27/00001 -----------------------------------


def test_the_reference_cart_becomes_the_first_order_of_2026_27(
    db_client, db_session, headers, tea, rice
):
    put_cart(db_client, headers, tea, 24)
    put_cart(db_client, headers, rice, 24)

    response = db_client.post(
        "/orders",
        json={"delivery_address": "9 Market Road, Madurai", "notes": "Call first"},
        headers={**headers, "Idempotency-Key": "key-0000-0001"},
    )
    assert response.status_code == 201, response.text
    order = response.json()
    assert order["order_no"] == "ORD/26-27/00001"
    assert order["status"] == "placed"
    assert order["payment_method"] == "online"
    assert order["payment_status"] == "pending"
    assert (order["subtotal"], order["gst_total"], order["total"]) == (
        "4680.00", "234.00", "4914.00",
    )
    assert order["delivery_address"] == "9 Market Road, Madurai"
    assert order["notes"] == "Call first"
    assert order["buyer_state_code"] == "33"
    assert order["item_count"] == 2
    assert order["can_cancel"] is True
    assert order["cancelled_at"] is None

    # Stock reserved, one ledger row per line.
    db_session.refresh(tea)
    db_session.refresh(rice)
    assert (tea.stock_qty, rice.stock_qty) == (96, 96)
    movements = db_session.scalars(
        select(StockMovement).where(StockMovement.order_id == order["id"])
    ).all()
    assert sorted((m.reason, m.change, m.stock_after) for m in movements) == [
        ("order_placed", -24, 96),
        ("order_placed", -24, 96),
    ]

    # The cart is spent.
    cart = db_client.get("/cart", headers=headers).json()
    assert cart["lines"] == []

    # The detail shows the snapshot lines.
    detail = db_client.get(f"/orders/{order['id']}", headers=headers)
    assert detail.status_code == 200
    by_name = {line["product_name"]: line for line in detail.json()["items"]}
    assert by_name["Premium Tea"]["sku"] == "TEA-250"
    assert by_name["Premium Tea"]["unit_price"] == "100.00"
    assert by_name["Premium Tea"]["line_gst"] == "120.00"
    assert by_name["Basmati Rice"]["line_total"] == "2394.00"
    assert [line["product_name"] for line in detail.json()["items"]] == [
        "Basmati Rice", "Premium Tea",
    ]
    assert db_session.scalar(select(func.count()).select_from(Order)) == 1
    assert db_session.scalar(select(func.count()).select_from(CartItem)) == 0
