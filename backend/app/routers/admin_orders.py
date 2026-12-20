"""Admin orders API (ORD-05, ORD-06): open an order and move it along the status table.

Mounted under the ``admin_only`` parent in main.py, so ``require_admin`` runs the role check
before any handler. The admin panel keeps no transition table of its own: it shows the
``allowed_next`` list this API returns (D-15).
"""

from __future__ import annotations

import logging
from datetime import date, datetime
from decimal import Decimal
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, BackgroundTasks, Depends, Query, Request, Response
from pydantic import BaseModel, ConfigDict, Field, field_validator
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.auth import require_admin
from app.core.db import get_db
from app.core.pagination import Page, PageParams, page_params
from app.models import DeviceToken
from app.routers.orders import OrderOut
from app.services import order_expiry, orders, orders_csv, payments
from app.services.notifications import StatusEvent, run_safely
from app.services.payments import PaymentState
from app.services.profiles import Principal

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/admin", tags=["admin"])

MAX_NOTE = 200

OrderStatus = Literal["placed", "confirmed", "packed", "dispatched", "delivered", "cancelled"]
# The list and the export also accept "pending": placed or confirmed, still waiting for the owner.
OrderStatusFilter = Literal[
    "placed", "confirmed", "packed", "dispatched", "delivered", "cancelled", "pending"
]
PaymentFilter = Literal[
    "pending", "paid", "failed", "refunded", "credit_unpaid", "needs_review"
]


class StatusIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    status: OrderStatus


class MarkPaymentIn(BaseModel):
    """An owner's record of money: a note for the books and the payment state the admin saw."""

    model_config = ConfigDict(extra="forbid")

    note: str | None = Field(default=None, max_length=MAX_NOTE)
    expected_payment_state: PaymentState

    @field_validator("note", mode="before")
    @classmethod
    def _strip_note(cls, value: object) -> object:
        if isinstance(value, str):
            return value.strip() or None
        return value


class OrderMemberOut(BaseModel):
    id: UUID
    username: str | None
    business_name: str | None
    contact_name: str | None
    phone: str | None
    gstin: str | None


class AdminPaymentOut(BaseModel):
    id: UUID
    provider: str
    status: str
    amount: Decimal
    currency: str
    razorpay_payment_id: str | None
    failure_reason: str | None
    attempts: int
    note: str | None
    paid_at: datetime | None
    refunded_at: datetime | None


class AdminOrderOut(OrderOut):
    member: OrderMemberOut
    allowed_next: list[str]
    needs_review_reason: str | None
    payment: AdminPaymentOut | None


class AdminOrderRow(BaseModel):
    id: UUID
    order_no: str
    status: str
    payment_method: str
    payment_status: str
    payment_state: PaymentState
    needs_review: bool
    invoice_number: str | None
    total: Decimal
    item_count: int
    placed_at: datetime
    member_id: UUID
    username: str
    business_name: str | None


class CountersOut(BaseModel):
    placed_orders: int
    pending_requests: int


def order_filters(
    status: OrderStatusFilter | None = None,
    payment: PaymentFilter | None = None,
    member_id: UUID | None = None,
    q: str | None = Query(None, max_length=64),
    placed_from: date | None = None,
    placed_to: date | None = None,
    sort: str = "-placed_at",
) -> orders.OrderFilters:
    """The filters of the list (and, later, the CSV export), read from the query string."""
    return orders.OrderFilters(
        status=status,
        payment=payment,
        member_id=member_id,
        q=q,
        placed_from=placed_from,
        placed_to=placed_to,
        sort=sort,
    )


@router.get("/orders", response_model=Page[AdminOrderRow])
def list_orders(
    filters: orders.OrderFilters = Depends(order_filters),
    params: PageParams = Depends(page_params),
    _principal: Principal = Depends(require_admin),
    db: Session = Depends(get_db),
) -> Page[AdminOrderRow]:
    order_expiry.sweep_before_read(db)
    return orders.list_orders_admin(db, filters, params)


# Literal paths first: "/orders/export.csv" must win over "/orders/{order_id}" (see admin_csv).
@router.get("/orders/export.csv")
def export_orders(
    filters: orders.OrderFilters = Depends(order_filters),
    _principal: Principal = Depends(require_admin),
    db: Session = Depends(get_db),
) -> Response:
    data = orders_csv.export_orders_csv(db, filters)
    filename = orders_csv.export_file_name(datetime.now(orders.IST))
    return Response(
        content=data,
        media_type="text/csv; charset=utf-8",
        headers={
            "Content-Disposition": f'attachment; filename="{filename}"',
            "Cache-Control": "no-store",
        },
    )


@router.get("/counters", response_model=CountersOut)
def read_counters(
    _principal: Principal = Depends(require_admin),
    db: Session = Depends(get_db),
) -> CountersOut:
    return CountersOut(**orders.counters(db))


@router.get("/orders/{order_id}", response_model=AdminOrderOut)
def read_order(
    order_id: UUID,
    _principal: Principal = Depends(require_admin),
    db: Session = Depends(get_db),
) -> AdminOrderOut:
    order_expiry.sweep_before_read(db)
    order = orders.get_order(db, order_id)
    return AdminOrderOut(**orders.admin_order_out(db, order))


@router.post("/orders/{order_id}/status", response_model=AdminOrderOut)
def set_order_status(
    order_id: UUID,
    body: StatusIn,
    request: Request,
    background_tasks: BackgroundTasks,
    principal: Principal = Depends(require_admin),
    db: Session = Depends(get_db),
) -> AdminOrderOut:
    order = orders.transition_order(db, principal.user_id, order_id, body.status)
    out = AdminOrderOut(**orders.admin_order_out(db, order))
    # The move is committed. The push runs after the response, on plain values (D-09, D-12).
    try:
        tokens = tuple(
            db.scalars(
                select(DeviceToken.expo_push_token)
                .where(DeviceToken.member_id == order.member_id)
                .order_by(DeviceToken.created_at, DeviceToken.id)
            )
        )
        event = StatusEvent(
            order_id=str(order.id), order_no=order.order_no, status=order.status, tokens=tokens
        )
        background_tasks.add_task(
            run_safely, request.app.state.notifier.order_status_changed, event
        )
    except Exception as exc:  # noqa: BLE001 - the status change is already saved
        logger.warning("status push not queued: %s", type(exc).__name__)
    if order.status == "confirmed" and order.payment_method == "credit":
        try:
            notifier = request.app.state.notifier
            if notifier.email_configured:
                from app.services.notifications import build_order_invoice_event

                mail_event = build_order_invoice_event(
                    db,
                    request.app.state.settings,
                    order.id,
                    actor_id=principal.user_id,
                    notifier=notifier,
                )
                if mail_event is not None:
                    background_tasks.add_task(run_safely, notifier.order_invoiced, mail_event)
        except Exception as exc:  # noqa: BLE001 - the status change is already saved
            logger.warning("invoice e-mail not queued: %s", type(exc).__name__)
    return out


@router.post("/orders/{order_id}/mark-paid", response_model=AdminOrderOut)
def mark_order_paid(
    order_id: UUID,
    body: MarkPaymentIn,
    request: Request,
    background_tasks: BackgroundTasks,
    principal: Principal = Depends(require_admin),
    db: Session = Depends(get_db),
) -> AdminOrderOut:
    """Record a payment taken outside Razorpay (credit settled, cash, bank transfer)."""
    order = payments.mark_paid_offline(
        db,
        principal.user_id,
        order_id,
        note=body.note,
        expected_state=body.expected_payment_state,
    )
    try:
        notifier = request.app.state.notifier
        if notifier.email_configured:
            from app.services.notifications import build_order_invoice_event

            mail_event = build_order_invoice_event(
                db,
                request.app.state.settings,
                order.id,
                actor_id=principal.user_id,
                notifier=notifier,
            )
            if mail_event is not None:
                background_tasks.add_task(run_safely, notifier.order_invoiced, mail_event)
    except Exception as exc:  # noqa: BLE001 - the payment is already saved
        logger.warning("invoice e-mail not queued: %s", type(exc).__name__)
    return AdminOrderOut(**orders.admin_order_out(db, order))


@router.post("/orders/{order_id}/mark-refunded", response_model=AdminOrderOut)
def mark_order_refunded(
    order_id: UUID,
    body: MarkPaymentIn,
    principal: Principal = Depends(require_admin),
    db: Session = Depends(get_db),
) -> AdminOrderOut:
    """Record a refund the owner made outside the app. Nothing is sent to Razorpay (D-05)."""
    order = payments.mark_refunded(
        db,
        principal.user_id,
        order_id,
        note=body.note,
        expected_state=body.expected_payment_state,
    )
    return AdminOrderOut(**orders.admin_order_out(db, order))
