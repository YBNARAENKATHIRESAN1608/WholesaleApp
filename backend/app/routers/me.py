"""The signed-in member's own profile."""

from __future__ import annotations

import logging
from uuid import UUID

from fastapi import APIRouter, Depends, Request, Response
from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.core.auth import authenticate, get_current_user
from app.core.errors import ApiError
from app.core.ratelimit import enforce_password_rate_limit
from app.services.auth_admin import AuthAdminError
from app.services.profiles import Principal, ProfileRepository, get_profile_repository

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/me", tags=["me"])

# Authenticated but exempt from the must-change-password gate: it is the way out of the gate.
password_router = APIRouter(prefix="/me", tags=["me"], dependencies=[Depends(authenticate)])

MAX_PASSWORD_BYTES = 72  # bcrypt (used by Supabase) ignores everything past 72 bytes


class MeOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    username: str
    role: str
    business_name: str | None
    contact_name: str | None
    phone: str | None
    gstin: str | None
    address: str | None
    state: str | None
    state_code: str | None
    credit_allowed: bool


@router.get("", response_model=MeOut)
def read_me(
    principal: Principal = Depends(get_current_user),
    repo: ProfileRepository = Depends(get_profile_repository),
) -> MeOut:
    profile = repo.get_profile(principal.user_id)
    if profile is None:  # deleted between authentication and this read
        raise ApiError(401, "Invalid token", "invalid_token", {"WWW-Authenticate": "Bearer"})
    return MeOut.model_validate(profile)


class PasswordChangeIn(BaseModel):
    new_password: str = Field(min_length=10, max_length=MAX_PASSWORD_BYTES)

    @field_validator("new_password")
    @classmethod
    def _within_bcrypt_limit(cls, value: str) -> str:
        if len(value.encode("utf-8")) > MAX_PASSWORD_BYTES:
            raise ValueError(f"Password must be at most {MAX_PASSWORD_BYTES} bytes")
        return value


@password_router.post("/password", status_code=204)
def change_password(
    body: PasswordChangeIn,
    request: Request,
    principal: Principal = Depends(authenticate),
    _rate_limit: None = Depends(enforce_password_rate_limit),
    repo: ProfileRepository = Depends(get_profile_repository),
) -> Response:
    try:
        request.app.state.auth_admin.update_password(principal.user_id, body.new_password)
    except AuthAdminError:
        # Nothing from the upstream error is passed on, and the flag stays set.
        raise ApiError(502, "Password update failed", "password_update_failed") from None
    repo.mark_password_changed(principal.user_id)
    logger.info("Password changed for user %s", principal.user_id)
    return Response(status_code=204)
