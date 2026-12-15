"""Invoice routes: the member's own invoices (``member_router``) and the owner's (``admin_router``).

Both routers are mounted in ``app.main``. The PDF is served only through these two authenticated
routes (T-04-41): a member reaches their own invoice, an admin any invoice. The files live under
INVOICE_ROOT, outside the media folder, and no static route points at them.
"""

from __future__ import annotations

from uuid import UUID

from fastapi import APIRouter, Depends, Request, Response
from sqlalchemy.orm import Session

from app.core.auth import require_admin, require_member
from app.core.db import get_db
from app.core.errors import ApiError
from app.models import Order
from app.services import invoices, orders
from app.services.profiles import Principal

member_router = APIRouter(tags=["invoices"])
admin_router = APIRouter(prefix="/admin", tags=["admin"])

MEMBER_NOT_READY = "The invoice is not ready yet. Please call the shop."
ADMIN_NOT_READY = "Add your business details in Settings to print invoices."


def _pdf_response(
    db: Session, request: Request, order: Order, actor_id: UUID, not_ready: str
) -> Response:
    invoice = invoices.invoice_for_order(db, order.id)
    if invoice is None:
        raise ApiError(404, "Not found", "not_found")
    try:
        pdf = invoices.invoice_pdf_bytes(db, request.app.state.settings, invoice, actor_id)
    except invoices.InvoiceNotPrintable:
        raise ApiError(409, not_ready, "business_details_missing") from None
    return Response(
        pdf,
        media_type="application/pdf",
        headers={
            "Content-Disposition": (
                f'attachment; filename="{invoices.invoice_file_name(invoice.invoice_no)}"'
            ),
            "Cache-Control": "no-store",
            "X-Content-Type-Options": "nosniff",
        },
    )


@member_router.get("/orders/{order_id}/invoice")
def member_invoice(
    order_id: UUID,
    request: Request,
    principal: Principal = Depends(require_member),
    db: Session = Depends(get_db),
) -> Response:
    order = orders.get_member_order(db, principal.user_id, order_id)  # 404 for anyone else's
    return _pdf_response(db, request, order, principal.user_id, MEMBER_NOT_READY)


@admin_router.get("/orders/{order_id}/invoice")
def admin_invoice(
    order_id: UUID,
    request: Request,
    principal: Principal = Depends(require_admin),
    db: Session = Depends(get_db),
) -> Response:
    order = orders.get_order(db, order_id)
    return _pdf_response(db, request, order, principal.user_id, ADMIN_NOT_READY)
