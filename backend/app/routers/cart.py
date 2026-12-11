"""Member cart API (CART-01..CART-03): the cart lives on the server, per member.

There is no cart id in any URL: every route works on the caller's own cart, taken from the
verified token (SEC-03). Money is a JSON string such as "4680.00" and is always computed on the
server. No response field carries the exact stock number; a line has a ``stock_status`` and a list
of ``issues`` the app turns into words.
"""

from __future__ import annotations

from decimal import Decimal
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Depends
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy.orm import Session

from app.core.auth import require_member
from app.core.db import get_db
from app.services import cart
from app.services.cart import MAX_QTY
from app.services.profiles import Principal

router = APIRouter(prefix="/cart", tags=["cart"])

StockStatusLabel = Literal["in_stock", "low_stock", "out_of_stock"]
IssueCode = Literal[
    "unavailable", "out_of_stock", "below_minimum", "off_step", "insufficient_stock"
]


class CartQtyIn(BaseModel):
    # SEC-04 / D-19: a client-sent price, total or GST field is silently ignored. Only the quantity
    # is read, and every amount is computed on the server from the product row.
    model_config = ConfigDict(extra="ignore")

    quantity: int = Field(gt=0, le=MAX_QTY)


class CartLineOut(BaseModel):
    product_id: UUID
    sku: str
    name: str
    unit: str | None
    pack_size: str | None
    icon: str | None
    thumb_url: str | None
    price: Decimal
    gst_rate: Decimal
    moq: int
    qty_step: int
    quantity: int
    line_subtotal: Decimal
    line_gst: Decimal
    line_total: Decimal
    stock_status: StockStatusLabel
    issues: list[IssueCode]


class CartOut(BaseModel):
    lines: list[CartLineOut]
    item_count: int
    subtotal: Decimal
    gst_total: Decimal
    total: Decimal
    has_issues: bool


class ReorderSkippedOut(BaseModel):
    product_id: UUID
    name: str
    reason: Literal["unavailable", "out_of_stock", "quantity_rules_changed", "insufficient_stock"]


class ReorderOut(BaseModel):
    added: int
    skipped: list[ReorderSkippedOut]
    cart: CartOut


def _out(view: cart.CartView) -> CartOut:
    return CartOut(
        lines=[
            CartLineOut(
                product_id=line.product.id,
                sku=line.product.sku,
                name=line.product.name,
                unit=line.product.unit,
                pack_size=line.product.pack_size,
                icon=line.product.icon,
                thumb_url=line.thumb_url,
                price=line.product.price,
                gst_rate=line.product.gst_rate,
                moq=line.product.moq,
                qty_step=line.product.qty_step,
                quantity=line.quantity,
                line_subtotal=line.line_subtotal,
                line_gst=line.line_gst,
                line_total=line.line_total,
                stock_status=line.stock_status,
                issues=line.issues,  # type: ignore[arg-type]
            )
            for line in view.lines
        ],
        item_count=view.item_count,
        subtotal=view.subtotal,
        gst_total=view.gst_total,
        total=view.total,
        has_issues=view.has_issues,
    )


@router.get("", response_model=CartOut)
def read_cart(
    principal: Principal = Depends(require_member),
    db: Session = Depends(get_db),
) -> CartOut:
    return _out(cart.view_cart(db, principal.user_id))


@router.put("/items/{product_id}", response_model=CartOut)
def set_item(
    product_id: UUID,
    body: CartQtyIn,
    principal: Principal = Depends(require_member),
    db: Session = Depends(get_db),
) -> CartOut:
    cart.set_quantity(db, principal.user_id, product_id, body.quantity)
    return _out(cart.view_cart(db, principal.user_id))


@router.delete("/items/{product_id}", response_model=CartOut)
def remove_item(
    product_id: UUID,
    principal: Principal = Depends(require_member),
    db: Session = Depends(get_db),
) -> CartOut:
    cart.remove_line(db, principal.user_id, product_id)
    return _out(cart.view_cart(db, principal.user_id))


@router.delete("", response_model=CartOut)
def clear(
    principal: Principal = Depends(require_member),
    db: Session = Depends(get_db),
) -> CartOut:
    cart.clear_cart(db, principal.user_id)
    return _out(cart.view_cart(db, principal.user_id))


@router.post("/reorder/{order_id}", response_model=ReorderOut)
def reorder(
    order_id: UUID,
    principal: Principal = Depends(require_member),
    db: Session = Depends(get_db),
) -> ReorderOut:
    """Copy one of the caller's past orders into the cart (ORD-04); someone else's is a 404."""
    result = cart.reorder_into_cart(db, principal.user_id, order_id)
    return ReorderOut(
        added=result.added,
        skipped=[ReorderSkippedOut(**item) for item in result.skipped],  # type: ignore[arg-type]
        cart=_out(cart.view_cart(db, principal.user_id)),
    )
