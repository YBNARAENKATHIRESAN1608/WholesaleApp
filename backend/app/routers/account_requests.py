"""Public account requests (AUTH-08, D-13): a retailer asks for an account, with no login.

These are the only unauthenticated routes of the member API besides the liveness probe and the
payment webhook, so each is guarded: a per-address rate limit that runs first, a body cap, strict
validation (``extra="forbid"``, no role field), a honeypot, and a cap on pending requests. The
answers carry nothing but a status token, a status and a rejection reason.
"""

from __future__ import annotations

import re
import unicodedata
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

# Field rules for a public account request. The same rules and wording live in
# mobile/src/lib/formChecks.ts; the app checks first, this stays the authority.
# Sources: the owner's retailer-onboarding checklist (Phase 3 testing), GST and India Post formats.
_PIN_CODE_RE = re.compile(r"^[1-9][0-9]{5}$")
# Names that would look like the shop itself or its staff.
RESERVED_USERNAMES = frozenset(
    {
        "admin",
        "administrator",
        "owner",
        "staff",
        "support",
        "help",
        "helpdesk",
        "shop",
        "seller",
        "wholesale",
        "wholesaler",
        "manager",
        "root",
        "system",
        "test",
        "null",
        "account",
        "accounts",
        "billing",
        "info",
        "contact",
        "service",
        "official",
    }
)

BUSINESS_NAME_MIN, BUSINESS_NAME_MAX = 2, 150
CONTACT_NAME_MIN, CONTACT_NAME_MAX = 3, 100
LINE_MIN, LINE_MAX = 5, 150
PLACE_MIN, PLACE_MAX = 2, 100
USERNAME_MIN, USERNAME_MAX = 4, 30

_BUSINESS_EXTRA = set(" &.-'/,()")
_CONTACT_EXTRA = set(" .'-")

PHONE_START_MESSAGE = "A mobile number starts with 6, 7, 8 or 9."
GSTIN_REQUIRED_MESSAGE = "Enter your GSTIN, or choose No for GST registered."
GSTIN_FORMAT_MESSAGE = (
    "This is not in the GSTIN format: 2-digit state code, 10-character PAN, then 3 more."
)
GSTIN_CHECKSUM_MESSAGE = (
    "This GSTIN's last character does not match the rest. Check each character for a typo."
)
PIN_MESSAGE = "A PIN code has exactly 6 digits and does not start with 0."
PRIVACY_MESSAGE = "Tick the box to agree before sending."


def _letters(value: str) -> int:
    return sum(1 for char in value if char.isalpha())


def _only(value: str, extra: set[str], *, digits: bool) -> bool:
    for char in value:
        if char.isalpha() or char in extra or (digits and char.isdigit() and char.isascii()):
            continue
        # Indian scripts write vowel signs as combining marks (category M*): part of a name.
        if unicodedata.category(char).startswith("M"):
            continue
        return False
    return True


def _check_business_name(value: str) -> str:
    if len(value) < BUSINESS_NAME_MIN or _letters(value) == 0:
        raise ValueError("Enter the business name: at least 2 characters, with letters.")
    if len(value) > BUSINESS_NAME_MAX:
        raise ValueError(f"A business name can have at most {BUSINESS_NAME_MAX} characters.")
    if not _only(value, _BUSINESS_EXTRA, digits=True):
        raise ValueError("Use letters, numbers, spaces and & . - ' / , ( ) only.")
    return value


def _check_contact_name(value: str) -> str:
    if not _only(value, _CONTACT_EXTRA, digits=False) or _letters(value) == 0:
        raise ValueError("Use letters only. Spaces, dots ( . ), apostrophes and hyphens are fine.")
    if len(value) < CONTACT_NAME_MIN:
        raise ValueError("Enter the full name: at least 3 characters.")
    if len(value) > CONTACT_NAME_MAX:
        raise ValueError(f"A name can have at most {CONTACT_NAME_MAX} characters.")
    return value


def _check_place(value: str, what: str, low: int, high: int) -> str:
    if len(value) < low or _letters(value) == 0:
        raise ValueError(f"Enter the {what}: at least {low} characters, with letters.")
    if len(value) > high:
        raise ValueError(f"The {what} can have at most {high} characters.")
    return value


def _check_username(value: str) -> str:
    username = value.strip().lower()
    if any(char.isspace() for char in username):
        raise ValueError("A username cannot have spaces.")
    if not re.fullmatch(r"[a-z0-9._]*", username):
        raise ValueError("Use only letters, numbers, dot ( . ) or underscore ( _ ).")
    if username and not username[0].isalpha():
        raise ValueError("A username must start with a letter.")
    if not USERNAME_MIN <= len(username) <= USERNAME_MAX:
        raise ValueError(
            f"A username has {USERNAME_MIN} to {USERNAME_MAX} characters. "
            f"You typed {len(username)}."
        )
    if username in RESERVED_USERNAMES:
        raise ValueError("That username is kept for the shop. Choose another.")
    return normalise_username(username)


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


def compose_address(
    line1: str, line2: str | None, area: str, city: str, district: str, state: str, pincode: str
) -> str:
    """One printable address, as members, orders and invoices store it."""
    parts = [line1, line2 or "", area, city]
    if district.casefold() != city.casefold():
        parts.append(district)
    return ", ".join(part for part in parts if part) + f", {state} - {pincode}"


Text = Annotated[str, StringConstraints(strip_whitespace=True)]


class AccountRequestIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    business_name: Text = Field(max_length=300)
    contact_name: Text = Field(max_length=200)
    phone: str = Field(max_length=32)
    email: str = Field(max_length=254)
    # state_code is declared before gstin so the gstin validator can read it from info.data,
    # and gst_registered before gstin so a "Yes" can make the GSTIN required.
    state_code: str
    gst_registered: bool
    gstin: str | None = Field(default=None, max_length=32)
    address_line1: Text = Field(max_length=300)
    address_line2: Text | None = Field(default=None, max_length=300)
    area: Text = Field(max_length=200)
    city: Text = Field(max_length=200)
    district: Text = Field(max_length=200)
    pincode: Text = Field(max_length=16)
    username: str = Field(max_length=64)
    password: str = Field(min_length=MIN_PASSWORD_LENGTH, max_length=MAX_PASSWORD_BYTES)
    privacy_accepted: bool
    website: str = Field(default="", max_length=200)  # honeypot: people never fill this in

    @field_validator("business_name")
    @classmethod
    def _business_name_valid(cls, value: str) -> str:
        return _check_business_name(value)

    @field_validator("contact_name")
    @classmethod
    def _contact_name_valid(cls, value: str) -> str:
        return _check_contact_name(value)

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
        email = check_email(value)
        if len(email) < 5:
            raise ValueError("Enter an e-mail address like name@example.com.")
        local, domain = email.rsplit("@", 1)
        return f"{local}@{domain.lower()}"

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
        blank = value is None or not value.strip()
        if not info.data.get("gst_registered", False):
            return None  # not registered: any GSTIN sent is ignored
        if blank:
            raise ValueError(GSTIN_REQUIRED_MESSAGE)
        return _check_request_gstin(value, info.data.get("state_code"))

    @field_validator("address_line1")
    @classmethod
    def _line1_valid(cls, value: str) -> str:
        if len(value) < LINE_MIN:
            raise ValueError("Enter the door number and street: at least 5 characters.")
        if len(value) > LINE_MAX:
            raise ValueError(f"Address line 1 can have at most {LINE_MAX} characters.")
        return value

    @field_validator("address_line2")
    @classmethod
    def _line2_valid(cls, value: str | None) -> str | None:
        if value is None or value == "":
            return None
        if len(value) > LINE_MAX:
            raise ValueError(f"Address line 2 can have at most {LINE_MAX} characters.")
        return value

    @field_validator("area")
    @classmethod
    def _area_valid(cls, value: str) -> str:
        return _check_place(value, "area or locality", PLACE_MIN, PLACE_MAX)

    @field_validator("city")
    @classmethod
    def _city_valid(cls, value: str) -> str:
        return _check_place(value, "city or town", PLACE_MIN, PLACE_MAX)

    @field_validator("district")
    @classmethod
    def _district_valid(cls, value: str) -> str:
        return _check_place(value, "district", PLACE_MIN, PLACE_MAX)

    @field_validator("pincode")
    @classmethod
    def _pincode_valid(cls, value: str) -> str:
        pincode = value.replace(" ", "")
        if not _PIN_CODE_RE.fullmatch(pincode):
            raise ValueError(PIN_MESSAGE)
        return pincode

    @field_validator("username")
    @classmethod
    def _username_valid(cls, value: str) -> str:
        return _check_username(value)

    @field_validator("password")
    @classmethod
    def _password_within_bcrypt_limit(cls, value: str) -> str:
        if len(value.encode("utf-8")) > MAX_PASSWORD_BYTES:
            raise ValueError(f"Password must be at most {MAX_PASSWORD_BYTES} bytes")
        return value

    @field_validator("privacy_accepted")
    @classmethod
    def _privacy_accepted(cls, value: bool) -> bool:
        if not value:
            raise ValueError(PRIVACY_MESSAGE)
        return value

    @property
    def address(self) -> str:
        return compose_address(
            self.address_line1,
            self.address_line2,
            self.area,
            self.city,
            self.district,
            state_name(self.state_code) or self.state_code,
            self.pincode,
        )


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
