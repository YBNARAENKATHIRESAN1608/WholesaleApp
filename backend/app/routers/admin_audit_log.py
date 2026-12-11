"""Admin audit log: the owner's read-only view of who did what.

Mounted in ``app.main`` under ``admin_only``. The routes arrive in plan 04-08.
"""

from __future__ import annotations

from fastapi import APIRouter

router = APIRouter(prefix="/admin/audit-log", tags=["admin"])
