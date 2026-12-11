"""The owner's dashboard numbers (ADM-01, D-18).

Every figure here reuses a rule that already lives elsewhere, so the dashboard can never
disagree with the screens it links to: the sidebar count of new orders, the one
"payment needs review" rule, the seller fields an invoice needs.
"""

from __future__ import annotations

from datetime import datetime
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.config import Settings
from app.models import BusinessSettings, Order
from app.services import invoices, orders, payments

RECENT_ORDERS = 10


def _count(db: Session, *conditions: Any) -> int:
    return db.scalar(select(func.count()).select_from(Order).where(*conditions)) or 0


def build(
    db: Session,
    settings: Settings,
    gateway: object | None,
    *,
    now: datetime | None = None,
) -> dict[str, Any]:
    """The dashboard payload. ``now`` is for tests; it defaults to the real clock."""
    moment = now or datetime.now(orders.IST)
    day_start = moment.astimezone(orders.IST).replace(hour=0, minute=0, second=0, microsecond=0)

    seller = db.scalars(select(BusinessSettings).limit(1)).first()
    missing = invoices.seller_details_missing(seller)

    recent = db.execute(
        orders.admin_orders_statement(orders.OrderFilters()).limit(RECENT_ORDERS)
    ).all()

    return {
        "new_orders": orders.counters(db)["placed_orders"],
        "pending_orders": _count(db, Order.status.in_(("placed", "confirmed"))),
        "orders_today": _count(db, Order.placed_at >= day_start),
        "payments_to_review": _count(db, payments.needs_review_clause()),
        "recent_orders": [orders._admin_row(row) for row in recent],
        "business_details_complete": not missing,
        "business_details_missing": missing,
        "payments_configured": bool(settings.payments_configured and gateway is not None),
        "generated_at": moment,
    }
