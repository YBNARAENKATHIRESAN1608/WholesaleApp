"""Push token registration (NTF-01): the app tells the API which phone belongs to the caller.

Member only. A token is never logged and never audited. Registering a token that already exists
moves it to the caller (a shared phone changes hands, or the app was reinstalled, T-03-23);
removing one only ever deletes the caller's own row (T-03-24).

A member keeps at most ``MAX_TOKENS_PER_MEMBER`` tokens (WR-06): registering one more deletes
that member's least recently seen tokens in the same commit, so nobody can flood the table or
make every status change fan out to thousands of pushes.
"""

from __future__ import annotations

from typing import Literal

from fastapi import APIRouter, Depends, Response
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import case, delete, func, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from app.core.auth import require_member
from app.core.db import get_db
from app.models.engagement import DeviceToken
from app.services.profiles import Principal

router = APIRouter(prefix="/me/device", tags=["devices"])

TOKEN_PATTERN = r"^(ExponentPushToken|ExpoPushToken)\[[A-Za-z0-9_-]{10,}\]$"  # noqa: S105 (a pattern, not a secret)
MAX_TOKENS_PER_MEMBER = 5


class DeviceIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    token: str = Field(pattern=TOKEN_PATTERN, max_length=200)
    platform: Literal["android", "ios"]


class DeviceRemoveIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    token: str = Field(pattern=TOKEN_PATTERN, max_length=200)


@router.put("", status_code=204)
def register_device(
    body: DeviceIn,
    principal: Principal = Depends(require_member),
    db: Session = Depends(get_db),
) -> Response:
    statement = insert(DeviceToken).values(
        member_id=principal.user_id, expo_push_token=body.token, platform=body.platform
    )
    db.execute(
        statement.on_conflict_do_update(
            index_elements=["expo_push_token"],
            set_={
                "member_id": principal.user_id,
                "platform": body.platform,
                "last_seen_at": func.now(),
                "updated_at": func.now(),
            },
        )
    )
    # Keep the newest MAX_TOKENS_PER_MEMBER of this member's tokens; the one just registered is
    # always kept, even when timestamps tie (they are all now() inside one transaction).
    newest_first = (
        select(DeviceToken.id)
        .where(DeviceToken.member_id == principal.user_id)
        .order_by(
            case((DeviceToken.expo_push_token == body.token, 0), else_=1),
            DeviceToken.last_seen_at.desc(),
            DeviceToken.id.desc(),
        )
        .offset(MAX_TOKENS_PER_MEMBER)
    )
    db.execute(
        delete(DeviceToken)
        .where(DeviceToken.id.in_(newest_first.scalar_subquery()))
        .execution_options(synchronize_session=False)
    )
    db.commit()
    return Response(status_code=204)


@router.post("/remove", status_code=204)
def remove_device(
    body: DeviceRemoveIn,
    principal: Principal = Depends(require_member),
    db: Session = Depends(get_db),
) -> Response:
    db.execute(
        delete(DeviceToken).where(
            DeviceToken.expo_push_token == body.token,
            DeviceToken.member_id == principal.user_id,
        )
    )
    db.commit()
    return Response(status_code=204)
