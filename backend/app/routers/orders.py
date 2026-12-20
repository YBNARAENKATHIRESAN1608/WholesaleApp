"""Member orders API (ORD-01..ORD-03): place, list, view and cancel the caller's own orders.

Every handler works on ``principal.user_id`` from the verified token; an order id that belongs to
someone else is a plain 404 (SEC-03, D-10). Money is a JSON string such as "4914.00", always
computed on the server.
"""

from __future__ import annotations

import logging
from datetime import datetime
from decimal import Decimal
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, BackgroundTasks, Depends, Header, Request, Response
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.auth import require_member
from app.core.db import get_db
from app.core.errors import ApiError
from app.core.pagination import Page, PageParams, member_page_params
from app.models import BusinessSettings, Order, Profile
from app.services import order_expiry, orders, payments
from app.services.notifications import NewOrderEvent, run_safely
from app.services.payments import PaymentState
from app.services.profiles import Principal

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/orders", tags=["orders"])

MAX_TEXT = 500


class PlaceOrderIn(BaseModel):
    # SEC-04 / D-19: a client-sent price, total or GST field is silently ignored. Only the
    # delivery address and the notes are read; every amount comes from the locked product rows.
    model_config = ConfigDict(extra="ignore")

    delivery_address: str | None = Field(default=None, max_length=MAX_TEXT)
    notes: str | None = Field(default=None, max_length=MAX_TEXT)
    # "credit" needs the owner's permission for this member; the server checks it (D-07).
    payment_method: Literal["online", "credit"] = "online"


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


class OrderInvoiceOut(BaseModel):
    number: str
    date: datetime
    total: Decimal
    printable: bool


class OrderOut(BaseModel):
    id: UUID
    order_no: str
    status: str
    payment_method: str
    payment_status: str
    payment_state: PaymentState
    payment_due_at: datetime | None
    can_pay: bool
    paid_at: datetime | None
    refunded_at: datetime | None
    cancel_reason: str | None
    needs_review: bool
    invoice: OrderInvoiceOut | None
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


class PaymentSessionIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    return_url: str = Field(max_length=payments.MAX_RETURN_URL)


class PaymentSessionOut(BaseModel):
    path: str
    expires_at: datetime


class PaymentSyncOut(BaseModel):
    result: str


class OrderSummaryOut(BaseModel):
    id: UUID
    order_no: str
    status: str
    payment_method: str
    payment_status: str
    payment_state: PaymentState
    needs_review: bool
    cancel_reason: str | None
    total: Decimal
    item_count: int
    placed_at: datetime


def _queue_order_alert(
    request: Request,
    background_tasks: BackgroundTasks,
    db: Session,
    principal: Principal,
    order: Order,
    item_count: int,
) -> None:
    """Queue the owner's e-mail. Runs after the order is committed and never fails the request."""
    try:
        alert_email = db.scalar(select(BusinessSettings.alert_email).limit(1))
        business_name = db.scalar(
            select(Profile.business_name).where(Profile.id == principal.user_id)
        )
        event = NewOrderEvent(
            order_no=order.order_no,
            business_name=business_name or principal.username,
            item_count=item_count,
            total=f"{order.total:.2f}",
            alert_email=alert_email,
        )
        background_tasks.add_task(run_safely, request.app.state.notifier.order_placed, event)
    except Exception as exc:  # noqa: BLE001 - the order is already committed
        logger.warning("order alert not queued: %s", type(exc).__name__)


@router.post("", response_model=OrderOut, status_code=201)
def place_order(
    body: PlaceOrderIn,
    request: Request,
    background_tasks: BackgroundTasks,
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
        payment_method=body.payment_method,
    )
    out = OrderOut(**orders.order_out(db, order))
    if created:
        _queue_order_alert(request, background_tasks, db, principal, order, out.item_count)
    else:
        response.status_code = 200  # a retry of the same request: the original order
    return out


@router.get("", response_model=Page[OrderSummaryOut])
def list_orders(
    params: PageParams = Depends(member_page_params),
    principal: Principal = Depends(require_member),
    db: Session = Depends(get_db),
) -> Page[OrderSummaryOut]:
    order_expiry.sweep_before_read(db)
    return orders.list_member_orders(db, principal.user_id, params)


@router.get("/{order_id}", response_model=OrderOut)
def read_order(
    order_id: UUID,
    principal: Principal = Depends(require_member),
    db: Session = Depends(get_db),
) -> OrderOut:
    order_expiry.sweep_before_read(db)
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


@router.post("/{order_id}/payment-session", response_model=PaymentSessionOut, status_code=201)
def create_payment_session(
    order_id: UUID,
    body: PaymentSessionIn,
    request: Request,
    response: Response,
    principal: Principal = Depends(require_member),
    db: Session = Depends(get_db),
) -> PaymentSessionOut:
    """Open the payment page for the caller's own online order (PAY-01).

    ``path`` is relative: the app joins it to its own API base URL, the server never builds an
    absolute URL from the Host header. The token inside is shown once and stored only as a hash.
    """
    token, expires_at = payments.start_payment_session(
        db,
        request.app.state.razorpay,
        request.app.state.settings,
        principal.user_id,
        order_id,
        body.return_url,
    )
    response.headers["Cache-Control"] = "no-store"
    return PaymentSessionOut(path=f"/pay/{token}", expires_at=expires_at)


@router.post("/{order_id}/payment-sync", response_model=PaymentSyncOut)
def sync_payment(
    order_id: UUID,
    request: Request,
    response: Response,
    background_tasks: BackgroundTasks,
    principal: Principal = Depends(require_member),
    db: Session = Depends(get_db),
) -> PaymentSyncOut:
    """Ask Razorpay directly what happened to the caller's own online order (PAY-02).

    The app calls this while it checks a payment, so a webhook that is late or missing cannot
    leave the Payment screen waiting. It writes nothing unless Razorpay's own answer says so.
    """
    result = payments.sync_payment(
        db, request.app.state.razorpay, member_id=principal.user_id, order_id=order_id
    )
    if result == "paid":
        notifier = getattr(request.app.state, "notifier", None)
        if notifier is not None and notifier.email_configured:
            from app.services.notifications import build_order_invoice_event

            mail_event = build_order_invoice_event(
                db, request.app.state.settings, order_id, notifier=notifier
            )
            if mail_event is not None:
                background_tasks.add_task(run_safely, notifier.order_invoiced, mail_event)
    response.headers["Cache-Control"] = "no-store"
    return PaymentSyncOut(result=result)
