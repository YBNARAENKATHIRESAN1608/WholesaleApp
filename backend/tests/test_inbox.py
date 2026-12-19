"""Member notification inbox (NTF-01): writers, the three /me/notifications routes, ownership."""

from __future__ import annotations

from datetime import timedelta
from uuid import uuid4

import pytest
from sqlalchemy import select

from app.models import MemberNotification, Payment
from app.services import inbox, order_expiry, payments
from app.services.catalogue import now_utc
from app.services.razorpay import to_paise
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


def inbox_get(client, headers, **params):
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
    page = inbox_get(db_client, member_headers(member))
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

    page = inbox_get(db_client, member_headers(other))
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


# ---- every member-facing event writes exactly one row ------------------------------------------

def rows_for(db_session, member):
    return list(
        db_session.scalars(
            select(MemberNotification)
            .where(MemberNotification.member_id == member.id)
            .order_by(MemberNotification.created_at, MemberNotification.id)
        )
    )


def test_an_admin_cancel_writes_one_row_but_a_members_own_cancel_writes_none(
    db_client, db_session, admin_headers, member, member_headers, make_order, tea
):
    shop_cancelled = make_order(member, [(tea, 12)])
    own = make_order(member, [(tea, 12)])

    assert set_status(db_client, admin_headers, shop_cancelled, "cancelled").status_code == 200
    (row,) = rows_for(db_session, member)
    assert row.kind == "order_status"
    assert row.title == f"Order {shop_cancelled.order_no} cancelled"
    assert row.body == "The shop cancelled this order."
    assert row.order_id == shop_cancelled.id

    cancel = db_client.post(f"/orders/{own.id}/cancel", headers=member_headers(member))
    assert cancel.status_code == 200, cancel.text
    assert len(rows_for(db_session, member)) == 1


def test_the_shop_moves_an_order_through_every_status_one_row_each(
    db_client, db_session, admin_headers, member, make_order, tea
):
    order = make_order(member, [(tea, 12)])
    for status in ("confirmed", "packed", "dispatched", "delivered"):
        assert set_status(db_client, admin_headers, order, status).status_code == 200

    # One test transaction, so every row shares one created_at; compare without an order.
    rows = rows_for(db_session, member)
    assert len(rows) == 4
    assert {row.title for row in rows} == {
        f"Order {order.order_no} confirmed",
        f"Order {order.order_no} packed",
        f"Order {order.order_no} on its way",
        f"Order {order.order_no} delivered",
    }


def test_expiry_writes_one_row_per_expired_order_and_both_are_reachable_by_paging(
    db_client, db_session, member, member_headers, make_order, tea
):
    old = now_utc() - timedelta(minutes=30)
    first = make_order(member, [(tea, 12)], placed_at=old)
    second = make_order(member, [(tea, 12)], placed_at=old)

    assert order_expiry.expire_due_orders(db_session) == 2

    rows = rows_for(db_session, member)
    assert len(rows) == 2
    assert {row.order_id for row in rows} == {first.id, second.id}
    assert {row.body for row in rows} == {
        "The payment did not arrive in time, so this order was cancelled."
    }
    seen = []
    cursor = None
    for _ in range(5):
        params = {"limit": 1, **({"before": cursor} if cursor else {})}
        page = inbox_get(db_client, member_headers(member), **params)
        seen.extend(item["id"] for item in page["items"])
        cursor = page["next_before"]
        if cursor is None:
            break
    assert sorted(seen) == sorted(str(row.id) for row in rows) and len(set(seen)) == 2


def razorpay_order(db_session, order, razorpay_order_id="order_INBOX1"):
    db_session.add(
        Payment(
            order_id=order.id,
            provider="razorpay",
            razorpay_order_id=razorpay_order_id,
            amount=order.total,
            currency="INR",
            status="created",
        )
    )
    db_session.flush()
    return razorpay_order_id


def pay(db_session, order, razorpay_order_id, payment_id="pay_INBOX1"):
    return payments.mark_paid(
        db_session,
        razorpay_order_id=razorpay_order_id,
        razorpay_payment_id=payment_id,
        amount_paise=to_paise(order.total),
        currency="INR",
        source="webhook",
    )


def test_a_razorpay_payment_writes_one_row_and_a_replay_writes_none(
    db_session, member, make_order, tea
):
    order = make_order(member, [(tea, 24)])
    razorpay_order_id = razorpay_order(db_session, order)

    assert pay(db_session, order, razorpay_order_id) == "paid"
    assert pay(db_session, order, razorpay_order_id) == "already_paid"

    (row,) = rows_for(db_session, member)
    assert row.kind == "payment"
    assert row.title == f"Payment received for {order.order_no}"
    assert row.body == "Thank you. Your invoice is ready in the order."
    assert row.order_id == order.id


def test_a_late_or_duplicate_payment_writes_nothing(db_session, make_member, make_order, tea):
    late_member, dup_member = make_member(username="latecomer"), make_member(username="twice")
    late = make_order(late_member, [(tea, 12)], status="cancelled")
    assert pay(db_session, late, razorpay_order(db_session, late, "order_LATE")) == "late"

    duplicate = make_order(dup_member, [(tea, 12)], payment_status="paid")
    assert (
        pay(db_session, duplicate, razorpay_order(db_session, duplicate, "order_DUP"), "pay_D")
        == "duplicate"
    )

    assert rows_for(db_session, late_member) == []
    assert rows_for(db_session, dup_member) == []


def test_mark_paid_by_the_shop_and_mark_refunded_each_write_one_row(
    db_client, db_session, admin_headers, member, make_order, tea
):
    order = make_order(member, [(tea, 24)], status="confirmed")

    paid = db_client.post(
        f"/admin/orders/{order.id}/mark-paid",
        json={"expected_payment_state": "pending"},
        headers=admin_headers,
    )
    assert paid.status_code == 200, paid.text
    (row,) = rows_for(db_session, member)
    assert row.title == f"Payment received for {order.order_no}"
    assert row.body == "The shop recorded your payment. Your invoice is ready in the order."

    refunded = db_client.post(
        f"/admin/orders/{order.id}/mark-refunded",
        json={"expected_payment_state": "paid"},
        headers=admin_headers,
    )
    assert refunded.status_code == 200, refunded.text
    refund_row = next(
        row for row in rows_for(db_session, member) if row.title.startswith("Refund")
    )
    assert refund_row.title == f"Refund recorded for {order.order_no}"
    assert refund_row.body == "The shop has recorded a refund for this order."
    assert len(rows_for(db_session, member)) == 2


def test_a_full_refund_webhook_writes_one_row_and_partial_or_replayed_ones_none(
    db_session, member, make_order, tea
):
    order = make_order(member, [(tea, 24)], status="confirmed", payment_status="paid")
    db_session.add(
        Payment(
            order_id=order.id,
            provider="razorpay",
            razorpay_payment_id="pay_REF1",
            amount=order.total,
            currency="INR",
            status="paid",
            paid_at=now_utc(),
        )
    )
    db_session.flush()
    whole = to_paise(order.total)

    partial = payments.refund_from_webhook(
        db_session, razorpay_payment_id="pay_REF1", refund_id="rfnd_A", amount_paise=10000
    )
    assert partial == "partial" and rows_for(db_session, member) == []

    full = payments.refund_from_webhook(
        db_session, razorpay_payment_id="pay_REF1", refund_id="rfnd_B", amount_paise=whole - 10000
    )
    replay = payments.refund_from_webhook(
        db_session, razorpay_payment_id="pay_REF1", refund_id="rfnd_B", amount_paise=whole - 10000
    )

    assert full == "refunded" and replay == "already_refunded"
    (row,) = rows_for(db_session, member)
    assert row.title == f"Refund recorded for {order.order_no}"


def test_switching_credit_on_and_off_writes_one_row_each_and_no_change_writes_none(
    db_client, db_session, admin_headers, member
):
    def switch(allowed):
        response = db_client.patch(
            f"/admin/members/{member.id}/credit",
            json={"credit_allowed": allowed},
            headers=admin_headers,
        )
        assert response.status_code == 200, response.text

    switch(False)  # already off: nothing changes
    assert rows_for(db_session, member) == []
    switch(True)
    switch(True)
    switch(False)

    by_title = {row.title: row for row in rows_for(db_session, member)}
    assert len(by_title) == 2
    on, off = by_title["Pay later on credit is on"], by_title["Pay later on credit is off"]
    assert (on.kind, on.title, on.order_id) == ("account", "Pay later on credit is on", None)
    assert on.body == "You can now choose Pay later on credit at checkout."
    assert off.title == "Pay later on credit is off"
    assert off.body == "Pay later on credit is no longer available for new orders."


# ---- mark read ---------------------------------------------------------------------------------


def three_rows(db_session, member):
    return [
        inbox.add(db_session, member_id=member.id, kind="account", title=f"Row {n}", body="b")
        for n in range(3)
    ]


def mark_read(client, headers, body):
    return client.post("/me/notifications/read", json=body, headers=headers)


def read_state(db_session, rows):
    db_session.expire_all()
    return [row.read_at is not None for row in rows]


def test_mark_read_one_row_leaves_the_others_unread(
    db_client, db_session, member, member_headers
):
    rows = three_rows(db_session, member)
    db_session.flush()

    response = mark_read(db_client, member_headers(member), {"ids": [str(rows[0].id)]})

    assert response.status_code == 200 and response.json() == {"unread_count": 2}
    assert read_state(db_session, rows) == [True, False, False]
    assert unread(db_client, member_headers(member)) == {"unread_count": 2}


def test_mark_read_without_ids_marks_all_of_the_callers_rows_only(
    db_client, db_session, member, other, member_headers
):
    mine = three_rows(db_session, member)
    theirs = three_rows(db_session, other)
    db_session.flush()

    response = mark_read(db_client, member_headers(member), {})

    assert response.json() == {"unread_count": 0}
    assert read_state(db_session, mine) == [True, True, True]
    assert read_state(db_session, theirs) == [False, False, False]


def test_a_foreign_or_unknown_id_is_a_404_and_changes_nothing(
    db_client, db_session, member, other, member_headers
):
    mine = three_rows(db_session, member)
    theirs = three_rows(db_session, other)
    db_session.flush()

    for stranger in (str(theirs[0].id), str(uuid4())):
        response = mark_read(
            db_client, member_headers(member), {"ids": [str(mine[0].id), stranger]}
        )
        assert response.status_code == 404
        assert response.json()["code"] == "not_found"

    assert read_state(db_session, mine) == [False, False, False]
    assert read_state(db_session, theirs) == [False, False, False]


def test_mark_read_validates_the_body(db_client, db_session, member, member_headers):
    headers = member_headers(member)
    assert mark_read(db_client, headers, {"ids": []}).status_code == 422
    assert mark_read(db_client, headers, {"all": True}).status_code == 422
    too_many = {"ids": [str(uuid4()) for _ in range(101)]}
    assert mark_read(db_client, headers, too_many).status_code == 422
    assert mark_read(db_client, headers, {"ids": ["not-a-uuid"]}).status_code == 422


# ---- listing -----------------------------------------------------------------------------------


def test_the_list_is_newest_first_and_limit_one_pages_through_every_row_once(
    db_client, db_session, member, member_headers
):
    base = now_utc()
    rows = [
        inbox.add(db_session, member_id=member.id, kind="account", title=f"Row {n}", body="b")
        for n in range(4)
    ]
    for n, row in enumerate(rows):
        row.created_at = base - timedelta(minutes=n)
    # Two rows with exactly the same timestamp: the id keeps the order total.
    rows[3].created_at = rows[2].created_at
    db_session.flush()

    seen, cursor = [], None
    while True:
        params = {"limit": 1, **({"before": cursor} if cursor else {})}
        page = inbox_get(db_client, member_headers(member), **params)
        seen.extend(item["title"] for item in page["items"])
        assert page["unread_count"] == 4
        cursor = page["next_before"]
        if cursor is None:
            break

    assert len(seen) == 4 and set(seen) == {"Row 0", "Row 1", "Row 2", "Row 3"}
    assert seen[:2] == ["Row 0", "Row 1"]


def test_limit_and_cursor_are_validated_and_owned(
    db_client, db_session, member, other, member_headers
):
    three_rows(db_session, member)
    (theirs, *_) = three_rows(db_session, other)
    db_session.flush()
    headers = member_headers(member)

    def get(**params):
        return db_client.get("/me/notifications", params=params, headers=headers)

    assert get(limit=0).status_code == 422
    assert get(limit=51).status_code == 422
    assert get(before=str(theirs.id)).status_code == 404
    assert get(before=str(uuid4())).status_code == 404
    assert len(inbox_get(db_client, headers, limit=50)["items"]) == 3


def test_text_is_one_line_and_capped():
    class Db:
        added: list = []

        def add(self, row):
            self.added.append(row)

    db = Db()
    row = inbox.add(
        db, member_id=uuid4(), kind="account", title="a\nb" + "x" * 200, body="y" * 500
    )
    assert "\n" not in row.title and len(row.title) == inbox.TITLE_MAX
    assert len(row.body) == inbox.BODY_MAX
    with pytest.raises(ValueError):
        inbox.add(db, member_id=uuid4(), kind="promo", title="t", body="b")


# ---- access ------------------------------------------------------------------------------------

ROUTES = [
    ("GET", "/me/notifications", None),
    ("GET", "/me/notifications/unread-count", None),
    ("POST", "/me/notifications/read", {}),
]


@pytest.mark.parametrize(("method", "path", "body"), ROUTES)
def test_no_token_is_401_and_an_admin_is_403(db_client, admin_headers, method, path, body):
    anonymous = db_client.request(method, path, json=body)
    assert anonymous.status_code == 401

    as_admin = db_client.request(method, path, json=body, headers=admin_headers)
    assert as_admin.status_code == 403


@pytest.mark.parametrize(("method", "path", "body"), ROUTES)
def test_a_member_who_must_change_their_password_is_gated(
    db_client, make_member, member_headers, method, path, body
):
    fresh = make_member(username="newbie", must_change_password=True)

    response = db_client.request(method, path, json=body, headers=member_headers(fresh))

    assert response.status_code == 403
