"""Concurrency proof for order placement (STK-03, T-03-07) and gap-free numbering (D-07, D-21).

The shared ``db_session`` is one rolled-back transaction on one connection, so two requests can
never overlap there. These tests use a dedicated schema of their own (migrated to head, dropped at
the end) and an engine with four connections. Every wait is a bounded poll with a deadline: no
fixed sleep stands in for synchronisation.
"""

from __future__ import annotations

import threading
import time
import uuid
from datetime import UTC, datetime
from decimal import Decimal

import pytest
from sqlalchemy import delete, func, select, text, update
from sqlalchemy.orm import Session

from app.core.db import make_engine
from app.core.errors import ApiError
from app.models import Cart, CartItem, Category, Order, Product, Profile, StockMovement
from app.services import cart as cart_service
from app.services import numbering, orders
from app.services.profiles import Principal
from tests import dbutil

pytestmark = pytest.mark.db

JOIN_SECONDS = 20
POLL_STEP = 0.05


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


class World:
    """Committed rows for one test: one product and several members, each with a full cart."""

    def __init__(self, product_id: uuid.UUID, member_ids: list[uuid.UUID]) -> None:
        self.product_id = product_id
        self.member_ids = member_ids


def seed_world(engine, *, members: int, stock: int, quantity: int = 12) -> World:
    suffix = uuid.uuid4().hex[:10]
    member_ids = [uuid.uuid4() for _ in range(members)]
    with Session(engine, expire_on_commit=False) as db:
        parent = Category(slug=f"race-parent-{suffix}", name=f"Race parent {suffix}")
        db.add(parent)
        db.flush()
        leaf = Category(slug=f"race-leaf-{suffix}", name=f"Race leaf {suffix}", parent_id=parent.id)
        db.add(leaf)
        db.flush()
        product = Product(
            category_id=leaf.id,
            sku=f"RACE-{suffix.upper()}",
            name=f"Race product {suffix}",
            price=Decimal("100.00"),
            gst_rate=Decimal("5.00"),
            moq=12,
            qty_step=12,
            stock_qty=stock,
        )
        db.add(product)
        for index, member_id in enumerate(member_ids):
            db.add(
                Profile(
                    id=member_id,
                    username=f"race{suffix}{index}",
                    role="member",
                    business_name="Race Traders",
                    contact_name="Race Owner",
                    phone="9876543210",
                    address="1 Race Street, Chennai",
                    state="Tamil Nadu",
                    state_code="33",
                    must_change_password=False,
                )
            )
        db.flush()
        for member_id in member_ids:
            cart = Cart(member_id=member_id)
            db.add(cart)
            db.flush()
            db.add(CartItem(cart_id=cart.id, product_id=product.id, quantity=quantity))
        db.commit()
        return World(product.id, member_ids)


def principal_of(member_id: uuid.UUID) -> Principal:
    return Principal(
        user_id=member_id,
        username="race-member",
        role="member",
        is_active=True,
        must_change_password=False,
    )


def place_in_thread(engine, member_id: uuid.UUID, results: dict, key, barrier=None) -> None:
    """Place the member's order on a session of its own; record ``("ok", ...)`` or the error."""
    try:
        with Session(engine, expire_on_commit=False) as db:
            if barrier is not None:
                barrier.wait(timeout=JOIN_SECONDS)
            try:
                order, created = orders.place_order(
                    db,
                    principal_of(member_id),
                    delivery_address=None,
                    notes=None,
                    idempotency_key=None,
                )
                results[key] = ("ok", created, order.order_no)
            except ApiError as exc:
                results[key] = ("error", exc.status_code, exc.code, exc.extra)
    except Exception as exc:  # noqa: BLE001 - surfaced by the assertions, never swallowed
        results[key] = ("crash", type(exc).__name__, str(exc)[:200])


def totals(engine, world: World) -> tuple[int, int, int]:
    """(stock, orders of these members, order_placed movements of this product)."""
    with Session(engine) as db:
        stock = db.scalar(select(Product.stock_qty).where(Product.id == world.product_id))
        placed = db.scalar(
            select(func.count()).select_from(Order).where(Order.member_id.in_(world.member_ids))
        )
        movements = db.scalar(
            select(func.count())
            .select_from(StockMovement)
            .where(
                StockMovement.product_id == world.product_id,
                StockMovement.reason == "order_placed",
            )
        )
        return stock, placed, movements


# ---- the last units ----------------------------------------------------------------------------


@pytest.mark.parametrize("repetition", [1, 2, 3])
def test_two_members_ordering_the_last_units_one_wins(race_engine, repetition):
    world = seed_world(race_engine, members=2, stock=12)  # stock covers exactly one cart
    barrier = threading.Barrier(2)
    results: dict = {}
    threads = [
        threading.Thread(
            target=place_in_thread, args=(race_engine, member_id, results, index, barrier)
        )
        for index, member_id in enumerate(world.member_ids)
    ]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join(JOIN_SECONDS)
        assert not thread.is_alive(), "a placement thread did not finish"

    outcomes = sorted(results.values(), key=lambda value: value[0])
    assert len(outcomes) == 2, results
    winner, loser = outcomes[1], outcomes[0]  # "error" sorts before "ok"
    assert winner[0] == "ok" and winner[1] is True, results
    assert loser[:3] == ("error", 409, "cart_invalid"), results
    assert loser[3] == {"items": [{"product_id": str(world.product_id), "reason": "out_of_stock"}]}
    assert totals(race_engine, world) == (0, 1, 1)


# ---- the lock wait -----------------------------------------------------------------------------


def _backend_waits_on_a_product_lock(engine) -> bool:
    with engine.connect() as conn:
        waiting = conn.execute(
            text(
                "SELECT count(*) FROM pg_stat_activity "
                "WHERE datname = current_database() AND wait_event_type = 'Lock' "
                "AND query ILIKE '%FROM products%' AND query ILIKE '%FOR UPDATE%'"
            )
        ).scalar_one()
        conn.rollback()
        return waiting > 0


def test_a_placement_waits_for_the_row_lock_then_rechecks_the_stock(race_engine):
    world = seed_world(race_engine, members=1, stock=120)
    holder = Session(race_engine)
    results: dict = {}
    thread = threading.Thread(
        target=place_in_thread, args=(race_engine, world.member_ids[0], results, "waiter")
    )
    try:
        holder.execute(select(Product).where(Product.id == world.product_id).with_for_update())
        thread.start()

        deadline = time.monotonic() + 15
        while time.monotonic() < deadline and not _backend_waits_on_a_product_lock(race_engine):
            time.sleep(POLL_STEP)  # a bounded poll, not a stand-in for synchronisation
        assert _backend_waits_on_a_product_lock(race_engine), "the placement never waited"
        assert thread.is_alive() and "waiter" not in results  # it is really blocked

        # The holder takes the stock away and lets go: the waiting placement must see that.
        holder.execute(update(Product).where(Product.id == world.product_id).values(stock_qty=0))
        holder.commit()
        thread.join(JOIN_SECONDS)
        assert not thread.is_alive(), "the placement stayed blocked after the lock was released"
    finally:
        holder.close()
        thread.join(JOIN_SECONDS)

    assert results["waiter"][:3] == ("error", 409, "cart_invalid"), results
    assert totals(race_engine, world) == (0, 0, 0)


# ---- cart writes wait for a placement (WR-01) --------------------------------------------------


def _backend_waits_on_a_cart_lock(engine) -> bool:
    with engine.connect() as conn:
        waiting = conn.execute(
            text(
                "SELECT count(*) FROM pg_stat_activity "
                "WHERE datname = current_database() AND wait_event_type = 'Lock' "
                "AND query ILIKE '%FROM carts%' AND query ILIKE '%FOR UPDATE%'"
            )
        ).scalar_one()
        conn.rollback()
        return waiting > 0


def write_in_thread(engine, write, results: dict) -> None:
    try:
        with Session(engine, expire_on_commit=False) as db:
            try:
                write(db)
                results["writer"] = ("ok",)
            except ApiError as exc:
                results["writer"] = ("error", exc.status_code, exc.code)
    except Exception as exc:  # noqa: BLE001 - surfaced by the assertions, never swallowed
        results["writer"] = ("crash", type(exc).__name__, str(exc)[:200])


def test_a_cart_change_during_a_placement_waits_and_is_not_lost(race_engine):
    world = seed_world(race_engine, members=1, stock=120)
    member_id = world.member_ids[0]
    holder = Session(race_engine)  # stands in for place_order between reading and deleting the lines
    results: dict = {}
    thread = threading.Thread(
        target=write_in_thread,
        args=(
            race_engine,
            lambda db: cart_service.set_quantity(db, member_id, world.product_id, 24),
            results,
        ),
    )
    try:
        cart_row = holder.execute(
            select(Cart).where(Cart.member_id == member_id).with_for_update()
        ).scalar_one()
        assert holder.scalars(
            select(CartItem.quantity).where(CartItem.cart_id == cart_row.id)
        ).all() == [12]
        thread.start()

        deadline = time.monotonic() + 15
        while time.monotonic() < deadline and not _backend_waits_on_a_cart_lock(race_engine):
            time.sleep(POLL_STEP)  # a bounded poll, not a stand-in for synchronisation
        assert _backend_waits_on_a_cart_lock(race_engine), "the cart write never waited"
        assert thread.is_alive() and "writer" not in results  # it is really blocked

        # The "placement" spends the cart it read and commits, as place_order's step 4 does.
        holder.execute(delete(CartItem).where(CartItem.cart_id == cart_row.id))
        holder.commit()
        thread.join(JOIN_SECONDS)
        assert not thread.is_alive(), "the cart write stayed blocked after the lock was released"
    finally:
        holder.close()
        thread.join(JOIN_SECONDS)

    assert results["writer"] == ("ok",), results
    # The change made during the placement survives in the cart instead of being deleted with it.
    with Session(race_engine) as db:
        kept = db.execute(
            select(CartItem.product_id, CartItem.quantity)
            .join(Cart, Cart.id == CartItem.cart_id)
            .where(Cart.member_id == member_id)
        ).all()
    assert [tuple(row) for row in kept] == [(world.product_id, 24)]


# ---- numbering ---------------------------------------------------------------------------------


def test_the_financial_year_starts_on_the_first_of_april_in_india():
    last_second = datetime(2027, 3, 31, 18, 29, 59, tzinfo=UTC)  # 23:59:59 IST on 31 March
    first_second = datetime(2027, 3, 31, 18, 30, 0, tzinfo=UTC)  # 00:00:00 IST on 1 April
    assert numbering.financial_year(last_second) == (2026, "2026-27")
    assert numbering.financial_year(first_second) == (2027, "2027-28")
    assert numbering.financial_year(datetime(2026, 12, 10, 10, 0, tzinfo=UTC)) == (2026, "2026-27")
    assert numbering.format_order_no(2026, 1) == "ORD/26-27/00001"
    assert numbering.format_order_no(2099, 12345) == "ORD/99-00/12345"


def test_a_rolled_back_number_is_issued_again(race_engine):
    at = datetime(2060, 5, 1, 9, 0, tzinfo=UTC)  # financial year 2060-61, used by no other test
    with Session(race_engine) as db:
        first = numbering.next_number(db, "order", at)
        db.rollback()  # the placement was refused after the number was taken
        second = numbering.next_number(db, "order", at)
        db.commit()
    with Session(race_engine) as db:
        third = numbering.next_number(db, "order", at)
        db.commit()
    assert (first, second, third) == (1, 1, 2)


def test_each_financial_year_counts_on_its_own(race_engine):
    year_a = datetime(2070, 6, 1, 9, 0, tzinfo=UTC)
    year_b = datetime(2071, 6, 1, 9, 0, tzinfo=UTC)
    with Session(race_engine) as db:
        seen = [
            numbering.next_number(db, "order", year_a),
            numbering.next_number(db, "order", year_a),
            numbering.next_number(db, "order", year_b),
            numbering.next_number(db, "invoice", year_a),
            numbering.next_number(db, "order", year_a),
        ]
        db.commit()
    assert seen == [1, 2, 1, 1, 3]
