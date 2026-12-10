"""Admin orders API (ORD-05, ORD-06): open an order and move it along the status table.

Mounted under the ``admin_only`` parent in main.py, so ``require_admin`` runs the role check
before any handler. The admin panel keeps no transition table of its own: it shows the
``allowed_next`` list this API returns (D-15).
"""

from __future__ import annotations

from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Depends
from pydantic import BaseModel, ConfigDict
from sqlalchemy.orm import Session

from app.core.auth import require_admin
from app.core.db import get_db
from app.routers.orders import OrderOut
from app.services import orders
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
