"""Rate limiting (SEC-05).

* A per-client limit on every request (``RATE_LIMIT_DEFAULT``), enforced by slowapi.
* A stricter per-user limit on ``POST /me/password`` (``RATE_LIMIT_PASSWORD``).
* ``/media/*`` has its own per-client bucket (``RATE_LIMIT_MEDIA``, default 1200/minute) and does
  not count against the app-wide one, so a table of 40 thumbnails never trips the 120/minute
  limit (D-20). It is checked before authentication, so unauthenticated floods are limited too.

Keys use the socket peer address only. Trusting X-Forwarded-For from the Caddy reverse proxy
is a Phase 5 deployment setting; until then every client behind a proxy shares one bucket.

Known limits, accepted for now (IN-02, single worker):

* ``RATE_LIMIT_STORAGE_URI=memory://`` keeps the counters inside one process. The API must run
  as ONE uvicorn worker (the default); N workers would give every client N times the limits.
  Before scaling out, switch to a shared store (for example Redis, which needs a newly approved
  package) in Phase 5.
* The password-route key is ``<client IP>:<user id>``, so a token holder gets a fresh 5/minute
  budget from every source address. Keying on the user id alone is the Phase 5 follow-up, done
  together with the trusted-proxy setting above.

Failure policy (WR-03): an invalid rate string is refused by Settings at startup. When the
limit storage itself fails (for example a future Redis store that is down), requests FAIL
CLOSED with ``503 {"code": "rate_limit_unavailable"}``, because serving without throttling
would reopen password guessing and request floods. The single exception is the liveness probe
``GET /health``, which answers 200 so the process is not restarted for a storage outage it
cannot fix. Each failure is logged once per request at ERROR with the exception class only.
"""

from __future__ import annotations

import logging

from fastapi import Depends, Request
from fastapi.responses import JSONResponse
from limits import parse
from limits.storage import storage_from_string
from limits.strategies import MovingWindowRateLimiter
from slowapi import Limiter
from slowapi.errors import RateLimitExceeded
from slowapi.middleware import SlowAPIMiddleware
from slowapi.util import get_remote_address

from app.core.auth import authenticate
from app.core.config import Settings
from app.core.errors import ApiError
from app.services.profiles import Principal

logger = logging.getLogger(__name__)

# Paths that still answer when the limit storage is down (fail open for liveness only).
LIVENESS_PATHS = frozenset({"/health"})

# Photo requests use their own bucket instead of the app-wide one.
MEDIA_PATH_PREFIX = "/media/"


def _limits_unavailable() -> JSONResponse:
    return JSONResponse(
        status_code=503,
        content={"detail": "Rate limiting unavailable", "code": "rate_limit_unavailable"},
    )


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
        if request.url.path.startswith(MEDIA_PATH_PREFIX):
            return await self._dispatch_media(request, call_next)
        limiter: Limiter = request.app.state.limiter
        if (
            not limiter.enabled
            or not limiter._auto_check
            or getattr(request.state, "_rate_limiting_complete", False)
        ):
            return await call_next(request)
        # slowapi's own check hands ANY exception to the RateLimitExceeded handler, which
        # crashes with a 500 on anything else; the two cases are told apart here instead.
        try:
            limiter._check_request_limit(request, None, True)
        except RateLimitExceeded as exc:
            return rate_limit_exceeded_handler(request, exc)
        except Exception as exc:  # noqa: BLE001 - storage or configuration failure
            logger.error(
                "Rate limit check failed (%s) on %s %s",
                type(exc).__name__,
                request.method,
                request.url.path,
            )
            if request.url.path in LIVENESS_PATHS:
                return await call_next(request)
            return _limits_unavailable()
        return await call_next(request)


    async def _dispatch_media(self, request, call_next):
        """The media bucket only: media requests never consume the app-wide budget (D-20)."""
        try:
            allowed = request.app.state.media_limiter.hit(get_remote_address(request))
        except Exception as exc:  # noqa: BLE001 - fail closed, see the module docstring
            logger.error(
                "Media rate limit check failed (%s) on %s %s",
                type(exc).__name__,
                request.method,
                request.url.path,
            )
            return _limits_unavailable()
        if not allowed:
            return JSONResponse(
                status_code=429, content={"detail": "Too many requests", "code": "rate_limited"}
            )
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


class MediaRateLimiter:
    """Moving-window limiter for photo requests, one bucket per client address."""

    def __init__(self, settings: Settings) -> None:
        storage = storage_from_string(settings.RATE_LIMIT_STORAGE_URI)
        self._strategy = MovingWindowRateLimiter(storage)
        self._item = parse(settings.RATE_LIMIT_MEDIA)

    def hit(self, key: str) -> bool:
        """Record a request; False when the client is over its limit."""
        return self._strategy.hit(self._item, key)


class KeyedRateLimiter:
    """Moving-window limiter for one public route, one bucket per key (the client address)."""

    def __init__(self, rate: str, storage_uri: str) -> None:
        self._strategy = MovingWindowRateLimiter(storage_from_string(storage_uri))
        self._item = parse(rate)

    def hit(self, key: str) -> bool:
        """Record a request; False when the key is over its limit."""
        return self._strategy.hit(self._item, key)


def _enforce_public_limit(request: Request, limiter_name: str) -> None:
    """Public routes (D-13): per client address, fail closed when the limit storage fails."""
    host = request.client.host if request.client else "unknown"
    try:
        allowed = getattr(request.app.state, limiter_name).hit(host)
    except Exception as exc:  # noqa: BLE001 - fail closed, see the module docstring
        logger.error("Rate limit check failed (%s) on a public route", type(exc).__name__)
        raise ApiError(503, "Rate limiting unavailable", "rate_limit_unavailable") from None
    if not allowed:
        raise ApiError(429, "Too many requests", "rate_limited")


def enforce_account_request_rate_limit(request: Request) -> None:
    _enforce_public_limit(request, "account_request_limiter")


def enforce_request_status_rate_limit(request: Request) -> None:
    _enforce_public_limit(request, "request_status_limiter")


def enforce_payment_page_rate_limit(request: Request) -> None:
    _enforce_public_limit(request, "payment_page_limiter")


def enforce_password_rate_limit(
    request: Request, principal: Principal = Depends(authenticate)
) -> None:
    # IN-02: per IP and user, in this process only; see the module docstring.
    host = request.client.host if request.client else "unknown"
    try:
        allowed = request.app.state.password_limiter.hit(f"{host}:{principal.user_id}")
    except Exception as exc:  # noqa: BLE001 - fail closed, see the module docstring
        logger.error("Password rate limit check failed (%s)", type(exc).__name__)
        raise ApiError(503, "Rate limiting unavailable", "rate_limit_unavailable") from None
    if not allowed:
        raise ApiError(429, "Too many requests", "rate_limited")
