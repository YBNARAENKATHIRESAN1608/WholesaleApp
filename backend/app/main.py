"""Application factory.

Run with: backend/.venv/Scripts/python -m uvicorn app.main:create_app --factory --app-dir backend
There is no module-level app instance, so importing this module never reads settings.
"""

from __future__ import annotations

from fastapi import APIRouter, Depends, FastAPI
from sqlalchemy.orm import sessionmaker

from app.core.auth import get_current_user, require_admin
from app.core.config import Settings, get_settings
from app.core.db import make_engine
from app.core.errors import register_error_handlers
from app.core.tokens import TokenVerifier, build_token_verifier
from app.routers import admin, health, me, webhooks
from app.services.auth_admin import AuthAdmin, build_auth_admin

# The only routes that answer without a login. A test pins this set; adding to it is a
# deliberate, reviewed decision.
PUBLIC_ROUTES = frozenset({("GET", "/health"), ("POST", "/webhooks/razorpay")})


def create_app(
    settings: Settings | None = None,
    *,
    token_verifier: TokenVerifier | None = None,
    auth_admin: AuthAdmin | None = None,
) -> FastAPI:
    settings = settings or get_settings()

    docs: dict[str, None] = (
        {"docs_url": None, "redoc_url": None, "openapi_url": None}
        if settings.is_production
        else {}
    )
    app = FastAPI(title="Wholesale API", debug=False, **docs)

    app.state.settings = settings
    app.state.token_verifier = token_verifier or build_token_verifier(settings)
    app.state.auth_admin = auth_admin or build_auth_admin(settings)
    if settings.DATABASE_URL:
        app.state.engine = make_engine(settings.DATABASE_URL, settings.DB_SCHEMA)
        app.state.sessionmaker = sessionmaker(app.state.engine, expire_on_commit=False)

    register_error_handlers(app)

    # Public: the liveness probe, and the Razorpay webhook (authenticated by HMAC signature).
    app.include_router(health.router)
    app.include_router(webhooks.router)

    # Deny by default: every member router mounts under this parent.
    protected = APIRouter(dependencies=[Depends(get_current_user)])
    protected.include_router(me.router)
    protected.include_router(admin.router, dependencies=[Depends(require_admin)])
    app.include_router(protected)

    # Authenticated, but allowed while a temporary password is still in place.
    app.include_router(me.password_router)

    return app
