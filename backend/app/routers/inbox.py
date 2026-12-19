"""The member inbox (NTF-01): the bell badge, the Notifications list and mark-as-read.

Member only. Every query is filtered by the caller's own id; a cursor or id that is not the
caller's answers 404 and changes nothing, like every other member route.
"""

from __future__ import annotations

from datetime import datetime
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy.orm import Session

from app.core.auth import require_member
from app.core.db import get_db
from app.services import inbox
from app.services.profiles import Principal

router = APIRouter(prefix="/me/notifications", tags=["notifications"])


class NotificationOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    kind: Literal["order_status", "payment", "account"]
    title: str
    body: str
    order_id: UUID | None
    created_at: datetime
    read_at: datetime | None


class NotificationPageOut(BaseModel):
    items: list[NotificationOut]
    unread_count: int
    next_before: UUID | None


class UnreadCountOut(BaseModel):
    unread_count: int


class MarkReadIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    ids: list[UUID] | None = Field(default=None, min_length=1, max_length=100)


@router.get("", response_model=NotificationPageOut)
def list_notifications(
    limit: int = Query(20, ge=1, le=50),
    before: UUID | None = None,
    principal: Principal = Depends(require_member),
    db: Session = Depends(get_db),
) -> dict:
    return inbox.list_page(db, principal.user_id, limit=limit, before=before)


@router.get("/unread-count", response_model=UnreadCountOut)
def unread_count(
    principal: Principal = Depends(require_member),
    db: Session = Depends(get_db),
) -> dict:
    return {"unread_count": inbox.unread_count(db, principal.user_id)}


@router.post("/read", response_model=UnreadCountOut)
def mark_read(
    body: MarkReadIn,
    principal: Principal = Depends(require_member),
    db: Session = Depends(get_db),
) -> dict:
    return {"unread_count": inbox.mark_read(db, principal.user_id, body.ids)}
