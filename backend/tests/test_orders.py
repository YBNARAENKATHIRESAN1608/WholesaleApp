"""Member orders (ORD-01..ORD-04, STK-03, SEC-03, SEC-04, CART-04) on a real test_ schema."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from decimal import Decimal

import pytest
from sqlalchemy import func, select

from app.models import AuditLog, CartItem, Order, StockMovement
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


# ---- placement: retries, refusals, client money, address ---------------------------------------


def place(client, headers, key=None, **body):
    extra = {"Idempotency-Key": key} if key else {}
    return client.post("/orders", json=body, headers={**headers, **extra})


def order_count(db_session) -> int:
    return db_session.scalar(select(func.count()).select_from(Order))


def test_the_same_key_returns_the_original_order_not_a_second_one(
    db_client, db_session, headers, tea
):
    put_cart(db_client, headers, tea, 24)
    first = place(db_client, headers, "retry-key-0001")
    second = place(db_client, headers, "retry-key-0001")

    assert (first.status_code, second.status_code) == (201, 200)
    assert second.json()["id"] == first.json()["id"]
    assert order_count(db_session) == 1
    db_session.refresh(tea)
    assert tea.stock_qty == 96

    # A different key with the cart now empty is a plain refusal.
    third = place(db_client, headers, "retry-key-0002")
    assert third.status_code == 409
    assert third.json()["code"] == "cart_empty"


def test_an_invalid_idempotency_key_is_refused(db_client, headers, tea):
    put_cart(db_client, headers, tea, 24)
    for key in ("short", "has space in it!", "x" * 65):
        response = place(db_client, headers, key)
        assert response.status_code == 422
        assert response.json()["code"] == "invalid_idempotency_key"


def test_an_empty_cart_is_refused(db_client, headers):
    response = place(db_client, headers)
    assert response.status_code == 409
    assert response.json()["code"] == "cart_empty"


def test_every_failing_line_is_listed_and_nothing_changes(
    db_client, db_session, headers, tea, rice
):
    put_cart(db_client, headers, tea, 24)
    put_cart(db_client, headers, rice, 24)
    tea.is_active = False  # no longer visible to members
    rice.stock_qty = 12  # less than the 24 in the cart, but still at least the minimum
    db_session.flush()

    response = place(db_client, headers, "refused-key-001")
    assert response.status_code == 409
    body = response.json()
    assert body["code"] == "cart_invalid"
    reasons = {item["product_id"]: item["reason"] for item in body["items"]}
    assert reasons == {str(tea.id): "unavailable", str(rice.id): "insufficient_stock"}
    assert all(set(item) == {"product_id", "reason"} for item in body["items"])

    db_session.refresh(tea)
    db_session.refresh(rice)
    assert (tea.stock_qty, rice.stock_qty) == (120, 12)
    assert order_count(db_session) == 0
    assert db_session.scalar(select(func.count()).select_from(CartItem)) == 2
    assert db_session.scalar(select(func.count()).select_from(StockMovement)) == 0


def test_a_refused_placement_does_not_burn_an_order_number(
    db_client, db_session, headers, tea
):
    put_cart(db_client, headers, tea, 24)
    tea.stock_qty = 12
    db_session.flush()
    assert place(db_client, headers).status_code == 409

    tea.stock_qty = 120
    db_session.flush()
    response = place(db_client, headers)
    assert response.status_code == 201
    assert response.json()["order_no"] == "ORD/26-27/00001"


def test_client_sent_prices_and_totals_are_ignored(db_client, headers, tea):
    put_cart(db_client, headers, tea, 24)
    response = place(
        db_client, headers, total="1.00", price="1.00", subtotal="1.00", gst_total="0.00",
        status="confirmed", payment_status="paid",
    )
    assert response.status_code == 201
    order = response.json()
    assert (order["subtotal"], order["gst_total"], order["total"]) == (
        "2400.00", "120.00", "2520.00",
    )
    assert order["items"][0]["unit_price"] == "100.00"
    assert (order["status"], order["payment_status"]) == ("placed", "pending")


def test_the_body_address_wins_and_a_blank_one_uses_the_profile(
    db_client, headers, member, tea, rice
):
    put_cart(db_client, headers, tea, 24)
    first = place(db_client, headers, delivery_address="  12 New Lane, Salem  ", notes="  ")
    assert first.status_code == 201
    assert first.json()["delivery_address"] == "12 New Lane, Salem"
    assert first.json()["notes"] is None

    put_cart(db_client, headers, rice, 24)
    second = place(db_client, headers, delivery_address="   ")
    assert second.status_code == 201
    assert second.json()["delivery_address"] == member.address


def test_no_address_anywhere_is_refused(db_client, db_session, headers, member, tea):
    member.address = None
    db_session.flush()
    put_cart(db_client, headers, tea, 24)
    response = place(db_client, headers)
    assert response.status_code == 422
    assert response.json()["code"] == "address_required"
    assert order_count(db_session) == 0


def test_notes_and_address_are_capped_at_500_characters(db_client, headers, tea):
    put_cart(db_client, headers, tea, 24)
    assert place(db_client, headers, notes="n" * 501).status_code == 422
    assert place(db_client, headers, delivery_address="a" * 501).status_code == 422
    ok = place(db_client, headers, notes="n" * 500, delivery_address="a" * 500)
    assert ok.status_code == 201


def test_an_admin_token_cannot_place_orders(db_client, make_profile, member_headers):
    admin = make_profile(role="admin")
    response = db_client.post("/orders", json={}, headers=member_headers(admin))
    assert response.status_code == 403
    assert response.json()["code"] == "member_required"


# ---- history and detail ------------------------------------------------------------------------


def test_the_list_holds_only_my_orders_newest_first(
    db_client, make_member, make_order, member_headers, headers, member, tea, rice
):
    other = make_member()
    base = datetime(2026, 12, 1, 9, 0, tzinfo=UTC)
    oldest = make_order(member, [(tea, 12)], placed_at=base)
    newest = make_order(member, [(tea, 24), (rice, 12)], placed_at=base + timedelta(days=2))
    middle = make_order(member, [(rice, 12)], placed_at=base + timedelta(days=1))
    make_order(other, [(tea, 12)], placed_at=base + timedelta(days=3))

    response = db_client.get("/orders", headers=headers)
    assert response.status_code == 200
    page = response.json()
    assert (page["page"], page["page_size"], page["total"]) == (1, 20, 3)
    assert [row["order_no"] for row in page["items"]] == [
        newest.order_no, middle.order_no, oldest.order_no,
    ]
    first = page["items"][0]
    assert first["item_count"] == 2
    assert first["total"] == "3717.00"
    assert set(first) == {
        "id", "order_no", "status", "payment_method", "payment_status", "payment_state",
        "needs_review", "cancel_reason", "total", "item_count", "placed_at",
    }

    paged = db_client.get("/orders?page=2&page_size=2", headers=headers).json()
    assert [row["order_no"] for row in paged["items"]] == [oldest.order_no]
    assert paged["total"] == 3


def test_detail_shows_status_timeline_and_totals(db_client, make_order, headers, member, tea):
    order = make_order(member, [(tea, 24)], status="dispatched")
    detail = db_client.get(f"/orders/{order.id}", headers=headers).json()
    assert detail["status"] == "dispatched"
    assert detail["can_cancel"] is False
    assert detail["confirmed_at"] and detail["packed_at"] and detail["dispatched_at"]
    assert detail["delivered_at"] is None and detail["cancelled_at"] is None
    assert detail["total"] == "2520.00"


# ---- cancel ------------------------------------------------------------------------------------


def test_cancel_while_placed_puts_the_stock_back(
    db_client, db_session, headers, member, tea, rice
):
    put_cart(db_client, headers, tea, 24)
    put_cart(db_client, headers, rice, 36)
    order = place(db_client, headers).json()
    db_session.refresh(tea)
    db_session.refresh(rice)
    assert (tea.stock_qty, rice.stock_qty) == (96, 84)

    response = db_client.post(f"/orders/{order['id']}/cancel", headers=headers)
    assert response.status_code == 200, response.text
    cancelled = response.json()
    assert cancelled["status"] == "cancelled"
    assert cancelled["cancelled_at"] is not None
    assert cancelled["can_cancel"] is False

    db_session.refresh(tea)
    db_session.refresh(rice)
    assert (tea.stock_qty, rice.stock_qty) == (120, 120)
    returned = db_session.scalars(
        select(StockMovement).where(
            StockMovement.order_id == order["id"], StockMovement.reason == "order_cancelled"
        )
    ).all()
    assert sorted((m.change, m.stock_after) for m in returned) == [(24, 120), (36, 120)]
    audit = db_session.scalars(select(AuditLog).where(AuditLog.action == "order.cancel")).all()
    assert len(audit) == 1
    assert audit[0].entity_id == order["id"]
    assert audit[0].actor_id == member.id
    assert audit[0].details["by"] == "member"


def test_a_second_cancel_is_refused_and_stock_is_not_returned_twice(
    db_client, db_session, headers, tea
):
    put_cart(db_client, headers, tea, 24)
    order = place(db_client, headers).json()
    assert db_client.post(f"/orders/{order['id']}/cancel", headers=headers).status_code == 200

    again = db_client.post(f"/orders/{order['id']}/cancel", headers=headers)
    assert again.status_code == 409
    assert again.json()["code"] == "invalid_transition"
    db_session.refresh(tea)
    assert tea.stock_qty == 120


def test_a_confirmed_order_cannot_be_cancelled_by_the_member(
    db_client, db_session, make_order, headers, member, tea
):
    order = make_order(member, [(tea, 24)], status="confirmed")
    response = db_client.post(f"/orders/{order.id}/cancel", headers=headers)
    assert response.status_code == 409
    assert response.json()["code"] == "invalid_transition"
    db_session.refresh(order)
    assert order.status == "confirmed"


# ---- isolation ---------------------------------------------------------------------------------


@pytest.fixture
def theirs(make_member, make_order, tea):
    """An order of another member."""
    return make_order(make_member(), [(tea, 24)])


def test_another_members_order_detail_is_404(db_client, headers, theirs):
    response = db_client.get(f"/orders/{theirs.id}", headers=headers)
    assert response.status_code == 404
    assert response.json()["code"] == "not_found"


def test_another_members_order_cannot_be_cancelled(db_client, db_session, headers, theirs):
    response = db_client.post(f"/orders/{theirs.id}/cancel", headers=headers)
    assert response.status_code == 404
    assert response.json()["code"] == "not_found"
    db_session.refresh(theirs)
    assert theirs.status == "placed"  # untouched


def test_another_members_order_cannot_be_reordered(db_client, headers, theirs):
    response = db_client.post(f"/cart/reorder/{theirs.id}", headers=headers)
    assert response.status_code == 404
    assert response.json()["code"] == "not_found"
    assert db_client.get("/cart", headers=headers).json()["lines"] == []


def test_an_unknown_order_id_looks_the_same(db_client, headers):
    response = db_client.get("/orders/00000000-0000-0000-0000-000000000000", headers=headers)
    assert (response.status_code, response.json()["code"]) == (404, "not_found")


# ---- reorder -----------------------------------------------------------------------------------


def test_reorder_copies_valid_lines_and_reports_the_rest(
    db_client, db_session, make_product, make_order, headers, member, tea, rice
):
    hidden = make_product(sku="HID-1", name="Hidden Item")
    moved = make_product(sku="MOV-1", name="Rule Changed Item")
    gone = make_product(sku="GON-1", name="Sold Out Item")
    short = make_product(sku="SHT-1", name="Short Stock Item", stock_qty=24)
    order = make_order(
        member,
        [(tea, 24), (rice, 24), (hidden, 12), (moved, 24), (gone, 12), (short, 48)],
    )
    put_cart(db_client, headers, tea, 36)  # already in the cart with more than ordered
    hidden.is_active = False
    moved.moq = 50  # 24 is now below the minimum
    gone.stock_qty = 0
    db_session.flush()

    response = db_client.post(f"/cart/reorder/{order.id}", headers=headers)
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["added"] == 3
    skipped = {item["product_id"]: item for item in body["skipped"]}
    assert {pid: item["reason"] for pid, item in skipped.items()} == {
        str(hidden.id): "unavailable",
        str(moved.id): "quantity_rules_changed",
        str(gone.id): "out_of_stock",
        str(short.id): "reduced",
    }
    assert skipped[str(hidden.id)]["name"] == "Hidden Item"
    lines = {line["name"]: line["quantity"] for line in body["cart"]["lines"]}
    # max(existing, ordered); the short line is clamped to the stock it can be supplied from
    assert lines == {"Premium Tea": 36, "Basmati Rice": 24, "Short Stock Item": 24}
    assert body["cart"]["has_issues"] is False


# ---- sanity: the audit row for a placement -----------------------------------------------------


def test_placement_writes_one_audit_row(db_client, db_session, headers, member, tea):
    put_cart(db_client, headers, tea, 24)
    order = place(db_client, headers).json()
    rows = db_session.scalars(select(AuditLog).where(AuditLog.action == "order.place")).all()
    assert len(rows) == 1
    assert rows[0].entity_id == order["id"]
    assert rows[0].actor_id == member.id
    assert rows[0].details["order_no"] == order["order_no"]
