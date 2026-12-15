"""Admin audit log: the owner's read-only view of who did what (ADM-03, D-19).

Mounted in ``app.main`` under ``admin_only``; each handler also depends on ``require_admin``.
There is no write route here by design: the log is append-only and ``audit.record`` is the
only writer.
"""

from __future__ import annotations

from datetime import date, datetime
from typing import Annotated, Any
from uuid import UUID

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.core.auth import require_admin
from app.core.db import get_db
from app.core.pagination import Page, PageParams, page_params
from app.services import audit_log
from app.services.profiles import Principal

router = APIRouter(prefix="/admin/audit-log", tags=["admin"])


class AuditEntryOut(BaseModel):
    id: UUID
    created_at: datetime
    actor_id: UUID | None
    actor_username: str | None
    action: str
    entity_type: str
    entity_id: str | None
    entity_label: str | None
    entity_exists: bool
    details: dict[str, Any]


class AuditActorOut(BaseModel):
    id: UUID
    username: str


class AuditFiltersOut(BaseModel):
    actors: list[AuditActorOut]
    actions: list[str]
    entity_types: list[str]


def audit_filters(
    actor: str | None = Query(None, max_length=40),
    action: str | None = Query(None, max_length=audit_log.MAX_ACTION_LENGTH),
    entity_type: str | None = Query(None, max_length=40),
    date_from: Annotated[date | None, Query(alias="from")] = None,
    date_to: Annotated[date | None, Query(alias="to")] = None,
    sort: str = "-created_at",
) -> audit_log.AuditFilters:
    """The filters of the list, read from the query string."""
    return audit_log.AuditFilters(
        actor=actor,
        action=action,
        entity_type=entity_type,
        date_from=date_from,
        date_to=date_to,
        sort=sort,
    )


@router.get("", response_model=Page[AuditEntryOut])
def list_audit_log(
    filters: audit_log.AuditFilters = Depends(audit_filters),
    params: PageParams = Depends(page_params),
    _principal: Principal = Depends(require_admin),
    db: Session = Depends(get_db),
) -> Page[AuditEntryOut]:
    return audit_log.list_entries(db, filters, params)


# Literal path first: "/filters" must win over "/{entry_id}".
@router.get("/filters", response_model=AuditFiltersOut)
def read_audit_filters(
    _principal: Principal = Depends(require_admin),
    db: Session = Depends(get_db),
) -> AuditFiltersOut:
    return AuditFiltersOut(**audit_log.filter_options(db))


@router.get("/{entry_id}", response_model=AuditEntryOut)
def read_audit_entry(
    entry_id: UUID,
    _principal: Principal = Depends(require_admin),
    db: Session = Depends(get_db),
) -> AuditEntryOut:
    return AuditEntryOut(**audit_log.get_entry(db, entry_id))
