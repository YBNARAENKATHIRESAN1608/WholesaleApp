"""Admin account management: create, list, read, edit, reset, deactivate, reactivate."""

from __future__ import annotations

from datetime import datetime
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Query, Request, Response
from pydantic import BaseModel, ConfigDict, ValidationInfo, field_validator, model_validator
from sqlalchemy.orm import Session

from app.core.auth import require_admin
from app.core.db import get_db
from app.core.pagination import Page, PageParams, member_page_params
from app.services import accounts
from app.services.emailcheck import check_email
from app.services.gst_states import GST_STATES
from app.services.profiles import Principal

router = APIRouter(prefix="/admin/members", tags=["admin"])

Role = Literal["member", "admin"]


class MemberOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    username: str
    role: Role
    business_name: str | None
    contact_name: str | None
    phone: str | None
    email: str | None = None
    gstin: str | None
    address: str | None
    state: str | None
    state_code: str | None
    is_active: bool
    must_change_password: bool
    credit_allowed: bool
    created_at: datetime
    updated_at: datetime


def _blank_to_none(value: object) -> object:
    if isinstance(value, str):
        value = value.strip()
        return value or None
    return value


def _max_length(value: str | None, limit: int, label: str) -> str | None:
    if value is not None and len(value) > limit:
        raise ValueError(f"{label} must be at most {limit} characters")
    return value


class _AccountFields(BaseModel):
    """Field rules shared by create and edit. Declaration order matters for cross-field checks."""

    model_config = ConfigDict(extra="forbid")

    business_name: str | None = None
    contact_name: str | None = None
    phone: str | None = None
    email: str | None = None
    address: str | None = None
    state_code: str | None = None
    gstin: str | None = None

    @field_validator(
        "business_name",
        "contact_name",
        "phone",
        "email",
        "address",
        "state_code",
        "gstin",
        mode="before",
    )
    @classmethod
    def _strip(cls, value: object) -> object:
        return _blank_to_none(value)

    @field_validator("business_name")
    @classmethod
    def _business_name_length(cls, value: str | None) -> str | None:
        return _max_length(value, 200, "Business name")

    @field_validator("contact_name")
    @classmethod
    def _contact_name_length(cls, value: str | None) -> str | None:
        return _max_length(value, 120, "Contact name")

    @field_validator("address")
    @classmethod
    def _address_length(cls, value: str | None) -> str | None:
        return _max_length(value, 500, "Address")

    @field_validator("phone")
    @classmethod
    def _phone_valid(cls, value: str | None) -> str | None:
        return None if value is None else accounts.normalise_phone(value)

    @field_validator("email")
    @classmethod
    def _email_valid(cls, value: str | None) -> str | None:
        return None if value is None else check_email(value)

    @field_validator("state_code")
    @classmethod
    def _state_code_known(cls, value: str | None) -> str | None:
        if value is not None and value not in GST_STATES:
            raise ValueError("Choose a state code from the GST state list")
        return value

    @field_validator("gstin")
    @classmethod
    def _gstin_valid(cls, value: str | None, info: ValidationInfo) -> str | None:
        if value is None:
            return None
        return accounts.normalise_gstin(value, info.data.get("state_code"))


class MemberCreateIn(_AccountFields):
    username: str
    role: Role

    @field_validator("username")
    @classmethod
    def _username_valid(cls, value: str) -> str:
        return accounts.normalise_username(value)

    @model_validator(mode="after")
    def _required_for_role(self) -> MemberCreateIn:
        required = (
            ("business_name", "contact_name", "phone", "address", "state_code")
            if self.role == "member"
            else ("contact_name",)
        )
        missing = [name for name in required if getattr(self, name) is None]
        if missing:
            raise ValueError("Required for this role: " + ", ".join(missing))
        return self


class MemberUpdateIn(_AccountFields):
    role: Role | None = None
    expected_updated_at: datetime | None = None

    @field_validator("gstin")
    @classmethod
    def _gstin_valid(cls, value: str | None, info: ValidationInfo) -> str | None:
        # The format and the state prefix only. The check digit needs the stored value, so
        # accounts.update_account checks it, and only for a changed GSTIN (IN-10).
        if value is None:
            return None
        return accounts.normalise_gstin(value, info.data.get("state_code"), check_digit=False)


class CreditIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    credit_allowed: bool


class MemberCreatedOut(BaseModel):
    member: MemberOut
    temporary_password: str


class TemporaryPasswordOut(BaseModel):
    temporary_password: str
    # The account's version before and after the reset set ``must_change_password`` (T-02-43).
    previous_updated_at: datetime
    updated_at: datetime


class MemberChangedOut(BaseModel):
    member: MemberOut
    warning: str | None = None
    # The account's version before this change. An open edit page moves its own version on to
    # ``member.updated_at`` only when this is the version it loaded (T-02-43).
    previous_updated_at: datetime


def _no_store(response: Response) -> None:
    response.headers["Cache-Control"] = "no-store"


@router.get("", response_model=Page[MemberOut])
def list_members(
    q: str | None = Query(None, max_length=200),
    role: Role | None = None,
    is_active: bool | None = None,
    sort: str = "-created_at",
    params: PageParams = Depends(member_page_params),
    _principal: Principal = Depends(require_admin),
    db: Session = Depends(get_db),
) -> Page[MemberOut]:
    return accounts.list_accounts(db, q, role, is_active, sort, params, MemberOut.model_validate)


@router.post("", status_code=201, response_model=MemberCreatedOut)
def create_member(
    body: MemberCreateIn,
    request: Request,
    response: Response,
    principal: Principal = Depends(require_admin),
    db: Session = Depends(get_db),
) -> MemberCreatedOut:
    profile, temporary_password = accounts.create_account(
        db, request.app.state.auth_admin, principal, body
    )
    _no_store(response)
    return MemberCreatedOut(
        member=MemberOut.model_validate(profile), temporary_password=temporary_password
    )


@router.get("/{member_id}", response_model=MemberOut)
def read_member(
    member_id: UUID,
    _principal: Principal = Depends(require_admin),
    db: Session = Depends(get_db),
) -> MemberOut:
    return MemberOut.model_validate(accounts.get_account(db, member_id))


@router.post("/{member_id}/reset-password", response_model=TemporaryPasswordOut)
def reset_member_password(
    member_id: UUID,
    request: Request,
    response: Response,
    principal: Principal = Depends(require_admin),
    db: Session = Depends(get_db),
) -> TemporaryPasswordOut:
    temporary_password, previous_updated_at, updated_at = accounts.reset_password(
        db, request.app.state.auth_admin, principal, member_id
    )
    _no_store(response)
    return TemporaryPasswordOut(
        temporary_password=temporary_password,
        previous_updated_at=previous_updated_at,
        updated_at=updated_at,
    )


@router.patch("/{member_id}", response_model=MemberOut)
def update_member(
    member_id: UUID,
    body: MemberUpdateIn,
    principal: Principal = Depends(require_admin),
    db: Session = Depends(get_db),
) -> MemberOut:
    return MemberOut.model_validate(accounts.update_account(db, principal, member_id, body))


@router.patch("/{member_id}/credit", response_model=MemberOut)
def set_member_credit(
    member_id: UUID,
    body: CreditIn,
    principal: Principal = Depends(require_admin),
    db: Session = Depends(get_db),
) -> MemberOut:
    return MemberOut.model_validate(
        accounts.set_credit_allowed(db, principal, member_id, body.credit_allowed)
    )


@router.post("/{member_id}/deactivate", response_model=MemberChangedOut)
def deactivate_member(
    member_id: UUID,
    request: Request,
    principal: Principal = Depends(require_admin),
    db: Session = Depends(get_db),
) -> MemberChangedOut:
    profile, warning, previous_updated_at = accounts.deactivate_account(
        db, request.app.state.auth_admin, principal, member_id
    )
    return MemberChangedOut(
        member=MemberOut.model_validate(profile),
        warning=warning,
        previous_updated_at=previous_updated_at,
    )


@router.post("/{member_id}/activate", response_model=MemberChangedOut)
def activate_member(
    member_id: UUID,
    request: Request,
    principal: Principal = Depends(require_admin),
    db: Session = Depends(get_db),
) -> MemberChangedOut:
    profile, previous_updated_at = accounts.activate_account(
        db, request.app.state.auth_admin, principal, member_id
    )
    return MemberChangedOut(
        member=MemberOut.model_validate(profile), previous_updated_at=previous_updated_at
    )
