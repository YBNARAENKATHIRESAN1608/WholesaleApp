"""Admin decisions on account requests (AUTH-08, D-13, D-14): list, read, accept, reject.

The router is mounted under ``admin_only`` (``require_admin`` runs first). Responses list their
fields explicitly: never a password and never the status token or its hash.
"""

from __future__ import annotations

import logging
from datetime import datetime
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, BackgroundTasks, Depends, Query, Request
from pydantic import BaseModel, ConfigDict, Field, field_validator
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.auth import require_admin
from app.core.db import get_db
from app.core.pagination import Page, PageParams, page_params
from app.models import Profile
from app.models.profile import AccountRequest
from app.services import account_requests
from app.services.notifications import AccountApprovedEvent, run_safely
from app.services.profiles import Principal

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/admin/account-requests", tags=["admin"])


class AccountRequestRow(BaseModel):
    id: UUID
    business_name: str
    contact_name: str
    phone: str
    email: str
    username: str
    status: str
    requested_at: datetime
    decided_at: datetime | None


class AccountRequestOut(AccountRequestRow):
    gstin: str | None
    address: str
    state: str
    state_code: str
    reject_reason: str | None
    decided_by_username: str | None
    # DPDP consent (D-20). Both are null on requests made before Phase 4.
    privacy_accepted_at: datetime | None
    privacy_notice_version: str | None
    # Plain sentences for the owner: the same mobile, e-mail or GSTIN already used elsewhere.
    possible_duplicates: list[str]


class ApproveOut(BaseModel):
    request: AccountRequestOut
    email_queued: bool


class RejectIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    reason: str | None = Field(default=None, max_length=500)

    @field_validator("reason", mode="before")
    @classmethod
    def _blank_is_none(cls, value: object) -> object:
        if isinstance(value, str):
            value = value.strip()
            return value or None
        return value


def _row(row: AccountRequest) -> AccountRequestRow:
    return AccountRequestRow(
        id=row.id,
        business_name=row.business_name,
        contact_name=row.contact_name,
        phone=row.phone,
        email=row.email,
        username=row.username,
        status=row.status,
        requested_at=row.created_at,
        decided_at=row.decided_at,
    )


_DUPLICATE_FIELDS = (("phone", "mobile number"), ("email", "e-mail"), ("gstin", "GSTIN"))


def _same(column, field: str, value: str):
    # E-mail addresses are compared without regard to capitals (older rows kept them as typed).
    return func.lower(column) == value.lower() if field == "email" else column == value


def _possible_duplicates(db: Session, row: AccountRequest) -> list[str]:
    """Members and other pending requests that share this request's mobile, e-mail or GSTIN.

    A warning only: one shop can have two branches, so the owner decides.
    """
    # Profiles that only exist because of an undecided request are not members yet.
    request_users = select(AccountRequest.user_id).where(
        AccountRequest.status != "approved", AccountRequest.user_id.is_not(None)
    )
    if row.status != "pending":
        return []  # only useful before the owner decides
    found: list[str] = []
    for field, label in _DUPLICATE_FIELDS:
        value = getattr(row, field)
        if not value:
            continue
        members = db.scalars(
            select(Profile.username)
            .where(
                _same(getattr(Profile, field), field, value),
                Profile.role == "member",
                Profile.id.not_in(request_users),
            )
            .order_by(Profile.username)
            .limit(5)
        ).all()
        found.extend(f"Same {label} as member {username}." for username in members)
        others = db.scalars(
            select(AccountRequest.username)
            .where(
                _same(getattr(AccountRequest, field), field, value),
                AccountRequest.status == "pending",
                AccountRequest.id != row.id,
            )
            .order_by(AccountRequest.username)
            .limit(5)
        ).all()
        found.extend(
            f"Same {label} as another waiting request ({username})." for username in others
        )
    return found


def _out(db: Session, row: AccountRequest) -> AccountRequestOut:
    decider = db.get(Profile, row.decided_by) if row.decided_by is not None else None
    return AccountRequestOut(
        **_row(row).model_dump(),
        gstin=row.gstin,
        address=row.address,
        state=row.state,
        state_code=row.state_code,
        reject_reason=row.reject_reason,
        decided_by_username=decider.username if decider is not None else None,
        privacy_accepted_at=row.privacy_accepted_at,
        privacy_notice_version=row.privacy_notice_version,
        possible_duplicates=_possible_duplicates(db, row),
    )


@router.get("", response_model=Page[AccountRequestRow])
def list_requests(
    status: Literal["pending", "approved", "rejected", "all"] = "pending",
    q: str | None = Query(None, max_length=64),
    sort: str | None = Query(None, max_length=32),
    params: PageParams = Depends(page_params),
    _principal: Principal = Depends(require_admin),
    db: Session = Depends(get_db),
) -> Page[AccountRequestRow]:
    return account_requests.list_requests(db, status, q, sort, params, _row)


@router.get("/{request_id}", response_model=AccountRequestOut)
def read_request(
    request_id: UUID,
    _principal: Principal = Depends(require_admin),
    db: Session = Depends(get_db),
) -> AccountRequestOut:
    return _out(db, account_requests.get_request(db, request_id))


@router.post("/{request_id}/approve", response_model=ApproveOut)
def approve_request(
    request_id: UUID,
    request: Request,
    background_tasks: BackgroundTasks,
    principal: Principal = Depends(require_admin),
    db: Session = Depends(get_db),
) -> ApproveOut:
    row = account_requests.approve_request(
        db, principal.user_id, request.app.state.auth_admin, request_id
    )
    out = _out(db, row)
    notifier = request.app.state.notifier
    # The decision is committed. The e-mail names the username and never a password (D-13).
    background_tasks.add_task(
        run_safely,
        notifier.account_approved,
        AccountApprovedEvent(
            email=row.email, username=row.username, business_name=row.business_name
        ),
    )
    return ApproveOut(request=out, email_queued=bool(notifier.email_configured))


@router.post("/{request_id}/reject", response_model=AccountRequestOut)
def reject_request(
    request_id: UUID,
    body: RejectIn,
    request: Request,
    principal: Principal = Depends(require_admin),
    db: Session = Depends(get_db),
) -> AccountRequestOut:
    row = account_requests.reject_request(
        db, principal.user_id, request.app.state.auth_admin, request_id, body.reason
    )
    return _out(db, row)
