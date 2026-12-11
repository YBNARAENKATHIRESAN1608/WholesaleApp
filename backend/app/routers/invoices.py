"""Invoice routes: the member's own invoices (``member_router``) and the owner's (``admin_router``).

Both routers are mounted in ``app.main`` now so later plans never edit it at the same time. The
routes arrive in plan 04-05.
"""

from __future__ import annotations

from fastapi import APIRouter

member_router = APIRouter(tags=["invoices"])
admin_router = APIRouter(prefix="/admin", tags=["admin"])
