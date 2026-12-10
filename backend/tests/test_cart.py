"""The server-side cart (CART-01..CART-03, SEC-03, SEC-04, STK-02) on a real test_ schema."""

from __future__ import annotations

from decimal import Decimal

import pytest

from app.services import money

pytestmark = pytest.mark.db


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


def _put(client, headers, product, quantity, **extra):
    return client.put(
        f"/cart/items/{product.id}", json={"quantity": quantity, **extra}, headers=headers
    )


# ---- the tracer: the reference cart of the roadmap ---------------------------------------------


def test_reference_cart_is_priced_on_the_server(db_client, headers, tea, rice):
    assert _put(db_client, headers, tea, 24).status_code == 200
    assert _put(db_client, headers, rice, 24).status_code == 200

    response = db_client.get("/cart", headers=headers)
    assert response.status_code == 200
    cart = response.json()
    assert cart["subtotal"] == "4680.00"
    assert cart["gst_total"] == "234.00"
    assert cart["total"] == "4914.00"
    assert cart["item_count"] == 2
    assert cart["has_issues"] is False
    by_name = {line["name"]: line for line in cart["lines"]}
    assert by_name["Premium Tea"]["line_gst"] == "120.00"
    assert by_name["Basmati Rice"]["line_gst"] == "114.00"
    assert by_name["Premium Tea"]["price"] == "100.00"
    assert by_name["Premium Tea"]["gst_rate"] == "5.00"
    # Lines come back ordered by product name.
    assert [line["name"] for line in cart["lines"]] == ["Basmati Rice", "Premium Tea"]


def test_an_empty_cart_is_zero(db_client, headers):
    cart = db_client.get("/cart", headers=headers).json()
    assert cart["lines"] == []
    assert (cart["item_count"], cart["subtotal"], cart["gst_total"], cart["total"]) == (
        0, "0.00", "0.00", "0.00",
    )
    assert cart["has_issues"] is False


# ---- money -------------------------------------------------------------------------------------


def test_half_a_paisa_of_gst_rounds_up():
    subtotal, gst, total = money.line_amounts(Decimal("0.10"), 1, Decimal("5.00"))
    assert (subtotal, gst, total) == (Decimal("0.10"), Decimal("0.01"), Decimal("0.11"))
