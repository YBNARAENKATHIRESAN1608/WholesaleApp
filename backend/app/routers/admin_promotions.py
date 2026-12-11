"""Admin promotions: banners, featured products and the product of the day (PRM-01, PRM-02).

Mounted in ``app.main`` under ``admin_only``; every handler also depends on ``require_admin``.
Dates are India dates (``starts_on`` / ``ends_on``, whole days, D-17). A discount label is display
text only: nothing here or in the cart and order code reads it as an amount (D-16).
"""

from __future__ import annotations

from datetime import date, datetime
from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Query, Request, Response
from fastapi.concurrency import run_in_threadpool
from pydantic import BaseModel, ConfigDict, Field, StringConstraints, field_validator
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.auth import require_admin
from app.core.body import read_capped_body
from app.core.db import get_db
from app.core.errors import ApiError
from app.core.pagination import Page, PageParams, page_params, paginate, parse_sort
from app.models import FeaturedProduct, Promotion
from app.services import images, promotions
from app.services.profiles import Principal

router = APIRouter(prefix="/admin/promotions", tags=["admin"])

ALLOWED_CONTENT_TYPES = frozenset({"image/jpeg", "image/png", "image/webp"})
BODY_LIMIT_MARGIN = 1024 * 1024
MAX_IMAGE_BYTES = 8 * 1024 * 1024

LinkType = Literal["none", "product", "category"]
Title = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=60)]
Subtitle = Annotated[str, StringConstraints(strip_whitespace=True, max_length=100)]
DiscountLabel = Annotated[str, StringConstraints(strip_whitespace=True, max_length=20)]
FeaturedKind = Literal["product_of_day", "featured"]

BANNER_SORTS = {"sort_order": Promotion.sort_order, "starts_at": Promotion.starts_at}
FEATURED_SORTS = {"sort_order": FeaturedProduct.sort_order, "starts_at": FeaturedProduct.starts_at}


# ---- banners ----------------------------------------------------------------------------------


class BannerIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    title: Title
    subtitle: Subtitle | None = None
    link_type: LinkType = "none"
    link_id: UUID | None = None
    starts_on: date | None = None
    ends_on: date | None = None
    sort_order: int = Field(0, ge=0, le=999)
    is_active: bool = True


class BannerPatch(BaseModel):
    """Every field optional; a field that is sent is changed, one that is not stays as it is."""

    model_config = ConfigDict(extra="forbid")

    title: Title | None = None
    subtitle: Subtitle | None = None
    link_type: LinkType | None = None
    link_id: UUID | None = None
    starts_on: date | None = None
    ends_on: date | None = None
    sort_order: int | None = Field(None, ge=0, le=999)
    is_active: bool | None = None
    expected_updated_at: datetime | None = None


class BannerAdminOut(BaseModel):
    id: UUID
    title: str
    subtitle: str | None
    image_url: str | None
    thumb_url: str | None
    link_type: str
    link_id: UUID | None
    link_label: str | None
    starts_on: date | None
    ends_on: date | None
    sort_order: int
    is_active: bool
    status: promotions.BannerStatus
    updated_at: datetime


def _banner_out(row: Promotion, label: str | None, at: datetime) -> BannerAdminOut:
    image_url, thumb_url = promotions.banner_image_urls(row)
    link_type, link_id = promotions.link_target(row)
    return BannerAdminOut(
        id=row.id,
        title=row.title,
        subtitle=row.subtitle,
        image_url=image_url,
        thumb_url=thumb_url,
        link_type=link_type,
        link_id=link_id,
        link_label=label,
        starts_on=promotions.starts_on(row.starts_at),
        ends_on=promotions.ends_on(row.ends_at),
        sort_order=row.sort_order,
        is_active=row.is_active,
        status=promotions.banner_status(row, at),
        updated_at=row.updated_at,
    )


def _one_banner(db: Session, row: Promotion) -> BannerAdminOut:
    label = promotions.banner_link_labels(db, [row]).get(row.id)
    return _banner_out(row, label, promotions.now())


@router.get("/banners", response_model=Page[BannerAdminOut])
def list_banners(
    sort: str | None = Query(None, max_length=32),
    params: PageParams = Depends(page_params),
    _principal: Principal = Depends(require_admin),
    db: Session = Depends(get_db),
) -> Page[BannerAdminOut]:
    order = parse_sort(sort, BANNER_SORTS, "sort_order", tiebreaker=Promotion.created_at)
    page = paginate(
        db, select(Promotion).order_by(*order, Promotion.id), params, lambda row: row
    )
    rows = page.items
    labels = promotions.banner_link_labels(db, rows)
    at = promotions.now()
    return Page[BannerAdminOut](
        items=[_banner_out(row, labels.get(row.id), at) for row in rows],
        page=page.page,
        page_size=page.page_size,
        total=page.total,
    )


@router.post("/banners", response_model=BannerAdminOut, status_code=201)
def create_banner(
    body: BannerIn,
    principal: Principal = Depends(require_admin),
    db: Session = Depends(get_db),
) -> BannerAdminOut:
    return _one_banner(db, promotions.create_banner(db, principal, body))


@router.get("/banners/{banner_id}", response_model=BannerAdminOut)
def read_banner(
    banner_id: UUID,
    _principal: Principal = Depends(require_admin),
    db: Session = Depends(get_db),
) -> BannerAdminOut:
    return _one_banner(db, promotions.get_banner(db, banner_id))


@router.patch("/banners/{banner_id}", response_model=BannerAdminOut)
def update_banner(
    banner_id: UUID,
    body: BannerPatch,
    principal: Principal = Depends(require_admin),
    db: Session = Depends(get_db),
) -> BannerAdminOut:
    row = promotions.update_banner(db, principal, banner_id, body, set(body.model_fields_set))
    return _one_banner(db, row)


@router.put(
    "/banners/{banner_id}/image",
    response_model=BannerAdminOut,
    max_body_size=MAX_IMAGE_BYTES + BODY_LIMIT_MARGIN,
)
async def put_banner_image(
    banner_id: UUID,
    request: Request,
    principal: Principal = Depends(require_admin),
    db: Session = Depends(get_db),
) -> BannerAdminOut:
    content_type = request.headers.get("content-type", "").split(";")[0].strip().lower()
    if content_type not in ALLOWED_CONTENT_TYPES:
        raise ApiError(415, "Upload a JPEG, PNG or WebP picture", "unsupported_media_type")
    settings = request.app.state.settings
    data = await read_capped_body(request, settings.MEDIA_MAX_IMAGE_BYTES, code="image_too_large")

    def unreadable() -> ApiError:
        return ApiError(
            422, "That file is not a readable JPEG, PNG or WebP picture", "image_unreadable"
        )

    if not data:
        raise unreadable()
    try:
        full, thumb = await run_in_threadpool(images.process_upload, data)
    except images.UnsupportedImage:
        raise unreadable() from None
    row = await run_in_threadpool(
        promotions.set_banner_image, db, settings.MEDIA_ROOT, principal, banner_id, full, thumb
    )
    return await run_in_threadpool(_one_banner, db, row)


@router.delete("/banners/{banner_id}", status_code=204)
def delete_banner(
    banner_id: UUID,
    request: Request,
    principal: Principal = Depends(require_admin),
    db: Session = Depends(get_db),
) -> Response:
    promotions.delete_banner(db, request.app.state.settings.MEDIA_ROOT, principal, banner_id)
    return Response(status_code=204)


# ---- product of the day and featured products -------------------------------------------------


def _blank_label_is_none(value: str | None) -> str | None:
    return value or None


class FeaturedIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    product_id: UUID
    kind: FeaturedKind
    discount_label: DiscountLabel | None = None
    starts_on: date | None = None
    ends_on: date | None = None
    sort_order: int = Field(0, ge=0, le=999)
    is_active: bool = True

    _label = field_validator("discount_label")(_blank_label_is_none)


class FeaturedPatch(BaseModel):
    model_config = ConfigDict(extra="forbid")

    product_id: UUID | None = None
    kind: FeaturedKind | None = None
    discount_label: DiscountLabel | None = None
    starts_on: date | None = None
    ends_on: date | None = None
    sort_order: int | None = Field(None, ge=0, le=999)
    is_active: bool | None = None
    expected_updated_at: datetime | None = None

    _label = field_validator("discount_label")(_blank_label_is_none)


class FeaturedAdminOut(BaseModel):
    id: UUID
    product_id: UUID
    product_name: str
    product_sku: str
    thumb_url: str | None
    product_active: bool
    kind: FeaturedKind
    discount_label: str | None
    starts_on: date | None
    ends_on: date | None
    sort_order: int
    is_active: bool
    status: promotions.FeaturedStatus
    updated_at: datetime


def _featured_outs(db: Session, rows: list[FeaturedProduct]) -> list[FeaturedAdminOut]:
    contexts = promotions.featured_contexts(db, rows)
    at = promotions.now()
    outs = []
    for row in rows:
        context = contexts[row.id]  # the product row is never deleted without its featured row
        outs.append(
            FeaturedAdminOut(
                id=row.id,
                product_id=row.product_id,
                product_name=promotions.display_name(context.product),
                product_sku=context.product.sku,
                thumb_url=context.thumb_url,
                product_active=context.visible,
                kind=row.kind,
                discount_label=row.discount_label,
                starts_on=promotions.starts_on(row.starts_at),
                ends_on=promotions.ends_on(row.ends_at),
                sort_order=row.sort_order,
                is_active=row.is_active,
                status=promotions.featured_status(row, context.visible, at),
                updated_at=row.updated_at,
            )
        )
    return outs


@router.get("/featured", response_model=Page[FeaturedAdminOut])
def list_featured(
    sort: str | None = Query(None, max_length=32),
    params: PageParams = Depends(page_params),
    _principal: Principal = Depends(require_admin),
    db: Session = Depends(get_db),
) -> Page[FeaturedAdminOut]:
    order = parse_sort(sort, FEATURED_SORTS, "sort_order", tiebreaker=FeaturedProduct.created_at)
    page = paginate(
        db, select(FeaturedProduct).order_by(*order, FeaturedProduct.id), params, lambda row: row
    )
    return Page[FeaturedAdminOut](
        items=_featured_outs(db, page.items),
        page=page.page,
        page_size=page.page_size,
        total=page.total,
    )


@router.post("/featured", response_model=FeaturedAdminOut, status_code=201)
def create_featured(
    body: FeaturedIn,
    principal: Principal = Depends(require_admin),
    db: Session = Depends(get_db),
) -> FeaturedAdminOut:
    return _featured_outs(db, [promotions.create_featured(db, principal, body)])[0]


@router.get("/featured/{featured_id}", response_model=FeaturedAdminOut)
def read_featured(
    featured_id: UUID,
    _principal: Principal = Depends(require_admin),
    db: Session = Depends(get_db),
) -> FeaturedAdminOut:
    return _featured_outs(db, [promotions.get_featured(db, featured_id)])[0]


@router.patch("/featured/{featured_id}", response_model=FeaturedAdminOut)
def update_featured(
    featured_id: UUID,
    body: FeaturedPatch,
    principal: Principal = Depends(require_admin),
    db: Session = Depends(get_db),
) -> FeaturedAdminOut:
    row = promotions.update_featured(db, principal, featured_id, body, set(body.model_fields_set))
    return _featured_outs(db, [row])[0]


@router.delete("/featured/{featured_id}", status_code=204)
def delete_featured(
    featured_id: UUID,
    principal: Principal = Depends(require_admin),
    db: Session = Depends(get_db),
) -> Response:
    promotions.delete_featured(db, principal, featured_id)
    return Response(status_code=204)
