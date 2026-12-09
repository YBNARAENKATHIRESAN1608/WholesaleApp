"""Catalogue services: stock status, products and (later in this module) categories and search.

Money is always ``Decimal``. Stock only changes through ``app.services.stock`` (and the opening
stock of a new product here), and each change writes a ``StockMovement`` row in the same commit.
"""

from __future__ import annotations

import re
import secrets
from collections.abc import Callable
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any, Literal
from uuid import UUID

from sqlalchemy import ColumnElement, Select, and_, exists, func, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, aliased

from app.core.errors import ApiError
from app.core.pagination import Page, PageParams, like_escape, parse_sort
from app.models import (
    BusinessSettings,
    Category,
    Product,
    ProductImage,
    StockMovement,
)
from app.services import audit
from app.services.profiles import Principal

StockStatus = Literal["in_stock", "low_stock", "out_of_stock"]

DEFAULT_LOW_STOCK_THRESHOLD = 10
MAX_SEARCH_LENGTH = 64
# word_similarity('basmti', 'Basmati Rice') is 0.57, under pg_trgm's own 0.6 default for the
# ``<%`` operator, so the cut-off is applied here instead of through a session setting (the
# engine pools connections, so a session-level trigram setting would leak into other requests).
WORD_SIMILARITY_MIN = 0.5
WILDCARD_CHARS = frozenset("%_\\")
PRODUCT_SORTS = {
    "name": Product.name,
    "sku": Product.sku,
    "price": Product.price,
    "stock_qty": Product.stock_qty,
    "updated_at": Product.updated_at,
}
SKU_RE = re.compile(r"^[A-Z0-9][A-Z0-9._-]{0,39}$")


def stock_status(stock_qty: int, moq: int, threshold: int) -> StockStatus:
    """D-21: out when the member cannot order even the minimum, low at or under the threshold."""
    if stock_qty < moq:
        return "out_of_stock"
    if stock_qty <= threshold:
        return "low_stock"
    return "in_stock"


def low_stock_threshold(db: Session) -> int:
    value = db.scalar(select(BusinessSettings.low_stock_threshold).limit(1))
    return DEFAULT_LOW_STOCK_THRESHOLD if value is None else value


def image_urls(image_id: UUID) -> tuple[str, str]:
    """Thumb and full URLs, relative to the API base (the media route is built in Plan 04)."""
    return f"/media/{image_id}/thumb", f"/media/{image_id}/full"


def normalise_sku(value: str) -> str:
    sku = value.strip().upper()
    if not SKU_RE.match(sku):
        raise ValueError(
            "SKU is 1 to 40 characters: letters, digits, dot, dash or underscore, "
            "starting with a letter or digit."
        )
    return sku


def now_utc() -> datetime:
    """Python-side timestamp for ledger rows, so rows in one transaction still order by time."""
    return datetime.now(UTC)


def _as_utc(value: datetime) -> datetime:
    return value.replace(tzinfo=UTC) if value.tzinfo is None else value


# ---- products -------------------------------------------------------------------------------


@dataclass
class ProductView:
    """A product with the context an admin response needs."""

    product: Product
    category_name: str
    parent_category_name: str | None
    images: list[ProductImage]
    threshold: int

    @property
    def status(self) -> StockStatus:
        return stock_status(self.product.stock_qty, self.product.moq, self.threshold)


def _require_leaf_category(db: Session, category_id: UUID) -> Category:
    category = db.get(Category, category_id)
    if category is None:
        raise ApiError(422, "Category not found", "validation_error")
    has_children = db.scalar(select(exists().where(Category.parent_id == category_id)))
    if has_children:
        raise ApiError(
            422, "Choose a sub-category: this category has sub-categories", "category_not_leaf"
        )
    return category


def _sku_taken(db: Session, sku: str, *, excluding: UUID | None = None) -> bool:
    stmt = select(Product.id).where(Product.sku == sku)
    if excluding is not None:
        stmt = stmt.where(Product.id != excluding)
    return db.scalar(stmt.limit(1)) is not None


def _sku_error() -> ApiError:
    return ApiError(409, "SKU already exists", "sku_taken")


def product_view(db: Session, product: Product) -> ProductView:
    category = db.get(Category, product.category_id)
    parent = db.get(Category, category.parent_id) if category and category.parent_id else None
    images = list(
        db.scalars(
            select(ProductImage)
            .where(ProductImage.product_id == product.id)
            .order_by(ProductImage.sort_order, ProductImage.created_at, ProductImage.id)
        )
    )
    return ProductView(
        product=product,
        category_name=category.name if category else "",
        parent_category_name=parent.name if parent else None,
        images=images,
        threshold=low_stock_threshold(db),
    )


def get_product_admin(db: Session, product_id: UUID) -> ProductView:
    product = db.get(Product, product_id)
    if product is None:
        raise ApiError(404, "Product not found", "not_found")
    return product_view(db, product)


def _product_snapshot(product: Product) -> dict[str, Any]:
    return {
        "sku": product.sku,
        "name": product.name,
        "category_id": product.category_id,
        "description": product.description,
        "unit": product.unit,
        "pack_size": product.pack_size,
        "hsn_code": product.hsn_code,
        "icon": product.icon,
        "moq": product.moq,
        "qty_step": product.qty_step,
        "price": product.price,
        "mrp": product.mrp,
        "gst_rate": product.gst_rate,
        "is_active": product.is_active,
    }


def create_product(db: Session, actor: Principal, data: Any) -> Product:
    try:
        sku = normalise_sku(data.sku)
    except ValueError as exc:
        raise ApiError(422, str(exc), "validation_error") from None
    _require_leaf_category(db, data.category_id)
    if _sku_taken(db, sku):
        raise _sku_error()

    stock_qty = data.stock_qty
    product = Product(
        category_id=data.category_id,
        sku=sku,
        name=data.name,
        description=data.description,
        unit=data.unit,
        pack_size=data.pack_size,
        hsn_code=data.hsn_code,
        icon=data.icon,
        moq=data.moq,
        qty_step=data.qty_step,
        price=data.price,
        mrp=data.mrp,
        gst_rate=data.gst_rate,
        stock_qty=stock_qty,
        is_active=data.is_active,
    )
    try:
        # A savepoint, so a lost race on the unique SKU undoes only this insert.
        with db.begin_nested():
            db.add(product)
            db.flush()
    except IntegrityError:
        raise _sku_error() from None
    if stock_qty > 0:
        db.add(
            StockMovement(
                product_id=product.id,
                change=stock_qty,
                stock_after=stock_qty,
                reason="admin_set",
                actor_id=actor.user_id,
                created_at=now_utc(),
            )
        )
    audit.record(
        db, actor.user_id, "product.create", "product", str(product.id),
        {"sku": product.sku, "name": product.name},
    )
    db.commit()
    db.refresh(product)
    return product


def _changed_elsewhere() -> ApiError:
    return ApiError(409, "This was changed by someone else", "changed_elsewhere")


def _check_not_stale(expected: datetime | None, actual: datetime) -> None:
    if expected is not None and _as_utc(expected) != _as_utc(actual):
        raise _changed_elsewhere()


# Fields that cannot be cleared on edit (NOT NULL in the table, or required on create).
PRODUCT_REQUIRED = (
    "sku", "name", "category_id", "unit", "moq", "qty_step", "price", "gst_rate", "is_active",
)


def update_product(
    db: Session, actor: Principal, product_id: UUID, data: Any, fields_set: set[str]
) -> Product:
    """Edit a product. ``stock_qty`` is not editable here: every stock change is a ledger row."""
    fields = set(fields_set) - {"expected_updated_at"}
    product = db.execute(
        select(Product).where(Product.id == product_id).with_for_update()
    ).scalar_one_or_none()
    if product is None:
        raise ApiError(404, "Product not found", "not_found")
    _check_not_stale(getattr(data, "expected_updated_at", None), product.updated_at)

    values = {name: getattr(data, name) for name in fields}
    cleared = [name for name in PRODUCT_REQUIRED if name in values and values[name] is None]
    if cleared:
        raise ApiError(422, "Required: " + ", ".join(cleared), "validation_error")
    if "sku" in values:
        try:
            values["sku"] = normalise_sku(values["sku"])
        except ValueError as exc:
            raise ApiError(422, str(exc), "validation_error") from None
        if values["sku"] != product.sku and _sku_taken(db, values["sku"], excluding=product.id):
            raise _sku_error()
    if "category_id" in values and values["category_id"] != product.category_id:
        _require_leaf_category(db, values["category_id"])

    before = _product_snapshot(product)
    try:
        # Inside the savepoint from the start: entering it flushes, so the edit must come after.
        with db.begin_nested():
            for name, value in values.items():
                setattr(product, name, value)
            after = _product_snapshot(product)
            if after != before:
                audit.record(
                    db, actor.user_id, "product.update", "product", str(product.id),
                    audit.changed_fields(before, after),
                )
            db.flush()
    except IntegrityError:
        raise _sku_error() from None
    db.commit()
    db.refresh(product)
    return product


# ---- search ---------------------------------------------------------------------------------


def apply_product_search(stmt: Select, q: str | None) -> tuple[Select, list[ColumnElement]]:
    """Filter ``stmt`` (which selects from ``Product``) by ``q`` and return the relevance order.

    Three or more characters match by trigram word similarity (typos), SKU prefix, or name
    substring; one or two characters only by SKU or name prefix. A term holding a percent sign,
    underscore or backslash is matched literally (ILIKE only), never fuzzily. No session
    settings are changed.
    """
    term = (q or "").strip()[:MAX_SEARCH_LENGTH]
    if not term:
        return stmt, [Product.name, Product.id]
    escaped = like_escape(term)
    sku_prefix = Product.sku.ilike(escaped + "%", escape="\\")
    if len(term) >= 3:
        name_match = Product.name.ilike("%" + escaped + "%", escape="\\")
    else:  # one or two characters give too few trigrams and match too much: prefix only
        name_match = Product.name.ilike(escaped + "%", escape="\\")
    clauses = [sku_prefix, name_match]
    if len(term) >= 3 and not WILDCARD_CHARS.intersection(term):
        clauses.append(func.word_similarity(term, Product.name) >= WORD_SIMILARITY_MIN)
    match = or_(*clauses)
    order = [
        (func.upper(Product.sku) == term.upper()).desc(),
        func.word_similarity(term, Product.name).desc(),
        func.similarity(term, Product.name).desc(),
        Product.name,
        Product.id,
    ]
    return stmt.where(match), order


def _fetch_page(db: Session, stmt: Select, params: PageParams) -> tuple[list[Any], int]:
    total = db.scalar(select(func.count()).select_from(stmt.order_by(None).subquery())) or 0
    rows = db.execute(stmt.limit(params.page_size).offset(params.offset)).all()
    return list(rows), total


def first_images(db: Session, product_ids: list[UUID]) -> dict[UUID, UUID]:
    """The first image id of each product (``sort_order``, then upload time), in one query."""
    if not product_ids:
        return {}
    rows = db.execute(
        select(ProductImage.product_id, ProductImage.id)
        .where(ProductImage.product_id.in_(product_ids))
        .order_by(
            ProductImage.product_id,
            ProductImage.sort_order,
            ProductImage.created_at,
            ProductImage.id,
        )
    ).all()
    first: dict[UUID, UUID] = {}
    for product_id, image_id in rows:
        first.setdefault(product_id, image_id)
    return first


def list_products_admin(
    db: Session,
    q: str | None,
    category_id: UUID | None,
    is_active: bool | None,
    stock: str | None,
    sort: str | None,
    params: PageParams,
    to_item: Callable[[ProductView, str | None], Any],
) -> Page:
    """The admin product list. ``to_item`` receives (view without images, thumb_url)."""
    parent = aliased(Category)
    stmt = (
        select(Product, Category.name, parent.name)
        .join(Category, Category.id == Product.category_id)
        .outerjoin(parent, parent.id == Category.parent_id)
    )
    threshold = low_stock_threshold(db)
    if category_id is not None:
        stmt = stmt.where(
            or_(Product.category_id == category_id, Category.parent_id == category_id)
        )
    if is_active is not None:
        stmt = stmt.where(Product.is_active.is_(is_active))
    if stock == "low":
        stmt = stmt.where(and_(Product.stock_qty >= Product.moq, Product.stock_qty <= threshold))
    elif stock == "out":
        stmt = stmt.where(Product.stock_qty < Product.moq)

    stmt, relevance = apply_product_search(stmt, q)
    if sort is None and (q or "").strip():
        order = relevance
    else:
        order = parse_sort(sort, PRODUCT_SORTS, "name", tiebreaker=Product.id)
    rows, total = _fetch_page(db, stmt.order_by(*order), params)
    thumbs = first_images(db, [row[0].id for row in rows])
    items = []
    for product, category_name, parent_name in rows:
        view = ProductView(product, category_name, parent_name, [], threshold)
        image_id = thumbs.get(product.id)
        items.append(to_item(view, image_urls(image_id)[0] if image_id else None))
    return Page(items=items, page=params.page, page_size=params.page_size, total=total)


# ---- categories -----------------------------------------------------------------------------


def slugify(name: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")
    return slug or f"cat-{secrets.token_hex(3)}"


def _depth_error() -> ApiError:
    return ApiError(422, "A sub-category cannot have its own sub-categories", "category_depth")


def _slug_error() -> ApiError:
    return ApiError(409, "Another category has a very similar name", "slug_taken")


def category_has_children(db: Session, category_id: UUID) -> bool:
    return bool(db.scalar(select(exists().where(Category.parent_id == category_id))))


def list_categories_admin(db: Session) -> list[tuple[Category, bool]]:
    stmt = select(Category).order_by(Category.sort_order, Category.name, Category.id)
    rows = list(db.scalars(stmt))
    parents = {row.parent_id for row in rows if row.parent_id is not None}
    return [(row, row.id in parents) for row in rows]


def _require_top_level_parent(db: Session, parent_id: UUID) -> Category:
    parent = db.get(Category, parent_id)
    if parent is None:
        raise ApiError(422, "Parent category not found", "validation_error")
    if parent.parent_id is not None:
        raise _depth_error()
    # Products only sit in a leaf category: a category holding products cannot gain a
    # sub-category, or its products (and every CSV export of them) would sit in a non-leaf.
    if db.scalar(select(exists().where(Product.category_id == parent_id))):
        raise ApiError(
            409,
            "This category has products. Move them to another category first",
            "category_has_products",
        )
    return parent


def create_category(db: Session, actor: Principal, data: Any) -> Category:
    name = data.name.strip()
    if data.parent_id is not None:
        _require_top_level_parent(db, data.parent_id)
    slug = slugify(name)
    if db.scalar(select(Category.id).where(Category.slug == slug).limit(1)) is not None:
        raise _slug_error()
    sort_order = data.sort_order
    if sort_order is None:
        siblings = Category.parent_id.is_(None) if data.parent_id is None else (
            Category.parent_id == data.parent_id
        )
        highest = db.scalar(select(func.max(Category.sort_order)).where(siblings))
        sort_order = 0 if highest is None else highest + 1
    category = Category(
        name=name,
        slug=slug,
        parent_id=data.parent_id,
        icon=data.icon,
        sort_order=sort_order,
        is_active=True if data.is_active is None else data.is_active,
    )
    try:
        with db.begin_nested():
            db.add(category)
            db.flush()
    except IntegrityError:
        raise _slug_error() from None
    audit.record(
        db, actor.user_id, "category.create", "category", str(category.id),
        {"name": category.name, "slug": category.slug, "parent_id": category.parent_id},
    )
    db.commit()
    db.refresh(category)
    return category


CATEGORY_EDITABLE = ("name", "parent_id", "icon", "sort_order", "is_active")


def update_category(
    db: Session, actor: Principal, category_id: UUID, data: Any, fields_set: set[str]
) -> Category:
    """Edit a category. The slug never changes: CSV files refer to it (D-10)."""
    fields = set(fields_set) & set(CATEGORY_EDITABLE)
    category = db.execute(
        select(Category).where(Category.id == category_id).with_for_update()
    ).scalar_one_or_none()
    if category is None:
        raise ApiError(404, "Category not found", "not_found")
    _check_not_stale(getattr(data, "expected_updated_at", None), category.updated_at)

    values = {name: getattr(data, name) for name in fields}
    cleared = [n for n in ("name", "sort_order", "is_active") if n in values and values[n] is None]
    if cleared:
        raise ApiError(422, "Required: " + ", ".join(cleared), "validation_error")
    if "name" in values:
        values["name"] = values["name"].strip()
    new_parent = values.get("parent_id")
    if "parent_id" in values and new_parent is not None and new_parent != category.parent_id:
        if new_parent == category.id:
            raise _depth_error()
        _require_top_level_parent(db, new_parent)
        if category_has_children(db, category.id):
            raise _depth_error()

    before = {name: getattr(category, name) for name in CATEGORY_EDITABLE}
    for name, value in values.items():
        setattr(category, name, value)
    after = {name: getattr(category, name) for name in CATEGORY_EDITABLE}
    if after != before:
        audit.record(
            db, actor.user_id, "category.update", "category", str(category.id),
            audit.changed_fields(before, after),
        )
    db.commit()
    db.refresh(category)
    return category


# ---- member catalogue (CAT-01..CAT-04) --------------------------------------------------------


def member_visible_products() -> Select:
    """Every product a member may see, as ``(Product, category name)`` rows.

    The one builder behind the list, the search and the detail (and, later, the media route), so a
    hidden product, a product in a hidden sub-category and a product under a hidden parent are
    all excluded the same way (CAT-04). The rows themselves stay in the database for old orders.
    """
    parent = aliased(Category)
    return (
        select(Product, Category.name)
        .join(Category, Category.id == Product.category_id)
        .outerjoin(parent, parent.id == Category.parent_id)
        .where(
            Product.is_active.is_(True),
            Category.is_active.is_(True),
            or_(parent.id.is_(None), parent.is_active.is_(True)),
        )
    )


def member_category_tree(db: Session) -> list[tuple[Category, list[Category]]]:
    """Active top-level categories with their active sub-categories, in display order."""
    active = list(
        db.scalars(
            select(Category)
            .where(Category.is_active.is_(True))
            .order_by(Category.sort_order, Category.name, Category.id)
        )
    )
    children: dict[UUID, list[Category]] = {}
    for category in active:
        if category.parent_id is not None:
            children.setdefault(category.parent_id, []).append(category)
    # A sub-category whose parent is hidden is not in ``active`` parents, so it drops out here.
    return [(top, children.get(top.id, [])) for top in active if top.parent_id is None]


def list_member_products(
    db: Session,
    category_id: UUID | None,
    q: str | None,
    params: PageParams,
    to_item: Callable[[Product, str, str | None, StockStatus], Any],
) -> Page:
    """One page of visible products. ``to_item`` gets (product, category name, thumb, status)."""
    stmt = member_visible_products()
    if category_id is not None:
        stmt = stmt.where(
            or_(Product.category_id == category_id, Category.parent_id == category_id)
        )
    stmt, order = apply_product_search(stmt, q)
    threshold = low_stock_threshold(db)
    rows, total = _fetch_page(db, stmt.order_by(*order), params)
    thumbs = first_images(db, [row[0].id for row in rows])
    items = []
    for product, category_name in rows:
        image_id = thumbs.get(product.id)
        status = stock_status(product.stock_qty, product.moq, threshold)
        items.append(
            to_item(product, category_name, image_urls(image_id)[0] if image_id else None, status)
        )
    return Page(items=items, page=params.page, page_size=params.page_size, total=total)


def get_member_product(db: Session, product_id: UUID) -> ProductView:
    row = db.execute(member_visible_products().where(Product.id == product_id)).first()
    if row is None:
        raise ApiError(404, "Not found", "not_found")
    product, category_name = row
    images = list(
        db.scalars(
            select(ProductImage)
            .where(ProductImage.product_id == product.id)
            .order_by(ProductImage.sort_order, ProductImage.created_at, ProductImage.id)
        )
    )
    return ProductView(product, category_name, None, images, low_stock_threshold(db))
