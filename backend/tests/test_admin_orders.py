"""Admin orders API (ORD-05, ORD-06, NTF-02 counters, STK-03) on a real test_ schema."""

from __future__ import annotations

from decimal import Decimal

import pytest
from sqlalchemy import select

from app.models import AuditLog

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
        select(AuditLog).where(AuditLog.action == "order.status", AuditLog.entity_id == str(order.id))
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

