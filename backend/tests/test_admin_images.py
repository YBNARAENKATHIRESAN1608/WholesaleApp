"""Admin product photos: upload, resize, store, serve and audit (CAT-06, D-05, D-19)."""

from __future__ import annotations

import io
from decimal import Decimal
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from PIL import Image
from sqlalchemy import select

from app.core.db import get_db
from app.models import Category, Product, ProductImage
from app.models.engagement import AuditLog

pytestmark = pytest.mark.db


def make_image(size=(3000, 2000), fmt="JPEG", mode="RGB", **save_args) -> bytes:
    image = Image.new(mode, size, "teal" if mode in ("RGB", "RGBA") else 0)
    buffer = io.BytesIO()
    image.save(buffer, fmt, **save_args)
    return buffer.getvalue()


@pytest.fixture
def media_root(tmp_path) -> Path:
    root = tmp_path / "media"
    root.mkdir()
    return root


@pytest.fixture
def app(make_app, db_session, media_root):
    application = make_app(DATABASE_URL=None, MEDIA_ROOT=media_root)
    application.dependency_overrides[get_db] = lambda: db_session
    return application


@pytest.fixture
def client(app):
    return TestClient(app)


@pytest.fixture
def admin(make_profile):
    return make_profile(role="admin", username="owner")


@pytest.fixture
def member(make_profile):
    return make_profile(role="member", username="retailer")


@pytest.fixture
def admin_headers(admin, make_token):
    return {"Authorization": f"Bearer {make_token(admin.id)}"}


@pytest.fixture
def member_headers(member, make_token):
    return {"Authorization": f"Bearer {make_token(member.id)}"}


@pytest.fixture
def product(db_session) -> Product:
    category = Category(slug="tea", name="Tea", is_active=True)
    db_session.add(category)
    db_session.flush()
    item = Product(
        category_id=category.id, sku="TEA-1", name="Tea", price=Decimal("10.00"),
        gst_rate=Decimal("5.00"), stock_qty=50, is_active=True,
    )
    db_session.add(item)
    db_session.flush()
    return item


def upload(client, headers, product_id, data, content_type="image/jpeg"):
    return client.post(
        f"/admin/products/{product_id}/images",
        content=data,
        headers={**headers, "Content-Type": content_type},
    )


def files_under(media_root: Path, product_id) -> list[str]:
    folder = media_root / "products" / str(product_id)
    return sorted(p.name for p in folder.iterdir()) if folder.exists() else []


# ---- the tracer: upload, resize, store, serve ------------------------------------------------


def test_a_jpeg_upload_becomes_a_full_and_a_thumbnail_webp(
    client, admin_headers, product, media_root, db_session, admin
):
    response = upload(client, admin_headers, product.id, make_image((3000, 2000)))
    assert response.status_code == 201
    body = response.json()
    assert body["sort_order"] == 0
    assert body["thumb_url"] == f"/media/{body['id']}/thumb"
    assert body["full_url"] == f"/media/{body['id']}/full"

    row = db_session.scalar(select(ProductImage).where(ProductImage.product_id == product.id))
    folder = media_root / "products" / str(product.id)
    assert sorted(p.name for p in folder.iterdir()) == [
        f"{row.id}-full.webp", f"{row.id}-thumb.webp",
    ]
    with Image.open(folder / f"{row.id}-full.webp") as full:
        assert full.format == "WEBP"
        assert max(full.size) == 1600
    with Image.open(folder / f"{row.id}-thumb.webp") as thumb:
        assert thumb.format == "WEBP"
        assert max(thumb.size) == 400

    for stored in (row.full_path, row.thumb_path):
        assert not stored.startswith(("/", "\\"))
        assert ":" not in stored
        assert ".." not in stored
    assert row.full_path == f"products/{product.id}/{row.id}-full.webp"

    audit = db_session.scalars(select(AuditLog).where(AuditLog.action == "product.image_add")).all()
    assert len(audit) == 1
    assert audit[0].actor_id == admin.id


def test_a_small_photo_is_not_enlarged(client, admin_headers, product, media_root, db_session):
    assert upload(client, admin_headers, product.id, make_image((300, 200))).status_code == 201
    row = db_session.scalar(select(ProductImage).where(ProductImage.product_id == product.id))
    with Image.open(media_root / row.full_path) as full:
        assert full.size == (300, 200)


def test_the_stored_photo_is_served_to_a_signed_in_user_through_media(
    client, admin_headers, member_headers, product
):
    image_id = upload(client, admin_headers, product.id, make_image()).json()["id"]

    admin_response = client.get(f"/media/{image_id}/thumb", headers=admin_headers)
    assert admin_response.status_code == 200
    assert admin_response.headers["content-type"] == "image/webp"
    assert admin_response.headers["cache-control"] == "private, max-age=86400"
    assert admin_response.headers["x-content-type-options"] == "nosniff"
    with Image.open(io.BytesIO(admin_response.content)) as served:
        assert served.format == "WEBP"
        assert max(served.size) == 400

    full_response = client.get(f"/media/{image_id}/full", headers=admin_headers)
    assert full_response.status_code == 200
    with Image.open(io.BytesIO(full_response.content)) as served:
        assert max(served.size) == 1600

    assert client.get(f"/media/{image_id}/thumb", headers=member_headers).status_code == 200


def test_media_without_a_token_is_401(client, admin_headers, product):
    image_id = upload(client, admin_headers, product.id, make_image((200, 100))).json()["id"]
    response = client.get(f"/media/{image_id}/thumb")
    assert response.status_code == 401


def test_the_admin_product_detail_lists_the_photo(client, admin_headers, product):
    image_id = upload(client, admin_headers, product.id, make_image((200, 100))).json()["id"]
    detail = client.get(f"/admin/products/{product.id}", headers=admin_headers).json()
    assert [image["id"] for image in detail["images"]] == [image_id]
    assert detail["images"][0]["thumb_url"] == f"/media/{image_id}/thumb"


def test_a_member_cannot_upload(client, member_headers, product, media_root):
    response = upload(client, member_headers, product.id, make_image((200, 100)))
    assert response.status_code == 403
    assert response.json()["code"] == "admin_required"
    assert files_under(media_root, product.id) == []


def test_an_upload_without_a_token_is_401_and_stores_nothing(client, product, media_root):
    response = client.post(
        f"/admin/products/{product.id}/images",
        content=make_image((200, 100)),
        headers={"Content-Type": "image/jpeg"},
    )
    assert response.status_code == 401
    assert files_under(media_root, product.id) == []


def test_an_upload_for_an_unknown_product_is_404_and_stores_nothing(
    client, admin_headers, media_root
):
    unknown = "00000000-0000-4000-8000-000000000000"
    response = upload(client, admin_headers, unknown, make_image((200, 100)))
    assert response.status_code == 404
    assert response.json()["code"] == "not_found"
    assert files_under(media_root, unknown) == []
