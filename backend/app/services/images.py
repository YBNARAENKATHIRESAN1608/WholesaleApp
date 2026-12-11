"""Product photos: the Pillow pipeline, on-disk storage and the photo rows (CAT-06, D-05, D-06).

An upload is never stored as sent. It is decoded, rotated by its EXIF orientation, and re-encoded
as two WebP files (a full size and a thumbnail) without any EXIF, GPS or colour-profile data.
File names are generated here (``<image id>-full.webp``); the database holds relative paths only
and no client-supplied name or path is ever used.
"""

from __future__ import annotations

import io
import logging
import os
import secrets
import threading
from pathlib import Path
from uuid import UUID, uuid4

from PIL import Image, ImageOps
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.errors import ApiError
from app.models import Product, ProductImage
from app.services import audit

logger = logging.getLogger(__name__)

ALLOWED_FORMATS = ("JPEG", "PNG", "WEBP")
MAX_PIXELS = 40_000_000
FULL_SIZE = 1600
THUMB_SIZE = 400
MAX_IMAGES_PER_PRODUCT = 5
# A 40-megapixel PNG fits in the 8 MiB upload cap and decodes to about 160 MB. Uploads run in the
# server's thread pool, so at most this many photos are decoded at once; the API shares one small
# VPS with Postgres. A request that waits longer than DECODE_WAIT_SECONDS gets a 503.
MAX_PARALLEL_DECODES = 2
DECODE_WAIT_SECONDS = 60
_decode_slots = threading.BoundedSemaphore(MAX_PARALLEL_DECODES)


class UnsupportedImage(Exception):
    """The upload is not a single-frame JPEG, PNG or WebP photo we can safely process."""


def _encode(image: Image.Image, quality: int) -> bytes:
    buffer = io.BytesIO()
    # No exif or icc_profile arguments: the saved file carries no metadata at all.
    image.save(buffer, "WEBP", quality=quality, method=4)
    return buffer.getvalue()


def process_upload(data: bytes) -> tuple[bytes, bytes]:
    """Return ``(full, thumb)`` WebP bytes for an uploaded photo, or raise ``UnsupportedImage``.

    At most ``MAX_PARALLEL_DECODES`` photos are decoded at the same time (WR-09).
    """
    if not _decode_slots.acquire(timeout=DECODE_WAIT_SECONDS):
        raise ApiError(
            503, "The server is busy with other photos. Try again in a moment.", "images_busy"
        )
    try:
        return _process(data)
    finally:
        _decode_slots.release()


def _process(data: bytes) -> tuple[bytes, bytes]:
    try:
        # The format list is checked while opening, so a GIF or TIFF is refused before decoding.
        with Image.open(io.BytesIO(data), formats=ALLOWED_FORMATS) as probe:
            probe.verify()
        # verify() leaves the image unusable, so it is opened a second time for the real work.
        with Image.open(io.BytesIO(data), formats=ALLOWED_FORMATS) as image:
            width, height = image.size
            if width * height > MAX_PIXELS:
                raise UnsupportedImage("too many pixels")
            if image.format == "MPO":
                # Many phone cameras save a JPEG with extra frames (a preview, a depth or gain
                # map): an MPO. The first frame is the photo itself; the others are ignored.
                image.seek(0)
            elif getattr(image, "n_frames", 1) > 1:
                raise UnsupportedImage("animated images are not accepted")  # PNG or WebP
            if image.format in ("JPEG", "MPO"):
                image.draft("RGB", (FULL_SIZE, FULL_SIZE))  # decode a JPEG at reduced size
            image.load()
            # In place: no second full-size copy of the decoded photo.
            ImageOps.exif_transpose(image, in_place=True)
            image.info.clear()
            if image.mode in ("RGB", "RGBA"):
                # Shrink first, so the full-size pixels are never copied again.
                image.thumbnail((FULL_SIZE, FULL_SIZE))
                full = image.copy()
            else:  # palette, grey or 1-bit: convert first, as resizing them directly is poor
                has_alpha = image.mode in ("LA", "P", "PA")
                full = image.convert("RGBA" if has_alpha else "RGB")
                full.thumbnail((FULL_SIZE, FULL_SIZE))
        thumb = full.copy()
        thumb.thumbnail((THUMB_SIZE, THUMB_SIZE))
        return _encode(full, 82), _encode(thumb, 78)
    except UnsupportedImage:
        raise
    except (
        Image.UnidentifiedImageError,
        Image.DecompressionBombError,
        Image.DecompressionBombWarning,
        OSError,
        ValueError,
        SyntaxError,
        EOFError,
    ):
        raise UnsupportedImage("not a readable JPEG, PNG or WebP photo") from None


def store_images(
    media_root: Path, product_id: UUID, image_id: UUID, full: bytes, thumb: bytes
) -> tuple[str, str]:
    """Write both files and return their RELATIVE POSIX paths (what the database stores)."""
    folder = Path("products") / str(product_id)
    (media_root / folder).mkdir(parents=True, exist_ok=True)
    written: list[str] = []
    try:
        for suffix, payload in (("full", full), ("thumb", thumb)):
            relative = (folder / f"{image_id}-{suffix}.webp").as_posix()
            target = media_root / relative
            temporary = target.with_name(f".{secrets.token_hex(8)}.tmp")
            temporary.write_bytes(payload)
            os.replace(temporary, target)  # same directory, so the swap is atomic
            written.append(relative)
    except BaseException:
        delete_files(media_root, written)
        raise
    return written[0], written[1]


def store_banner_image(
    media_root: Path, banner_id: UUID, image_id: UUID, full: bytes, thumb: bytes
) -> tuple[str, str]:
    """Write a banner's two files under ``promotions/<banner id>/``; return their relative paths."""
    folder = Path("promotions") / str(banner_id)
    (media_root / folder).mkdir(parents=True, exist_ok=True)
    written: list[str] = []
    try:
        for suffix, payload in (("full", full), ("thumb", thumb)):
            relative = (folder / f"{image_id}-{suffix}.webp").as_posix()
            target = media_root / relative
            temporary = target.with_name(f".{secrets.token_hex(8)}.tmp")
            temporary.write_bytes(payload)
            os.replace(temporary, target)  # same directory, so the swap is atomic
            written.append(relative)
    except BaseException:
        delete_files(media_root, written)
        raise
    return written[0], written[1]


def delete_files(media_root: Path, relative_paths: list[str]) -> None:
    """Best-effort removal; a missing or locked file never fails the request."""
    root = media_root.resolve()
    for relative in relative_paths:
        try:
            target = (root / relative).resolve()
            if target.is_relative_to(root):
                target.unlink(missing_ok=True)
        except OSError:
            logger.warning("Could not delete a media file")


def resolve_media_path(media_root: Path, relative: str) -> Path | None:
    """The file for a stored relative path, or None when it escapes the media root or is absent."""
    root = media_root.resolve()
    try:
        target = (root / relative).resolve()
    except (OSError, ValueError):
        return None
    if not target.is_relative_to(root) or not target.is_file():
        return None
    return target


def _lock_product(db: Session, product_id: UUID) -> Product:
    product = db.execute(
        select(Product).where(Product.id == product_id).with_for_update()
    ).scalar_one_or_none()
    if product is None:
        raise ApiError(404, "Product not found", "not_found")
    return product


def save_product_image(
    db: Session, media_root: Path, actor_id: UUID, product_id: UUID, full: bytes, thumb: bytes
) -> ProductImage:
    """Add a photo at the end of the product's photos (the first one is the main photo)."""
    _lock_product(db, product_id)  # serialises uploads, so the limit cannot be raced past
    count = db.scalar(
        select(func.count()).select_from(ProductImage).where(ProductImage.product_id == product_id)
    ) or 0
    if count >= MAX_IMAGES_PER_PRODUCT:
        raise ApiError(
            409, f"A product can have up to {MAX_IMAGES_PER_PRODUCT} photos", "too_many_images"
        )
    image_id = uuid4()
    full_path, thumb_path = store_images(media_root, product_id, image_id, full, thumb)
    try:
        row = ProductImage(
            id=image_id,
            product_id=product_id,
            full_path=full_path,
            thumb_path=thumb_path,
            sort_order=count,
        )
        db.add(row)
        audit.record(
            db, actor_id, "product.image_add", "product", str(product_id),
            {"image_id": str(image_id)},
        )
        db.commit()
    except BaseException:
        db.rollback()
        delete_files(media_root, [full_path, thumb_path])
        raise
    return row


def _product_images(db: Session, product_id: UUID) -> list[ProductImage]:
    return list(
        db.scalars(
            select(ProductImage)
            .where(ProductImage.product_id == product_id)
            .order_by(ProductImage.sort_order, ProductImage.created_at, ProductImage.id)
        )
    )


def remove_product_image(
    db: Session, media_root: Path, actor_id: UUID, product_id: UUID, image_id: UUID
) -> None:
    """Remove one photo and close the gap in the order (the first photo is the main photo)."""
    _lock_product(db, product_id)
    images = _product_images(db, product_id)
    target = next((row for row in images if row.id == image_id), None)
    if target is None:
        raise ApiError(404, "Photo not found", "not_found")
    removed_paths = [target.full_path, target.thumb_path]
    db.delete(target)
    for index, row in enumerate(row for row in images if row.id != image_id):
        row.sort_order = index
    audit.record(
        db, actor_id, "product.image_remove", "product", str(product_id),
        {"image_id": str(image_id)},
    )
    db.commit()
    # The row goes first, so a failed delete leaves a stray file but never a broken link.
    delete_files(media_root, removed_paths)


def reorder_product_images(
    db: Session, actor_id: UUID, product_id: UUID, image_ids: list[UUID]
) -> list[ProductImage]:
    """Set the photo order. ``image_ids`` must list every photo of the product exactly once."""
    _lock_product(db, product_id)
    images = _product_images(db, product_id)
    current = {row.id for row in images}
    if len(image_ids) != len(images) or set(image_ids) != current:
        raise ApiError(
            422, "Send every photo of this product exactly once", "not_a_permutation"
        )
    by_id = {row.id: row for row in images}
    ordered = [by_id[image_id] for image_id in image_ids]
    for index, row in enumerate(ordered):
        row.sort_order = index
    audit.record(
        db, actor_id, "product.image_reorder", "product", str(product_id),
        {"image_ids": [str(image_id) for image_id in image_ids]},
    )
    db.commit()
    return ordered
