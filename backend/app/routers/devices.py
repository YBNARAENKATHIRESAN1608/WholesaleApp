"""Push token registration (NTF-01): the app tells the API which phone belongs to the caller.

Member only. A token is never logged and never audited. Registering a token that already exists
moves it to the caller (a shared phone changes hands, T-03-23); removing one only ever deletes
the caller's own row (T-03-24).
"""

from __future__ import annotations

from typing import Literal

from fastapi import APIRouter, Depends, Response
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import delete, func
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from app.core.auth import require_member
from app.core.db import get_db
from app.models.engagement import DeviceToken
from app.services.profiles import Principal

router = APIRouter(prefix="/me/device", tags=["devices"])

TOKEN_PATTERN = r"^(ExponentPushToken|ExpoPushToken)\[[A-Za-z0-9_-]{10,}\]$"  # noqa: S105 (a pattern, not a secret)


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
