"""Capped raw request-body reader, shared by the photo and CSV uploads.

Upload routes take no FastAPI file, form or body parameters, so nothing is read from the
request before the authentication dependencies have run. The handler then calls
``read_capped_body``, which refuses an oversized body without reading all of it.
"""

from __future__ import annotations

from fastapi import Request

from app.core.errors import ApiError


async def read_capped_body(
    request: Request, limit: int, code: str = "payload_too_large"
) -> bytes:
    """Read the request body, refusing it with 413 once it passes ``limit`` bytes."""

    def too_large() -> ApiError:
        return ApiError(413, "Payload too large", code)

    declared = request.headers.get("content-length")
    if declared is not None:
        try:
            length = int(declared)
        except ValueError:
            raise too_large() from None
        if length < 0 or length > limit:
            raise too_large()  # refused before a single byte is read

    body = bytearray()
    async for chunk in request.stream():
        body.extend(chunk)
        if len(body) > limit:
            raise too_large()  # stop reading as soon as the cap is passed
    return bytes(body)
