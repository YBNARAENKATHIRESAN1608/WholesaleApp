"""Member notification inbox (NTF-01): writers, the three /me/notifications routes, ownership."""

from __future__ import annotations

import pytest
from sqlalchemy import select

from app.models import MemberNotification
from tests.fakes import RecordingNotifier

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
def other(make_member):
    return make_member(username="neighbour")


@pytest.fixture
def tea(make_product):
    return make_product(sku="TEA-250", name="Premium Tea")


def set_status(client, headers, order, status):
    return client.post(
        f"/admin/orders/{order.id}/status", json={"status": status}, headers=headers
    )


def inbox(client, headers, **params):
    response = client.get("/me/notifications", params=params, headers=headers)
    assert response.status_code == 200, response.text
    return response.json()


def unread(client, headers):
    response = client.get("/me/notifications/unread-count", headers=headers)
    assert response.status_code == 200, response.text
    return response.json()


def all_rows(db_session):
    return list(db_session.scalars(select(MemberNotification)))


# ---- the tracer: the shop confirms an order, the member sees one unread row --------------------


def test_confirming_an_order_leaves_one_unread_row_for_that_member(
    db_client, db_session, admin_headers, member, member_headers, make_order, tea
):
    order = make_order(member, [(tea, 24)])

    assert set_status(db_client, admin_headers, order, "confirmed").status_code == 200

    assert unread(db_client, member_headers(member)) == {"unread_count": 1}
    page = inbox(db_client, member_headers(member))
    assert page["unread_count"] == 1 and page["next_before"] is None
    (item,) = page["items"]
    assert item["kind"] == "order_status"
    assert item["title"] == f"Order {order.order_no} confirmed"
    assert item["order_id"] == str(order.id)
    assert item["read_at"] is None
    assert set(item) == {"id", "kind", "title", "body", "order_id", "created_at", "read_at"}


def test_another_member_sees_nothing(
    db_client, admin_headers, member, other, member_headers, make_order, tea
):
    order = make_order(member, [(tea, 24)])
    set_status(db_client, admin_headers, order, "confirmed")

    page = inbox(db_client, member_headers(other))
    assert page == {"items": [], "unread_count": 0, "next_before": None}
    assert unread(db_client, member_headers(other)) == {"unread_count": 0}


def test_a_refused_transition_writes_no_row(
    db_client, db_session, admin_headers, member, make_order, tea
):
    order = make_order(member, [(tea, 24)])

    response = set_status(db_client, admin_headers, order, "delivered")

    assert response.status_code == 409
    assert all_rows(db_session) == []


def test_a_broken_push_service_does_not_remove_the_row(
    make_app, db_session, admin_headers, member, member_headers, make_order, tea
):
    from fastapi.testclient import TestClient

    from app.core.db import get_db

    app = make_app(notifier=RecordingNotifier(fail=True))
    app.dependency_overrides[get_db] = lambda: db_session
    client = TestClient(app)
    order = make_order(member, [(tea, 24)])

    set_status(client, admin_headers, order, "confirmed")

    assert unread(client, member_headers(member)) == {"unread_count": 1}
