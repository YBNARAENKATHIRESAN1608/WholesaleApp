"""The signed-in member's own profile."""

from __future__ import annotations

import logging
from uuid import UUID

from fastapi import APIRouter, Depends, Request, Response
from fastapi.security import HTTPAuthorizationCredentials
from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.core.auth import authenticate, bearer, get_current_user
from app.core.errors import ApiError
from app.core.ratelimit import enforce_password_rate_limit
from app.services.auth_admin import (
    AuthAdminError,
    AuthAdminRateLimited,
    AuthAdminWeakPassword,
    member_email,
)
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
    # The same request-scoped repository (and Session) already loaded this row in
    # authenticate(): FastAPI caches the dependency per request, so the identity map answers
    # here and the row cannot be missing (IN-04; pinned by test_me_reuses_the_auth_repository).
    return MeOut.model_validate(repo.get_profile(principal.user_id))


class PasswordChangeIn(BaseModel):
    current_password: str = Field(min_length=1, max_length=MAX_PASSWORD_BYTES)
    new_password: str = Field(min_length=10, max_length=MAX_PASSWORD_BYTES)

    @field_validator("current_password", "new_password")
    @classmethod
    def _within_bcrypt_limit(cls, value: str) -> str:
        if len(value.encode("utf-8")) > MAX_PASSWORD_BYTES:
            raise ValueError(f"Password must be at most {MAX_PASSWORD_BYTES} bytes")
        return value


def _upstream_failed() -> ApiError:
    # Nothing from the upstream error is passed on, and the flag stays set.
    return ApiError(502, "Password update failed", "password_update_failed")


@password_router.post("/password", status_code=204)
def change_password(
    body: PasswordChangeIn,
    request: Request,
    principal: Principal = Depends(authenticate),
    _rate_limit: None = Depends(enforce_password_rate_limit),
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer),
    repo: ProfileRepository = Depends(get_profile_repository),
) -> Response:
    """Replace the caller's password (CR-01).

    0. A new password equal to the current one is refused (WR-01): otherwise a member could
       "change" a temporary password to itself and clear the flag while the temporary password,
       which the owner holds in plain text, stays valid.
    1. The current password is checked first with a real sign-in for the caller's own account
       (Supabase password grant with the anon key; the local store in local mode), so a stolen
       access token alone cannot take the account over.
    2. The password is changed, then the must-change flag is cleared.
    3. Every other session of the caller is signed out (their refresh tokens are revoked).
       Access tokens already issued stay valid until they expire; a failure here is logged and
       does not undo the change.
    """
    if body.new_password == body.current_password:
        raise ApiError(
            422, "New password must differ from the current password", "password_unchanged"
        )
    auth_admin = request.app.state.auth_admin
    try:
        verified = auth_admin.verify_password(
            member_email(principal.username), body.current_password
        )
    except AuthAdminRateLimited:
        raise ApiError(429, "Too many requests", "rate_limited") from None
    except AuthAdminError:
        raise _upstream_failed() from None
    if verified != principal.user_id:
        raise ApiError(403, "Current password is wrong", "invalid_current_password")

    try:
        auth_admin.update_password(principal.user_id, body.new_password)
    except AuthAdminWeakPassword:
        raise ApiError(
            422, "Password does not meet the password policy", "weak_password"
        ) from None
    except AuthAdminError:
        raise _upstream_failed() from None
    repo.mark_password_changed(principal.user_id)
    logger.info("Password changed for user %s", principal.user_id)

    if credentials is not None:
        try:
            auth_admin.revoke_other_sessions(credentials.credentials)
        except AuthAdminError:
            logger.warning("Other sessions of user %s could not be revoked", principal.user_id)
    return Response(status_code=204)
