"""Razorpay webhook. Public by design: only a valid HMAC signature proves the sender.

A correctly signed ``payment.captured`` or ``order.paid`` event turns the order paid (and issues
its invoice) through ``payments.apply_webhook_event``; duplicates change nothing.
"""

from __future__ import annotations

import json
import logging

from fastapi import APIRouter, BackgroundTasks, Depends, Request
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.db import get_db
from app.core.errors import ApiError
from app.models.commerce import Payment
from app.services import payments, razorpay
from app.services.notifications import build_order_invoice_event, run_safely

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/webhooks", tags=["webhooks"])

MAX_BODY = 1_048_576  # 1 MiB


def _too_large() -> ApiError:
    return ApiError(413, "Payload too large", "payload_too_large")


async def _read_capped_body(request: Request) -> bytes:
    declared = request.headers.get("content-length")
    if declared is not None:
        try:
            length = int(declared)
        except ValueError:
            raise _too_large() from None
        if length < 0 or length > MAX_BODY:
            raise _too_large()  # refused before a single byte is read

    body = bytearray()
    async for chunk in request.stream():
        body.extend(chunk)
        if len(body) > MAX_BODY:
            raise _too_large()  # stop reading as soon as the cap is passed
    return bytes(body)


async def verified_razorpay_body(request: Request) -> bytes:
    """The capped raw body, once its Razorpay signature checks out. Runs before any database work,
    so an unsigned request is 401 whether or not a database is configured."""
    body = await _read_capped_body(request)
    signature = request.headers.get("x-razorpay-signature")
    secret = request.app.state.settings.RAZORPAY_WEBHOOK_SECRET
    if not razorpay.webhook_signature_ok(body, signature, secret):  # fails closed, WR-04
        raise ApiError(401, "Invalid signature", "invalid_signature")
    return body


@router.post("/razorpay")
def razorpay_webhook(
    request: Request,
    background_tasks: BackgroundTasks,
    body: bytes = Depends(verified_razorpay_body),
    db: Session = Depends(get_db),
) -> dict[str, str]:
    """Every verified delivery is answered 200 whatever the outcome, so Razorpay stops retrying;
    only a delivery that could not be stored (no database, busy) is a 5xx, so it retries."""
    try:
        event = json.loads(body)
    except (ValueError, RecursionError):
        event = None
    name = event.get("event") if isinstance(event, dict) else None
    outcome = payments.apply_webhook_event(db, event) if isinstance(event, dict) else "ignored"
    if outcome == "paid" and isinstance(event, dict):
        notifier = getattr(request.app.state, "notifier", None)
        if notifier is not None and notifier.email_configured:
            payload = event.get("payload") if isinstance(event.get("payload"), dict) else {}
            payment_entity = (
                (payload.get("payment") or {}).get("entity")
                if isinstance(payload.get("payment"), dict)
                else {}
            )
            order_entity = (
                (payload.get("order") or {}).get("entity")
                if isinstance(payload.get("order"), dict)
                else {}
            )
            rzp_order_id = (
                (order_entity.get("id") if isinstance(order_entity, dict) else None)
                or (payment_entity.get("order_id") if isinstance(payment_entity, dict) else None)
            )
            if isinstance(rzp_order_id, str) and rzp_order_id:
                order_id = db.scalar(
                    select(Payment.order_id).where(Payment.razorpay_order_id == rzp_order_id)
                )
                if order_id is not None:
                    mail_event = build_order_invoice_event(
                        db, request.app.state.settings, order_id, notifier=notifier
                    )
                    if mail_event is not None:
                        background_tasks.add_task(run_safely, notifier.order_invoiced, mail_event)
    logger.info(
        "Razorpay webhook: event=%s outcome=%s", name if isinstance(name, str) else "?", outcome
    )
    return {"status": "accepted"}
