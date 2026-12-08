"""Admin-only routes. ``main.py`` mounts this router behind ``require_admin``."""

from __future__ import annotations

from fastapi import APIRouter, Depends

from app.core.auth import require_admin
from app.services.profiles import Principal

router = APIRouter(prefix="/admin", tags=["admin"])


@router.get("/session")
def admin_session(principal: Principal = Depends(require_admin)) -> dict[str, str]:
    """The admin panel calls this to confirm the signed-in user really is an admin."""
    return {
        "user_id": str(principal.user_id),
        "username": principal.username,
        "role": principal.role,
    }
