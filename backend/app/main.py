"""Application factory.

Run with: backend/.venv/Scripts/python -m uvicorn app.main:create_app --factory --app-dir backend
There is no module-level app instance, so importing this module never reads settings.
"""

from __future__ import annotations

import asyncio
import contextlib
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import APIRouter, Depends, FastAPI
from fastapi.middleware.cors import CORSMiddleware
from slowapi.errors import RateLimitExceeded
from sqlalchemy.orm import sessionmaker

from app.core.auth import get_current_user, require_admin, require_member
from app.core.config import Settings, get_settings
from app.core.db import make_engine
from app.core.errors import UnhandledErrorMiddleware, register_error_handlers
from app.core.logging import configure_logging
from app.core.ratelimit import (
    AppWideSlowAPIMiddleware,
    KeyedRateLimiter,
    MediaRateLimiter,
    PasswordRateLimiter,
    build_limiter,
    rate_limit_exceeded_handler,
)
from app.core.tokens import TokenVerifier, build_token_verifier
from app.routers import (
    account_requests,
    admin,
    admin_account_requests,
    admin_audit_log,
    admin_catalogue,
    admin_csv,
    admin_dashboard,
    admin_images,
    admin_members,
    admin_orders,
    admin_promotions,
    admin_settings,
    cart,
    catalogue,
    devices,
    health,
    home,
    inbox,
    invoices,
    me,
    media,
    orders,
    pay,
    webhooks,
)
from app.services import order_expiry
from app.services.auth_admin import AuthAdmin, build_auth_admin
from app.services.notifications import Notifier, build_notifier
from app.services.razorpay import RazorpayGateway, build_razorpay

# The only routes that answer without a login. A test pins this set; adding to it is a
# deliberate, reviewed decision. The two account-request routes are reviewed public routes (D-13):
# rate limited, body capped, and they return nothing but a status. The two /pay routes are reviewed
# too (D-01, D-03): the member's checkout page and its confirm call are identified by a single-use
# session token and, for the confirm, by Razorpay's signature; both are rate limited and neither
# ever reads the Supabase login.
PUBLIC_ROUTES = frozenset(
    {
        ("GET", "/health"),
        ("POST", "/webhooks/razorpay"),
        ("POST", "/account-requests"),
        ("GET", "/account-requests/status"),
        ("GET", "/pay/{token}"),
        ("POST", "/pay/{token}/confirm"),
    }
)


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncIterator[None]:
    """Start the expiry sweep (D-08) and stop it at shutdown.

    The task starts only when the sweep is on (EXPIRY_SWEEP_SECONDS > 0), the app is not running
    under ENV=test and a database is configured, so no test ever has a background writer.
    """
    settings: Settings = app.state.settings
    task: asyncio.Task | None = None
    if (
        settings.EXPIRY_SWEEP_SECONDS > 0
        and settings.ENV != "test"
        and getattr(app.state, "sessionmaker", None) is not None
    ):
        task = asyncio.create_task(order_expiry.sweep_loop(app))
        app.state.expiry_task = task
    try:
        yield
    finally:
        if task is not None:
            task.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await task


def create_app(
    settings: Settings | None = None,
    *,
    token_verifier: TokenVerifier | None = None,
    auth_admin: AuthAdmin | None = None,
    notifier: Notifier | None = None,
    razorpay: RazorpayGateway | None = None,
) -> FastAPI:
    settings = settings or get_settings()

    configure_logging(settings.LOG_LEVEL)

    # Fail closed: ENV defaults to production, so docs exist only when ENV is explicitly
    # development or test.
    if settings.is_production:
        app = FastAPI(
            title="Wholesale API",
            debug=False,
            docs_url=None,
            redoc_url=None,
            openapi_url=None,
            lifespan=lifespan,
        )
    else:
        app = FastAPI(title="Wholesale API", debug=False, lifespan=lifespan)

    app.state.settings = settings
    app.state.token_verifier = token_verifier or build_token_verifier(settings)
    app.state.auth_admin = auth_admin or build_auth_admin(settings)
    if settings.DATABASE_URL:
        app.state.engine = make_engine(settings.DATABASE_URL, settings.DB_SCHEMA)
        app.state.sessionmaker = sessionmaker(app.state.engine, expire_on_commit=False)
    app.state.razorpay = razorpay or build_razorpay(settings)  # None until keys are configured
    app.state.notifier = notifier or build_notifier(
        settings, getattr(app.state, "sessionmaker", None)
    )

    register_error_handlers(app)

    app.state.limiter = build_limiter(settings)
    app.state.password_limiter = PasswordRateLimiter(settings)
    app.state.media_limiter = MediaRateLimiter(settings)
    app.state.account_request_limiter = KeyedRateLimiter(
        settings.RATE_LIMIT_ACCOUNT_REQUEST, settings.RATE_LIMIT_STORAGE_URI
    )
    app.state.request_status_limiter = KeyedRateLimiter(
        settings.RATE_LIMIT_REQUEST_STATUS, settings.RATE_LIMIT_STORAGE_URI
    )
    app.state.payment_page_limiter = KeyedRateLimiter(
        settings.RATE_LIMIT_PAYMENT_PAGE, settings.RATE_LIMIT_STORAGE_URI
    )
    app.add_exception_handler(RateLimitExceeded, rate_limit_exceeded_handler)

    # Public: the liveness probe, the Razorpay webhook (authenticated by HMAC signature), the
    # account requests (D-13: each route depends on its rate limiter) and the payment page. Never
    # under protected.
    app.include_router(health.router)
    app.include_router(webhooks.router)
    app.include_router(account_requests.router)
    app.include_router(pay.router)

    # Deny by default, admin side: every /admin router mounts under this parent. require_admin runs
    # the role check before the must-change gate (it still depends on get_current_user), so a
    # member gets 403 admin_required on any /admin route whatever their password state.
    admin_only = APIRouter(dependencies=[Depends(require_admin)])
    admin_only.include_router(admin.router)
    admin_only.include_router(admin_settings.router)
    admin_only.include_router(admin_members.router)
    admin_only.include_router(admin_account_requests.router)
    # Before admin_catalogue: /admin/products/export.csv must win over /admin/products/{id}.
    admin_only.include_router(admin_csv.router)
    admin_only.include_router(admin_catalogue.router)
    admin_only.include_router(admin_images.router)
    admin_only.include_router(admin_orders.router)
    admin_only.include_router(admin_promotions.router)
    admin_only.include_router(admin_dashboard.router)
    admin_only.include_router(admin_audit_log.router)
    admin_only.include_router(invoices.admin_router)
    app.include_router(admin_only)

    # Deny by default: every member router mounts under this parent.
    protected = APIRouter(dependencies=[Depends(get_current_user)])
    protected.include_router(me.router)
    protected.include_router(devices.router, dependencies=[Depends(require_member)])  # members only
    protected.include_router(inbox.router, dependencies=[Depends(require_member)])  # members only
    protected.include_router(catalogue.router)  # member routes: get_current_user only
    protected.include_router(home.router)  # any signed-in user, like the catalogue
    protected.include_router(media.router)  # any signed-in user; members see visible products only
    protected.include_router(cart.router, dependencies=[Depends(require_member)])  # members only
    protected.include_router(orders.router, dependencies=[Depends(require_member)])  # members only
    protected.include_router(invoices.member_router, dependencies=[Depends(require_member)])
    app.include_router(protected)

    # Authenticated, but allowed while a temporary password is still in place.
    app.include_router(me.password_router)

    app.add_middleware(AppWideSlowAPIMiddleware)
    # Just inside CORS: an unexpected error becomes the generic 500 body with CORS headers.
    app.add_middleware(UnhandledErrorMiddleware)
    # Added last, so it is the outermost layer: 401, 429 and 500 responses still carry CORS
    # headers for the admin origin, and preflights never reach authentication.
    app.add_middleware(
        CORSMiddleware,
        allow_origins=[settings.ADMIN_ORIGIN],
        allow_credentials=False,
        allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE"],
        allow_headers=["Authorization", "Content-Type"],
        max_age=600,
    )

    return app
