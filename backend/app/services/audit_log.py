"""Browse the audit log: filters, readable entity labels and the list of actors (ADM-03, D-19).

The audit log is append-only. Nothing here writes to it; ``audit.record`` is the one writer.
"""

from __future__ import annotations

from collections import defaultdict
from dataclasses import dataclass
from datetime import date, datetime, time, timedelta
from typing import Any
from uuid import UUID

from sqlalchemy import Select, select
from sqlalchemy.orm import Session

from app.core.errors import ApiError
from app.core.pagination import Page, PageParams, paginate, parse_sort
from app.models import (
    AuditLog,
    Category,
    FeaturedProduct,
    Invoice,
    Order,
    Product,
    Profile,
    Promotion,
)
from app.models.profile import AccountRequest
from app.services.audit_actions import AUDIT_ACTIONS, AUDIT_ENTITY_TYPES
from app.services.orders import IST

MAX_ACTION_LENGTH = 64
SYSTEM_ACTOR = "system"
BUSINESS_SETTINGS_LABEL = "Business settings"
AUDIT_SORTS = {"created_at": AuditLog.created_at}


@dataclass(frozen=True)
class AuditFilters:
    actor: str | None = None  # a profile id, or "system" for entries with no actor
    action: str | None = None
    entity_type: str | None = None
    date_from: date | None = None  # India dates, both ends inclusive
    date_to: date | None = None
    sort: str = "-created_at"


def _ist_day_start(day: date) -> datetime:
    return datetime.combine(day, time.min, tzinfo=IST)


def _validation_error(message: str) -> ApiError:
    return ApiError(422, message, "validation_error")


def audit_statement(filters: AuditFilters) -> Select:
    """Every audit row with its actor's username, filtered and sorted (no paging)."""
    if (
        filters.date_from is not None
        and filters.date_to is not None
        and filters.date_to < filters.date_from
    ):
        raise ApiError(422, "The end date is before the start date", "invalid_date_range")

    stmt = select(AuditLog, Profile.username).outerjoin(Profile, Profile.id == AuditLog.actor_id)

    if filters.actor is not None:
        if filters.actor == SYSTEM_ACTOR:
            stmt = stmt.where(AuditLog.actor_id.is_(None))
        else:
            try:
                stmt = stmt.where(AuditLog.actor_id == UUID(filters.actor))
            except ValueError:
                raise _validation_error("actor must be a user id or 'system'") from None
    if filters.action is not None:
        if len(filters.action) > MAX_ACTION_LENGTH:
            raise _validation_error("action is too long")
        stmt = stmt.where(AuditLog.action == filters.action)
    if filters.entity_type is not None:
        if filters.entity_type not in AUDIT_ENTITY_TYPES:
            raise _validation_error("Unknown entity type")
        stmt = stmt.where(AuditLog.entity_type == filters.entity_type)
    # India dates: [from 00:00 IST, to + 1 day 00:00 IST), whatever the server's own zone is.
    if filters.date_from is not None:
        stmt = stmt.where(AuditLog.created_at >= _ist_day_start(filters.date_from))
    if filters.date_to is not None:
        stmt = stmt.where(
            AuditLog.created_at < _ist_day_start(filters.date_to + timedelta(days=1))
        )
    return stmt.order_by(
        *parse_sort(filters.sort, AUDIT_SORTS, "-created_at", tiebreaker=AuditLog.id)
    )


def _uuid(value: str | None) -> UUID | None:
    try:
        return UUID(value) if value else None
    except ValueError:
        return None


def _display_product(name: str, unit: str | None) -> str:
    return f"{name} {unit}" if unit else name


def entity_labels(db: Session, rows: list[AuditLog]) -> dict[tuple[str, str | None], str | None]:
    """A readable label per ``(entity_type, entity_id)``; ``None`` when the entity is gone.

    One query per entity type for the whole page, never one per row.
    """
    wanted: dict[str, set[UUID]] = defaultdict(set)
    for row in rows:
        entity_id = _uuid(row.entity_id)
        if entity_id is not None:
            wanted[row.entity_type].add(entity_id)

    labels: dict[tuple[str, str | None], str | None] = {}

    def put(entity_type: str, entity_id: UUID, label: str) -> None:
        labels[(entity_type, str(entity_id))] = label

    # An order and its payment rows share one id (the audit rows carry the order id).
    order_ids = wanted["order"] | wanted["payment"]
    if order_ids:
        for order_id, order_no in db.execute(
            select(Order.id, Order.order_no).where(Order.id.in_(order_ids))
        ):
            put("order", order_id, order_no)
            put("payment", order_id, order_no)

    if wanted["invoice"]:
        for invoice_id, invoice_no in db.execute(
            select(Invoice.id, Invoice.invoice_no).where(Invoice.id.in_(wanted["invoice"]))
        ):
            put("invoice", invoice_id, invoice_no)

    if wanted["product"]:
        for product_id, name, unit in db.execute(
            select(Product.id, Product.name, Product.unit).where(
                Product.id.in_(wanted["product"])
            )
        ):
            put("product", product_id, _display_product(name, unit))

    if wanted["category"]:
        found = {
            category.id: category
            for category in db.scalars(
                select(Category).where(Category.id.in_(wanted["category"]))
            )
        }
        parent_ids = {c.parent_id for c in found.values() if c.parent_id is not None}
        parents = (
            {c.id: c.name for c in db.scalars(select(Category).where(Category.id.in_(parent_ids)))}
            if parent_ids
            else {}
        )
        for category_id, category in found.items():
            parent_name = parents.get(category.parent_id) if category.parent_id else None
            put(
                "category",
                category_id,
                f"{parent_name} / {category.name}" if parent_name else category.name,
            )

    if wanted["profile"]:
        for profile_id, username in db.execute(
            select(Profile.id, Profile.username).where(Profile.id.in_(wanted["profile"]))
        ):
            put("profile", profile_id, username)

    if wanted["account_request"]:
        for request_id, username in db.execute(
            select(AccountRequest.id, AccountRequest.username).where(
                AccountRequest.id.in_(wanted["account_request"])
            )
        ):
            put("account_request", request_id, username)

    if wanted["banner"]:
        for banner_id, title in db.execute(
            select(Promotion.id, Promotion.title).where(Promotion.id.in_(wanted["banner"]))
        ):
            put("banner", banner_id, title)

    if wanted["featured_product"]:
        for featured_id, name in db.execute(
            select(FeaturedProduct.id, Product.name)
            .join(Product, Product.id == FeaturedProduct.product_id)
            .where(FeaturedProduct.id.in_(wanted["featured_product"]))
        ):
            put("featured_product", featured_id, name)

    if wanted["business_settings"]:
        # The Settings row is never deleted, so its audit rows always have a live entity.
        for settings_id in wanted["business_settings"]:
            put("business_settings", settings_id, BUSINESS_SETTINGS_LABEL)

    return labels


def entry_out(row: AuditLog, username: str | None, labels: dict) -> dict[str, Any]:
    label = labels.get((row.entity_type, row.entity_id))
    return {
        "id": row.id,
        "created_at": row.created_at,
        "actor_id": row.actor_id,
        "actor_username": username,
        "action": row.action,
        "entity_type": row.entity_type,
        "entity_id": row.entity_id,
        "entity_label": label,
        "entity_exists": label is not None,
        "details": row.details if isinstance(row.details, dict) else {},
    }


def list_entries(db: Session, filters: AuditFilters, params: PageParams) -> Page:
    stmt = audit_statement(filters)
    page = paginate(db, stmt, params, lambda row: (row[0], row[1]))
    labels = entity_labels(db, [entry for entry, _username in page.items])
    items = [entry_out(entry, username, labels) for entry, username in page.items]
    return Page(items=items, page=page.page, page_size=page.page_size, total=page.total)


def get_entry(db: Session, entry_id: UUID) -> dict[str, Any]:
    row = db.execute(
        select(AuditLog, Profile.username)
        .outerjoin(Profile, Profile.id == AuditLog.actor_id)
        .where(AuditLog.id == entry_id)
    ).first()
    if row is None:
        raise ApiError(404, "Audit entry not found", "not_found")
    return entry_out(row[0], row[1], entity_labels(db, [row[0]]))


def filter_options(db: Session) -> dict[str, Any]:
    """The choices for the filter bar: admins who have entries, every action code, entity types."""
    actors = db.execute(
        select(Profile.id, Profile.username)
        .where(Profile.id.in_(select(AuditLog.actor_id).where(AuditLog.actor_id.is_not(None))))
        .order_by(Profile.username, Profile.id)
    ).all()
    return {
        "actors": [{"id": actor_id, "username": username} for actor_id, username in actors],
        "actions": sorted(AUDIT_ACTIONS),
        "entity_types": list(AUDIT_ENTITY_TYPES),
    }
