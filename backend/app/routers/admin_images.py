"""Admin product photos: upload as a raw body, reorder and remove (CAT-06, D-05).

The upload handler declares no file, form or body parameter, so FastAPI reads nothing from the
request until the authentication dependencies have passed; the body is then read with a cap.
"""

from __future__ import annotations

from uuid import UUID

from fastapi import APIRouter, Depends, Request, Response
from fastapi.concurrency import run_in_threadpool
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy.orm import Session

from app.core.auth import require_admin
from app.core.body import read_capped_body
from app.core.db import get_db
from app.core.errors import ApiError
from app.services import catalogue, images
from app.services.profiles import Principal

router = APIRouter(prefix="/admin/products", tags=["admin"])

ALLOWED_CONTENT_TYPES = frozenset({"image/jpeg", "image/png", "image/webp"})
# The route-level limit is defence in depth, a little above the real cap so that an
# over-size photo gets the specific ``image_too_large`` answer from read_capped_body.
BODY_LIMIT_MARGIN = 1024 * 1024
MAX_IMAGE_BYTES = 8 * 1024 * 1024


class ImageOut(BaseModel):
    id: UUID
    thumb_url: str
    full_url: str
    sort_order: int


class ImageOrderIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    image_ids: list[UUID] = Field(max_length=images.MAX_IMAGES_PER_PRODUCT)


def _image_out(row) -> ImageOut:
    thumb_url, full_url = catalogue.image_urls(row.id)
    return ImageOut(id=row.id, thumb_url=thumb_url, full_url=full_url, sort_order=row.sort_order)


def _unsupported() -> ApiError:
    return ApiError(415, "Upload a JPEG, PNG or WebP photo", "unsupported_image")


@router.post(
    "/{product_id}/images", status_code=201, max_body_size=MAX_IMAGE_BYTES + BODY_LIMIT_MARGIN
)
async def upload_image(
    product_id: UUID,
    request: Request,
    principal: Principal = Depends(require_admin),
    db: Session = Depends(get_db),
) -> ImageOut:
    content_type = request.headers.get("content-type", "").split(";")[0].strip().lower()
    if content_type not in ALLOWED_CONTENT_TYPES:
        raise _unsupported()
    settings = request.app.state.settings
    data = await read_capped_body(request, settings.MEDIA_MAX_IMAGE_BYTES, code="image_too_large")
    if not data:
        raise _unsupported()
    try:
        full, thumb = await run_in_threadpool(images.process_upload, data)
    except images.UnsupportedImage:
        raise _unsupported() from None
    row = await run_in_threadpool(
        images.save_product_image,
        db, settings.MEDIA_ROOT, principal.user_id, product_id, full, thumb,
    )
    return _image_out(row)


# Declared before the DELETE below so ".../images/order" is never read as an image id.
@router.put("/{product_id}/images/order")
def reorder_images(
    product_id: UUID,
    body: ImageOrderIn,
    principal: Principal = Depends(require_admin),
    db: Session = Depends(get_db),
) -> list[ImageOut]:
    rows = images.reorder_product_images(db, principal.user_id, product_id, body.image_ids)
    return [_image_out(row) for row in rows]


@router.delete("/{product_id}/images/{image_id}", status_code=204)
def delete_image(
    request: Request,
    product_id: UUID,
    image_id: UUID,
    principal: Principal = Depends(require_admin),
    db: Session = Depends(get_db),
) -> Response:
    images.remove_product_image(
        db, request.app.state.settings.MEDIA_ROOT, principal.user_id, product_id, image_id
    )
    return Response(status_code=204)
