"""The owner's dashboard numbers (ADM-01, D-18, D-13, D-04, UI-36) on a real test_ schema.

No test reaches Razorpay: the gateway is ``FakeRazorpay`` or ``None``.
"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from decimal import Decimal

import pytest

from app.models import BusinessSettings, Payment
from app.services import dashboard, orders

pytestmark = pytest.mark.db

IST = orders.IST


@pytest.fixture
def admin(make_profile):
    return make_profile(role="admin", username="owner")


@pytest.fixture
def admin_headers(admin, member_headers):
    return member_headers(admin)


@pytest.fixture
def tea(make_product):
    return make_product(name="Premium Tea", price=Decimal("100.00"))


def start_of_today() -> datetime:
    return datetime.now(IST).replace(hour=0, minute=0, second=0, microsecond=0)


def seller(db_session, **fields) -> BusinessSettings:
    values = {
        "legal_name": "Test Wholesale Pvt Ltd",
        "gstin": None,
        "address": "9 Market Road, Chennai",
        "state": "Tamil Nadu",
        "state_code": "33",
    }
    values.update(fields)
    row = BusinessSettings(**values)
    db_session.add(row)
    db_session.flush()
    return row


def paid_payment(db_session, order) -> Payment:
    row = Payment(
        order_id=order.id,
        amount=order.total,
        status="paid",
        razorpay_payment_id=f"pay_{order.order_no[-5:]}",
        paid_at=order.placed_at,
    )
    db_session.add(row)
    db_session.flush()
    return row


# ---- the tracer ---------------------------------------------------------------------------------


def test_the_dashboard_returns_todays_numbers_the_review_count_and_the_newest_orders(
    db_client, db_session, db_app, admin_headers, make_member, make_order, tea
):
    seller(db_session)  # no GSTIN
    member = make_member()
    just_before_midnight = start_of_today() - timedelta(minutes=1)  # 23:59 yesterday, India time
    # A credit order, so the expiry sweep that every dashboard read runs first leaves it alone.
    yesterday = make_order(
        member, [(tea, 12)], placed_at=just_before_midnight, payment_method="credit"
    )
    confirmed = make_order(member, [(tea, 12)], status="confirmed")
    placed = make_order(member, [(tea, 12)])
    cancelled = make_order(member, [(tea, 12)], status="cancelled", payment_status="paid")
    paid_payment(db_session, cancelled)

    response = db_client.get("/admin/dashboard", headers=admin_headers)

    assert response.status_code == 200, response.text
    assert response.headers["cache-control"] == "no-store"
    body = response.json()
    assert body["new_orders"] == 2  # the two Placed orders, as the sidebar shows
    assert body["pending_orders"] == 3  # Placed or Confirmed
    assert body["orders_today"] == 3  # all of them except the one placed at 23:59 yesterday
    assert body["payments_to_review"] == 1  # the cancelled order that holds a paid payment
    assert body["business_details_complete"] is False
    assert body["business_details_missing"] == ["gstin"]
    assert body["payments_configured"] is True
    assert body["generated_at"]

    recent = body["recent_orders"]
    assert len(recent) == 4
    assert recent[-1]["order_no"] == yesterday.order_no  # oldest last
    assert {row["order_no"] for row in recent[:3]} == {
        confirmed.order_no,
        placed.order_no,
        cancelled.order_no,
    }
    by_no = {row["order_no"]: row for row in recent}
    assert by_no[cancelled.order_no]["payment_state"] == "paid"
    assert by_no[cancelled.order_no]["needs_review"] is True
    assert by_no[placed.order_no]["payment_state"] == "pending"
    assert by_no[placed.order_no]["needs_review"] is False


def test_payments_are_not_configured_without_a_gateway(db_client, db_app, admin_headers):
    db_app.state.razorpay = None

    body = db_client.get("/admin/dashboard", headers=admin_headers).json()

    assert body["payments_configured"] is False


def test_payments_are_not_configured_without_the_razorpay_keys(
    db_session, make_settings
):
    settings = make_settings(DATABASE_URL=None)  # no Razorpay keys
    assert settings.payments_configured is False

    body = dashboard.build(db_session, settings, object())

    assert body["payments_configured"] is False


def test_a_complete_business_profile_has_nothing_missing(
    db_client, db_session, admin_headers
):
    seller(db_session, gstin="33AAAAA0000A1Z5")

    body = db_client.get("/admin/dashboard", headers=admin_headers).json()

    assert body["business_details_complete"] is True
    assert body["business_details_missing"] == []


def test_no_settings_row_means_every_seller_field_is_missing(db_client, admin_headers):
    body = db_client.get("/admin/dashboard", headers=admin_headers).json()

    assert body["business_details_complete"] is False
    assert body["business_details_missing"] == ["legal_name", "gstin", "address", "state_code"]


def test_an_empty_dashboard_is_all_zeros(db_client, admin_headers):
    body = db_client.get("/admin/dashboard", headers=admin_headers).json()

    assert body["new_orders"] == 0
    assert body["pending_orders"] == 0
    assert body["orders_today"] == 0
    assert body["payments_to_review"] == 0
    assert body["recent_orders"] == []


def test_a_refunded_order_leaves_the_review_count(
    db_client, db_session, admin_headers, make_member, make_order, tea
):
    member = make_member()
    order = make_order(member, [(tea, 12)], status="cancelled", payment_status="paid")
    payment = paid_payment(db_session, order)
    assert db_client.get("/admin/dashboard", headers=admin_headers).json()[
        "payments_to_review"
    ] == 1

    payment.status = "refunded"
    order.payment_status = "refunded"
    db_session.flush()

    assert db_client.get("/admin/dashboard", headers=admin_headers).json()[
        "payments_to_review"
    ] == 0


def test_only_the_ten_newest_orders_are_listed(
    db_client, db_session, admin_headers, make_member, make_order, tea
):
    member = make_member()
    base = datetime.now(UTC) - timedelta(hours=1)
    made = [
        make_order(member, [(tea, 12)], placed_at=base + timedelta(minutes=index))
        for index in range(12)
    ]

    body = db_client.get("/admin/dashboard", headers=admin_headers).json()

    assert [row["order_no"] for row in body["recent_orders"]] == [
        order.order_no for order in reversed(made[2:])
    ]


def test_orders_today_follows_the_india_day_not_the_server_zone(
    db_session, make_settings, make_member, make_order, tea
):
    member = make_member()
    # 2026-03-10 00:30 IST is still 2026-03-09 19:00 UTC: UTC would call it "yesterday".
    just_after_midnight = datetime(2026, 3, 10, 0, 30, tzinfo=IST)
    before_midnight = datetime(2026, 3, 9, 23, 59, tzinfo=IST)
    make_order(member, [(tea, 12)], placed_at=just_after_midnight)
    make_order(member, [(tea, 12)], placed_at=before_midnight)
    settings = make_settings(DATABASE_URL=None)

    clock = datetime(2026, 3, 10, 9, 0, tzinfo=IST)
    body = dashboard.build(db_session, settings, None, now=clock)

    assert body["orders_today"] == 1


def test_a_member_is_refused(db_client, make_member, member_headers):
    member = make_member()

    response = db_client.get("/admin/dashboard", headers=member_headers(member))

    assert response.status_code == 403


def test_a_call_without_a_token_is_refused(db_client):
    assert db_client.get("/admin/dashboard").status_code == 401
