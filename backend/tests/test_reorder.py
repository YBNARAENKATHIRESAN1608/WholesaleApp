"""Reorder into the cart (ORD-04) on a real test_ schema: short stock is clamped, not skipped."""

from __future__ import annotations

from decimal import Decimal

import pytest

from app.services import cart as cart_service

pytestmark = pytest.mark.db


@pytest.fixture
def tea(make_product):
    return make_product(sku="TEA-250", name="Premium Tea", price=Decimal("100.00"))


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


def reorder(client, headers, order):
    return client.post(f"/cart/reorder/{order.id}", headers=headers)


def cart_lines(client, headers):
    lines = client.get("/cart", headers=headers).json()["lines"]
    return {line["name"]: line["quantity"] for line in lines}


# ---- the pure helper ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("stock_qty", "moq", "qty_step", "expected"),
    [
        (30, 12, 12, 24),
        (120, 12, 12, 120),
        (12, 12, 12, 12),
        (23, 12, 12, 12),
        (27, 10, 5, 25),
        (7, 5, 5, 5),
        (5_000_000, 1, 1, 1_000_000),  # the MAX_QTY cap
    ],
)
def test_largest_valid_quantity(stock_qty, moq, qty_step, expected):
    assert cart_service.largest_valid_quantity(stock_qty, moq, qty_step) == expected


# ---- the clamp ---------------------------------------------------------------------------------


def test_short_stock_is_added_at_the_largest_valid_amount_and_reported_reduced(
    db_client, db_session, make_product, make_order, headers, member
):
    short = make_product(sku="SHT-1", name="Short Item", stock_qty=30)
    order = make_order(member, [(short, 48)])

    response = reorder(db_client, headers, order)

    assert response.status_code == 200, response.text
    body = response.json()
    assert body["added"] == 1
    assert body["skipped"] == [
        {"product_id": str(short.id), "name": "Short Item", "reason": "reduced"}
    ]
    assert cart_lines(db_client, headers) == {"Short Item": 24}
    assert body["cart"]["has_issues"] is False


def test_the_clamp_respects_the_minimum_and_the_pack_step(
    db_client, db_session, make_product, make_order, headers, member
):
    odd = make_product(sku="ODD-1", name="Odd Pack", moq=10, qty_step=5, stock_qty=27)
    order = make_order(member, [(odd, 40)])

    body = reorder(db_client, headers, order).json()

    assert cart_lines(db_client, headers) == {"Odd Pack": 25}
    assert [item["reason"] for item in body["skipped"]] == ["reduced"]


def test_a_cart_line_already_above_stock_comes_down_to_what_can_be_supplied(
    db_client, db_session, make_order, headers, member, tea
):
    order = make_order(member, [(tea, 24)])
    put_cart(db_client, headers, tea, 60)
    tea.stock_qty = 30
    db_session.flush()

    body = reorder(db_client, headers, order).json()

    assert cart_lines(db_client, headers) == {"Premium Tea": 24}
    assert [item["reason"] for item in body["skipped"]] == ["reduced"]
    assert body["cart"]["has_issues"] is False


def test_a_line_is_skipped_only_when_even_the_minimum_cannot_be_met(
    db_client, db_session, make_product, make_order, headers, member
):
    gone = make_product(sku="GON-1", name="Nearly Gone", stock_qty=5)
    order = make_order(member, [(gone, 12)])

    body = reorder(db_client, headers, order).json()

    assert body["added"] == 0
    assert [item["reason"] for item in body["skipped"]] == ["out_of_stock"]
    assert cart_lines(db_client, headers) == {}


# ---- the rules that stay -----------------------------------------------------------------------


def test_a_second_reorder_does_not_double_the_quantities(
    db_client, db_session, make_order, headers, member, tea
):
    order = make_order(member, [(tea, 24)])

    reorder(db_client, headers, order)
    reorder(db_client, headers, order)

    assert cart_lines(db_client, headers) == {"Premium Tea": 24}


def test_lines_are_priced_at_todays_price(
    db_client, db_session, make_order, headers, member, tea
):
    order = make_order(member, [(tea, 24)])
    tea.price = Decimal("120.00")
    db_session.flush()

    line = reorder(db_client, headers, order).json()["cart"]["lines"][0]

    assert line["price"] == "120.00"
    assert line["line_subtotal"] == "2880.00"


def test_a_cancelled_order_can_be_reordered(
    db_client, db_session, make_order, headers, member, tea
):
    order = make_order(member, [(tea, 24)], status="cancelled")

    response = reorder(db_client, headers, order)

    assert response.status_code == 200, response.text
    assert cart_lines(db_client, headers) == {"Premium Tea": 24}


def test_reorder_without_a_login_is_refused(db_client, make_order, member, tea):
    order = make_order(member, [(tea, 24)])

    response = db_client.post(f"/cart/reorder/{order.id}")

    assert response.status_code == 401
