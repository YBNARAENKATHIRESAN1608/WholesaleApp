"""Member orders: placement, history, detail and cancel (ORD-01..ORD-03, STK-03).

Placement is one transaction (D-06). Locks are always taken in the same order, so two requests
can never deadlock: the member's cart row, then the products in id order, then the number
counter row. Cancel locks the order row, then the products in id order. Prices, totals and the
delivery snapshot come only from rows read under those locks, never from the client (SEC-04).
"""

from __future__ import annotations

import re
from collections import defaultdict
from dataclasses import dataclass
from datetime import date, datetime, time, timedelta, timezone
from decimal import Decimal
from typing import Any
from uuid import UUID

from sqlalchemy import Select, and_, delete, func, or_, select, text
from sqlalchemy.exc import OperationalError
from sqlalchemy.orm import Session

from app.core.errors import ApiError
from app.core.pagination import Page, PageParams, like_escape, paginate, parse_sort
from app.models import Cart, CartItem, Invoice, Order, OrderItem, Product, Profile, StockMovement
from app.models.profile import AccountRequest
from app.services import (
    audit,
    cart,
    catalogue,
    inbox,
    invoices,
    money,
    numbering,
    order_states,
)
from app.services.catalogue import now_utc
from app.services.profiles import Principal

IST = timezone(timedelta(hours=5, minutes=30))  # India has no daylight saving
MAX_SEARCH_LENGTH = 64
ADMIN_SORTS = {
    "placed_at": Order.placed_at,
    "total": Order.total,
    "order_no": Order.order_no,
}
LOCK_TIMEOUT = "5s"
LOCK_NOT_AVAILABLE = "55P03"  # Postgres: lock_not_available (lock_timeout reached)
IDEMPOTENCY_KEY_RE = re.compile(r"^[A-Za-z0-9-]{8,64}$")


def _busy() -> ApiError:
    return ApiError(503, "The shop is busy, try again", "busy_try_again")


def _set_lock_timeout(db: Session) -> None:
    db.execute(text(f"SET LOCAL lock_timeout = '{LOCK_TIMEOUT}'"))


def _is_lock_timeout(exc: OperationalError) -> bool:
    return getattr(exc.orig, "sqlstate", None) == LOCK_NOT_AVAILABLE


def _lock_products(db: Session, product_ids: list[UUID]) -> dict[UUID, Product]:
    """The products, locked ``FOR UPDATE`` in id order and re-read fresh after any wait."""
    rows = db.scalars(
        select(Product)
        .where(Product.id.in_(product_ids))
        .order_by(Product.id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    return {product.id: product for product in rows}


# ---- placement ----------------------------------------------------------------------------------


def place_order(
    db: Session,
    principal: Principal,
    *,
    delivery_address: str | None,
    notes: str | None,
    idempotency_key: str | None,
    payment_method: str = "online",
) -> tuple[Order, bool]:
    """Turn the member's cart into an order. Returns ``(order, created)``.

    ``created`` is False when ``idempotency_key`` already placed an order for this member: that
    order is returned unchanged (a retry after a lost response), whatever method the retry names.
    ``payment_method`` "credit" needs ``profile.credit_allowed`` (403 ``credit_not_allowed``).
    """
    try:
        return _place_order(
            db,
            principal,
            delivery_address=delivery_address,
            notes=notes,
            idempotency_key=idempotency_key,
            payment_method=payment_method,
        )
    except OperationalError as exc:
        if not _is_lock_timeout(exc):
            raise
        db.rollback()
        raise _busy() from None


def _place_order(
    db: Session,
    principal: Principal,
    *,
    delivery_address: str | None,
    notes: str | None,
    idempotency_key: str | None,
    payment_method: str,
) -> tuple[Order, bool]:
    member_id = principal.user_id
    _set_lock_timeout(db)

    # 1. The cart row serialises a double tap: the second request finds the order (same key) or an
    #    empty cart. Every cart write takes this same lock first (cart.lock_cart, WR-01), so no
    #    line can be added or changed between the read below and the delete in step 4.
    cart.get_or_create_cart(db, member_id)
    cart_row = db.execute(
        select(Cart)
        .where(Cart.member_id == member_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    ).scalar_one()

    if idempotency_key:
        existing = db.execute(
            select(Order).where(
                Order.member_id == member_id, Order.idempotency_key == idempotency_key
            )
        ).scalar_one_or_none()
        if existing is not None:
            return existing, False

    lines = list(
        db.execute(
            select(CartItem.product_id, CartItem.quantity).where(CartItem.cart_id == cart_row.id)
        )
    )
    if not lines:
        raise ApiError(409, "Your cart is empty", "cart_empty")

    # Re-read under this transaction so a credit switch an admin just committed is seen. The
    # check comes before any stock is locked or moved (T-04-60).
    profile = db.get(Profile, member_id, populate_existing=True)
    if payment_method == "credit" and not (profile is not None and profile.credit_allowed):
        raise ApiError(
            403, "Pay later on credit is not available for your account", "credit_not_allowed"
        )
    profile_address = (profile.address if profile else None) or ""
    address = (delivery_address or "").strip() or profile_address.strip()
    if not address:
        raise ApiError(422, "Enter a delivery address", "address_required")

    # 2. Products locked in id order; every value below is read after the lock.
    quantities = {product_id: quantity for product_id, quantity in lines}
    products = _lock_products(db, sorted(quantities))
    visible = {
        row[0].id
        for row in db.execute(
            catalogue.member_visible_products().where(Product.id.in_(list(quantities)))
        )
    }

    problems: list[dict[str, str]] = []
    for product_id in sorted(quantities):
        reason = _line_problem(
            products.get(product_id), product_id in visible, quantities[product_id]
        )
        if reason is not None:
            problems.append({"product_id": str(product_id), "reason": reason})
    if problems:
        # Reasons are codes only: the exact stock number never leaves the server (T-03-13).
        raise ApiError(
            409,
            "Some items in your cart can no longer be ordered",
            "cart_invalid",
            extra={"items": problems},
        )

    # 3. Stock down, one ledger row per line.
    placed_at = now_utc()
    start_year, _ = numbering.financial_year(placed_at)
    seq = numbering.next_number(db, "order", placed_at)

    amounts: dict[UUID, tuple[Decimal, Decimal, Decimal]] = {}
    for product_id, quantity in quantities.items():
        product = products[product_id]
        amounts[product_id] = money.line_amounts(product.price, quantity, product.gst_rate)
    zero = Decimal("0.00")
    order = Order(
        order_no=numbering.format_order_no(start_year, seq),
        member_id=member_id,
        status="placed",
        payment_method=payment_method,
        payment_status="pending",
        subtotal=sum((a[0] for a in amounts.values()), zero),
        gst_total=sum((a[1] for a in amounts.values()), zero),
        total=sum((a[2] for a in amounts.values()), zero),
        delivery_address=address,
        buyer_state_code=profile.state_code if profile else None,
        notes=(notes or "").strip() or None,
        placed_at=placed_at,
        idempotency_key=idempotency_key or None,
    )
    db.add(order)
    db.flush()  # the order id, for the lines and the ledger rows

    for product_id in sorted(quantities):
        product = products[product_id]
        quantity = quantities[product_id]
        subtotal, gst, total = amounts[product_id]
        product.stock_qty = product.stock_qty - quantity
        db.add(
            StockMovement(
                product_id=product.id,
                change=-quantity,
                stock_after=product.stock_qty,
                reason="order_placed",
                order_id=order.id,
                actor_id=member_id,
                created_at=placed_at,
            )
        )
        db.add(
            OrderItem(
                order_id=order.id,
                product_id=product.id,
                sku=product.sku,
                product_name=product.name,
                unit=product.unit,
                hsn_code=product.hsn_code,
                unit_price=product.price,
                quantity=quantity,
                gst_rate=product.gst_rate,
                line_subtotal=subtotal,
                line_gst=gst,
                line_total=total,
            )
        )

    # 4. The cart is spent; one commit makes everything (and the audit row) atomic.
    db.execute(delete(CartItem).where(CartItem.cart_id == cart_row.id))
    audit.record(
        db,
        member_id,
        "order.place",
        "order",
        str(order.id),
        {
            "order_no": order.order_no,
            "total": order.total,
            "items": len(quantities),
            "payment_method": payment_method,
        },
    )
    db.commit()
    db.refresh(order)
    return order, True


def _line_problem(product: Product | None, visible: bool, quantity: int) -> str | None:
    """The first reason this cart line cannot be ordered, in the same order the cart reports."""
    if product is None or not visible:
        return "unavailable"
    if product.stock_qty < product.moq:
        return "out_of_stock"
    problem = cart.valid_quantity(quantity, product.moq, product.qty_step)
    if problem is not None:
        return problem
    if quantity > product.stock_qty:
        return "insufficient_stock"
    return None


# ---- reading ------------------------------------------------------------------------------------


def get_member_order(db: Session, member_id: UUID, order_id: UUID) -> Order:
    """The caller's own order; someone else's, or an unknown id, is a plain 404 (D-10)."""
    order = db.execute(
        select(Order).where(Order.id == order_id, Order.member_id == member_id)
    ).scalar_one_or_none()
    if order is None:
        raise ApiError(404, "Not found", "not_found")
    return order


def get_order(db: Session, order_id: UUID) -> Order:
    """Any order by id, for the admin routes; an unknown id is a plain 404."""
    order = db.get(Order, order_id)
    if order is None:
        raise ApiError(404, "Not found", "not_found")
    return order


def list_member_orders(db: Session, member_id: UUID, params: PageParams) -> Page:
    # payments imports this module for its lock helpers, so it is imported where it is used.
    from app.services import payments

    item_count = (
        select(func.count())
        .where(OrderItem.order_id == Order.id)
        .correlate(Order)
        .scalar_subquery()
    )
    stmt = (
        select(
            Order,
            item_count.label("item_count"),
            payments.paid_payment_exists().label("paid_exists"),
            payments.needs_review_clause().label("needs_review"),
        )
        .where(Order.member_id == member_id)
        .order_by(Order.placed_at.desc(), Order.id.desc())
    )

    def summary(row: Any) -> dict[str, Any]:
        order, count, paid_exists, review = row[0], row[1], bool(row[2]), bool(row[3])
        return {
            "id": order.id,
            "order_no": order.order_no,
            "status": order.status,
            "payment_method": order.payment_method,
            "payment_status": order.payment_status,
            "payment_state": payments.payment_state(order, paid_exists),
            "needs_review": review,
            "cancel_reason": order.cancel_reason,
            "total": order.total,
            "item_count": count,
            "placed_at": order.placed_at,
        }

    return paginate(db, stmt, params, summary)


def order_out(db: Session, order: Order, *, admin: bool = False) -> dict[str, Any]:
    """The order and its snapshot lines as one plain dict, for the response model.

    ``admin`` adds the admin-only payment details (see ``payments.payment_fields``).
    """
    from app.services import payments

    items = list(
        db.scalars(
            select(OrderItem)
            .where(OrderItem.order_id == order.id)
            .order_by(OrderItem.product_name, OrderItem.id)
        )
    )
    return {
        "id": order.id,
        "order_no": order.order_no,
        "status": order.status,
        "payment_method": order.payment_method,
        "payment_status": order.payment_status,
        "subtotal": order.subtotal,
        "gst_total": order.gst_total,
        "total": order.total,
        "delivery_address": order.delivery_address,
        "notes": order.notes,
        "buyer_state_code": order.buyer_state_code,
        "item_count": len(items),
        "placed_at": order.placed_at,
        "confirmed_at": order.confirmed_at,
        "packed_at": order.packed_at,
        "dispatched_at": order.dispatched_at,
        "delivered_at": order.delivered_at,
        "cancelled_at": order.cancelled_at,
        "can_cancel": bool(order_states.allowed_next(order.status, as_admin=False)),
        "cancel_reason": order.cancel_reason,
        **payments.payment_fields(db, order, admin=admin),
        "items": [
            {
                "product_id": item.product_id,
                "sku": item.sku,
                "product_name": item.product_name,
                "unit": item.unit,
                "hsn_code": item.hsn_code,
                "unit_price": item.unit_price,
                "quantity": item.quantity,
                "gst_rate": item.gst_rate,
                "line_subtotal": item.line_subtotal,
                "line_gst": item.line_gst,
                "line_total": item.line_total,
            }
            for item in items
        ],
    }


# ---- cancel -------------------------------------------------------------------------------------


def cancel_order(
    db: Session, actor_id: UUID, order_id: UUID, *, member_id: UUID | None
) -> Order:
    """Cancel an order and put its stock back. ``member_id`` None means an admin cancels."""
    try:
        return _cancel_order(db, actor_id, order_id, member_id=member_id)
    except OperationalError as exc:
        if not _is_lock_timeout(exc):
            raise
        db.rollback()
        raise _busy() from None


def _cancel_order(
    db: Session, actor_id: UUID, order_id: UUID, *, member_id: UUID | None
) -> Order:
    _set_lock_timeout(db)
    stmt = (
        select(Order)
        .where(Order.id == order_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if member_id is not None:
        stmt = stmt.where(Order.member_id == member_id)
    order = db.execute(stmt).scalar_one_or_none()
    if order is None:
        raise ApiError(404, "Not found", "not_found")

    order_states.check_transition(order.status, "cancelled", as_admin=member_id is None)

    returned: dict[UUID, int] = defaultdict(int)
    for item in db.scalars(select(OrderItem).where(OrderItem.order_id == order.id)):
        returned[item.product_id] += item.quantity
    products = _lock_products(db, sorted(returned))
    now = now_utc()
    for product_id in sorted(returned):
        product = products[product_id]
        quantity = returned[product_id]
        product.stock_qty = product.stock_qty + quantity
        db.add(
            StockMovement(
                product_id=product.id,
                change=quantity,
                stock_after=product.stock_qty,
                reason="order_cancelled",
                order_id=order.id,
                actor_id=actor_id,
                created_at=now,
            )
        )

    order.status = "cancelled"
    order.cancelled_at = now
    order.cancel_reason = "member" if member_id is not None else "admin"
    audit.record(
        db,
        actor_id,
        "order.cancel",
        "order",
        str(order.id),
        {"order_no": order.order_no, "by": "member" if member_id is not None else "admin"},
    )
    if member_id is None:
        # The shop cancelled it. A member's own cancel writes nothing: they already know.
        inbox.order_status_changed(db, order)
    db.commit()
    db.refresh(order)
    return order


# ---- admin: detail and status moves (ORD-05, ORD-06) --------------------------------------------


def admin_order_out(db: Session, order: Order) -> dict[str, Any]:
    """``order_out`` plus the member summary and the statuses the admin may move it to next.

    ``allowed_next`` comes from the one transition table, so the admin panel keeps no copy (D-15).
    """
    data = order_out(db, order, admin=True)
    profile = db.get(Profile, order.member_id)
    data["member"] = {
        "id": order.member_id,
        "username": profile.username if profile else None,
        "business_name": profile.business_name if profile else None,
        "contact_name": profile.contact_name if profile else None,
        "phone": profile.phone if profile else None,
        "gstin": profile.gstin if profile else None,
    }
    data["allowed_next"] = list(order_states.allowed_next(order.status, as_admin=True))
    return data


def transition_order(db: Session, actor_id: UUID, order_id: UUID, target: str) -> Order:
    """Move an order to ``target`` along the transition table; cancel also restores the stock."""
    if target == "cancelled":
        return cancel_order(db, actor_id, order_id, member_id=None)
    try:
        return _transition_order(db, actor_id, order_id, target)
    except OperationalError as exc:
        if not _is_lock_timeout(exc):
            raise
        db.rollback()
        raise _busy() from None


def _transition_order(db: Session, actor_id: UUID, order_id: UUID, target: str) -> Order:
    _set_lock_timeout(db)
    order = db.execute(
        select(Order)
        .where(Order.id == order_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    ).scalar_one_or_none()
    if order is None:
        raise ApiError(404, "Not found", "not_found")

    order_states.check_transition(order.status, target, as_admin=True)

    previous = order.status
    order.status = target
    setattr(order, order_states.TIMESTAMP_FIELD[target], now_utc())
    audit.record(
        db,
        actor_id,
        "order.status",
        "order",
        str(order.id),
        {"order_no": order.order_no, "from": previous, "to": target},
    )
    if target == "confirmed" and order.payment_method == "credit":
        # A credit order is invoiced when the owner confirms it, in the same commit (D-10).
        invoices.issue_for_order(db, order, actor_id)
    inbox.order_status_changed(db, order)
    db.commit()
    db.refresh(order)
    return order


# ---- admin: list, filters and counters (ORD-05, NTF-02) ------------------------------------------


@dataclass(frozen=True)
class OrderFilters:
    """The admin Orders filters. The list and the CSV export read them the same way (D-15)."""

    status: str | None = None
    member_id: UUID | None = None
    q: str | None = None
    placed_from: date | None = None
    placed_to: date | None = None
    sort: str = "-placed_at"
    payment: str | None = None


def _ist_day_start(day: date) -> datetime:
    return datetime.combine(day, time.min, tzinfo=IST)


def _payment_filter(value: str) -> Any:
    """The WHERE clause for one ``payment`` filter value; it mirrors ``payments.payment_state``."""
    from app.services import payments

    live = Order.status != "cancelled"
    if value == "needs_review":
        return payments.needs_review_clause()
    if value == "refunded":
        return Order.payment_status == "refunded"
    if value == "paid":
        return and_(
            Order.payment_status != "refunded",
            or_(Order.payment_status == "paid", payments.needs_review_clause()),
        )
    if value == "credit_unpaid":
        return and_(live, Order.payment_method == "credit", Order.payment_status == "pending")
    if value in ("failed", "pending"):
        return and_(live, Order.payment_method == "online", Order.payment_status == value)
    raise ApiError(422, "Unknown payment filter", "validation_error")


def admin_orders_statement(filters: OrderFilters) -> Select:
    """Every order with its member's names, line count, invoice number and whether a verified
    payment exists, filtered and sorted (no paging)."""
    from app.services import payments

    if (
        filters.placed_from is not None
        and filters.placed_to is not None
        and filters.placed_to < filters.placed_from
    ):
        raise ApiError(422, "The end date is before the start date", "invalid_date_range")

    item_count = (
        select(func.count())
        .where(OrderItem.order_id == Order.id)
        .correlate(Order)
        .scalar_subquery()
    )
    invoice_no = (
        select(Invoice.invoice_no)
        .where(Invoice.order_id == Order.id)
        .correlate(Order)
        .scalar_subquery()
    )
    stmt = select(
        Order,
        Profile.username,
        Profile.business_name,
        item_count.label("item_count"),
        invoice_no.label("invoice_no"),
        payments.paid_payment_exists().label("paid_exists"),
        payments.needs_review_clause().label("needs_review"),
    ).join(Profile, Profile.id == Order.member_id)

    if filters.status == "pending":  # waiting for the owner: placed or confirmed
        stmt = stmt.where(Order.status.in_(("placed", "confirmed")))
    elif filters.status is not None:
        stmt = stmt.where(Order.status == filters.status)
    if filters.payment is not None:
        stmt = stmt.where(_payment_filter(filters.payment))
    if filters.member_id is not None:
        stmt = stmt.where(Order.member_id == filters.member_id)
    term = (filters.q or "").strip()[:MAX_SEARCH_LENGTH]
    if term:
        pattern = f"%{like_escape(term)}%"
        stmt = stmt.where(
            or_(
                Order.order_no.ilike(pattern, escape="\\"),
                Profile.username.ilike(pattern, escape="\\"),
                Profile.business_name.ilike(pattern, escape="\\"),
            )
        )
    # India dates: [from 00:00 IST, to + 1 day 00:00 IST), whatever the server's own zone is.
    if filters.placed_from is not None:
        stmt = stmt.where(Order.placed_at >= _ist_day_start(filters.placed_from))
    if filters.placed_to is not None:
        stmt = stmt.where(Order.placed_at < _ist_day_start(filters.placed_to + timedelta(days=1)))
    return stmt.order_by(
        *parse_sort(filters.sort, ADMIN_SORTS, "-placed_at", tiebreaker=Order.id)
    )


def _admin_row(row: Any) -> dict[str, Any]:
    from app.services import payments

    order, username, business_name, count = row[0], row[1], row[2], row[3]
    invoice_no, paid_exists, review = row[4], bool(row[5]), bool(row[6])
    return {
        "id": order.id,
        "order_no": order.order_no,
        "status": order.status,
        "payment_method": order.payment_method,
        "payment_status": order.payment_status,
        "payment_state": payments.payment_state(order, paid_exists),
        "needs_review": review,
        "invoice_number": invoice_no,
        "total": order.total,
        "item_count": count,
        "placed_at": order.placed_at,
        "member_id": order.member_id,
        "username": username,
        "business_name": business_name,
    }


def list_orders_admin(db: Session, filters: OrderFilters, params: PageParams) -> Page:
    return paginate(db, admin_orders_statement(filters), params, _admin_row)


def counters(db: Session) -> dict[str, int]:
    """The two sidebar badges: orders waiting to be confirmed, account requests waiting."""
    placed = db.scalar(select(func.count()).select_from(Order).where(Order.status == "placed"))
    pending = db.scalar(
        select(func.count()).select_from(AccountRequest).where(AccountRequest.status == "pending")
    )
    return {"placed_orders": placed or 0, "pending_requests": pending or 0}
