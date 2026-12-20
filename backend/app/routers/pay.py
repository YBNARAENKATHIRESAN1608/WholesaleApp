"""The member's payment page (PAY-01, PAY-02, D-01, D-03): public, reviewed routes.

``GET /pay/{token}`` serves the small Razorpay checkout page; ``POST /pay/{token}/confirm``
takes the page's success callback and pays the order only when Razorpay's signature is correct.
Neither route uses the Supabase login: the short-lived single-use session token in the address
identifies the order, the signature proves the payment, and a rate limiter runs first.
"""

from __future__ import annotations

import secrets
from typing import Annotated

from fastapi import APIRouter, BackgroundTasks, Depends, Path, Request, Response
from fastapi.responses import HTMLResponse
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.db import get_db
from app.core.ratelimit import enforce_payment_page_rate_limit
from app.models.commerce import Payment
from app.services import payments
from app.services.checkout_page import (
    STATE_HTTP_STATUS,
    content_security_policy,
    render_checkout_page,
)
from app.services.notifications import build_order_invoice_event, run_safely

router = APIRouter(prefix="/pay", tags=["pay"])

MAX_CONFIRM_BODY_BYTES = 4096
SESSION_PATH_RE = r"^[A-Za-z0-9_-]{20,64}$"

Token = Annotated[str, Path(pattern=SESSION_PATH_RE)]


class ConfirmIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    razorpay_payment_id: str = Field(pattern=r"^pay_[A-Za-z0-9]{6,40}$")
    razorpay_order_id: str = Field(pattern=r"^order_[A-Za-z0-9]{6,40}$")
    razorpay_signature: str = Field(pattern=r"^[0-9a-f]{64}$")


class ConfirmOut(BaseModel):
    result: str


@router.get(
    "/{token}",
    response_class=HTMLResponse,
    dependencies=[Depends(enforce_payment_page_rate_limit)],
)
def checkout_page(
    token: Token, request: Request, db: Session = Depends(get_db)
) -> HTMLResponse:
    context = payments.page_context(
        db, request.app.state.settings, request.app.state.razorpay, token
    )
    nonce = secrets.token_urlsafe(16)
    return HTMLResponse(
        render_checkout_page(context, nonce),
        status_code=STATE_HTTP_STATUS[context.state],
        headers={
            "Cache-Control": "no-store",
            "Referrer-Policy": "no-referrer",
            "X-Frame-Options": "DENY",
            "X-Content-Type-Options": "nosniff",
            "Content-Security-Policy": content_security_policy(nonce),
        },
    )


@router.post(
    "/{token}/confirm",
    response_model=ConfirmOut,
    max_body_size=MAX_CONFIRM_BODY_BYTES,
    dependencies=[Depends(enforce_payment_page_rate_limit)],
)
def confirm_payment(
    token: Token,
    body: ConfirmIn,
    request: Request,
    response: Response,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db),
) -> ConfirmOut:
    result = payments.confirm_checkout(
        db,
        request.app.state.settings,
        token,
        razorpay_order_id=body.razorpay_order_id,
        razorpay_payment_id=body.razorpay_payment_id,
        razorpay_signature=body.razorpay_signature,
    )
    if result == "paid":
        notifier = getattr(request.app.state, "notifier", None)
        if notifier is not None and notifier.email_configured:
            order_id = db.scalar(
                select(Payment.order_id).where(Payment.razorpay_order_id == body.razorpay_order_id)
            )
            if order_id is not None:
                event = build_order_invoice_event(
                    db, request.app.state.settings, order_id, notifier=notifier
                )
                if event is not None:
                    background_tasks.add_task(run_safely, notifier.order_invoiced, event)
    response.headers["Cache-Control"] = "no-store"
    return ConfirmOut(result=result)
