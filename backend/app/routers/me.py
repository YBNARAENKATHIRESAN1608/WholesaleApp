"""The signed-in member's own profile."""

from __future__ import annotations

from uuid import UUID

from fastapi import APIRouter, Depends
from pydantic import BaseModel, ConfigDict

from app.core.auth import get_current_user
from app.core.errors import ApiError
from app.services.profiles import Principal, ProfileRepository, get_profile_repository

router = APIRouter(prefix="/me", tags=["me"])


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
