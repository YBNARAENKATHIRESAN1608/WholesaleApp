"""API error contract: every error body is ``{"detail": <message>, "code": <code>}``."""

from __future__ import annotations

import logging

from fastapi import FastAPI, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException
from starlette.types import ASGIApp, Message, Receive, Scope, Send

logger = logging.getLogger(__name__)


class ApiError(HTTPException):
    """An HTTP error carrying a machine-readable ``code`` the apps can branch on."""

    def __init__(
        self,
        status_code: int,
        message: str,
        code: str,
        headers: dict[str, str] | None = None,
        extra: dict | None = None,
    ) -> None:
        super().__init__(status_code=status_code, detail=message, headers=headers)
        self.message = message
        self.code = code
        self.extra = extra


async def _api_error_handler(_request: Request, exc: Exception) -> JSONResponse:
    assert isinstance(exc, ApiError)  # noqa: S101 - registered for ApiError only
    return JSONResponse(
        status_code=exc.status_code,
        # ``detail`` and ``code`` go last, so extra body fields can never override them.
        content={**(exc.extra or {}), "detail": exc.message, "code": exc.code},
        headers=exc.headers,
    )


async def _http_error_handler(_request: Request, exc: Exception) -> JSONResponse:
    assert isinstance(exc, StarletteHTTPException)  # noqa: S101 - registered for it only
    return JSONResponse(
        status_code=exc.status_code,
        content={"detail": exc.detail, "code": f"http_{exc.status_code}"},
        headers=getattr(exc, "headers", None),
    )


async def _validation_error_handler(_request: Request, exc: Exception) -> JSONResponse:
    assert isinstance(exc, RequestValidationError)  # noqa: S101 - registered for it only
    # Only where and why; never `input`, `ctx` or `url`, so submitted values are not echoed.
    errors = [
        {"loc": list(error["loc"]), "msg": error["msg"], "type": error["type"]}
        for error in exc.errors()
    ]
    return JSONResponse(status_code=422, content={"detail": errors, "code": "validation_error"})


def _internal_error() -> JSONResponse:
    return JSONResponse(
        status_code=500, content={"detail": "Internal server error", "code": "internal_error"}
    )


async def _unhandled_error_handler(request: Request, _exc: Exception) -> JSONResponse:
    # Last resort only: runs in Starlette's ServerErrorMiddleware, outside CORS.
    logger.exception("Unhandled error on %s %s", request.method, request.url.path)
    return _internal_error()


class UnhandledErrorMiddleware:
    """Turn an unexpected exception into the generic 500 body INSIDE the CORS middleware (IN-01).

    A handler registered for ``Exception`` runs in Starlette's ServerErrorMiddleware, which sits
    outside every user middleware, so its 500 carried no CORS headers and the admin panel saw an
    opaque network error. Mounted just inside CORSMiddleware, this answers first, so the 500
    gets the same CORS headers as a 401 or a 429. If the response had already started, the
    error is re-raised (nothing clean can be sent any more).
    """

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        started = False

        async def tracking_send(message: Message) -> None:
            nonlocal started
            if message["type"] == "http.response.start":
                started = True
            await send(message)

        try:
            await self.app(scope, receive, tracking_send)
        except Exception:
            if started:
                raise
            logger.exception("Unhandled error on %s %s", scope.get("method"), scope.get("path"))
            await _internal_error()(scope, receive, send)


def register_error_handlers(app: FastAPI) -> None:
    app.add_exception_handler(ApiError, _api_error_handler)
    app.add_exception_handler(StarletteHTTPException, _http_error_handler)
    app.add_exception_handler(RequestValidationError, _validation_error_handler)
    app.add_exception_handler(Exception, _unhandled_error_handler)
