"""The authenticated media route: visibility, bad stored paths, its own rate limit (D-19, D-20)."""

from __future__ import annotations

from decimal import Decimal
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from app.core.db import get_db
from app.core.ratelimit import MediaRateLimiter
from app.models import Category, Product, ProductImage
from app.services import images
from tests.test_admin_images import make_image

pytestmark = pytest.mark.db


@pytest.fixture
def media_root(tmp_path):
    root = tmp_path / "media"
    root.mkdir()
    return root


@pytest.fixture
def build_client(make_app, db_session, media_root):
    def _build(**overrides) -> TestClient:
        app = make_app(DATABASE_URL=None, MEDIA_ROOT=media_root, **overrides)
        app.dependency_overrides[get_db] = lambda: db_session
        return TestClient(app)

    return _build


@pytest.fixture
def client(build_client):
    return build_client()


def _headers(make_token, profile):
    return {"Authorization": f"Bearer {make_token(profile.id)}"}


@pytest.fixture
def admin_headers(make_profile, make_token):
    return _headers(make_token, make_profile(role="admin", username="owner"))


@pytest.fixture
def member_headers(make_profile, make_token):
    return _headers(make_token, make_profile(role="member", username="retailer"))


@pytest.fixture
def tree(db_session):
    """A top-level category, a sub-category under it and a product in the sub-category."""
    parent = Category(slug="drinks", name="Drinks", is_active=True)
    db_session.add(parent)
    db_session.flush()
    child = Category(slug="tea", name="Tea", parent_id=parent.id, is_active=True)
    db_session.add(child)
    db_session.flush()
    product = Product(
        category_id=child.id, sku="TEA-1", name="Tea", price=Decimal("10.00"),
        gst_rate=Decimal("5.00"), stock_qty=50, is_active=True,
    )
    db_session.add(product)
    db_session.flush()
    return parent, child, product


@pytest.fixture
def photo(db_session, media_root, tree) -> ProductImage:
    """A stored photo of the product, written the way the upload route writes it."""
    product = tree[2]
    full, thumb = images.process_upload(make_image((900, 600)))
    image_id = uuid4()
    full_path, thumb_path = images.store_images(media_root, product.id, image_id, full, thumb)
    row = ProductImage(
        id=image_id, product_id=product.id, full_path=full_path, thumb_path=thumb_path,
        sort_order=0,
    )
    db_session.add(row)
    db_session.flush()
    return row


# ---- who may see a photo ----------------------------------------------------------------------


def test_a_member_sees_the_photo_of_a_visible_product(client, member_headers, photo):
    response = client.get(f"/media/{photo.id}/thumb", headers=member_headers)
    assert response.status_code == 200
    assert response.headers["content-type"] == "image/webp"
    # IN-03: nothing may stay in a shared browser's disk cache after sign-out.
    assert response.headers["cache-control"] == "private, no-store"
    assert response.headers["x-content-type-options"] == "nosniff"


@pytest.mark.parametrize("hidden", ["product", "sub_category", "parent_category"])
def test_a_member_gets_404_for_a_hidden_product_and_the_admin_still_sees_it(
    client, member_headers, admin_headers, db_session, tree, photo, hidden
):
    parent, child, product = tree
    {"product": product, "sub_category": child, "parent_category": parent}[hidden].is_active = False
    db_session.flush()

    for size in ("thumb", "full"):
        member = client.get(f"/media/{photo.id}/{size}", headers=member_headers)
        assert member.status_code == 404
        assert member.json()["code"] == "not_found"
        assert client.get(f"/media/{photo.id}/{size}", headers=admin_headers).status_code == 200


def test_an_unknown_image_is_404(client, member_headers, admin_headers):
    missing = uuid4()
    assert client.get(f"/media/{missing}/thumb", headers=member_headers).status_code == 404
    assert client.get(f"/media/{missing}/thumb", headers=admin_headers).status_code == 404


def test_an_unknown_size_is_422(client, admin_headers, photo):
    assert client.get(f"/media/{photo.id}/huge", headers=admin_headers).status_code == 422


def test_a_stored_path_outside_the_media_root_is_404_and_never_read(
    client, admin_headers, db_session, media_root, photo
):
    outside = media_root.parent / "outside.webp"
    outside.write_bytes(b"secret")
    photo.thumb_path = "../outside.webp"
    photo.full_path = str(outside)  # an absolute path must not escape either
    db_session.flush()

    for size in ("thumb", "full"):
        response = client.get(f"/media/{photo.id}/{size}", headers=admin_headers)
        assert response.status_code == 404
        assert b"secret" not in response.content


def test_a_row_whose_file_is_missing_is_404_not_500(
    client, admin_headers, media_root, photo
):
    (media_root / photo.thumb_path).unlink()
    response = client.get(f"/media/{photo.id}/thumb", headers=admin_headers)
    assert response.status_code == 404
    assert response.json()["code"] == "not_found"


def test_resolve_media_path_refuses_escapes(media_root, tmp_path):
    (media_root / "ok.webp").write_bytes(b"x")
    assert images.resolve_media_path(media_root, "ok.webp") == (media_root / "ok.webp").resolve()
    assert images.resolve_media_path(media_root, "../users.json") is None
    assert images.resolve_media_path(media_root, "missing.webp") is None
    assert images.resolve_media_path(media_root, str(tmp_path)) is None


# ---- the media rate limit (D-20) --------------------------------------------------------------


def test_forty_thumbnails_in_a_row_never_429_and_do_not_use_the_app_wide_bucket(
    build_client, admin_headers, photo
):
    client = build_client(RATE_LIMIT_DEFAULT="3/minute")
    for _ in range(40):
        assert client.get(f"/media/{photo.id}/thumb", headers=admin_headers).status_code == 200
    # The app-wide bucket is untouched: three other calls pass and the fourth is limited.
    assert [client.get("/me", headers=admin_headers).status_code for _ in range(4)] == [
        200, 200, 200, 429,
    ]


def test_the_media_bucket_has_its_own_limit(build_client, admin_headers, photo):
    client = build_client(RATE_LIMIT_MEDIA="5/minute")
    statuses = [
        client.get(f"/media/{photo.id}/thumb", headers=admin_headers).status_code
        for _ in range(6)
    ]
    assert statuses == [200] * 5 + [429]
    limited = client.get(f"/media/{photo.id}/thumb", headers=admin_headers)
    assert limited.json() == {"detail": "Too many requests", "code": "rate_limited"}
    # Other routes are not affected by an exhausted media bucket.
    assert client.get("/me", headers=admin_headers).status_code == 200


def test_unauthenticated_media_requests_also_count(build_client, photo):
    client = build_client(RATE_LIMIT_MEDIA="5/minute")
    statuses = [client.get(f"/media/{photo.id}/thumb").status_code for _ in range(6)]
    assert statuses == [401] * 5 + [429]


def test_a_failing_media_limit_store_fails_closed(
    build_client, admin_headers, photo, monkeypatch, caplog
):
    def broken(self, key):
        raise ConnectionError("store down")

    monkeypatch.setattr(MediaRateLimiter, "hit", broken)
    client = build_client()
    with caplog.at_level("ERROR"):
        response = client.get(f"/media/{photo.id}/thumb", headers=admin_headers)
    assert response.status_code == 503
    assert response.json()["code"] == "rate_limit_unavailable"
    assert "ConnectionError" in caplog.text
    assert "store down" not in caplog.text


@pytest.mark.parametrize("value", ["lots", "5/fortnight", "5/minute;10/hour"])
def test_an_invalid_media_rate_is_refused_at_startup(make_settings, value):
    with pytest.raises(ValueError, match="RATE_LIMIT_MEDIA"):
        make_settings(RATE_LIMIT_MEDIA=value)
