"""Rate limiting (SEC-05).

* A per-client limit on every request (``RATE_LIMIT_DEFAULT``), enforced by slowapi.
* A stricter per-user limit on ``POST /me/password`` (``RATE_LIMIT_PASSWORD``).

Keys use the socket peer address only. Trusting X-Forwarded-For from the Caddy reverse proxy
is a Phase 5 deployment setting; until then every client behind a proxy shares one bucket.
"""

from __future__ import annotations

from fastapi import Depends, Request
from fastapi.responses import JSONResponse
from limits import parse
from limits.storage import storage_from_string
from limits.strategies import MovingWindowRateLimiter
from slowapi import Limiter
from slowapi.errors import RateLimitExceeded
from slowapi.middleware import SlowAPIMiddleware, async_check_limits
from slowapi.util import get_remote_address

from app.core.auth import authenticate
from app.core.config import Settings
from app.core.errors import ApiError
from app.services.profiles import Principal


def build_limiter(settings: Settings) -> Limiter:
    # An application-wide limit (one bucket per client across all routes), not slowapi's
    # per-route default_limits: those are keyed by URL, so varying a path parameter would
    # hand an attacker a fresh budget per URL. key_style="url" keeps slowapi from skipping
    # requests whose endpoint it cannot name (see AppWideSlowAPIMiddleware).
    return Limiter(
        key_func=get_remote_address,
        application_limits=[settings.RATE_LIMIT_DEFAULT],
        key_style="url",
        storage_uri=settings.RATE_LIMIT_STORAGE_URI,
        headers_enabled=False,
    )


class AppWideSlowAPIMiddleware(SlowAPIMiddleware):
    """SlowAPIMiddleware that checks every request.

    The stock middleware looks the endpoint up in ``app.routes`` and exempts the request when
    it finds none. FastAPI 0.165 keeps routes added with ``include_router`` lazy, so the stock
    lookup finds nothing for them and would silently disable rate limiting.
    """

    async def dispatch(self, request, call_next):
        limiter: Limiter = request.app.state.limiter
        if not limiter.enabled:
            return await call_next(request)
        error_response, _ = await async_check_limits(limiter, request, None, request.app)
        if error_response is not None:
            return error_response
        return await call_next(request)


def rate_limit_exceeded_handler(_request: Request, exc: Exception) -> JSONResponse:
    assert isinstance(exc, RateLimitExceeded)  # noqa: S101 - registered for it only
    return JSONResponse(
        status_code=429, content={"detail": "Too many requests", "code": "rate_limited"}
    )


class PasswordRateLimiter:
    """Moving-window limiter for the password-change route."""

    def __init__(self, settings: Settings) -> None:
        storage = storage_from_string(settings.RATE_LIMIT_STORAGE_URI)
        self._strategy = MovingWindowRateLimiter(storage)
        self._item = parse(settings.RATE_LIMIT_PASSWORD)

    def hit(self, key: str) -> bool:
        """Record an attempt; False when the key is over its limit."""
        return self._strategy.hit(self._item, key)


def enforce_password_rate_limit(
    request: Request, principal: Principal = Depends(authenticate)
) -> None:
    host = request.client.host if request.client else "unknown"
    if not request.app.state.password_limiter.hit(f"{host}:{principal.user_id}"):
        raise ApiError(429, "Too many requests", "rate_limited")
