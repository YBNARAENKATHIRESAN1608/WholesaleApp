"""Admin promotions: banners, featured products and the product of the day.

Mounted in ``app.main`` under ``admin_only``. The routes arrive in plan 04-06.
"""

from __future__ import annotations

from fastapi import APIRouter

router = APIRouter(prefix="/admin/promotions", tags=["admin"])
