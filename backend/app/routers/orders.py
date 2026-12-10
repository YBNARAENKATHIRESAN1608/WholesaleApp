"""Member orders API (ORD-01..ORD-03): place, list, view and cancel the caller's own orders.

Every handler works on ``principal.user_id`` from the verified token; an order id that belongs to
someone else is a plain 404 (SEC-03, D-10). Money is a JSON string such as "4914.00", always
computed on the server.
"""

from __future__ import annotations

from datetime import datetime
from decimal import Decimal
from uuid import UUID

from fastapi import APIRouter, Depends, Header, Response
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy.orm import Session

from app.core.auth import require_member
from app.core.db import get_db
from app.core.errors import ApiError
from app.core.pagination import Page, PageParams, member_page_params
from app.services import orders
from app.services.profiles import Principal

router = APIRouter(prefix="/orders", tags=["orders"])

MAX_TEXT = 500


class PlaceOrderIn(BaseModel):
    # SEC-04 / D-19: a client-sent price, total or GST field is silently ignored. Only the
    # delivery address and the notes are read; every amount comes from the locked product rows.
    model_config = ConfigDict(extra="ignore")

    delivery_address: str | None = Field(default=None, max_length=MAX_TEXT)
    notes: str | None = Field(default=None, max_length=MAX_TEXT)


class OrderItemOut(BaseModel):
    product_id: UUID
    sku: str
    product_name: str
    unit: str | None
    hsn_code: str | None
    unit_price: Decimal
    quantity: int
    gst_rate: Decimal
    line_subtotal: Decimal
    line_gst: Decimal
    line_total: Decimal


class OrderOut(BaseModel):
    id: UUID
    order_no: str
    status: str
    payment_method: str
    payment_status: str
    subtotal: Decimal
    gst_total: Decimal
    total: Decimal
    delivery_address: str
    notes: str | None
    buyer_state_code: str | None
    item_count: int
    placed_at: datetime
    confirmed_at: datetime | None
    packed_at: datetime | None
    dispatched_at: datetime | None
    delivered_at: datetime | None
    cancelled_at: datetime | None
    can_cancel: bool
    items: list[OrderItemOut]


class OrderSummaryOut(BaseModel):
    id: UUID
    order_no: str
    status: str
    payment_status: str
    total: Decimal
    item_count: int
    placed_at: datetime


@router.post("", response_model=OrderOut, status_code=201)
def place_order(
    body: PlaceOrderIn,
    response: Response,
    idempotency_key: str | None = Header(None, alias="Idempotency-Key"),
    principal: Principal = Depends(require_member),
    db: Session = Depends(get_db),
) -> OrderOut:
    if idempotency_key is not None and not orders.IDEMPOTENCY_KEY_RE.match(idempotency_key):
        raise ApiError(
            422, "The Idempotency-Key header is not valid", "invalid_idempotency_key"
        )
    order, created = orders.place_order(
        db,
        principal,
        delivery_address=body.delivery_address,
        notes=body.notes,
        idempotency_key=idempotency_key,
    )
    if not created:
        response.status_code = 200  # a retry of the same request: the original order
    return OrderOut(**orders.order_out(db, order))


@router.get("", response_model=Page[OrderSummaryOut])
def list_orders(
    params: PageParams = Depends(member_page_params),
    principal: Principal = Depends(require_member),
    db: Session = Depends(get_db),
) -> Page[OrderSummaryOut]:
    return orders.list_member_orders(db, principal.user_id, params)


@router.get("/{order_id}", response_model=OrderOut)
def read_order(
    order_id: UUID,
    principal: Principal = Depends(require_member),
    db: Session = Depends(get_db),
) -> OrderOut:
    order = orders.get_member_order(db, principal.user_id, order_id)
    return OrderOut(**orders.order_out(db, order))


@router.post("/{order_id}/cancel", response_model=OrderOut)
def cancel_order(
    order_id: UUID,
    principal: Principal = Depends(require_member),
    db: Session = Depends(get_db),
) -> OrderOut:
    order = orders.cancel_order(db, principal.user_id, order_id, member_id=principal.user_id)
    return OrderOut(**orders.order_out(db, order))
