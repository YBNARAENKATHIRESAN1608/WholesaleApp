"""Automatic expiry of unpaid online orders (PAY-05, D-08).

Orders are built straight in the database (``make_order``) with a ``placed_at`` in the past; the
member reads go over HTTP, because that is where the opportunistic sweep lives. The background
task is never started here unless a test builds an app for it on purpose.

The skip-locked and race tests need committed rows seen by several connections, so they use a
dedicated schema of their own (like ``test_orders_race``), never the shared rolled-back session.
"""

from __future__ import annotations

import asyncio
import threading
import time
import uuid
from datetime import datetime, timedelta
from decimal import Decimal
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select, update
from sqlalchemy.exc import OperationalError
from sqlalchemy.orm import Session

from app.core.db import make_engine
from app.models import (
    AuditLog,
    Category,
    Order,
    OrderItem,
    Payment,
    Product,
    Profile,
    StockMovement,
)
from app.services import order_expiry, payments
from app.services.catalogue import now_utc
from tests import dbutil
from tests import test_payments as shared

pytestmark = pytest.mark.db

seller = shared.seller  # the Settings row, for the tests that change the payment timeout


@pytest.fixture
def member(make_member):
    return make_member()


@pytest.fixture
def tea(make_product):
    return make_product(sku="TEA-250", name="Premium Tea", price=Decimal("100.00"))


def minutes_ago(minutes: int) -> datetime:
    return now_utc() - timedelta(minutes=minutes)


def status_of(db_session, order) -> str:
    db_session.refresh(order)
    return order.status


def movements(db_session, reason: str) -> list[StockMovement]:
    return list(db_session.scalars(select(StockMovement).where(StockMovement.reason == reason)))


# ---- the tracer ---------------------------------------------------------------------------------


def test_an_unpaid_online_order_past_the_timeout_is_cancelled_and_its_stock_returned(
    db_client, db_session, member_headers, member, tea, make_order
):
    tea.stock_qty = 96  # 120 on the shelf, 24 reserved by the order below
    order = make_order(member, [(tea, 24)], placed_at=minutes_ago(11))
    db_session.flush()

    response = db_client.get(f"/orders/{order.id}", headers=member_headers(member))

    assert response.status_code == 200
    body = response.json()
    assert body["status"] == "cancelled"
    assert body["cancel_reason"] == "expired"
    assert body["payment_state"] == "none"
    assert body["cancelled_at"] is not None
    db_session.refresh(tea)
    assert tea.stock_qty == 120
    movement = db_session.scalars(
        select(StockMovement).where(StockMovement.order_id == order.id)
    ).one()
    assert (movement.reason, movement.change, movement.stock_after) == ("order_expired", 24, 120)
    assert movement.actor_id is None
    audit = db_session.scalars(select(AuditLog).where(AuditLog.action == "order.expire")).one()
    assert audit.actor_id is None
    assert audit.entity_id == str(order.id)
    assert audit.details["order_no"] == order.order_no
    assert audit.details["timeout_minutes"] == 10
    db_session.refresh(order)
    assert order.status == "cancelled"


# ---- who is expired, who is not -----------------------------------------------------------------


def test_orders_that_must_not_expire_are_left_alone(db_session, member, tea, make_order):
    credit = make_order(member, [(tea, 12)], placed_at=minutes_ago(120), payment_method="credit")
    paid = make_order(member, [(tea, 12)], placed_at=minutes_ago(120), payment_status="paid")
    confirmed = make_order(member, [(tea, 12)], status="confirmed", placed_at=minutes_ago(120))
    fresh = make_order(member, [(tea, 12)], placed_at=minutes_ago(9))

    assert order_expiry.expire_due_orders(db_session) == 0

    for order in (credit, paid, confirmed, fresh):
        assert status_of(db_session, order) == ("confirmed" if order is confirmed else "placed")
    assert movements(db_session, "order_expired") == []


def test_a_failed_payment_online_order_past_the_deadline_expires(
    db_session, member, tea, make_order
):
    order = make_order(
        member, [(tea, 12)], placed_at=minutes_ago(30), payment_status="failed"
    )

    assert order_expiry.expire_due_orders(db_session) == 1

    assert status_of(db_session, order) == "cancelled"
    assert order.cancel_reason == "expired"
    assert order.payment_status == "failed"  # the payment record is not rewritten


def test_the_timeout_setting_decides_the_deadline(db_session, member, tea, make_order, seller):
    seller.payment_timeout_minutes = 60
    db_session.flush()
    twenty = make_order(member, [(tea, 12)], placed_at=minutes_ago(20))
    sixty_one = make_order(member, [(tea, 12)], placed_at=minutes_ago(61))

    assert order_expiry.expire_due_orders(db_session) == 1

    assert status_of(db_session, twenty) == "placed"
    assert status_of(db_session, sixty_one) == "cancelled"
    audit = db_session.scalars(select(AuditLog).where(AuditLog.action == "order.expire")).one()
    assert audit.details["timeout_minutes"] == 60


def test_the_deadline_is_inclusive_and_now_can_be_given(db_session, member, tea, make_order):
    placed = now_utc() - timedelta(minutes=10)
    order = make_order(member, [(tea, 12)], placed_at=placed)

    assert order_expiry.expire_due_orders(db_session, now=placed + timedelta(minutes=9)) == 0
    assert order_expiry.expire_due_orders(db_session, now=placed + timedelta(minutes=10)) == 1
    assert status_of(db_session, order) == "cancelled"


def test_every_line_of_an_order_goes_back_and_each_gets_a_movement(
    db_session, member, tea, make_order, make_product
):
    rice = make_product(sku="RICE-5", name="Basmati Rice", price=Decimal("95.00"))
    tea.stock_qty = 100
    rice.stock_qty = 90
    order = make_order(member, [(tea, 24), (rice, 12)], placed_at=minutes_ago(15))

    assert order_expiry.expire_due_orders(db_session) == 1

    db_session.refresh(tea)
    db_session.refresh(rice)
    assert (tea.stock_qty, rice.stock_qty) == (124, 102)
    rows = movements(db_session, "order_expired")
    assert sorted(row.change for row in rows) == [12, 24]
    assert {row.order_id for row in rows} == {order.id}


def test_a_second_sweep_does_not_return_the_stock_twice(db_session, member, tea, make_order):
    tea.stock_qty = 96
    make_order(member, [(tea, 24)], placed_at=minutes_ago(15))

    assert order_expiry.expire_due_orders(db_session) == 1
    assert order_expiry.expire_due_orders(db_session) == 0

    db_session.refresh(tea)
    assert tea.stock_qty == 120
    assert len(movements(db_session, "order_expired")) == 1


def test_twenty_five_due_orders_are_swept_in_batches_of_the_limit(
    db_session, member, tea, make_order
):
    orders = [make_order(member, [(tea, 12)], placed_at=minutes_ago(30)) for _ in range(25)]

    assert order_expiry.expire_due_orders(db_session, limit=20) == 20
    first = sum(1 for order in orders if status_of(db_session, order) == "cancelled")
    assert first == 20
    assert order_expiry.expire_due_orders(db_session, limit=20) == 5
    assert all(status_of(db_session, order) == "cancelled" for order in orders)
    assert order_expiry.expire_due_orders(db_session, limit=20) == 0


def test_the_oldest_orders_go_first(db_session, member, tea, make_order):
    oldest = make_order(member, [(tea, 12)], placed_at=minutes_ago(90))
    middle = make_order(member, [(tea, 12)], placed_at=minutes_ago(60))
    newest = make_order(member, [(tea, 12)], placed_at=minutes_ago(30))

    assert order_expiry.expire_due_orders(db_session, limit=2) == 2

    assert status_of(db_session, oldest) == "cancelled"
    assert status_of(db_session, middle) == "cancelled"
    assert status_of(db_session, newest) == "placed"


# ---- the sweep that every read runs first -------------------------------------------------------


def test_the_member_list_and_the_admin_reads_run_the_sweep_first(
    db_client, db_session, member_headers, member, tea, make_order, make_profile
):
    admin_headers = member_headers(make_profile(role="admin", username="owner"))
    orders = [make_order(member, [(tea, 12)], placed_at=minutes_ago(30)) for _ in range(3)]

    listed = db_client.get("/orders", headers=member_headers(member)).json()
    assert {row["status"] for row in listed["items"]} == {"cancelled"}
    assert {row["cancel_reason"] for row in listed["items"]} == {"expired"}

    fresh = make_order(member, [(tea, 12)], placed_at=minutes_ago(30))
    admin_list = db_client.get("/admin/orders", headers=admin_headers).json()
    assert {row["status"] for row in admin_list["items"] if row["id"] == str(fresh.id)} == {
        "cancelled"
    }

    third = make_order(member, [(tea, 12)], placed_at=minutes_ago(30))
    detail = db_client.get(f"/admin/orders/{third.id}", headers=admin_headers).json()
    assert detail["status"] == "cancelled"
    assert detail["cancel_reason"] == "expired"

    last = make_order(member, [(tea, 12)], placed_at=minutes_ago(30))
    assert db_client.get("/admin/dashboard", headers=admin_headers).status_code == 200
    assert status_of(db_session, last) == "cancelled"
    assert all(status_of(db_session, order) == "cancelled" for order in orders)


def test_a_read_sweeps_at_most_twenty_orders(
    db_client, db_session, member_headers, member, tea, make_order
):
    orders = [make_order(member, [(tea, 12)], placed_at=minutes_ago(30)) for _ in range(23)]

    assert db_client.get("/orders", headers=member_headers(member)).status_code == 200

    cancelled = sum(1 for order in orders if status_of(db_session, order) == "cancelled")
    assert cancelled == 20


def test_a_failing_sweep_never_fails_the_read(
    db_client, db_session, member_headers, member, tea, make_order, monkeypatch
):
    order = make_order(member, [(tea, 12)], placed_at=minutes_ago(30))
    db_session.commit()  # the sweep's rollback must not undo the test's own setup

    def broken(db, **_):
        raise OperationalError("SELECT 1", {}, Exception("lock timeout"))

    monkeypatch.setattr(order_expiry, "expire_due_orders", broken)

    response = db_client.get(f"/orders/{order.id}", headers=member_headers(member))

    assert response.status_code == 200
    assert response.json()["status"] == "placed"


def test_the_sweep_sends_no_notification(
    db_client, db_app, db_session, member_headers, member, tea, make_order
):
    make_order(member, [(tea, 12)], placed_at=minutes_ago(30))

    assert db_client.get("/orders", headers=member_headers(member)).status_code == 200

    notifier = db_app.state.notifier
    assert notifier.status_changes == []
    assert notifier.new_orders == []


# ---- the background task ------------------------------------------------------------------------


def lifespan_app(make_app, **overrides):
    app = make_app(**overrides)
    app.state.sessionmaker = lambda: None  # stands in for a configured database
    return app


def test_the_lifespan_starts_and_cancels_the_task_in_development(make_app):
    app = lifespan_app(make_app, ENV="development", EXPIRY_SWEEP_SECONDS=10)

    with TestClient(app):
        task = app.state.expiry_task
        assert not task.done()

    assert task.done()
    assert task.cancelled()


@pytest.mark.parametrize(
    "overrides", [{"ENV": "test", "EXPIRY_SWEEP_SECONDS": 10}, {"ENV": "development"}]
)
def test_no_task_in_tests_or_when_the_sweep_is_off(make_app, overrides):
    overrides = {**overrides, "EXPIRY_SWEEP_SECONDS": overrides.get("EXPIRY_SWEEP_SECONDS", 0)}
    app = lifespan_app(make_app, **overrides)

    with TestClient(app):
        assert not hasattr(app.state, "expiry_task")


def test_no_task_without_a_database(make_app):
    app = make_app(ENV="development", EXPIRY_SWEEP_SECONDS=10)  # DATABASE_URL None: no sessionmaker

    with TestClient(app):
        assert not hasattr(app.state, "expiry_task")


def test_the_default_test_app_never_starts_a_task(make_app):
    app = make_app()

    with TestClient(app):
        assert not hasattr(app.state, "expiry_task")


def test_run_once_swallows_a_broken_sessionmaker_and_returns_zero():
    def broken():
        raise RuntimeError("database is gone")

    assert order_expiry.run_once(broken) == 0


def test_the_loop_sleeps_then_runs_once_on_a_worker_thread(monkeypatch):
    calls: list[object] = []
    sentinel = object()

    def fake_run_once(factory):
        calls.append(factory)
        raise asyncio.CancelledError  # stop the endless loop after the first sweep

    monkeypatch.setattr(order_expiry, "run_once", fake_run_once)
    app = SimpleNamespace(
        state=SimpleNamespace(
            settings=SimpleNamespace(EXPIRY_SWEEP_SECONDS=0.01), sessionmaker=sentinel
        )
    )

    with pytest.raises(asyncio.CancelledError):
        asyncio.run(order_expiry.sweep_loop(app))

    assert calls == [sentinel]


# ---- committed rows, several connections --------------------------------------------------------

JOIN_SECONDS = 20
TOTAL = Decimal("2520.00")
TOTAL_PAISE = 252000


@pytest.fixture(scope="module")
def race_engine(test_database_url):
    schema = dbutil.new_schema_name()
    engine = make_engine(test_database_url, schema, pool_size=4, max_overflow=0)
    try:
        with engine.connect() as conn:
            dbutil.create_schema(conn, schema)
            dbutil.migrate(conn, schema)
        yield engine
    finally:
        try:
            with engine.connect() as conn:
                dbutil.drop_schema(conn, schema)
        finally:
            engine.dispose()


def seed_due_order(engine, *, stock_after_reservation: int = 96, quantity: int = 24) -> dict:
    """One committed online order, 11 minutes old and unpaid, with its payment row ready."""
    suffix = uuid.uuid4().hex[:10]
    member_id = uuid.uuid4()
    with Session(engine, expire_on_commit=False) as db:
        # Nothing left over from an earlier test may be due now.
        db.execute(
            update(Order).where(Order.status == "placed").values(placed_at=now_utc())
        )
        parent = Category(slug=f"exp-parent-{suffix}", name=f"Exp parent {suffix}")
        db.add(parent)
        db.flush()
        leaf = Category(slug=f"exp-leaf-{suffix}", name=f"Exp leaf {suffix}", parent_id=parent.id)
        db.add(leaf)
        db.flush()
        product = Product(
            category_id=leaf.id,
            sku=f"EXP-{suffix.upper()}",
            name=f"Expiry product {suffix}",
            price=Decimal("100.00"),
            gst_rate=Decimal("5.00"),
            moq=12,
            qty_step=12,
            stock_qty=stock_after_reservation,
        )
        db.add(product)
        db.add(
            Profile(
                id=member_id,
                username=f"exp{suffix}",
                role="member",
                business_name="Expiry Traders",
                contact_name="Expiry Owner",
                phone="9876543210",
                address="1 Expiry Street, Chennai",
                state="Tamil Nadu",
                state_code="33",
                must_change_password=False,
            )
        )
        db.flush()
        order = Order(
            order_no=f"EXP/{suffix}",
            member_id=member_id,
            status="placed",
            payment_method="online",
            payment_status="pending",
            subtotal=Decimal("2400.00"),
            gst_total=Decimal("120.00"),
            total=TOTAL,
            delivery_address="1 Expiry Street, Chennai",
            buyer_state_code="33",
            placed_at=now_utc() - timedelta(minutes=11),
        )
        db.add(order)
        db.flush()
        db.add(
            OrderItem(
                order_id=order.id,
                product_id=product.id,
                sku=product.sku,
                product_name=product.name,
                unit=None,
                hsn_code=None,
                unit_price=Decimal("100.00"),
                quantity=quantity,
                gst_rate=Decimal("5.00"),
                line_subtotal=Decimal("2400.00"),
                line_gst=Decimal("120.00"),
                line_total=TOTAL,
            )
        )
        razorpay_order_id = f"order_{suffix}"
        db.add(
            Payment(
                order_id=order.id,
                razorpay_order_id=razorpay_order_id,
                amount=TOTAL,
                status="created",
            )
        )
        db.commit()
        return {
            "order_id": order.id,
            "product_id": product.id,
            "razorpay_order_id": razorpay_order_id,
            "suffix": suffix,
        }


def test_a_row_locked_by_another_connection_is_skipped_not_waited_for(race_engine):
    seeded = seed_due_order(race_engine)
    order_id = seeded["order_id"]

    with Session(race_engine) as holder:
        holder.execute(select(Order).where(Order.id == order_id).with_for_update()).one()
        started = time.monotonic()
        with Session(race_engine, expire_on_commit=False) as sweeper:
            skipped = order_expiry.expire_due_orders(sweeper)
        waited = time.monotonic() - started
        holder.rollback()  # release the lock

    assert skipped == 0
    assert waited < 3  # nowhere near the 5 s lock timeout: it did not wait
    with Session(race_engine) as db:
        assert db.get(Order, order_id).status == "placed"

    with Session(race_engine, expire_on_commit=False) as sweeper:
        assert order_expiry.expire_due_orders(sweeper) == 1
    with Session(race_engine) as db:
        order = db.get(Order, order_id)
        assert (order.status, order.cancel_reason) == ("cancelled", "expired")
        assert db.get(Product, seeded["product_id"]).stock_qty == 120


def run_race(engine, seeded: dict) -> tuple[object, object]:
    """``mark_paid`` and ``expire_due_orders`` released at the same moment on two connections."""
    barrier = threading.Barrier(2, timeout=JOIN_SECONDS)
    results: dict[str, object] = {}

    def pay() -> None:
        try:
            with Session(engine, expire_on_commit=False) as db:
                barrier.wait()
                results["pay"] = payments.mark_paid(
                    db,
                    razorpay_order_id=seeded["razorpay_order_id"],
                    razorpay_payment_id=f"pay_{seeded['suffix']}",
                    amount_paise=TOTAL_PAISE,
                    currency="INR",
                    source="webhook",
                )
        except Exception as exc:  # noqa: BLE001 - reported to the test below
            results["pay"] = exc

    def sweep() -> None:
        try:
            with Session(engine, expire_on_commit=False) as db:
                barrier.wait()
                results["sweep"] = order_expiry.expire_due_orders(db)
        except Exception as exc:  # noqa: BLE001 - reported to the test below
            results["sweep"] = exc

    threads = [threading.Thread(target=pay), threading.Thread(target=sweep)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join(JOIN_SECONDS)
    assert not any(thread.is_alive() for thread in threads), "a thread is stuck"
    return results["pay"], results["sweep"]


@pytest.mark.parametrize("run", range(5))
def test_a_payment_racing_the_sweep_ends_in_exactly_one_consistent_outcome(race_engine, run):
    seeded = seed_due_order(race_engine)

    paid_result, swept = run_race(race_engine, seeded)

    assert paid_result in ("paid", "late"), paid_result
    assert swept in (0, 1), swept
    with Session(race_engine) as db:
        order = db.get(Order, seeded["order_id"])
        payment = db.scalars(select(Payment).where(Payment.order_id == order.id)).one()
        stock = db.get(Product, seeded["product_id"]).stock_qty
        expired_rows = db.scalar(
            select(func.count())
            .select_from(StockMovement)
            .where(StockMovement.order_id == order.id, StockMovement.reason == "order_expired")
        )
        late_audits = db.scalar(
            select(func.count()).select_from(AuditLog).where(
                AuditLog.action == "payment.late", AuditLog.entity_id == str(order.id)
            )
        )
        flagged = db.scalar(
            select(func.count()).select_from(Order).where(
                Order.id == order.id, payments.needs_review_clause()
            )
        )

    assert payment.status == "paid"  # the money is always recorded
    if paid_result == "paid":
        assert (order.status, order.payment_status) == ("placed", "paid")
        assert swept == 0
        assert (stock, expired_rows, late_audits, flagged) == (96, 0, 0, 0)
    else:
        assert (order.status, order.cancel_reason) == ("cancelled", "expired")
        assert order.payment_status == "pending"
        assert swept == 1
        assert (stock, expired_rows, late_audits, flagged) == (120, 1, 1, 1)
