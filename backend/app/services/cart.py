"""The server-side cart (CART-01..CART-03, STK-02).

Every query is scoped to the caller's ``member_id`` taken from the verified token (D-10); no cart
id ever comes from the client. Prices and totals are computed here from the product rows, never
from anything the client sends (SEC-04). The exact stock number never leaves this module: callers
get a stock status and issue codes only.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from decimal import Decimal
from uuid import UUID

from sqlalchemy import delete, func, select, text
from sqlalchemy.dialects import postgresql
from sqlalchemy.exc import OperationalError
from sqlalchemy.orm import Session

from app.core.errors import ApiError
from app.models import Cart, CartItem, Order, OrderItem, Product
from app.services import catalogue, money

MAX_QTY = 1_000_000
CART_LOCK_TIMEOUT = "5s"
_LOCK_NOT_AVAILABLE = "55P03"  # Postgres: lock_not_available (lock_timeout reached)


def valid_quantity(quantity: int, moq: int, qty_step: int) -> str | None:
    """None when ``quantity`` is moq + k x step, else ``below_minimum`` or ``off_step`` (D-20)."""
    if quantity < moq:
        return "below_minimum"
    if (quantity - moq) % qty_step != 0:
        return "off_step"
    return None


def largest_valid_quantity(stock_qty: int, moq: int, qty_step: int) -> int:
    """The largest amount at or under the stock (and MAX_QTY) that is moq + k x step.

    Only meaningful when ``stock_qty >= moq``; callers check that first (below that there is no
    valid amount at all).
    """
    return moq + ((min(stock_qty, MAX_QTY) - moq) // qty_step) * qty_step


def get_or_create_cart(db: Session, member_id: UUID) -> Cart:
    db.execute(
        postgresql.insert(Cart)
        .values(member_id=member_id)
        .on_conflict_do_nothing(index_elements=["member_id"])
    )
    return db.execute(select(Cart).where(Cart.member_id == member_id)).scalar_one()


def lock_cart(db: Session, member_id: UUID) -> Cart:
    """The member's cart row, created if needed and locked ``FOR UPDATE`` until the commit (WR-01).

    Every cart write takes this lock first. Placement takes the same lock first too, so a cart
    write can never commit between placement reading the lines and deleting them: it waits for
    the placement to finish, or the placement waits for it. The lock order everywhere stays the
    cart row, then products in id order (placement only), then the counter row, so no deadlock.
    A wait longer than ``CART_LOCK_TIMEOUT`` answers 503 ``busy_try_again``.
    """
    try:
        db.execute(text(f"SET LOCAL lock_timeout = '{CART_LOCK_TIMEOUT}'"))
        get_or_create_cart(db, member_id)
        return db.execute(
            select(Cart)
            .where(Cart.member_id == member_id)
            .with_for_update()
            .execution_options(populate_existing=True)
        ).scalar_one()
    except OperationalError as exc:
        if getattr(exc.orig, "sqlstate", None) != _LOCK_NOT_AVAILABLE:
            raise
        db.rollback()
        raise ApiError(503, "The shop is busy, try again", "busy_try_again") from None


def set_quantity(db: Session, member_id: UUID, product_id: UUID, quantity: int) -> None:
    # The cart lock comes first, so the checks below read the product after any placement it
    # waited for has committed.
    cart = lock_cart(db, member_id)
    row = db.execute(catalogue.member_visible_products().where(Product.id == product_id)).first()
    if row is None:
        raise ApiError(404, "Not found", "not_found")
    product = row[0]

    problem = valid_quantity(quantity, product.moq, product.qty_step)
    if problem == "below_minimum":
        raise ApiError(422, "Quantity is below the minimum order", problem)
    if problem == "off_step":
        raise ApiError(422, "Quantity does not match the pack step", problem)

    threshold = catalogue.low_stock_threshold(db)
    if catalogue.stock_status(product.stock_qty, product.moq, threshold) == "out_of_stock":
        raise ApiError(409, "This item is out of stock", "out_of_stock")
    if quantity > product.stock_qty:
        raise ApiError(409, "Not enough stock", "insufficient_stock")

    _upsert_line(db, cart.id, product_id, quantity)
    db.commit()


def _upsert_line(db: Session, cart_id: UUID, product_id: UUID, quantity: int) -> None:
    insert = postgresql.insert(CartItem).values(
        cart_id=cart_id, product_id=product_id, quantity=quantity
    )
    db.execute(
        insert.on_conflict_do_update(
            constraint="uq_cart_items_cart_product",
            set_={"quantity": insert.excluded.quantity, "updated_at": func.now()},
        )
    )


def remove_line(db: Session, member_id: UUID, product_id: UUID) -> None:
    cart = lock_cart(db, member_id)
    db.execute(
        delete(CartItem).where(CartItem.cart_id == cart.id, CartItem.product_id == product_id)
    )
    db.commit()


def clear_cart(db: Session, member_id: UUID) -> None:
    cart = lock_cart(db, member_id)
    db.execute(delete(CartItem).where(CartItem.cart_id == cart.id))
    db.commit()


# ---- reorder (ORD-04) -------------------------------------------------------------------------


@dataclass
class ReorderResult:
    added: int
    skipped: list[dict[str, str]]


def reorder_into_cart(db: Session, member_id: UUID, order_id: UUID) -> ReorderResult:
    """Copy a past order's lines into the cart at ``max(existing, ordered)`` quantity.

    The order must be the caller's own (anyone else's is a 404, D-10). When that amount is more
    than the stock, the line is added at the largest valid amount within stock and reported as
    ``reduced``. Lines that cannot be ordered at all today are skipped and reported with a reason;
    nothing else is touched.
    """
    owned = db.scalar(select(Order.id).where(Order.id == order_id, Order.member_id == member_id))
    if owned is None:
        raise ApiError(404, "Not found", "not_found")

    cart_row = lock_cart(db, member_id)
    lines = db.execute(
        select(OrderItem.product_id, OrderItem.product_name, OrderItem.quantity)
        .where(OrderItem.order_id == order_id)
        .order_by(OrderItem.product_name, OrderItem.id)
    ).all()
    product_ids = [line[0] for line in lines]
    visible_rows = db.execute(
        catalogue.member_visible_products().where(Product.id.in_(product_ids))
    )
    visible = {row[0].id: row[0] for row in visible_rows}
    existing = dict(
        db.execute(
            select(CartItem.product_id, CartItem.quantity).where(CartItem.cart_id == cart_row.id)
        ).all()
    )

    added = 0
    skipped: list[dict[str, str]] = []
    for product_id, name, ordered in lines:
        product = visible.get(product_id)
        reason = None
        target = ordered
        if product is None:
            reason = "unavailable"
        elif product.stock_qty < product.moq:
            reason = "out_of_stock"
        elif valid_quantity(ordered, product.moq, product.qty_step) is not None:
            reason = "quantity_rules_changed"
        else:
            kept = existing.get(product_id, 0)
            if kept > ordered and valid_quantity(kept, product.moq, product.qty_step) is None:
                target = kept
            if target > product.stock_qty:
                target = largest_valid_quantity(product.stock_qty, product.moq, product.qty_step)
                skipped.append({"product_id": str(product_id), "name": name, "reason": "reduced"})
        if reason is not None:
            skipped.append({"product_id": str(product_id), "name": name, "reason": reason})
            continue
        _upsert_line(db, cart_row.id, product_id, target)
        added += 1
    db.commit()
    return ReorderResult(added=added, skipped=skipped)


# ---- the cart as the member sees it -----------------------------------------------------------


@dataclass
class CartLine:
    product: Product
    thumb_url: str | None
    quantity: int
    line_subtotal: Decimal
    line_gst: Decimal
    line_total: Decimal
    stock_status: catalogue.StockStatus
    issues: list[str] = field(default_factory=list)


@dataclass
class CartView:
    lines: list[CartLine]
    item_count: int
    subtotal: Decimal
    gst_total: Decimal
    total: Decimal
    has_issues: bool


def view_cart(db: Session, member_id: UUID) -> CartView:
    rows = db.execute(
        select(Product, CartItem.quantity)
        .join(CartItem, CartItem.product_id == Product.id)
        .join(Cart, Cart.id == CartItem.cart_id)
        .where(Cart.member_id == member_id)
        .order_by(Product.name, Product.id)
    ).all()
    product_ids = [row[0].id for row in rows]
    visible = (
        {
            found[0].id
            for found in db.execute(
                catalogue.member_visible_products().where(Product.id.in_(product_ids))
            )
        }
        if product_ids
        else set()
    )
    thumbs = catalogue.first_images(db, product_ids)
    threshold = catalogue.low_stock_threshold(db)

    lines: list[CartLine] = []
    for product, quantity in rows:
        status = catalogue.stock_status(product.stock_qty, product.moq, threshold)
        issues: list[str] = []
        if product.id not in visible:
            issues.append("unavailable")
        if status == "out_of_stock":
            issues.append("out_of_stock")
        problem = valid_quantity(quantity, product.moq, product.qty_step)
        if problem is not None:
            issues.append(problem)
        if status != "out_of_stock" and quantity > product.stock_qty:
            issues.append("insufficient_stock")
        subtotal, gst, total = money.line_amounts(product.price, quantity, product.gst_rate)
        image_id = thumbs.get(product.id)
        lines.append(
            CartLine(
                product=product,
                thumb_url=catalogue.image_urls(image_id)[0] if image_id else None,
                quantity=quantity,
                line_subtotal=subtotal,
                line_gst=gst,
                line_total=total,
                stock_status=status,
                issues=issues,
            )
        )
    return CartView(
        lines=lines,
        item_count=len(lines),
        subtotal=sum((line.line_subtotal for line in lines), Decimal("0.00")),
        gst_total=sum((line.line_gst for line in lines), Decimal("0.00")),
        total=sum((line.line_total for line in lines), Decimal("0.00")),
        has_issues=any(line.issues for line in lines),
    )
