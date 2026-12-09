"""Stock adjustments with a ledger (STK-01, D-09).

The product row is locked, the new count is checked, and the stock update, the ledger row and
the audit row are committed together. Nothing else in the admin API changes ``stock_qty``.
"""

from __future__ import annotations

from collections.abc import Callable
from datetime import datetime
from typing import Any, Literal
from uuid import UUID

from sqlalchemy import exists, select
from sqlalchemy.orm import Session

from app.core.errors import ApiError
from app.core.pagination import Page, PageParams, paginate
from app.models import Product, Profile, StockMovement
from app.services import audit
from app.services.catalogue import now_utc

Mode = Literal["add", "remove", "set"]
MAX_STOCK = 1_000_000_000


def adjust_stock(
    db: Session,
    actor_id: UUID,
    product_id: UUID,
    *,
    mode: Mode,
    quantity: int,
    reason: str,
    note: str | None,
) -> tuple[Product, StockMovement, datetime]:
    """Change the stock. Also returns the product's ``updated_at`` from before the change, so an
    open edit page can tell whether anyone else changed the product in between (T-02-43)."""
    product = db.execute(
        select(Product)
        .where(Product.id == product_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    ).scalar_one_or_none()
    if product is None:
        raise ApiError(404, "Product not found", "not_found")

    if mode == "set":
        if quantity < 0:
            raise ApiError(422, "Enter a whole number of 0 or more", "validation_error")
        delta = quantity - product.stock_qty
    else:
        if quantity < 1:
            raise ApiError(422, "Enter a whole number of 1 or more", "validation_error")
        delta = quantity if mode == "add" else -quantity

    if delta == 0:
        raise ApiError(422, "That is the same as the current stock", "stock_unchanged")
    new_stock = product.stock_qty + delta
    if new_stock < 0:
        raise ApiError(409, "Stock cannot go below 0", "stock_negative")
    if new_stock > MAX_STOCK:
        raise ApiError(422, "Stock is too large", "validation_error")

    previous_updated_at = product.updated_at
    product.stock_qty = new_stock
    movement = StockMovement(
        product_id=product.id,
        change=delta,
        stock_after=new_stock,
        reason=reason,
        actor_id=actor_id,
        note=(note or "").strip() or None,
        created_at=now_utc(),
    )
    db.add(movement)
    audit.record(
        db, actor_id, "stock.adjust", "product", str(product.id),
        {"change": delta, "stock_after": new_stock, "reason": reason},
    )
    db.commit()
    db.refresh(product)  # the new updated_at is set by the database
    return product, movement, previous_updated_at


def list_movements(
    db: Session, product_id: UUID, params: PageParams, to_item: Callable[[Any, str | None], Any]
) -> Page:
    """The ledger of one product, newest first. ``to_item`` gets (movement, actor_username)."""
    if not db.scalar(select(exists().where(Product.id == product_id))):
        raise ApiError(404, "Product not found", "not_found")
    stmt = (
        select(StockMovement, Profile.username)
        .outerjoin(Profile, Profile.id == StockMovement.actor_id)
        .where(StockMovement.product_id == product_id)
        .order_by(StockMovement.created_at.desc(), StockMovement.id.desc())
    )
    return paginate(db, stmt, params, lambda row: to_item(row[0], row[1]))
