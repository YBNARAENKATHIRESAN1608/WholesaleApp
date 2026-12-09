"""Admin catalogue and stock: products, stock adjustments and the stock ledger."""

from __future__ import annotations

from datetime import datetime
from decimal import Decimal
from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Depends
from pydantic import BaseModel, ConfigDict, Field, StringConstraints, field_validator
from sqlalchemy.orm import Session

from app.core.auth import require_admin
from app.core.db import get_db
from app.core.pagination import Page, PageParams, small_page_params
from app.models import StockMovement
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


@router.post("/products/{product_id}/stock-adjustments", response_model=StockAdjustmentOut)
def adjust_product_stock(
    product_id: UUID,
    body: StockAdjustmentIn,
    principal: Principal = Depends(require_admin),
    db: Session = Depends(get_db),
) -> StockAdjustmentOut:
    product, movement = stock.adjust_stock(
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
    )


@router.get("/products/{product_id}/stock-movements", response_model=Page[MovementOut])
def list_stock_movements(
    product_id: UUID,
    params: PageParams = Depends(small_page_params),
    _principal: Principal = Depends(require_admin),
    db: Session = Depends(get_db),
) -> Page[MovementOut]:
    return stock.list_movements(db, product_id, params, _movement_out)
