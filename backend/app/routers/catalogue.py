"""Member catalogue API (CAT-01..CAT-04): browse, search and view products.

Read-only and shared by every signed-in member. The response models below have no ``stock_qty``
field on purpose: members see only a stock status (D-07). Money is a JSON string such as "95.00".
"""

from __future__ import annotations

from decimal import Decimal
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.core.auth import get_current_user
from app.core.db import get_db
from app.core.pagination import Page, PageParams, member_page_params
from app.models import Category, Product
from app.services import catalogue
from app.services.profiles import Principal

router = APIRouter(tags=["catalogue"])

StockStatusLabel = Literal["in_stock", "low_stock", "out_of_stock"]


class CategoryChild(BaseModel):
    id: UUID
    name: str
    slug: str
    icon: str | None
    sort_order: int


class CategoryNode(CategoryChild):
    children: list[CategoryChild]


class ProductCard(BaseModel):
    id: UUID
    sku: str
    name: str
    unit: str | None
    pack_size: str | None
    icon: str | None
    thumb_url: str | None
    price: Decimal
    mrp: Decimal | None
    gst_rate: Decimal
    moq: int
    qty_step: int
    stock_status: StockStatusLabel


class ProductImageUrls(BaseModel):
    thumb_url: str
    full_url: str


class ProductDetail(ProductCard):
    description: str | None
    hsn_code: str | None
    category_id: UUID
    category_name: str
    images: list[ProductImageUrls]


def _child(category: Category) -> CategoryChild:
    return CategoryChild(
        id=category.id,
        name=category.name,
        slug=category.slug,
        icon=category.icon,
        sort_order=category.sort_order,
    )


def _card_fields(
    product: Product, thumb_url: str | None, status: catalogue.StockStatus
) -> dict[str, object]:
    return {
        "id": product.id,
        "sku": product.sku,
        "name": product.name,
        "unit": product.unit,
        "pack_size": product.pack_size,
        "icon": product.icon,
        "thumb_url": thumb_url,
        "price": product.price,
        "mrp": product.mrp,
        "gst_rate": product.gst_rate,
        "moq": product.moq,
        "qty_step": product.qty_step,
        "stock_status": status,
    }


def _card(
    product: Product, _category_name: str, thumb_url: str | None, status: catalogue.StockStatus
) -> ProductCard:
    return ProductCard(**_card_fields(product, thumb_url, status))


@router.get("/categories", response_model=list[CategoryNode])
def list_categories(
    principal: Principal = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> list[CategoryNode]:
    return [
        CategoryNode(**_child(top).model_dump(), children=[_child(child) for child in children])
        for top, children in catalogue.member_category_tree(db)
    ]


@router.get("/products", response_model=Page[ProductCard])
def list_products(
    category_id: UUID | None = None,
    q: str | None = Query(None, max_length=64),
    params: PageParams = Depends(member_page_params),
    principal: Principal = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> Page[ProductCard]:
    return catalogue.list_member_products(db, category_id, q, params, _card)


@router.get("/products/{product_id}", response_model=ProductDetail)
def read_product(
    product_id: UUID,
    principal: Principal = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> ProductDetail:
    view = catalogue.get_member_product(db, product_id)
    product = view.product
    images = [
        ProductImageUrls(thumb_url=urls[0], full_url=urls[1])
        for urls in (catalogue.image_urls(image.id) for image in view.images)
    ]
    return ProductDetail(
        **_card_fields(product, images[0].thumb_url if images else None, view.status),
        description=product.description,
        hsn_code=product.hsn_code,
        category_id=product.category_id,
        category_name=view.category_name,
        images=images,
    )
