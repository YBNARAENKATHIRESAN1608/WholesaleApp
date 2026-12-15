"""Admin orders API (ORD-05, ORD-06, NTF-02 counters, STK-03) on a real test_ schema."""

from __future__ import annotations

import csv
import io
import re
from datetime import UTC, datetime
from decimal import Decimal

import pytest
from sqlalchemy import func, select

from app.models import AuditLog, StockMovement
from app.models.profile import AccountRequest
from app.services import order_states

pytestmark = pytest.mark.db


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


# ---- the tracer: the owner opens a placed order and confirms it -------------------------------


def test_the_owner_opens_a_placed_order_and_confirms_it(
    db_client, db_session, admin, admin_headers, member, member_headers, make_order, tea
):
    order = make_order(member, [(tea, 24)])

    detail = db_client.get(f"/admin/orders/{order.id}", headers=admin_headers)
    assert detail.status_code == 200, detail.text
    body = detail.json()
    assert body["order_no"] == order.order_no
    assert body["status"] == "placed"
    assert body["allowed_next"] == ["confirmed", "cancelled"]
    assert body["member"]["username"] == member.username
    assert body["member"]["business_name"] == "Test Traders"
    assert body["items"][0]["sku"] == "TEA-250"
    assert body["confirmed_at"] is None

    moved = db_client.post(
        f"/admin/orders/{order.id}/status", json={"status": "confirmed"}, headers=admin_headers
    )
    assert moved.status_code == 200, moved.text
    after = moved.json()
    assert after["status"] == "confirmed"
    assert after["confirmed_at"] is not None
    assert after["allowed_next"] == ["packed", "cancelled"]

    rows = db_session.scalars(
        select(AuditLog).where(
            AuditLog.action == "order.status", AuditLog.entity_id == str(order.id)
        )
    ).all()
    assert len(rows) == 1
    assert rows[0].actor_id == admin.id
    assert rows[0].details["from"] == "placed"
    assert rows[0].details["to"] == "confirmed"


def test_a_member_token_is_refused_on_the_admin_order_routes(
    db_client, member, member_headers, make_order, tea
):
    order = make_order(member, [(tea, 12)])
    headers = member_headers(member)
    for response in (
        db_client.get(f"/admin/orders/{order.id}", headers=headers),
        db_client.post(
            f"/admin/orders/{order.id}/status", json={"status": "confirmed"}, headers=headers
        ),
    ):
        assert response.status_code == 403
        assert response.json()["code"] == "admin_required"


def test_no_token_is_401_on_the_admin_order_routes(db_client, member, make_order, tea):
    order = make_order(member, [(tea, 12)])
    assert db_client.get(f"/admin/orders/{order.id}").status_code == 401
    assert (
        db_client.post(f"/admin/orders/{order.id}/status", json={"status": "confirmed"}).status_code
        == 401
    )


def test_an_unknown_order_is_404(db_client, admin_headers):
    missing = "00000000-0000-0000-0000-000000000000"
    assert db_client.get(f"/admin/orders/{missing}", headers=admin_headers).status_code == 404
    response = db_client.post(
        f"/admin/orders/{missing}/status", json={"status": "confirmed"}, headers=admin_headers
    )
    assert response.status_code == 404
    assert response.json()["code"] == "not_found"


def test_an_extra_field_in_the_status_body_is_refused(
    db_client, admin_headers, member, make_order, tea
):
    order = make_order(member, [(tea, 12)])
    response = db_client.post(
        f"/admin/orders/{order.id}/status",
        json={"status": "confirmed", "total": "1.00"},
        headers=admin_headers,
    )
    assert response.status_code == 422



# ---- every (from, to) pair ----------------------------------------------------------------------

STATUSES = ("placed", "confirmed", "packed", "dispatched", "delivered", "cancelled")
PAIRS = [(a, b) for a in STATUSES for b in STATUSES]


@pytest.mark.parametrize(("current", "target"), PAIRS)
def test_every_status_pair(
    db_client, db_session, admin_headers, member, make_order, tea, current, target
):
    order = make_order(member, [(tea, 12)], status=current)
    column = order_states.TIMESTAMP_FIELD.get(target)
    stamp_before = getattr(order, column) if column else None

    response = db_client.post(
        f"/admin/orders/{order.id}/status", json={"status": target}, headers=admin_headers
    )

    db_session.refresh(order)
    if target in order_states.TRANSITIONS[current]:
        assert response.status_code == 200, response.text
        assert response.json()["status"] == target
        assert order.status == target
        assert getattr(order, column) is not None
    else:
        assert response.status_code == 409
        assert response.json()["code"] == "invalid_transition"
        assert order.status == current
        if column:
            assert getattr(order, column) == stamp_before


def test_a_refused_move_writes_no_audit_row(
    db_client, db_session, admin_headers, member, make_order, tea
):
    order = make_order(member, [(tea, 12)], status="delivered")
    response = db_client.post(
        f"/admin/orders/{order.id}/status", json={"status": "placed"}, headers=admin_headers
    )
    assert response.status_code == 409
    count = db_session.scalar(
        select(func.count()).select_from(AuditLog).where(AuditLog.entity_id == str(order.id))
    )
    assert count == 0


# ---- admin cancel puts the stock back (STK-03) -------------------------------------------------


@pytest.mark.parametrize("current", ["placed", "confirmed"])
def test_admin_cancel_restores_stock_with_one_movement_per_line(
    db_client, db_session, admin, admin_headers, member, make_order, make_product, tea, current
):
    rice = make_product(sku="RIC-BAS", name="Basmati Rice", price=Decimal("95.00"))
    order = make_order(member, [(tea, 24), (rice, 12)], status=current)
    tea.stock_qty -= 24  # what placement did to the shelf
    rice.stock_qty -= 12
    db_session.flush()

    response = db_client.post(
        f"/admin/orders/{order.id}/status", json={"status": "cancelled"}, headers=admin_headers
    )
    assert response.status_code == 200, response.text
    assert response.json()["status"] == "cancelled"
    assert response.json()["cancelled_at"] is not None
    assert response.json()["allowed_next"] == []

    db_session.refresh(tea)
    db_session.refresh(rice)
    assert (tea.stock_qty, rice.stock_qty) == (120, 120)
    movements = db_session.scalars(
        select(StockMovement).where(StockMovement.order_id == order.id)
    ).all()
    assert sorted((m.reason, m.change) for m in movements) == [
        ("order_cancelled", 12),
        ("order_cancelled", 24),
    ]
    assert {m.actor_id for m in movements} == {admin.id}


def test_admin_cancel_from_packed_is_refused_and_stock_stays(
    db_client, db_session, admin_headers, member, make_order, tea
):
    order = make_order(member, [(tea, 24)], status="packed")
    tea.stock_qty -= 24
    db_session.flush()
    response = db_client.post(
        f"/admin/orders/{order.id}/status", json={"status": "cancelled"}, headers=admin_headers
    )
    assert response.status_code == 409
    assert response.json()["code"] == "invalid_transition"
    db_session.refresh(tea)
    assert tea.stock_qty == 96


# ---- the list and its filters ------------------------------------------------------------------


def at(day: int, hour: int, minute: int = 0, month: int = 12) -> datetime:
    return datetime(2026, month, day, hour, minute, tzinfo=UTC)


@pytest.fixture
def two_members(make_member):
    alpha = make_member(username="alpha", business_name="Alpha Stores")
    beta = make_member(username="beta", business_name="Beta 100% Traders")
    return alpha, beta


def listing(client, headers, **params):
    response = client.get("/admin/orders", params=params, headers=headers)
    return response


def order_ids(response):
    assert response.status_code == 200, response.text
    return [row["id"] for row in response.json()["items"]]


def test_the_list_row_has_the_contract_fields(
    db_client, admin_headers, two_members, make_order, tea
):
    alpha, _ = two_members
    order = make_order(alpha, [(tea, 24)])
    response = listing(db_client, admin_headers)
    assert response.status_code == 200
    page = response.json()
    assert (page["page"], page["page_size"], page["total"]) == (1, 25, 1)
    row = page["items"][0]
    assert set(row) == {
        "id", "order_no", "status", "payment_method", "payment_status", "payment_state",
        "needs_review", "invoice_number", "total", "item_count", "placed_at", "member_id",
        "username", "business_name",
    }
    assert row["id"] == str(order.id)
    assert row["username"] == "alpha"
    assert row["business_name"] == "Alpha Stores"
    assert row["item_count"] == 1
    assert row["total"] == "2520.00"


def test_the_default_sort_is_newest_first_and_pages_are_25(
    db_client, admin_headers, two_members, make_order, tea
):
    alpha, _ = two_members
    older = make_order(alpha, [(tea, 12)], placed_at=at(1, 10))
    newer = make_order(alpha, [(tea, 12)], placed_at=at(2, 10))
    assert order_ids(listing(db_client, admin_headers)) == [str(newer.id), str(older.id)]
    for day in range(3, 30):
        make_order(alpha, [(tea, 12)], placed_at=at(day, 10))
    first = listing(db_client, admin_headers).json()
    assert (len(first["items"]), first["total"]) == (25, 29)
    assert len(listing(db_client, admin_headers, page=2).json()["items"]) == 4


def test_filter_by_status_and_member(db_client, admin_headers, two_members, make_order, tea):
    alpha, beta = two_members
    placed = make_order(alpha, [(tea, 12)])
    confirmed = make_order(beta, [(tea, 12)], status="confirmed")
    assert order_ids(listing(db_client, admin_headers, status="placed")) == [str(placed.id)]
    assert order_ids(listing(db_client, admin_headers, status="confirmed")) == [str(confirmed.id)]
    assert order_ids(listing(db_client, admin_headers, member_id=str(beta.id))) == [
        str(confirmed.id)
    ]
    assert listing(db_client, admin_headers, status="shipped").status_code == 422


def test_search_matches_order_number_username_and_business(
    db_client, admin_headers, two_members, make_order, tea
):
    alpha, beta = two_members
    first = make_order(alpha, [(tea, 12)], placed_at=at(1, 10))
    second = make_order(beta, [(tea, 12)], placed_at=at(2, 10))
    # Part of an order number matches too (the sequence part, here "00001" and "00002").
    assert order_ids(listing(db_client, admin_headers, q=first.order_no[-5:])) == [
        str(first.id)
    ]
    assert order_ids(listing(db_client, admin_headers, q=first.order_no)) == [str(first.id)]
    assert order_ids(listing(db_client, admin_headers, q="alph")) == [str(first.id)]
    assert order_ids(listing(db_client, admin_headers, q="TRADERS")) == [str(second.id)]
    assert order_ids(listing(db_client, admin_headers, q="nobody-here")) == []


def test_a_percent_sign_in_the_search_is_literal(
    db_client, admin_headers, two_members, make_order, tea
):
    alpha, beta = two_members
    make_order(alpha, [(tea, 12)])
    second = make_order(beta, [(tea, 12)])
    assert order_ids(listing(db_client, admin_headers, q="%")) == [str(second.id)]
    assert order_ids(listing(db_client, admin_headers, q="_")) == []


def test_the_date_range_is_in_india_days(db_client, admin_headers, two_members, make_order, tea):
    alpha, _ = two_members
    # 2026-12-09T19:00Z is 10 Dec 00:30 IST.
    just_after_midnight = make_order(alpha, [(tea, 12)], placed_at=at(9, 19))
    # 2026-12-10T18:29Z is 10 Dec 23:59 IST; 18:30Z is already 11 Dec.
    last_minute = make_order(alpha, [(tea, 12)], placed_at=at(10, 18, 29))
    next_day = make_order(alpha, [(tea, 12)], placed_at=at(10, 18, 30))
    day_before = make_order(alpha, [(tea, 12)], placed_at=at(9, 18, 29))

    on_the_tenth = order_ids(
        listing(db_client, admin_headers, placed_from="2026-12-10", placed_to="2026-12-10")
    )
    assert set(on_the_tenth) == {str(just_after_midnight.id), str(last_minute.id)}
    assert order_ids(listing(db_client, admin_headers, placed_to="2026-12-09")) == [
        str(day_before.id)
    ]
    assert order_ids(listing(db_client, admin_headers, placed_from="2026-12-11")) == [
        str(next_day.id)
    ]


def test_an_end_date_before_the_start_date_is_422(db_client, admin_headers):
    response = listing(db_client, admin_headers, placed_from="2026-12-10", placed_to="2026-12-09")
    assert response.status_code == 422
    assert response.json()["code"] == "invalid_date_range"


def test_sorting_by_total_and_order_number(db_client, admin_headers, two_members, make_order, tea):
    alpha, _ = two_members
    small = make_order(alpha, [(tea, 12)], placed_at=at(1, 10))
    large = make_order(alpha, [(tea, 48)], placed_at=at(2, 10))
    assert order_ids(listing(db_client, admin_headers, sort="total")) == [
        str(small.id), str(large.id)
    ]
    assert order_ids(listing(db_client, admin_headers, sort="-total")) == [
        str(large.id), str(small.id)
    ]
    assert order_ids(listing(db_client, admin_headers, sort="-order_no")) == [
        str(large.id), str(small.id)
    ]
    assert order_ids(listing(db_client, admin_headers, sort="placed_at")) == [
        str(small.id), str(large.id)
    ]
    assert listing(db_client, admin_headers, sort="member_id").status_code == 422
    assert listing(db_client, admin_headers, sort="id; drop table orders").status_code == 422


def test_the_list_is_admin_only(db_client, member_headers, two_members):
    alpha, _ = two_members
    response = listing(db_client, member_headers(alpha))
    assert response.status_code == 403
    assert response.json()["code"] == "admin_required"
    assert db_client.get("/admin/orders").status_code == 401


# ---- the sidebar counters -----------------------------------------------------------------------


def _request(username: str, status: str) -> AccountRequest:
    return AccountRequest(
        username=username,
        business_name="Test Traders",
        contact_name="Owner",
        phone="9876543210",
        email="owner@example.com",
        address="1 Test Street",
        state="Tamil Nadu",
        state_code="33",
        status=status,
        token_hash=f"hash-{username}-{status}",
    )


def test_counters_count_only_placed_orders_and_pending_requests(
    db_client, db_session, admin_headers, two_members, make_order, tea
):
    before = db_client.get("/admin/counters", headers=admin_headers).json()
    alpha, beta = two_members
    make_order(alpha, [(tea, 12)])
    make_order(beta, [(tea, 12)])
    make_order(beta, [(tea, 12)], status="confirmed")
    make_order(beta, [(tea, 12)], status="cancelled")
    db_session.add_all(
        [
            _request("one", "pending"),
            _request("two", "pending"),
            _request("three", "approved"),
            _request("four", "rejected"),
        ]
    )
    db_session.flush()

    response = db_client.get("/admin/counters", headers=admin_headers)
    assert response.status_code == 200
    assert response.json() == {
        "placed_orders": before["placed_orders"] + 2,
        "pending_requests": before["pending_requests"] + 2,
    }


def test_counters_are_admin_only(db_client, member_headers, two_members):
    alpha, _ = two_members
    response = db_client.get("/admin/counters", headers=member_headers(alpha))
    assert response.status_code == 403
    assert db_client.get("/admin/counters").status_code == 401


# ---- the CSV export -----------------------------------------------------------------------

CSV_COLUMNS = [
    "order_no", "placed_at", "status", "payment_method", "payment_status", "business_name",
    "username", "item_count", "subtotal", "gst_total", "total", "delivery_address", "notes",
    "Payment method", "Payment", "Invoice number",
]


def read_csv(response):
    assert response.status_code == 200, response.text
    text = response.content.decode("utf-8-sig")
    return list(csv.reader(io.StringIO(text, newline="")))


def test_the_export_lists_all_orders_newest_first_with_the_contract_columns(
    db_client, admin_headers, two_members, make_order, tea
):
    alpha, beta = two_members
    older = make_order(alpha, [(tea, 24)], placed_at=at(1, 10))
    newer = make_order(beta, [(tea, 12)], placed_at=at(9, 19), status="confirmed")

    response = db_client.get("/admin/orders/export.csv", headers=admin_headers)

    assert response.content.startswith(b"\xef\xbb\xbf")
    assert response.headers["content-type"] == "text/csv; charset=utf-8"
    assert response.headers["cache-control"] == "no-store"
    disposition = response.headers["content-disposition"]
    assert re.fullmatch(r'attachment; filename="orders-\d{8}-\d{4}\.csv"', disposition)
    rows = read_csv(response)
    assert rows[0] == CSV_COLUMNS
    assert [row[0] for row in rows[1:]] == [newer.order_no, older.order_no]
    first = dict(zip(CSV_COLUMNS, rows[1], strict=True))
    assert first["placed_at"] == "2026-12-10 00:30"  # 19:00 UTC is half past midnight in India
    assert first["status"] == "confirmed"
    assert first["business_name"] == "Beta 100% Traders"
    assert first["username"] == "beta"
    assert first["item_count"] == "1"
    assert (first["subtotal"], first["gst_total"], first["total"]) == (
        "1200.00", "60.00", "1260.00",
    )
    second = dict(zip(CSV_COLUMNS, rows[2], strict=True))
    assert second["total"] == "2520.00"


def test_the_export_uses_the_same_filters_as_the_list(
    db_client, admin_headers, two_members, make_order, tea
):
    alpha, beta = two_members
    make_order(alpha, [(tea, 12)])
    cancelled = make_order(beta, [(tea, 12)], status="cancelled")
    rows = read_csv(
        db_client.get("/admin/orders/export.csv?status=cancelled", headers=admin_headers)
    )
    assert [row[0] for row in rows[1:]] == [cancelled.order_no]
    bad = db_client.get(
        "/admin/orders/export.csv?placed_from=2026-12-10&placed_to=2026-12-01",
        headers=admin_headers,
    )
    assert bad.status_code == 422
    assert bad.json()["code"] == "invalid_date_range"


def test_retailer_text_cannot_run_as_a_formula(
    db_client, admin_headers, make_member, make_order, tea
):
    hostile = make_member(
        username="mallory", business_name='=HYPERLINK("http://evil","click")'
    )
    make_order(hostile, [(tea, 12)], delivery_address="-x", notes="+1")
    make_order(hostile, [(tea, 12)], delivery_address="@sum", notes="Call before 10am")

    rows = read_csv(db_client.get("/admin/orders/export.csv", headers=admin_headers))
    by_note = {row[CSV_COLUMNS.index("notes")]: row for row in rows[1:]}
    plus = dict(zip(CSV_COLUMNS, by_note["'+1"], strict=True))
    assert plus["business_name"] == '\'=HYPERLINK("http://evil","click")'
    assert plus["delivery_address"] == "'-x"
    plain = dict(zip(CSV_COLUMNS, by_note["Call before 10am"], strict=True))
    assert plain["delivery_address"] == "'@sum"
    assert plain["notes"] == "Call before 10am"
    assert plain["total"] == "1260.00"


def test_the_export_route_is_not_taken_for_an_order_id(db_client, admin_headers):
    response = db_client.get("/admin/orders/export.csv", headers=admin_headers)
    assert response.status_code == 200  # not 422 "export.csv is not a valid uuid"


def test_the_export_is_admin_only(db_client, member_headers, two_members):
    alpha, _ = two_members
    response = db_client.get("/admin/orders/export.csv", headers=member_headers(alpha))
    assert response.status_code == 403
    assert response.json()["code"] == "admin_required"
    assert db_client.get("/admin/orders/export.csv").status_code == 401
