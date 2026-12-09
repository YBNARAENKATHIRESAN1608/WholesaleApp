"""Catalogue services: stock status, products and (later in this module) categories and search.

Money is always ``Decimal``. Stock only changes through ``app.services.stock`` (and the opening
stock of a new product here), and each change writes a ``StockMovement`` row in the same commit.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any, Literal
from uuid import UUID

from sqlalchemy import exists, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.errors import ApiError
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
