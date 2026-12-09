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
    colour = {"RGB": "teal", "RGBA": (0, 128, 128, 90)}.get(mode, 0)  # RGBA: see-through
    image = Image.new(mode, size, colour)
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


# ---- limits, bad files and metadata (D-05, T-02-22, T-02-25) ----------------------------------

MiB = 1024 * 1024


def _upload_many(client, headers, product_id, count):
    return [
        upload(client, headers, product_id, make_image((120 + n, 80))).json()["id"]
        for n in range(count)
    ]


def test_the_sixth_photo_is_refused_and_nothing_is_written(
    client, admin_headers, product, media_root
):
    _upload_many(client, admin_headers, product.id, 5)
    before = files_under(media_root, product.id)
    assert len(before) == 10

    response = upload(client, admin_headers, product.id, make_image((200, 100)))
    assert response.status_code == 409
    assert response.json()["code"] == "too_many_images"
    assert files_under(media_root, product.id) == before


def _gif() -> bytes:
    return make_image((50, 50), "GIF", mode="P")


def _tiff() -> bytes:
    return make_image((50, 50), "TIFF")


def _truncated_jpeg() -> bytes:
    data = make_image((400, 400))
    return data[: len(data) // 2]


def _huge_png() -> bytes:
    return make_image((10000, 10000), "PNG", mode="1")  # 100 megapixels, tiny file


def _animated_png() -> bytes:
    frames = [Image.new("RGB", (40, 40), color) for color in ("red", "blue")]
    buffer = io.BytesIO()
    frames[0].save(buffer, "PNG", save_all=True, append_images=frames[1:], duration=100)
    return buffer.getvalue()


def _animated_webp() -> bytes:
    frames = [Image.new("RGB", (40, 40), color) for color in ("red", "blue")]
    buffer = io.BytesIO()
    frames[0].save(buffer, "WEBP", save_all=True, append_images=frames[1:], duration=100)
    return buffer.getvalue()


def test_at_most_two_photos_are_decoded_at_once(monkeypatch):
    """WR-09: parallel uploads queue for a decode slot instead of all decoding together."""
    import threading
    import time

    from app.services import images

    running = peak = 0
    lock = threading.Lock()

    def slow_process(data: bytes) -> tuple[bytes, bytes]:
        nonlocal running, peak
        with lock:
            running += 1
            peak = max(peak, running)
        time.sleep(0.05)
        with lock:
            running -= 1
        return b"full", b"thumb"

    monkeypatch.setattr(images, "_process", slow_process)
    threads = [
        threading.Thread(target=images.process_upload, args=(b"x",)) for _ in range(6)
    ]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()
    assert peak == images.MAX_PARALLEL_DECODES == 2


def test_an_upload_that_waits_too_long_for_a_decode_slot_is_503(
    client, admin_headers, product, media_root, monkeypatch
):
    import threading

    from app.services import images

    busy = threading.BoundedSemaphore(1)
    busy.acquire()  # every slot is taken
    monkeypatch.setattr(images, "_decode_slots", busy)
    monkeypatch.setattr(images, "DECODE_WAIT_SECONDS", 0.01)
    response = upload(client, admin_headers, product.id, make_image((200, 100)))
    assert response.status_code == 503
    assert response.json()["code"] == "images_busy"
    assert files_under(media_root, product.id) == []


def _phone_mpo() -> bytes:
    """A camera JPEG with a second frame (as phones write for a preview or depth map): MPO."""
    photo = Image.new("RGB", (800, 600), "teal")
    extra = Image.new("RGB", (160, 120), "red")
    buffer = io.BytesIO()
    photo.save(buffer, "MPO", save_all=True, append_images=[extra])
    return buffer.getvalue()


def test_a_multi_frame_phone_jpeg_is_accepted_using_its_first_frame(
    client, admin_headers, product, media_root
):
    """WR-04: an MPO is not an animation; its first frame is the photo."""
    data = _phone_mpo()
    with Image.open(io.BytesIO(data)) as probe:
        assert (probe.format, probe.n_frames) == ("MPO", 2)
    response = upload(client, admin_headers, product.id, data)
    assert response.status_code == 201, response.json()
    stored = files_under(media_root, product.id)
    assert len(stored) == 2
    full = next(name for name in stored if name.endswith("-full.webp"))
    with Image.open(media_root / "products" / str(product.id) / full) as saved:
        assert saved.size == (800, 600)  # the photo, not the 160 x 120 second frame
        assert saved.convert("RGB").getpixel((400, 300))[1] > 100  # teal, not red


@pytest.mark.parametrize(
    ("make_bytes", "content_type"),
    [
        (_gif, "image/jpeg"),
        (_tiff, "image/png"),
        (lambda: b"this is not a picture", "image/jpeg"),
        (_truncated_jpeg, "image/jpeg"),
        (lambda: make_image((100, 100)), "text/plain"),
        (lambda: make_image((100, 100)), "application/octet-stream"),
        (lambda: b"", "image/jpeg"),
        (_huge_png, "image/png"),
        (_animated_png, "image/png"),
        (_animated_webp, "image/webp"),
    ],
    ids=[
        "gif", "tiff", "text", "truncated", "wrong-type", "octet-stream", "empty", "40mp-cap",
        "animated-png", "animated-webp",
    ],
)
def test_anything_that_is_not_a_single_frame_photo_is_refused(
    client, admin_headers, product, media_root, db_session, make_bytes, content_type
):
    response = upload(client, admin_headers, product.id, make_bytes(), content_type)
    assert response.status_code == 415
    assert response.json()["code"] == "unsupported_image"
    assert files_under(media_root, product.id) == []
    assert db_session.scalars(select(ProductImage)).all() == []


def test_a_content_type_with_parameters_is_still_accepted(client, admin_headers, product):
    response = upload(
        client, admin_headers, product.id, make_image((200, 100)), "Image/JPEG; charset=binary"
    )
    assert response.status_code == 201


def test_a_body_over_8_mib_is_413_image_too_large(client, admin_headers, product, media_root):
    response = upload(client, admin_headers, product.id, b"x" * (8 * MiB + 1))
    assert response.status_code == 413
    assert response.json()["code"] == "image_too_large"
    assert files_under(media_root, product.id) == []


def test_a_chunked_body_over_8_mib_is_413_image_too_large(client, admin_headers, product):
    def chunks():
        for _ in range(5):
            yield b"x" * (1_800_000)  # 9 MB in all: over 8 MiB, under the route-level limit

    response = upload(client, admin_headers, product.id, chunks())
    assert response.status_code == 413
    assert response.json()["code"] == "image_too_large"


def test_a_far_larger_body_is_stopped_too(client, admin_headers, product, media_root):
    response = upload(client, admin_headers, product.id, b"x" * (12 * MiB))
    assert response.status_code == 413
    assert files_under(media_root, product.id) == []


def test_exif_orientation_is_applied_and_exif_and_gps_are_removed(
    client, admin_headers, product, media_root, db_session
):
    exif = Image.Exif()
    exif[0x0112] = 6  # rotate 270 degrees to display upright: width and height swap
    gps = exif.get_ifd(0x8825)
    gps[1] = "N"
    gps[2] = (12.0, 34.0, 56.0)
    gps[3] = "E"
    gps[4] = (77.0, 12.0, 30.0)
    source = make_image((400, 200), exif=exif)
    with Image.open(io.BytesIO(source)) as check:  # the test file really carries the GPS data
        assert check.getexif().get_ifd(0x8825)

    assert upload(client, admin_headers, product.id, source).status_code == 201
    row = db_session.scalar(select(ProductImage).where(ProductImage.product_id == product.id))
    for stored in (row.full_path, row.thumb_path):
        with Image.open(media_root / stored) as photo:
            assert photo.size == (200, 400)
            assert len(photo.getexif()) == 0
            assert "exif" not in photo.info
            assert "icc_profile" not in photo.info
        assert b"Exif" not in (media_root / stored).read_bytes()


def test_a_png_with_transparency_keeps_its_alpha(
    client, admin_headers, product, media_root, db_session
):
    source = make_image((300, 300), "PNG", mode="RGBA")
    assert upload(client, admin_headers, product.id, source, "image/png").status_code == 201
    row = db_session.scalar(select(ProductImage).where(ProductImage.product_id == product.id))
    with Image.open(media_root / row.full_path) as photo:
        assert "A" in photo.getbands()


def test_a_webp_upload_is_accepted(client, admin_headers, product):
    source = make_image((300, 300), "WEBP")
    assert upload(client, admin_headers, product.id, source, "image/webp").status_code == 201


# ---- reorder and remove -----------------------------------------------------------------------


def _admin_image_ids(client, headers, product_id):
    detail = client.get(f"/admin/products/{product_id}", headers=headers).json()
    return [image["id"] for image in detail["images"]]


def test_reordering_with_an_exact_permutation_sets_the_main_photo(
    client, admin_headers, product, db_session, admin
):
    first, second, third = _upload_many(client, admin_headers, product.id, 3)
    response = client.put(
        f"/admin/products/{product.id}/images/order",
        headers=admin_headers,
        json={"image_ids": [third, first, second]},
    )
    assert response.status_code == 200
    assert [(item["id"], item["sort_order"]) for item in response.json()] == [
        (third, 0), (first, 1), (second, 2),
    ]
    assert _admin_image_ids(client, admin_headers, product.id) == [third, first, second]
    listed = client.get("/admin/products", headers=admin_headers).json()["items"]
    assert listed[0]["thumb_url"] == f"/media/{third}/thumb"

    audit = db_session.scalars(
        select(AuditLog).where(AuditLog.action == "product.image_reorder")
    ).all()
    assert len(audit) == 1
    assert audit[0].actor_id == admin.id


@pytest.mark.parametrize("case", ["missing", "extra", "duplicate", "unknown", "empty"])
def test_reordering_without_an_exact_permutation_is_422(client, admin_headers, product, case):
    first, second, third = _upload_many(client, admin_headers, product.id, 3)
    other = "11111111-1111-4111-8111-111111111111"
    ids = {
        "missing": [first, second],
        "extra": [first, second, third, other],
        "duplicate": [first, first, second],
        "unknown": [first, second, other],
        "empty": [],
    }[case]
    response = client.put(
        f"/admin/products/{product.id}/images/order", headers=admin_headers, json={"image_ids": ids}
    )
    assert response.status_code == 422
    assert response.json()["code"] == "not_a_permutation"
    assert _admin_image_ids(client, admin_headers, product.id) == [first, second, third]


def test_removing_a_photo_deletes_its_files_and_renumbers_the_rest(
    client, admin_headers, product, media_root, db_session, admin
):
    first, second, third = _upload_many(client, admin_headers, product.id, 3)
    response = client.delete(f"/admin/products/{product.id}/images/{second}", headers=admin_headers)
    assert response.status_code == 204
    assert response.content == b""

    names = files_under(media_root, product.id)
    assert len(names) == 4
    assert not [name for name in names if name.startswith(second)]
    detail = client.get(f"/admin/products/{product.id}", headers=admin_headers).json()
    assert [(i["id"], i["sort_order"]) for i in detail["images"]] == [(first, 0), (third, 1)]
    assert client.get(f"/media/{second}/thumb", headers=admin_headers).status_code == 404

    audit = db_session.scalars(
        select(AuditLog).where(AuditLog.action == "product.image_remove")
    ).all()
    assert len(audit) == 1
    assert audit[0].actor_id == admin.id


def test_removing_the_main_photo_promotes_the_next_one(client, admin_headers, product):
    first, second = _upload_many(client, admin_headers, product.id, 2)
    client.delete(f"/admin/products/{product.id}/images/{first}", headers=admin_headers)
    detail = client.get(f"/admin/products/{product.id}", headers=admin_headers).json()
    assert [(i["id"], i["sort_order"]) for i in detail["images"]] == [(second, 0)]


def test_a_removed_slot_can_be_filled_again(client, admin_headers, product):
    ids = _upload_many(client, admin_headers, product.id, 5)
    client.delete(f"/admin/products/{product.id}/images/{ids[0]}", headers=admin_headers)
    assert upload(client, admin_headers, product.id, make_image((200, 100))).status_code == 201


def test_a_photo_of_another_product_cannot_be_removed_through_this_one(
    client, admin_headers, product, db_session
):
    other = Product(
        category_id=product.category_id, sku="TEA-2", name="Other", price=Decimal("5.00"),
        gst_rate=Decimal("5.00"), stock_qty=1, is_active=True,
    )
    db_session.add(other)
    db_session.flush()
    foreign = upload(client, admin_headers, other.id, make_image((200, 100))).json()["id"]

    url = f"/admin/products/{product.id}/images/{foreign}"
    response = client.delete(url, headers=admin_headers)
    assert response.status_code == 404
    assert response.json()["code"] == "not_found"
    assert _admin_image_ids(client, admin_headers, other.id) == [foreign]


def test_removing_a_photo_that_does_not_exist_is_404(client, admin_headers, product):
    missing = "22222222-2222-4222-8222-222222222222"
    url = f"/admin/products/{product.id}/images/{missing}"
    response = client.delete(url, headers=admin_headers)
    assert response.status_code == 404


def test_a_member_cannot_reorder_or_remove(client, member_headers, product):
    other = "33333333-3333-4333-8333-333333333333"
    put = client.put(
        f"/admin/products/{product.id}/images/order",
        headers=member_headers,
        json={"image_ids": []},
    )
    delete = client.delete(f"/admin/products/{product.id}/images/{other}", headers=member_headers)
    assert (put.status_code, put.json()["code"]) == (403, "admin_required")
    assert (delete.status_code, delete.json()["code"]) == (403, "admin_required")
