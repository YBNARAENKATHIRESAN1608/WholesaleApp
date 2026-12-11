"""Admin dashboard: sales, order and stock figures for the owner.

Mounted in ``app.main`` under ``admin_only``. The routes arrive in plan 04-08.
"""

from __future__ import annotations

from fastapi import APIRouter

router = APIRouter(prefix="/admin", tags=["admin"])
