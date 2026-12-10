"""Public account requests (AUTH-08, D-13): a retailer asks for an account, with no login.

These are the only unauthenticated routes of the member API besides the liveness probe and the
payment webhook, so each is guarded: a per-address rate limit that runs first, a body cap, strict
validation (``extra="forbid"``, no role field), a honeypot, and a cap on pending requests. The
answers carry nothing but a status token, a status and a rejection reason.
"""

from __future__ import annotations

import re
from typing import Annotated

from fastapi import APIRouter, Depends, Header, Request, Response
from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    StringConstraints,
    ValidationInfo,
    field_validator,
)
from sqlalchemy.orm import Session

from app.core.db import get_db
from app.core.errors import ApiError
from app.core.ratelimit import (
    enforce_account_request_rate_limit,
    enforce_request_status_rate_limit,
)
from app.services import account_requests
from app.services.accounts import normalise_gstin, normalise_phone, normalise_username
from app.services.emailcheck import check_email
from app.services.gst_states import GST_STATES

router = APIRouter(prefix="/account-requests", tags=["account-requests"])

MAX_BODY_BYTES = 16 * 1024
MAX_PASSWORD_BYTES = 72  # bcrypt (used by Supabase) ignores everything past 72 bytes
MIN_PASSWORD_LENGTH = 10
_TOKEN_RE = re.compile(r"^[A-Za-z0-9_-]{20,128}$")
# At least 16 characters, so a key is not guessable; the app sends a random UUID.
_IDEMPOTENCY_KEY_RE = re.compile(r"^[A-Za-z0-9-]{16,64}$")

Text200 = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]
Text120 = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)]
Text500 = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=500)]


class AccountRequestIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    business_name: Text200
    contact_name: Text120
    phone: str = Field(max_length=32)
    email: str = Field(max_length=254)
    # state_code is declared before gstin so the gstin validator can read it from info.data.
    state_code: str
    gstin: str | None = Field(default=None, max_length=32)
    address: Text500
    username: str = Field(max_length=64)
    password: str = Field(min_length=MIN_PASSWORD_LENGTH, max_length=MAX_PASSWORD_BYTES)
    website: str = Field(default="", max_length=200)  # honeypot: people never fill this in

    @field_validator("phone")
    @classmethod
    def _phone_valid(cls, value: str) -> str:
        return normalise_phone(value)

    @field_validator("email")
    @classmethod
    def _email_valid(cls, value: str) -> str:
        return check_email(value)

    @field_validator("state_code")
    @classmethod
    def _state_code_known(cls, value: str) -> str:
        value = value.strip()
        if value not in GST_STATES:
            raise ValueError("Choose a state code from the GST state list")
        return value

    @field_validator("gstin")
    @classmethod
    def _gstin_valid(cls, value: str | None, info: ValidationInfo) -> str | None:
        if value is None or not value.strip():
            return None
        return normalise_gstin(value, info.data.get("state_code"))

    @field_validator("username")
    @classmethod
    def _username_valid(cls, value: str) -> str:
        return normalise_username(value)

    @field_validator("password")
    @classmethod
    def _password_within_bcrypt_limit(cls, value: str) -> str:
        if len(value.encode("utf-8")) > MAX_PASSWORD_BYTES:
            raise ValueError(f"Password must be at most {MAX_PASSWORD_BYTES} bytes")
        return value


class RequestCreatedOut(BaseModel):
    status: str
    token: str


class RequestStatusOut(BaseModel):
    status: str
    reason: str | None


def require_status_token(
    x_status_token: Annotated[str | None, Header(alias="X-Status-Token")] = None,
) -> str:
    if x_status_token is None or not _TOKEN_RE.fullmatch(x_status_token):
        raise ApiError(401, "Invalid status token", "invalid_status_token")
    return x_status_token


@router.post(
    "",
    status_code=201,
    response_model=RequestCreatedOut,
    max_body_size=MAX_BODY_BYTES,
    dependencies=[Depends(enforce_account_request_rate_limit)],
)
def create_request(
    body: AccountRequestIn,
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
    idempotency_key: Annotated[str | None, Header(alias="Idempotency-Key")] = None,
) -> RequestCreatedOut:
    # WR-03: optional. The app sends one random key per form submission and repeats it on a retry,
    # so a lost 201 can be answered again with a new status token instead of "username taken".
    if idempotency_key is not None and not _IDEMPOTENCY_KEY_RE.fullmatch(idempotency_key):
        raise ApiError(
            422, "The Idempotency-Key header is not valid", "invalid_idempotency_key"
        )
    token = account_requests.submit_request(
        db, request.app.state.auth_admin, body, request.app.state.settings, idempotency_key
    )
    response.headers["Cache-Control"] = "no-store"
    return RequestCreatedOut(status="pending", token=token)


@router.get(
    "/status",
    response_model=RequestStatusOut,
    dependencies=[Depends(enforce_request_status_rate_limit)],
)
def read_status(
    response: Response,
    token: str = Depends(require_status_token),
    db: Session = Depends(get_db),
) -> RequestStatusOut:
    status, reason = account_requests.request_status(db, token)
    response.headers["Cache-Control"] = "no-store"
    return RequestStatusOut(status=status, reason=reason)
