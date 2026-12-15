"""Razorpay webhook. Public by design: only a valid HMAC signature proves the sender.

A correctly signed ``payment.captured`` or ``order.paid`` event turns the order paid (and issues
its invoice) through ``payments.apply_webhook_event``; duplicates change nothing.
"""

from __future__ import annotations

import json
import logging

from fastapi import APIRouter, Depends, Request
from sqlalchemy.orm import Session

from app.core.db import get_db
from app.core.errors import ApiError
from app.services import payments, razorpay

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
    body: bytes = Depends(verified_razorpay_body), db: Session = Depends(get_db)
) -> dict[str, str]:
    """Every verified delivery is answered 200 whatever the outcome, so Razorpay stops retrying;
    only a delivery that could not be stored (no database, busy) is a 5xx, so it retries."""
    try:
        event = json.loads(body)
    except (ValueError, RecursionError):
        event = None
    name = event.get("event") if isinstance(event, dict) else None
    outcome = payments.apply_webhook_event(db, event) if isinstance(event, dict) else "ignored"
    logger.info(
        "Razorpay webhook: event=%s outcome=%s", name if isinstance(name, str) else "?", outcome
    )
    return {"status": "accepted"}
