"""Admin catalogue and stock: products, stock adjustments and the stock ledger."""

from __future__ import annotations

from datetime import datetime
from decimal import Decimal
from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Query
from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    StringConstraints,
    field_validator,
    model_validator,
)
from sqlalchemy.orm import Session

from app.core.auth import require_admin
from app.core.db import get_db
from app.core.pagination import Page, PageParams, page_params, small_page_params
from app.models import Category, StockMovement
from app.services import catalogue, stock
from app.services.profiles import Principal

router = APIRouter(prefix="/admin", tags=["admin"])

StockStatusLabel = Literal["in_stock", "low_stock", "out_of_stock"]
Reason = Literal["new_delivery", "damaged", "returned", "count_correction", "other"]

MAX_QTY = 1_000_000

Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]
Unit = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=40)]
Money = Annotated[Decimal, Field(ge=0, max_digits=12, decimal_places=2)]
GstRate = Annotated[Decimal, Field(ge=0, le=40, max_digits=5, decimal_places=2)]
Count = Annotated[int, Field(ge=1, le=MAX_QTY)]


def _blank_to_none(value: object) -> object:
    if isinstance(value, str):
        value = value.strip()
        return value or None
    return value


# ---- models ---------------------------------------------------------------------------------


class ProductImageOut(BaseModel):
    id: UUID
    thumb_url: str
    full_url: str
    sort_order: int


class ProductAdminOut(BaseModel):
    id: UUID
    sku: str
    name: str
    category_id: UUID
    category_name: str
    parent_category_name: str | None
    unit: str | None
    pack_size: str | None
    icon: str | None
    price: Decimal
    mrp: Decimal | None
    gst_rate: Decimal
    moq: int
    qty_step: int
    stock_qty: int
    stock_status: StockStatusLabel
    is_active: bool
    thumb_url: str | None
    updated_at: datetime


class ProductDetailAdminOut(ProductAdminOut):
    description: str | None
    hsn_code: str | None
    images: list[ProductImageOut]


class _ProductFields(BaseModel):
    """Rules shared by create and edit (optional fields stay optional in the edit model)."""

    model_config = ConfigDict(extra="forbid")

    sku: str | None = None
    name: Name | None = None
    category_id: UUID | None = None
    description: Annotated[str, StringConstraints(max_length=2000)] | None = None
    unit: Unit | None = None
    pack_size: Annotated[str, StringConstraints(max_length=80)] | None = None
    hsn_code: Annotated[str, StringConstraints(pattern=r"^\d{4}(\d{2}){0,2}$")] | None = None
    icon: Annotated[str, StringConstraints(max_length=16)] | None = None
    moq: Annotated[int, Field(ge=1, le=MAX_QTY)] | None = None
    qty_step: Annotated[int, Field(ge=1, le=MAX_QTY)] | None = None
    price: Money | None = None
    mrp: Money | None = None
    gst_rate: GstRate | None = None
    is_active: bool | None = None

    @field_validator("description", "pack_size", "hsn_code", "icon", mode="before")
    @classmethod
    def _blank(cls, value: object) -> object:
        return _blank_to_none(value)

    @field_validator("sku")
    @classmethod
    def _sku(cls, value: str | None) -> str | None:
        return None if value is None else catalogue.normalise_sku(value)


class ProductCreateIn(_ProductFields):
    sku: str  # type: ignore[assignment]
    name: Name  # type: ignore[assignment]
    category_id: UUID  # type: ignore[assignment]
    unit: Unit  # type: ignore[assignment]
    moq: Annotated[int, Field(ge=1, le=MAX_QTY)]  # type: ignore[assignment]
    qty_step: Annotated[int, Field(ge=1, le=MAX_QTY)]  # type: ignore[assignment]
    price: Money  # type: ignore[assignment]
    gst_rate: GstRate  # type: ignore[assignment]
    is_active: bool = True  # type: ignore[assignment]
    stock_qty: Annotated[int, Field(ge=0, le=MAX_QTY)] = 0


class ProductUpdateIn(_ProductFields):
    """Edit a product. ``stock_qty`` is deliberately not a field: sending it is a 422."""

    expected_updated_at: datetime | None = None

    @model_validator(mode="after")
    def _no_clearing(self) -> ProductUpdateIn:
        cleared = [
            name for name in catalogue.PRODUCT_REQUIRED
            if name in self.model_fields_set and getattr(self, name) is None
        ]
        if cleared:
            raise ValueError("Cannot be cleared: " + ", ".join(cleared))
        return self


CategoryName = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=80)]
Icon = Annotated[str, StringConstraints(strip_whitespace=True, max_length=16)]


class CategoryOut(BaseModel):
    id: UUID
    parent_id: UUID | None
    name: str
    slug: str
    icon: str | None
    sort_order: int
    is_active: bool
    has_children: bool
    updated_at: datetime


class CategoryCreateIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: CategoryName
    parent_id: UUID | None = None
    icon: Icon | None = None
    sort_order: Annotated[int, Field(ge=0, le=100_000)] | None = None
    is_active: bool | None = None

    @field_validator("icon", mode="before")
    @classmethod
    def _blank(cls, value: object) -> object:
        return _blank_to_none(value)


class CategoryUpdateIn(CategoryCreateIn):
    name: CategoryName | None = None  # type: ignore[assignment]
    expected_updated_at: datetime | None = None

    @model_validator(mode="after")
    def _no_clearing(self) -> CategoryUpdateIn:
        cleared = [
            name for name in ("name", "sort_order", "is_active")
            if name in self.model_fields_set and getattr(self, name) is None
        ]
        if cleared:
            raise ValueError("Cannot be cleared: " + ", ".join(cleared))
        return self


class StockAdjustmentIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    mode: Literal["add", "remove", "set"]
    quantity: Annotated[int, Field(ge=0, le=MAX_QTY)]
    reason: Reason
    note: Annotated[str, StringConstraints(strip_whitespace=True, max_length=500)] | None = None


class MovementOut(BaseModel):
    id: UUID
    created_at: datetime
    change: int
    stock_after: int
    reason: str
    note: str | None
    actor_username: str | None


class StockAdjustmentOut(BaseModel):
    stock_qty: int
    stock_status: StockStatusLabel
    movement: MovementOut
    # The product's version before and after this change. An open edit page moves its own
    # version on only when ``previous_updated_at`` is the version it loaded (T-02-43).
    previous_updated_at: datetime
    updated_at: datetime


# ---- builders -------------------------------------------------------------------------------


def _admin_fields(
    view: catalogue.ProductView, thumb_url: str | None
) -> dict[str, object]:
    product = view.product
    return {
        "id": product.id,
        "sku": product.sku,
        "name": product.name,
        "category_id": product.category_id,
        "category_name": view.category_name,
        "parent_category_name": view.parent_category_name,
        "unit": product.unit,
        "pack_size": product.pack_size,
        "icon": product.icon,
        "price": product.price,
        "mrp": product.mrp,
        "gst_rate": product.gst_rate,
        "moq": product.moq,
        "qty_step": product.qty_step,
        "stock_qty": product.stock_qty,
        "stock_status": view.status,
        "is_active": product.is_active,
        "thumb_url": thumb_url,
        "updated_at": product.updated_at,
    }


def _detail_out(view: catalogue.ProductView) -> ProductDetailAdminOut:
    images = [
        ProductImageOut(
            id=image.id,
            thumb_url=catalogue.image_urls(image.id)[0],
            full_url=catalogue.image_urls(image.id)[1],
            sort_order=image.sort_order,
        )
        for image in view.images
    ]
    thumb = images[0].thumb_url if images else None
    return ProductDetailAdminOut(
        **_admin_fields(view, thumb),
        description=view.product.description,
        hsn_code=view.product.hsn_code,
        images=images,
    )


def _category_out(category: Category, has_children: bool) -> CategoryOut:
    return CategoryOut(
        id=category.id,
        parent_id=category.parent_id,
        name=category.name,
        slug=category.slug,
        icon=category.icon,
        sort_order=category.sort_order,
        is_active=category.is_active,
        has_children=has_children,
        updated_at=category.updated_at,
    )


def _list_item(view: catalogue.ProductView, thumb_url: str | None) -> ProductAdminOut:
    return ProductAdminOut(**_admin_fields(view, thumb_url))


def _movement_out(movement: StockMovement, actor_username: str | None) -> MovementOut:
    return MovementOut(
        id=movement.id,
        created_at=movement.created_at,
        change=movement.change,
        stock_after=movement.stock_after,
        reason=movement.reason,
        note=movement.note,
        actor_username=actor_username,
    )


# ---- routes ---------------------------------------------------------------------------------


@router.get("/categories", response_model=list[CategoryOut])
def list_categories(
    _principal: Principal = Depends(require_admin),
    db: Session = Depends(get_db),
) -> list[CategoryOut]:
    rows = catalogue.list_categories_admin(db)
    return [_category_out(row, has_children) for row, has_children in rows]


@router.post("/categories", status_code=201, response_model=CategoryOut)
def create_category(
    body: CategoryCreateIn,
    principal: Principal = Depends(require_admin),
    db: Session = Depends(get_db),
) -> CategoryOut:
    category = catalogue.create_category(db, principal, body)
    return _category_out(category, False)


@router.patch("/categories/{category_id}", response_model=CategoryOut)
def update_category(
    category_id: UUID,
    body: CategoryUpdateIn,
    principal: Principal = Depends(require_admin),
    db: Session = Depends(get_db),
) -> CategoryOut:
    category = catalogue.update_category(db, principal, category_id, body, body.model_fields_set)
    return _category_out(category, catalogue.category_has_children(db, category.id))


@router.get("/products", response_model=Page[ProductAdminOut])
def list_products(
    q: str | None = Query(None, max_length=200),
    category_id: UUID | None = None,
    is_active: bool | None = None,
    stock: Literal["low", "out"] | None = None,
    sort: str | None = Query(None, max_length=40),
    params: PageParams = Depends(page_params),
    _principal: Principal = Depends(require_admin),
    db: Session = Depends(get_db),
) -> Page[ProductAdminOut]:
    return catalogue.list_products_admin(
        db, q, category_id, is_active, stock, sort, params, _list_item
    )


@router.post("/products", status_code=201, response_model=ProductDetailAdminOut)
def create_product(
    body: ProductCreateIn,
    principal: Principal = Depends(require_admin),
    db: Session = Depends(get_db),
) -> ProductDetailAdminOut:
    product = catalogue.create_product(db, principal, body)
    return _detail_out(catalogue.product_view(db, product))


@router.get("/products/{product_id}", response_model=ProductDetailAdminOut)
def read_product(
    product_id: UUID,
    _principal: Principal = Depends(require_admin),
    db: Session = Depends(get_db),
) -> ProductDetailAdminOut:
    return _detail_out(catalogue.get_product_admin(db, product_id))


@router.patch("/products/{product_id}", response_model=ProductDetailAdminOut)
def update_product(
    product_id: UUID,
    body: ProductUpdateIn,
    principal: Principal = Depends(require_admin),
    db: Session = Depends(get_db),
) -> ProductDetailAdminOut:
    product = catalogue.update_product(db, principal, product_id, body, body.model_fields_set)
    return _detail_out(catalogue.product_view(db, product))


@router.post("/products/{product_id}/stock-adjustments", response_model=StockAdjustmentOut)
def adjust_product_stock(
    product_id: UUID,
    body: StockAdjustmentIn,
    principal: Principal = Depends(require_admin),
    db: Session = Depends(get_db),
) -> StockAdjustmentOut:
    product, movement, previous_updated_at = stock.adjust_stock(
        db,
        principal.user_id,
        product_id,
        mode=body.mode,
        quantity=body.quantity,
        reason=body.reason,
        note=body.note,
    )
    status = catalogue.stock_status(
        product.stock_qty, product.moq, catalogue.low_stock_threshold(db)
    )
    return StockAdjustmentOut(
        stock_qty=product.stock_qty,
        stock_status=status,
        movement=_movement_out(movement, principal.username),
        previous_updated_at=previous_updated_at,
        updated_at=product.updated_at,
    )


@router.get("/products/{product_id}/stock-movements", response_model=Page[MovementOut])
def list_stock_movements(
    product_id: UUID,
    params: PageParams = Depends(small_page_params),
    _principal: Principal = Depends(require_admin),
    db: Session = Depends(get_db),
) -> Page[MovementOut]:
    return stock.list_movements(db, product_id, params, _movement_out)
