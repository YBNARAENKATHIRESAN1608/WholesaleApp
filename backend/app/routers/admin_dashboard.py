"""Admin dashboard: the owner's numbers for today (ADM-01, D-18).

Mounted in ``app.main`` under ``admin_only``; the handler also depends on ``require_admin``.
"""

from __future__ import annotations

from datetime import datetime

from fastapi import APIRouter, Depends, Request, Response
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.core.auth import require_admin
from app.core.db import get_db
from app.routers.admin_orders import AdminOrderRow
from app.services import dashboard, order_expiry
from app.services.profiles import Principal

router = APIRouter(prefix="/admin", tags=["admin"])


class DashboardOut(BaseModel):
    new_orders: int
    pending_orders: int
    orders_today: int
    payments_to_review: int
    recent_orders: list[AdminOrderRow]
    business_details_complete: bool
    business_details_missing: list[str]
    payments_configured: bool
    generated_at: datetime


@router.get("/dashboard", response_model=DashboardOut)
def read_dashboard(
    request: Request,
    response: Response,
    _principal: Principal = Depends(require_admin),
    db: Session = Depends(get_db),
) -> DashboardOut:
    response.headers["Cache-Control"] = "no-store"
    order_expiry.sweep_before_read(db)
    data = dashboard.build(
        db, request.app.state.settings, getattr(request.app.state, "razorpay", None)
    )
    return DashboardOut(**data)
