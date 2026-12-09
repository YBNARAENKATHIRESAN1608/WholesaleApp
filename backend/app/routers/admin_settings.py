"""Business settings for the admin panel: legal details, low-stock level, payment timeout."""

from __future__ import annotations

import re
from datetime import UTC, datetime
from typing import Annotated

from fastapi import APIRouter, Depends
from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    StringConstraints,
    ValidationInfo,
    field_validator,
)
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.auth import require_admin
from app.core.db import get_db
from app.core.errors import ApiError
from app.models.engagement import BusinessSettings
from app.services import audit
from app.services.gst_states import GST_STATES, GSTIN_RE, gstin_checksum_ok, state_name
from app.services.profiles import Principal

router = APIRouter(prefix="/admin/settings", tags=["admin"])

DEFAULT_INVOICE_PREFIX = "INV"
DEFAULT_LOW_STOCK_THRESHOLD = 10
DEFAULT_PAYMENT_TIMEOUT_MINUTES = 10

# D-22: invoice numbers are PREFIX/YY-YY/NNNN (at most 16 characters, GST Rule 46).
_PREFIX_RE = re.compile(r"^[A-Z0-9]{1,5}$")
# Domain labels are letters, digits and inner hyphens; the top-level domain is 2-24 letters.
# Empty labels are impossible, so this also refuses consecutive dots in the domain.
_EMAIL_DOMAIN_RE = re.compile(r"^(?:[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?\.)+[A-Za-z]{2,24}$")
_EMAIL_MESSAGE = "Enter an e-mail address like name@example.com."
# A domain within this edit distance of a common provider (or the provider plus trailing
# letters, like "gmail.comhhh") is treated as a typo. Mirrored in SettingsPage.tsx.
COMMON_EMAIL_PROVIDERS = (
    "gmail.com",
    "googlemail.com",
    "yahoo.com",
    "yahoo.co.in",
    "outlook.com",
    "hotmail.com",
    "live.com",
    "rediffmail.com",
    "icloud.com",
)
# Real mail domains that sit within the edit distance of a provider above; never "correct" them.
_EMAIL_NEAR_MISSES_OK = frozenset(
    {
        "ymail.com",
        "mail.com",
        "email.com",
        "yahoo.co.uk",
        "yahoo.co.jp",
        "yahoo.co.id",
        "yahoo.ca",
        "live.ca",
        "live.cn",
        "hotmail.ca",
    }
)
_EMAIL_TYPO_DISTANCE = 2
_TRAILING_LETTERS_RE = re.compile(r"^[a-z]+$")

# The same wording is in admin/src/pages/settings/SettingsPage.tsx.
GSTIN_LENGTH_MESSAGE = "A GSTIN has exactly 15 characters. You typed {n}."
GSTIN_FORMAT_MESSAGE = "This GSTIN doesn't follow the GST format, for example 33ABCDE1234F1Z7."
GSTIN_CHECKSUM_MESSAGE = "This GSTIN's last character doesn't match — please check for a typo."
PREFIX_MESSAGE = "Invoice prefix is 1 to 5 letters or numbers, for example INV."
ADDRESS_MESSAGE = "Include the full address with the 6-digit PIN code."
LEGAL_NAME_MESSAGE = "Legal name needs at least 3 characters, including letters."

LEGAL_NAME_MIN = 3

ADDRESS_MIN = 15
# A 6-digit Indian PIN code. ASCII \b, so word boundaries match JavaScript's.
_PIN_CODE_RE = re.compile(r"\b[1-9][0-9]{5}\b", re.ASCII)

_EDITABLE = (
    "legal_name",
    "gstin",
    "address",
    "state",
    "state_code",
    "invoice_prefix",
    "alert_email",
    "low_stock_threshold",
    "payment_timeout_minutes",
)


class SettingsOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    legal_name: str | None
    gstin: str | None
    address: str | None
    state: str | None
    state_code: str | None
    invoice_prefix: str
    alert_email: str | None
    low_stock_threshold: int
    payment_timeout_minutes: int
    updated_at: datetime | None


class SettingsIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    legal_name: Annotated[str, StringConstraints(strip_whitespace=True, max_length=200)]
    # state_code is declared before gstin so the gstin validator can read it from info.data.
    state_code: str
    gstin: Annotated[str, StringConstraints(strip_whitespace=True)]
    address: Annotated[str, StringConstraints(strip_whitespace=True, max_length=500)]
    invoice_prefix: Annotated[str, StringConstraints(strip_whitespace=True)]
    alert_email: str | None = None
    low_stock_threshold: int = Field(ge=0, le=100000)
    payment_timeout_minutes: int = Field(ge=10, le=1440)
    expected_updated_at: datetime | None = None

    @field_validator("state_code")
    @classmethod
    def _state_code_known(cls, value: str) -> str:
        value = value.strip()
        if value not in GST_STATES:
            raise ValueError("Choose a state code from the GST state list")
        return value

    @field_validator("gstin")
    @classmethod
    def _gstin_valid(cls, value: str, info: ValidationInfo) -> str:
        value = value.upper()
        if len(value) != 15:
            raise ValueError(GSTIN_LENGTH_MESSAGE.format(n=len(value)))
        if not GSTIN_RE.match(value):
            raise ValueError(GSTIN_FORMAT_MESSAGE)
        state_code = info.data.get("state_code")
        if state_code is not None and value[:2] != state_code:
            raise ValueError("The first two digits of the GSTIN must match the state code")
        if not gstin_checksum_ok(value):
            raise ValueError(GSTIN_CHECKSUM_MESSAGE)
        return value

    @field_validator("legal_name")
    @classmethod
    def _legal_name_complete(cls, value: str) -> str:
        if len(value) < LEGAL_NAME_MIN or not any(char.isalpha() for char in value):
            raise ValueError(LEGAL_NAME_MESSAGE)
        return value

    @field_validator("address")
    @classmethod
    def _address_complete(cls, value: str) -> str:
        if len(value) < ADDRESS_MIN or not _PIN_CODE_RE.search(value):
            raise ValueError(ADDRESS_MESSAGE)
        return value

    @field_validator("invoice_prefix")
    @classmethod
    def _prefix_valid(cls, value: str) -> str:
        value = value.upper()
        if not _PREFIX_RE.match(value):
            raise ValueError(PREFIX_MESSAGE)
        return value

    @field_validator("alert_email")
    @classmethod
    def _email_valid(cls, value: str | None) -> str | None:
        if value is None:
            return None
        value = value.strip()
        if not value:
            return None
        if len(value) > 254 or value.count("@") != 1:
            raise ValueError(_EMAIL_MESSAGE)
        local, domain = value.split("@")
        if (
            not local
            or any(char.isspace() for char in local)
            or ".." in local
            or local.startswith(".")
            or local.endswith(".")
        ):
            raise ValueError(_EMAIL_MESSAGE)
        provider = _likely_provider_typo(domain)
        if provider is not None:
            raise ValueError(f"Did you mean {local}@{provider}?")
        if not _EMAIL_DOMAIN_RE.fullmatch(domain):
            raise ValueError(_EMAIL_MESSAGE)
        return value


def _edit_distance(a: str, b: str) -> int:
    previous = list(range(len(b) + 1))
    for i, char_a in enumerate(a, 1):
        current = [i]
        for j, char_b in enumerate(b, 1):
            current.append(
                min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + (char_a != char_b))
            )
        previous = current
    return previous[-1]


def _likely_provider_typo(domain: str) -> str | None:
    """The common provider this domain looks like a typo of, or None."""
    domain = domain.lower()
    if domain in COMMON_EMAIL_PROVIDERS or domain in _EMAIL_NEAR_MISSES_OK:
        return None
    for provider in COMMON_EMAIL_PROVIDERS:
        if domain.startswith(provider) and _TRAILING_LETTERS_RE.fullmatch(domain[len(provider) :]):
            return provider
    best: str | None = None
    best_distance = _EMAIL_TYPO_DISTANCE + 1
    for provider in COMMON_EMAIL_PROVIDERS:
        distance = _edit_distance(domain, provider)
        if distance < best_distance:
            best, best_distance = provider, distance
    return best


def _load(db: Session, *, lock: bool = False) -> BusinessSettings | None:
    stmt = select(BusinessSettings).where(BusinessSettings.singleton.is_(True))
    if lock:
        stmt = stmt.with_for_update()
    return db.execute(stmt).scalar_one_or_none()


def _as_utc(value: datetime) -> datetime:
    return value.replace(tzinfo=UTC) if value.tzinfo is None else value


@router.get("", response_model=SettingsOut)
def read_settings(
    _principal: Principal = Depends(require_admin),
    db: Session = Depends(get_db),
) -> SettingsOut:
    row = _load(db)
    if row is None:
        return SettingsOut(
            legal_name=None,
            gstin=None,
            address=None,
            state=None,
            state_code=None,
            invoice_prefix=DEFAULT_INVOICE_PREFIX,
            alert_email=None,
            low_stock_threshold=DEFAULT_LOW_STOCK_THRESHOLD,
            payment_timeout_minutes=DEFAULT_PAYMENT_TIMEOUT_MINUTES,
            updated_at=None,
        )
    return SettingsOut.model_validate(row)


@router.put("", response_model=SettingsOut)
def save_settings(
    body: SettingsIn,
    principal: Principal = Depends(require_admin),
    db: Session = Depends(get_db),
) -> SettingsOut:
    row = _load(db, lock=True)
    if (
        row is not None
        and body.expected_updated_at is not None
        and _as_utc(body.expected_updated_at) != _as_utc(row.updated_at)
    ):
        raise ApiError(409, "Settings were changed by someone else", "changed_elsewhere")

    if row is None:
        row = BusinessSettings(singleton=True)
        db.add(row)
        before = {
            "legal_name": None,
            "gstin": None,
            "address": None,
            "state": None,
            "state_code": None,
            "invoice_prefix": DEFAULT_INVOICE_PREFIX,
            "alert_email": None,
            "low_stock_threshold": DEFAULT_LOW_STOCK_THRESHOLD,
            "payment_timeout_minutes": DEFAULT_PAYMENT_TIMEOUT_MINUTES,
        }
    else:
        before = {name: getattr(row, name) for name in _EDITABLE}

    row.legal_name = body.legal_name
    row.gstin = body.gstin
    row.address = body.address
    row.state_code = body.state_code
    row.state = state_name(body.state_code)
    row.invoice_prefix = body.invoice_prefix
    row.alert_email = body.alert_email
    row.low_stock_threshold = body.low_stock_threshold
    row.payment_timeout_minutes = body.payment_timeout_minutes

    after = {name: getattr(row, name) for name in _EDITABLE}
    db.flush()
    audit.record(
        db,
        principal.user_id,
        "settings.update",
        "business_settings",
        str(row.id),
        audit.changed_fields(before, after),
    )
    db.commit()
    db.refresh(row)
    return SettingsOut.model_validate(row)
