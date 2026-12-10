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
from app.services.accounts import normalise_phone, normalise_username
from app.services.emailcheck import check_email
from app.services.gst_states import GST_STATES, GSTIN_RE, gstin_checksum_ok, state_name

router = APIRouter(prefix="/account-requests", tags=["account-requests"])

MAX_BODY_BYTES = 16 * 1024
MAX_PASSWORD_BYTES = 72  # bcrypt (used by Supabase) ignores everything past 72 bytes
MIN_PASSWORD_LENGTH = 10
_TOKEN_RE = re.compile(r"^[A-Za-z0-9_-]{20,128}$")
# At least 16 characters, so a key is not guessable; the app sends a random UUID.
_IDEMPOTENCY_KEY_RE = re.compile(r"^[A-Za-z0-9-]{16,64}$")

# The same rules and wording as mobile/src/lib/formChecks.ts (owner feedback, Phase 3 testing).
_NAME_FORBIDDEN_RE = re.compile(r"[0-9@#$%^*_+=\[\]{}<>\\|/~`\"!?;:]")
_PIN_CODE_RE = re.compile(r"\b[1-9][0-9]{5}\b", re.ASCII)
ADDRESS_MIN = 15
BUSINESS_NAME_MESSAGE = "Enter the shop's full name: at least 3 characters, with letters."
CONTACT_NAME_MESSAGE = "Enter the person's name using letters only. No numbers or symbols."
CONTACT_NAME_SHORT_MESSAGE = "Enter the person's full name: at least 2 letters."
PHONE_START_MESSAGE = "A mobile number starts with 6, 7, 8 or 9."
ADDRESS_SHORT_MESSAGE = "Enter the full address: shop number, street, area and city."
ADDRESS_PIN_MESSAGE = "Add the 6-digit PIN code to the address, for example 600001."
GSTIN_FORMAT_MESSAGE = (
    "This is not in the GSTIN format. Example: 33ABCDE1234F1Z7 (state code, PAN, then 3 more)."
)
GSTIN_CHECKSUM_MESSAGE = (
    "This GSTIN's last character does not match the rest. Check each character for a typo."
)
USERNAME_SPACES_MESSAGE = (
    "A username cannot have spaces. Use a dot or _ instead, for example lakshmi.stores"
)
USERNAME_CHARACTERS_MESSAGE = "Use only letters a to z, numbers 0 to 9, and . - or _ in a username."
USERNAME_SHORT_MESSAGE = "A username needs at least 3 characters."
USERNAME_LONG_MESSAGE = "A username can have at most 32 characters."


def _has_letter(value: str) -> bool:
    return any(char.isalpha() for char in value)


def _check_request_gstin(value: str, state_code: str | None) -> str:
    gstin = "".join(value.split()).upper()
    if len(gstin) != 15:
        raise ValueError(f"A GSTIN has exactly 15 letters and numbers. You typed {len(gstin)}.")
    if not GSTIN_RE.match(gstin):
        raise ValueError(GSTIN_FORMAT_MESSAGE)
    prefix = gstin[:2]
    registered_in = state_name(prefix)
    if registered_in is None:
        raise ValueError(
            f'A GSTIN starts with a 2-digit state code. "{prefix}" is not a state code.'
        )
    if state_code is not None and prefix != state_code:
        chosen = state_name(state_code) or state_code
        raise ValueError(
            f"This GSTIN is registered in {registered_in}, but you chose {chosen}. "
            "Choose the right state or check the GSTIN."
        )
    if not gstin_checksum_ok(gstin):
        raise ValueError(GSTIN_CHECKSUM_MESSAGE)
    return gstin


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

    @field_validator("business_name")
    @classmethod
    def _business_name_valid(cls, value: str) -> str:
        if len(value) < 3 or not _has_letter(value):
            raise ValueError(BUSINESS_NAME_MESSAGE)
        return value

    @field_validator("contact_name")
    @classmethod
    def _contact_name_valid(cls, value: str) -> str:
        if _NAME_FORBIDDEN_RE.search(value) or not _has_letter(value):
            raise ValueError(CONTACT_NAME_MESSAGE)
        if len(re.sub(r"[\s.'-]", "", value)) < 2:
            raise ValueError(CONTACT_NAME_SHORT_MESSAGE)
        return value

    @field_validator("phone")
    @classmethod
    def _phone_valid(cls, value: str) -> str:
        digits = normalise_phone(value)
        if digits[0] not in "6789":
            raise ValueError(PHONE_START_MESSAGE)
        return digits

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
        return _check_request_gstin(value, info.data.get("state_code"))

    @field_validator("username")
    @classmethod
    def _username_valid(cls, value: str) -> str:
        username = value.strip().lower()
        if any(char.isspace() for char in username):
            raise ValueError(USERNAME_SPACES_MESSAGE)
        if not re.fullmatch(r"[a-z0-9_.-]*", username):
            raise ValueError(USERNAME_CHARACTERS_MESSAGE)
        if len(username) < 3:
            raise ValueError(USERNAME_SHORT_MESSAGE)
        if len(username) > 32:
            raise ValueError(USERNAME_LONG_MESSAGE)
        return normalise_username(username)

    @field_validator("address")
    @classmethod
    def _address_valid(cls, value: str) -> str:
        if len(value) < ADDRESS_MIN or not _has_letter(value):
            raise ValueError(ADDRESS_SHORT_MESSAGE)
        if not _PIN_CODE_RE.search(value):
            raise ValueError(ADDRESS_PIN_MESSAGE)
        return value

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
