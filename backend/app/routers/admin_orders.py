"""Admin orders API (ORD-05, ORD-06): open an order and move it along the status table.

Mounted under the ``admin_only`` parent in main.py, so ``require_admin`` runs the role check
before any handler. The admin panel keeps no transition table of its own: it shows the
``allowed_next`` list this API returns (D-15).
"""

from __future__ import annotations

from datetime import date, datetime
from decimal import Decimal
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Query, Response
from pydantic import BaseModel, ConfigDict
from sqlalchemy.orm import Session

from app.core.auth import require_admin
from app.core.db import get_db
from app.core.pagination import Page, PageParams, page_params
from app.routers.orders import OrderOut
from app.services import orders, orders_csv
from app.services.profiles import Principal

router = APIRouter(prefix="/admin", tags=["admin"])

OrderStatus = Literal["placed", "confirmed", "packed", "dispatched", "delivered", "cancelled"]


class StatusIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    status: OrderStatus


class OrderMemberOut(BaseModel):
    id: UUID
    username: str | None
    business_name: str | None
    contact_name: str | None
    phone: str | None
    gstin: str | None


class AdminOrderOut(OrderOut):
    member: OrderMemberOut
    allowed_next: list[str]


class AdminOrderRow(BaseModel):
    id: UUID
    order_no: str
    status: str
    payment_method: str
    payment_status: str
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
    status: OrderStatus | None = None,
    member_id: UUID | None = None,
    q: str | None = Query(None, max_length=64),
    placed_from: date | None = None,
    placed_to: date | None = None,
    sort: str = "-placed_at",
) -> orders.OrderFilters:
    """The filters of the list (and, later, the CSV export), read from the query string."""
    return orders.OrderFilters(
        status=status,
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
    order = orders.get_order(db, order_id)
    return AdminOrderOut(**orders.admin_order_out(db, order))


@router.post("/orders/{order_id}/status", response_model=AdminOrderOut)
def set_order_status(
    order_id: UUID,
    body: StatusIn,
    principal: Principal = Depends(require_admin),
    db: Session = Depends(get_db),
) -> AdminOrderOut:
    order = orders.transition_order(db, principal.user_id, order_id, body.status)
    return AdminOrderOut(**orders.admin_order_out(db, order))
