"""Razorpay webhook (stub). Public by design: only a valid HMAC signature proves the sender.

Phase 4 fills in the event handling. For now a correctly signed request is acknowledged and
nothing else happens.
"""

from __future__ import annotations

import hashlib
import hmac
import json
import logging

from fastapi import APIRouter, Request

from app.core.errors import ApiError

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


@router.post("/razorpay")
async def razorpay_webhook(request: Request) -> dict[str, str]:
    body = await _read_capped_body(request)

    secret = request.app.state.settings.RAZORPAY_WEBHOOK_SECRET
    signature = request.headers.get("x-razorpay-signature")
    secret_value = secret.get_secret_value() if secret is not None else ""
    # Starlette decodes header values as latin-1; a non-ASCII value can never be a hex digest,
    # and compare_digest raises TypeError on non-ASCII str, so refuse it first (WR-04) and
    # compare bytes.
    if not secret_value or not signature or not signature.isascii():
        raise ApiError(401, "Invalid signature", "invalid_signature")  # fail closed
    expected = hmac.new(secret_value.encode("utf-8"), body, hashlib.sha256).hexdigest()
    if not hmac.compare_digest(expected.encode("ascii"), signature.encode("ascii")):
        raise ApiError(401, "Invalid signature", "invalid_signature")

    try:
        event = json.loads(body).get("event")
    except (ValueError, AttributeError):
        event = None
    logger.info("Razorpay webhook accepted: event=%s", event if isinstance(event, str) else "?")
    return {"status": "accepted"}
