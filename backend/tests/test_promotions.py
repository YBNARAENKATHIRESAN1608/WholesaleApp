"""Promotions: banners, product of the day and featured products (PRM-01..PRM-03)."""

from __future__ import annotations

import io
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from PIL import Image
from sqlalchemy import select

from app.core.db import get_db
from app.models.engagement import AuditLog

pytestmark = pytest.mark.db


def png_bytes(size=(64, 32), colour="teal") -> bytes:
    buffer = io.BytesIO()
    Image.new("RGB", size, colour).save(buffer, "PNG")
    return buffer.getvalue()


@pytest.fixture
def media_root(tmp_path) -> Path:
    root = tmp_path / "media"
    root.mkdir()
    return root


@pytest.fixture
def client(make_app, db_session, media_root):
    application = make_app(DATABASE_URL=None, MEDIA_ROOT=media_root)
    application.dependency_overrides[get_db] = lambda: db_session
    return TestClient(application)


@pytest.fixture
def admin_h(make_profile, make_token):
    admin = make_profile(role="admin", username="owner")
    return {"Authorization": f"Bearer {make_token(admin.id)}"}


@pytest.fixture
def member_h(make_member, member_headers):
    return member_headers(make_member())


def audit_actions(db_session, entity_id: str) -> list[str]:
    rows = db_session.scalars(
        select(AuditLog).where(AuditLog.entity_id == entity_id).order_by(AuditLog.created_at)
    )
    return [row.action for row in rows]


def put_image(client, headers, banner_id, data, content_type="image/png"):
    return client.put(
        f"/admin/promotions/banners/{banner_id}/image",
        content=data,
        headers={**headers, "Content-Type": content_type},
    )


# ---- the tracer: owner adds a banner, a member's home call shows it and loads its picture ------


def test_a_banner_the_owner_adds_reaches_the_members_home_with_its_picture(
    client, admin_h, member_h, make_product, db_session, media_root
):
    product = make_product(name="Premium Tea", unit="250 g")
    created = client.post(
        "/admin/promotions/banners",
        headers=admin_h,
        json={
            "title": "Diwali offer",
            "link_type": "product",
            "link_id": str(product.id),
        },
    )
    assert created.status_code == 201, created.text
    banner = created.json()
    assert banner["status"] == "live"
    assert banner["image_url"] is None
    assert banner["link_label"] == "Product: Premium Tea 250 g"

    uploaded = put_image(client, admin_h, banner["id"], png_bytes())
    assert uploaded.status_code == 200, uploaded.text
    assert uploaded.json()["image_url"] == f"/media/banners/{banner['id']}/full"

    home = client.get("/home", headers=member_h)
    assert home.status_code == 200, home.text
    banners = home.json()["banners"]
    assert len(banners) == 1
    assert banners[0]["title"] == "Diwali offer"
    assert banners[0]["link_type"] == "product"
    assert banners[0]["link_id"] == str(product.id)
    assert banners[0]["link_name"] == "Premium Tea 250 g"
    assert banners[0]["image_url"] == f"/media/banners/{banner['id']}/full"

    for size in ("full", "thumb"):
        picture = client.get(f"/media/banners/{banner['id']}/{size}", headers=member_h)
        assert picture.status_code == 200
        assert picture.headers["content-type"] == "image/webp"
        assert picture.headers["cache-control"] == "private, no-store"
        assert Image.open(io.BytesIO(picture.content)).format == "WEBP"

    assert audit_actions(db_session, banner["id"]) == ["banner.create", "banner.image"]
    assert any((media_root / "promotions" / banner["id"]).iterdir())
