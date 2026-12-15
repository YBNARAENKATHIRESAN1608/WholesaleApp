"""Authenticated photo delivery: GET /media/{image_id}/{thumb|full} (D-19).

The URL carries only an image id, never a path. Any signed-in user may call it; a member also
needs the photo's product to be visible to members, so a hidden product's photos answer 404.
Banner pictures come from GET /media/banners/{banner_id}/{thumb|full}: a member sees only a banner
that is switched on and in date; an admin sees any banner's picture (D-15, D-17).
"""

from __future__ import annotations

from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Request
from fastapi.responses import FileResponse
from sqlalchemy.orm import Session

from app.core.auth import get_current_user
from app.core.db import get_db
from app.core.errors import ApiError
from app.models import Product, ProductImage, Promotion
from app.services import images, promotions
from app.services.catalogue import member_visible_products
from app.services.profiles import Principal

router = APIRouter(tags=["media"])

MEDIA_HEADERS = {
    # IN-03: never kept on disk, so nothing is left in a shared browser after sign-out. The admin
    # panel holds the photo in memory for the session; the app clears its own cache on sign-out.
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
}


def _not_found() -> ApiError:
    return ApiError(404, "Not found", "not_found")


@router.get("/media/{image_id}/{size}")
def get_media(
    image_id: UUID,
    size: Literal["thumb", "full"],
    request: Request,
    principal: Principal = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> FileResponse:
    row = db.get(ProductImage, image_id)
    if row is None:
        raise _not_found()
    if principal.role != "admin":
        visible = db.execute(
            member_visible_products().where(Product.id == row.product_id).limit(1)
        ).first()
        if visible is None:
            raise _not_found()
    path = images.resolve_media_path(
        request.app.state.settings.MEDIA_ROOT,
        row.thumb_path if size == "thumb" else row.full_path,
    )
    if path is None:
        raise _not_found()
    return FileResponse(path, media_type="image/webp", headers=MEDIA_HEADERS)


@router.get("/media/banners/{banner_id}/{size}")
def get_banner_media(
    banner_id: UUID,
    size: Literal["thumb", "full"],
    request: Request,
    principal: Principal = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> FileResponse:
    row = db.get(Promotion, banner_id)
    if row is None or not row.image_path:
        raise _not_found()
    if principal.role != "admin" and not promotions.banner_is_live(row, promotions.now()):
        raise _not_found()
    stored = row.image_path if size == "full" else promotions.thumb_path_of(row.image_path)
    path = images.resolve_media_path(request.app.state.settings.MEDIA_ROOT, stored)
    if path is None:
        raise _not_found()
    return FileResponse(path, media_type="image/webp", headers=MEDIA_HEADERS)
