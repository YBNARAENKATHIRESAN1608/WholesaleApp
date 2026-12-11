"""Promotions: banners, the product of the day and featured products (PRM-01..PRM-03).

Dates are whole India days (D-17). A request carries ``starts_on`` / ``ends_on`` as India dates;
the table stores ``starts_at`` as 00:00 IST of the first day and ``ends_at`` as 00:00 IST of the
day AFTER the last day (exclusive), so "through 23:59 IST" needs no special casing. A promotion is
live when it is switched on and ``starts_at <= now < ends_at`` (an open end is infinite).

Discount labels are display text only. Nothing here, and no cart or order code, reads a label.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import UTC, date, datetime, time, timedelta
from pathlib import Path
from typing import Any, Literal
from uuid import UUID, uuid4

from sqlalchemy import or_, select
from sqlalchemy.orm import Session, aliased

from app.core.errors import ApiError
from app.models import Category, Product, Promotion
from app.services import audit, catalogue, images
from app.services.orders import IST
from app.services.profiles import Principal

BannerStatus = Literal["live", "scheduled", "ended", "off"]
LINK_TYPES = ("none", "product", "category")


def now() -> datetime:
    """The current time. Routers call it through the module so a test can pin the clock."""
    return datetime.now(UTC)


# ---- India day bounds -------------------------------------------------------------------------


def day_start(day: date | None) -> datetime | None:
    """00:00 IST of ``day`` (the inclusive start), or None for an open start."""
    return None if day is None else datetime.combine(day, time.min, tzinfo=IST)


def day_end(day: date | None) -> datetime | None:
    """00:00 IST of the day AFTER ``day`` (the exclusive end), or None for an open end."""
    return None if day is None else datetime.combine(day + timedelta(days=1), time.min, tzinfo=IST)


def starts_on(starts_at: datetime | None) -> date | None:
    return None if starts_at is None else starts_at.astimezone(IST).date()


def ends_on(ends_at: datetime | None) -> date | None:
    """The last India day (inclusive) for a stored exclusive end."""
    return None if ends_at is None else (ends_at.astimezone(IST) - timedelta(days=1)).date()


def check_date_range(start: date | None, end: date | None) -> None:
    if start is not None and end is not None and end < start:
        raise ApiError(422, "The end date is before the start date", "invalid_date_range")


def window_status(
    is_active: bool, starts_at: datetime | None, ends_at: datetime | None, at: datetime
) -> BannerStatus:
    if not is_active:
        return "off"
    if starts_at is not None and starts_at > at:
        return "scheduled"
    if ends_at is not None and ends_at <= at:
        return "ended"
    return "live"


def _live_window(model: Any, at: datetime) -> list[Any]:
    """SQL conditions for a live row: on, started and not yet ended."""
    return [
        model.is_active.is_(True),
        or_(model.starts_at.is_(None), model.starts_at <= at),
        or_(model.ends_at.is_(None), model.ends_at > at),
    ]


def _not_found() -> ApiError:
    return ApiError(404, "Not found", "not_found")


def check_not_stale(expected: datetime | None, actual: datetime) -> None:
    """409 ``changed_elsewhere`` when the editor's copy is older than the stored row."""
    if expected is None:
        return

    def as_utc(value: datetime) -> datetime:
        return value.replace(tzinfo=UTC) if value.tzinfo is None else value

    if as_utc(expected) != as_utc(actual):
        raise ApiError(409, "This was changed by someone else", "changed_elsewhere")


def display_name(product: Product) -> str:
    """The product's name and unit, as shown to people ("Premium Tea 250 g")."""
    return f"{product.name} {product.unit}" if product.unit else product.name


# ---- banners ----------------------------------------------------------------------------------


def banner_status(row: Promotion, at: datetime) -> BannerStatus:
    return window_status(row.is_active, row.starts_at, row.ends_at, at)


def banner_is_live(row: Promotion, at: datetime) -> bool:
    return banner_status(row, at) == "live"


def link_target(row: Promotion) -> tuple[str, UUID | None]:
    """``(link_type, link_id)`` as shown. A link whose target was deleted reads as no link."""
    if row.link_type == "product" and row.link_product_id is not None:
        return "product", row.link_product_id
    if row.link_type == "category" and row.link_category_id is not None:
        return "category", row.link_category_id
    return "none", None


def thumb_path_of(full_path: str) -> str:
    return full_path.removesuffix("-full.webp") + "-thumb.webp"


def banner_image_urls(row: Promotion) -> tuple[str | None, str | None]:
    if not row.image_path:
        return None, None
    return f"/media/banners/{row.id}/full", f"/media/banners/{row.id}/thumb"


def _category_label(category: Category, parent: Category | None) -> str:
    return f"{parent.name} / {category.name}" if parent is not None else category.name


def banner_link_labels(db: Session, rows: list[Promotion]) -> dict[UUID, str | None]:
    """Admin wording of each banner's link: "Product: Tea 250 g", "Category: Tea / Green tea"."""
    product_ids = {row.link_product_id for row in rows if row.link_product_id}
    category_ids = {row.link_category_id for row in rows if row.link_category_id}
    products = (
        {p.id: p for p in db.scalars(select(Product).where(Product.id.in_(product_ids)))}
        if product_ids
        else {}
    )
    categories: dict[UUID, str] = {}
    if category_ids:
        parent = aliased(Category)
        for category, parent_row in db.execute(
            select(Category, parent)
            .outerjoin(parent, parent.id == Category.parent_id)
            .where(Category.id.in_(category_ids))
        ):
            categories[category.id] = _category_label(category, parent_row)
    labels: dict[UUID, str | None] = {}
    for row in rows:
        kind, target = link_target(row)
        label = None
        if kind == "product" and target in products:
            label = f"Product: {display_name(products[target])}"
        elif kind == "category" and target in categories:
            label = f"Category: {categories[target]}"
        labels[row.id] = label
    return labels


def _resolve_link(
    db: Session, link_type: str, link_id: UUID | None
) -> tuple[UUID | None, UUID | None]:
    """Validate a banner link and return ``(product id, category id)``; 422 ``link_invalid``."""

    def invalid(why: str) -> ApiError:
        return ApiError(422, why, "link_invalid")

    if link_type not in LINK_TYPES:
        raise invalid("Choose a product, a category or no link")
    if link_type == "none":
        if link_id is not None:
            raise invalid("A banner with no link cannot have a link target")
        return None, None
    if link_id is None:
        raise invalid("Choose what the banner opens")
    if link_type == "product":
        product = db.get(Product, link_id)
        if product is None or not product.is_active:
            raise invalid("Choose an active product")
        return link_id, None
    category = db.get(Category, link_id)
    if category is None or not category.is_active:
        raise invalid("Choose an active category")
    return None, link_id


def _banner_snapshot(row: Promotion) -> dict[str, Any]:
    _kind, target = link_target(row)
    return {
        "title": row.title,
        "subtitle": row.subtitle,
        "link_type": row.link_type,
        "link_id": target,
        "starts_on": starts_on(row.starts_at),
        "ends_on": ends_on(row.ends_at),
        "sort_order": row.sort_order,
        "is_active": row.is_active,
    }


def get_banner(db: Session, banner_id: UUID) -> Promotion:
    row = db.get(Promotion, banner_id)
    if row is None:
        raise _not_found()
    return row


def _lock_banner(db: Session, banner_id: UUID) -> Promotion:
    row = db.execute(
        select(Promotion).where(Promotion.id == banner_id).with_for_update()
    ).scalar_one_or_none()
    if row is None:
        raise _not_found()
    return row


def create_banner(db: Session, actor: Principal, data: Any) -> Promotion:
    check_date_range(data.starts_on, data.ends_on)
    product_id, category_id = _resolve_link(db, data.link_type, data.link_id)
    row = Promotion(
        title=data.title,
        subtitle=data.subtitle,
        link_type=data.link_type,
        link_product_id=product_id,
        link_category_id=category_id,
        starts_at=day_start(data.starts_on),
        ends_at=day_end(data.ends_on),
        sort_order=data.sort_order,
        is_active=data.is_active,
    )
    db.add(row)
    db.flush()
    audit.record(db, actor.user_id, "banner.create", "banner", str(row.id), _banner_snapshot(row))
    db.commit()
    db.refresh(row)
    return row


def update_banner(
    db: Session, actor: Principal, banner_id: UUID, data: Any, fields_set: set[str]
) -> Promotion:
    fields = set(fields_set) - {"expected_updated_at"}
    row = _lock_banner(db, banner_id)
    check_not_stale(getattr(data, "expected_updated_at", None), row.updated_at)

    values = {name: getattr(data, name) for name in fields}
    cleared = [
        name for name in ("title", "link_type", "sort_order", "is_active")
        if name in values and values[name] is None
    ]
    if cleared:
        raise ApiError(422, "Required: " + ", ".join(cleared), "validation_error")

    before = _banner_snapshot(row)
    new_start = values["starts_on"] if "starts_on" in values else before["starts_on"]
    new_end = values["ends_on"] if "ends_on" in values else before["ends_on"]
    check_date_range(new_start, new_end)

    if fields & {"link_type", "link_id"}:
        link_type = values.get("link_type", row.link_type)
        if "link_id" in values:
            link_id = values["link_id"]
        else:  # the target is kept only while the kind of link is unchanged
            link_id = before["link_id"] if link_type == row.link_type else None
        row.link_product_id, row.link_category_id = _resolve_link(db, link_type, link_id)
        row.link_type = link_type
    for name in ("title", "subtitle", "sort_order", "is_active"):
        if name in values:
            setattr(row, name, values[name])
    if "starts_on" in values:
        row.starts_at = day_start(values["starts_on"])
    if "ends_on" in values:
        row.ends_at = day_end(values["ends_on"])

    after = _banner_snapshot(row)
    changed = audit.changed_fields(before, after)
    if changed["changed"]:
        if set(changed["changed"]) == {"is_active"}:
            action = "banner.show" if row.is_active else "banner.hide"
            details = {"title": row.title}
        else:
            action, details = "banner.update", changed
        db.flush()
        audit.record(db, actor.user_id, action, "banner", str(row.id), details)
    db.commit()
    db.refresh(row)
    return row


def set_banner_image(
    db: Session,
    media_root: Path,
    actor: Principal,
    banner_id: UUID,
    full: bytes,
    thumb: bytes,
) -> Promotion:
    """Attach or replace the banner's picture. The old files go only after the commit."""
    row = _lock_banner(db, banner_id)
    old_path = row.image_path
    image_id = uuid4()
    full_path, thumb_path = images.store_banner_image(media_root, row.id, image_id, full, thumb)
    try:
        row.image_path = full_path
        db.flush()
        audit.record(
            db, actor.user_id, "banner.image", "banner", str(row.id),
            {"title": row.title, "replaced": old_path is not None},
        )
        db.commit()
    except BaseException:
        db.rollback()
        images.delete_files(media_root, [full_path, thumb_path])
        raise
    if old_path:
        images.delete_files(media_root, [old_path, thumb_path_of(old_path)])
    db.refresh(row)
    return row


def delete_banner(db: Session, media_root: Path, actor: Principal, banner_id: UUID) -> None:
    row = _lock_banner(db, banner_id)
    old_path = row.image_path
    audit.record(
        db, actor.user_id, "banner.delete", "banner", str(row.id), {"title": row.title}
    )
    db.delete(row)
    db.commit()
    if old_path:
        images.delete_files(media_root, [old_path, thumb_path_of(old_path)])


@dataclass
class LiveBanner:
    row: Promotion
    link_name: str | None


def live_banners(db: Session, at: datetime) -> list[LiveBanner]:
    """What a member's /home shows: on, in date, with a picture, in the admin's order (D-17)."""
    rows = list(
        db.scalars(
            select(Promotion)
            .where(*_live_window(Promotion, at), Promotion.image_path.is_not(None))
            .order_by(Promotion.sort_order, Promotion.created_at, Promotion.id)
        )
    )
    names = _member_link_names(db, rows)
    return [LiveBanner(row, names.get(row.id)) for row in rows]


def _member_link_names(db: Session, rows: list[Promotion]) -> dict[UUID, str]:
    """"Opens {name}" text for each banner whose target a member can see (else no name)."""
    names: dict[UUID, str] = {}
    product_ids = [row.link_product_id for row in rows if row.link_product_id]
    visible: dict[UUID, Product] = {}
    if product_ids:
        visible = {
            product.id: product
            for product, _category in db.execute(
                catalogue.member_visible_products().where(Product.id.in_(product_ids))
            )
        }
    category_ids = [row.link_category_id for row in rows if row.link_category_id]
    categories: dict[UUID, str] = {}
    if category_ids:
        parent = aliased(Category)
        for category in db.scalars(
            select(Category)
            .outerjoin(parent, parent.id == Category.parent_id)
            .where(
                Category.id.in_(category_ids),
                Category.is_active.is_(True),
                or_(parent.id.is_(None), parent.is_active.is_(True)),
            )
        ):
            categories[category.id] = category.name
    for row in rows:
        kind, target = link_target(row)
        if kind == "product" and target in visible:
            names[row.id] = display_name(visible[target])
        elif kind == "category" and target in categories:
            names[row.id] = categories[target]
    return names

