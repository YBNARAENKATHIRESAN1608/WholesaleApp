"""Automatic expiry of unpaid online orders (PAY-05, D-08).

An online order that is still Placed and unpaid (payment pending or failed) when the owner's
payment timeout has passed is cancelled by the system: its stock goes back with ``order_expired``
ledger rows, ``cancel_reason`` becomes "expired" and one system ``order.expire`` audit row is
written, all in one transaction. Credit orders, paid orders and orders the owner already confirmed
are never selected.

Three callers share ``expire_due_orders``: the background sweep (``sweep_loop``, started by the
FastAPI lifespan), and ``sweep_before_read`` which the order and dashboard reads call first, so a
due order is cancelled even if the background task has not run yet.

Locks: order rows are taken ``FOR UPDATE SKIP LOCKED`` (a payment being recorded holds its order
row, so the sweep skips it instead of waiting), then every product of the batch in id order, the
same order cancel and placement use. No push or e-mail is sent: the member sees the result in the
app.
"""

from __future__ import annotations

import asyncio
import logging
from collections import defaultdict
from datetime import datetime, timedelta
from typing import TYPE_CHECKING
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session, sessionmaker
from starlette.concurrency import run_in_threadpool

from app.models import Order, OrderItem, StockMovement
from app.services import audit, inbox, payments
from app.services.catalogue import now_utc
from app.services.orders import _lock_products, _set_lock_timeout

if TYPE_CHECKING:
    from fastapi import FastAPI

logger = logging.getLogger(__name__)

SWEEP_BATCH = 50  # orders cancelled per background sweep
READ_BATCH = 20  # orders cancelled by the sweep a read does first


def expire_due_orders(db: Session, *, now: datetime | None = None, limit: int = SWEEP_BATCH) -> int:
    """Cancel up to ``limit`` due unpaid online orders, oldest first. Returns how many.

    One commit for the whole batch. Rows another transaction holds locked are skipped, never
    waited for, and are picked up by the next call.
    """
    _set_lock_timeout(db)
    now = now or now_utc()
    minutes = payments.timeout_minutes(db)
    deadline = now - timedelta(minutes=minutes)

    due = list(
        db.scalars(
            select(Order)
            .where(
                Order.status == "placed",
                Order.payment_method == "online",
                Order.payment_status.in_(("pending", "failed")),
                Order.placed_at <= deadline,
            )
            .order_by(Order.placed_at, Order.id)
            .limit(limit)
            .with_for_update(skip_locked=True)
            .execution_options(populate_existing=True)
        )
    )
    if not due:
        db.commit()
        return 0

    lines: dict[UUID, dict[UUID, int]] = defaultdict(lambda: defaultdict(int))
    for item in db.scalars(select(OrderItem).where(OrderItem.order_id.in_([o.id for o in due]))):
        lines[item.order_id][item.product_id] += item.quantity

    # Every product of the batch, once, in id order: no lock order that placement or cancel
    # could take in reverse.
    product_ids = sorted({pid for per_order in lines.values() for pid in per_order})
    products = _lock_products(db, product_ids)

    for order in due:
        for product_id in sorted(lines[order.id]):
            product = products.get(product_id)
            if product is None:
                continue
            quantity = lines[order.id][product_id]
            product.stock_qty = product.stock_qty + quantity
            db.add(
                StockMovement(
                    product_id=product.id,
                    change=quantity,
                    stock_after=product.stock_qty,
                    reason="order_expired",
                    order_id=order.id,
                    actor_id=None,
                    created_at=now,
                )
            )
        order.status = "cancelled"
        order.cancelled_at = now
        order.cancel_reason = "expired"
        audit.record(
            db,
            None,
            "order.expire",
            "order",
            str(order.id),
            {"order_no": order.order_no, "timeout_minutes": minutes},
        )
        inbox.order_status_changed(db, order)
    db.commit()
    return len(due)


def sweep_before_read(db: Session) -> None:
    """Expire a few due orders before a read. A database error never fails the read."""
    try:
        expire_due_orders(db, limit=READ_BATCH)
    except SQLAlchemyError as exc:  # includes OperationalError (lock timeout, connection)
        logger.warning("expiry sweep before a read failed: %s", type(exc).__name__)
        try:
            db.rollback()
        except SQLAlchemyError:
            logger.warning("rollback after a failed expiry sweep failed")


def run_once(sessionmaker_: sessionmaker) -> int:
    """One background sweep on a session of its own. Never raises; returns the orders expired."""
    try:
        with sessionmaker_() as session:
            count = expire_due_orders(session, limit=SWEEP_BATCH)
    except Exception as exc:  # noqa: BLE001 - a failing sweep must never take the API down
        logger.warning("expiry sweep failed: %s", type(exc).__name__)
        return 0
    if count:
        logger.info("expiry sweep cancelled %d unpaid order(s)", count)
    return count


async def sweep_loop(app: FastAPI) -> None:
    """Sleep ``EXPIRY_SWEEP_SECONDS``, sweep on a worker thread, forever (until cancelled)."""
    seconds = app.state.settings.EXPIRY_SWEEP_SECONDS
    while True:
        await asyncio.sleep(seconds)
        await run_in_threadpool(run_once, app.state.sessionmaker)
