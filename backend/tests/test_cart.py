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


# ---- quantity rules (CART-01, D-20) ------------------------------------------------------------


@pytest.mark.parametrize(
    ("quantity", "status", "code"),
    [
        (11, 422, "below_minimum"),
        (18, 422, "off_step"),
        (36, 200, None),
        (12, 200, None),
        (0, 422, "validation_error"),
        (-12, 422, "validation_error"),
        (1_000_001, 422, "validation_error"),
    ],
)
def test_quantity_rules(db_client, headers, tea, quantity, status, code):
    response = _put(db_client, headers, tea, quantity)
    assert response.status_code == status
    if code:
        assert response.json()["code"] == code


def test_a_changed_quantity_replaces_the_old_one(db_client, headers, tea):
    _put(db_client, headers, tea, 24)
    cart = _put(db_client, headers, tea, 36).json()
    assert [line["quantity"] for line in cart["lines"]] == [36]
    assert cart["subtotal"] == "3600.00"


# ---- stock refusals (STK-02) ------------------------------------------------------------------


def test_an_out_of_stock_product_is_refused(db_client, headers, make_product):
    product = make_product(stock_qty=11)  # below its MOQ of 12
    response = _put(db_client, headers, product, 12)
    assert response.status_code == 409
    assert response.json()["code"] == "out_of_stock"
    assert "11" not in response.text


def test_more_than_the_stock_is_refused_without_the_number(db_client, headers, make_product):
    product = make_product(stock_qty=30)
    response = _put(db_client, headers, product, 36)
    assert response.status_code == 409
    assert response.json()["code"] == "insufficient_stock"
    assert "30" not in response.text
    assert _put(db_client, headers, product, 24).status_code == 200


def test_hidden_and_unknown_products_are_not_found(db_client, headers, make_product):
    hidden = make_product(is_active=False)
    response = _put(db_client, headers, hidden, 12)
    assert (response.status_code, response.json()["code"]) == (404, "not_found")

    unknown = "00000000-0000-4000-8000-000000000000"
    response = db_client.put(f"/cart/items/{unknown}", json={"quantity": 12}, headers=headers)
    assert (response.status_code, response.json()["code"]) == (404, "not_found")


def test_a_product_in_a_hidden_category_is_not_found(
    db_client, headers, make_product, db_session
):
    from app.models import Category

    product = make_product()
    db_session.get(Category, product.category_id).is_active = False
    db_session.flush()
    assert _put(db_client, headers, product, 12).status_code == 404


# ---- the client never sets money (SEC-04, D-19) ------------------------------------------------


def test_client_sent_money_is_ignored(db_client, headers, tea):
    response = _put(db_client, headers, tea, 24, price="1.00", total="1.00", gst_rate="0")
    assert response.status_code == 200
    line = response.json()["lines"][0]
    assert line["price"] == "100.00"
    assert line["gst_rate"] == "5.00"
    assert line["line_total"] == "2520.00"
    assert response.json()["total"] == "2520.00"


# ---- remove and clear (CART-02) ----------------------------------------------------------------


def test_delete_removes_only_that_line(db_client, headers, tea, rice):
    _put(db_client, headers, tea, 24)
    _put(db_client, headers, rice, 24)
    response = db_client.delete(f"/cart/items/{tea.id}", headers=headers)
    assert response.status_code == 200
    assert [line["name"] for line in response.json()["lines"]] == ["Basmati Rice"]
    assert response.json()["total"] == "2394.00"
    # A line that is already gone is not an error.
    assert db_client.delete(f"/cart/items/{tea.id}", headers=headers).status_code == 200


def test_clear_empties_the_cart(db_client, headers, tea, rice):
    _put(db_client, headers, tea, 24)
    _put(db_client, headers, rice, 24)
    response = db_client.delete("/cart", headers=headers)
    assert response.status_code == 200
    body = response.json()
    assert body["lines"] == []
    assert (body["item_count"], body["subtotal"], body["gst_total"], body["total"]) == (
        0, "0.00", "0.00", "0.00",
    )
    assert db_client.get("/cart", headers=headers).json()["lines"] == []


# ---- issues are computed from today's product data ---------------------------------------------


def test_a_hidden_product_becomes_an_unavailable_line(db_client, headers, tea, db_session):
    _put(db_client, headers, tea, 24)
    tea.is_active = False
    db_session.flush()
    cart = db_client.get("/cart", headers=headers).json()
    assert cart["lines"][0]["issues"] == ["unavailable"]
    assert cart["has_issues"] is True


def test_lowered_stock_shows_insufficient_stock(db_client, headers, tea, db_session):
    _put(db_client, headers, tea, 36)
    tea.stock_qty = 24
    db_session.flush()
    cart = db_client.get("/cart", headers=headers).json()
    assert cart["lines"][0]["issues"] == ["insufficient_stock"]
    assert cart["has_issues"] is True


def test_zero_stock_shows_out_of_stock_only(db_client, headers, tea, db_session):
    _put(db_client, headers, tea, 24)
    tea.stock_qty = 0
    db_session.flush()
    line = db_client.get("/cart", headers=headers).json()["lines"][0]
    assert line["stock_status"] == "out_of_stock"
    assert line["issues"] == ["out_of_stock"]


def test_a_changed_moq_or_step_flags_the_saved_quantity(db_client, headers, tea, db_session):
    _put(db_client, headers, tea, 24)
    tea.moq = 30
    db_session.flush()
    assert db_client.get("/cart", headers=headers).json()["lines"][0]["issues"] == [
        "below_minimum"
    ]
    tea.moq = 12
    tea.qty_step = 5
    db_session.flush()
    assert db_client.get("/cart", headers=headers).json()["lines"][0]["issues"] == ["off_step"]


def test_no_cart_response_exposes_the_stock_number(db_client, headers, tea):
    for response in (
        _put(db_client, headers, tea, 24),
        db_client.get("/cart", headers=headers),
    ):
        assert "stock_qty" not in response.text
        for line in response.json()["lines"]:
            assert not [key for key in line if "stock" in key and key != "stock_status"]


# ---- isolation (SEC-03, D-10) and the server-side cart (CART-02) -------------------------------


def test_one_member_never_touches_another_members_cart(
    db_client, headers, member_headers, make_member, tea
):
    _put(db_client, headers, tea, 24)
    other = member_headers(make_member())

    assert db_client.get("/cart", headers=other).json()["lines"] == []
    _put(db_client, other, tea, 12)
    assert db_client.delete(f"/cart/items/{tea.id}", headers=other).status_code == 200
    assert db_client.delete("/cart", headers=other).status_code == 200

    mine = db_client.get("/cart", headers=headers).json()
    assert [line["quantity"] for line in mine["lines"]] == [24]


def test_a_new_login_sees_the_same_cart(db_client, member, member_headers, tea):
    _put(db_client, member_headers(member), tea, 24)
    again = db_client.get("/cart", headers=member_headers(member)).json()
    assert [line["quantity"] for line in again["lines"]] == [24]


def test_an_admin_token_is_refused_on_every_cart_route(
    db_client, make_profile, member_headers, tea
):
    admin = make_profile(role="admin")
    admin_headers = member_headers(admin)
    responses = [
        db_client.get("/cart", headers=admin_headers),
        db_client.put(f"/cart/items/{tea.id}", json={"quantity": 12}, headers=admin_headers),
        db_client.delete(f"/cart/items/{tea.id}", headers=admin_headers),
        db_client.delete("/cart", headers=admin_headers),
    ]
    for response in responses:
        assert response.status_code == 403
        assert response.json()["code"] == "member_required"


def test_cart_routes_need_a_login(db_client, tea):
    assert db_client.get("/cart").status_code == 401
    assert db_client.put(f"/cart/items/{tea.id}", json={"quantity": 12}).status_code == 401
