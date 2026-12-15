"""Promotions: banners, product of the day and featured products (PRM-01..PRM-03)."""

from __future__ import annotations

import io
from datetime import UTC, date, datetime, time, timedelta
from decimal import Decimal
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from PIL import Image
from sqlalchemy import select

from app.core.db import get_db
from app.models import Category, FeaturedProduct
from app.models.engagement import AuditLog
from app.services import promotions
from app.services.orders import IST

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
    """The audit codes written for an entity, sorted: rows of one test share a transaction time."""
    rows = db_session.scalars(select(AuditLog).where(AuditLog.entity_id == entity_id))
    return sorted(row.action for row in rows)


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


# ---- product of the day and featured products -------------------------------------------------


def today_ist() -> date:
    return datetime.now(UTC).astimezone(IST).date()


def post_featured(client, headers, product, **body):
    body = {"product_id": str(product.id), "kind": "featured", **body}
    return client.post("/admin/promotions/featured", headers=headers, json=body)


def pin_clock(monkeypatch, moment: datetime) -> None:
    monkeypatch.setattr(promotions, "now", lambda: moment)


def test_a_second_overlapping_product_of_the_day_is_refused_naming_the_first(
    client, admin_h, make_product
):
    tea, rice = make_product(name="Premium Tea"), make_product(name="Basmati Rice")
    assert post_featured(client, admin_h, tea, kind="product_of_day").status_code == 201

    clash = post_featured(client, admin_h, rice, kind="product_of_day")
    assert clash.status_code == 409
    body = clash.json()
    assert body["code"] == "overlap"
    assert body["product_name"] == "Premium Tea"
    assert body["featured_id"]

    # An entry that is switched off never clashes, but switching it on while it overlaps does.
    off = post_featured(client, admin_h, rice, kind="product_of_day", is_active=False)
    assert off.status_code == 201
    switch_on = client.patch(
        f"/admin/promotions/featured/{off.json()['id']}", headers=admin_h,
        json={"is_active": True},
    )
    assert switch_on.status_code == 409
    assert switch_on.json()["code"] == "overlap"


def test_product_of_the_day_entries_with_separate_dates_can_both_exist(
    client, admin_h, make_product
):
    tea, rice = make_product(), make_product()
    today = today_ist()
    first = post_featured(
        client, admin_h, tea, kind="product_of_day",
        starts_on=str(today), ends_on=str(today + timedelta(days=2)),
    )
    assert first.status_code == 201, first.text
    later = post_featured(
        client, admin_h, rice, kind="product_of_day",
        starts_on=str(today + timedelta(days=3)), ends_on=str(today + timedelta(days=5)),
    )
    assert later.status_code == 201, later.text
    touching = post_featured(
        client, admin_h, rice, kind="product_of_day",
        starts_on=str(today + timedelta(days=2)), ends_on=str(today + timedelta(days=4)),
    )
    assert touching.status_code == 409  # shares the day today + 2


def test_a_discount_label_is_text_up_to_20_characters_and_blank_means_none(
    client, admin_h, make_product
):
    product = make_product()
    ok = post_featured(client, admin_h, product, discount_label="10% OFF")
    assert ok.status_code == 201
    assert ok.json()["discount_label"] == "10% OFF"

    too_long = post_featured(client, admin_h, product, discount_label="x" * 21)
    assert too_long.status_code == 422
    assert too_long.json()["code"] == "validation_error"

    assert post_featured(client, admin_h, product, discount_label="x" * 20).status_code == 201
    blank = post_featured(client, admin_h, product, discount_label="   ")
    assert blank.status_code == 201
    assert blank.json()["discount_label"] is None


def test_an_inactive_product_cannot_be_featured_and_a_hidden_one_drops_off_home(
    client, admin_h, member_h, make_product, db_session
):
    hidden = make_product(is_active=False)
    refused = post_featured(client, admin_h, hidden)
    assert refused.status_code == 422
    assert refused.json()["code"] == "product_inactive"

    product = make_product()
    created = post_featured(client, admin_h, product, discount_label="Sale")
    assert created.status_code == 201
    assert created.json()["status"] == "live"
    assert created.json()["product_active"] is True
    assert [c["id"] for c in client.get("/home", headers=member_h).json()["featured"]] == [
        str(product.id)
    ]

    product.is_active = False
    db_session.flush()
    assert client.get("/home", headers=member_h).json()["featured"] == []
    listed = client.get("/admin/promotions/featured", headers=admin_h).json()["items"]
    assert [(item["id"], item["status"], item["product_active"]) for item in listed] == [
        (created.json()["id"], "product_hidden", False)
    ]


def test_a_banner_linking_to_a_hidden_product_still_shows_with_its_link_unchanged(
    client, admin_h, member_h, make_product, db_session
):
    product = make_product(name="Old Tea")
    banner = client.post(
        "/admin/promotions/banners", headers=admin_h,
        json={"title": "Tea week", "link_type": "product", "link_id": str(product.id)},
    ).json()
    assert put_image(client, admin_h, banner["id"], png_bytes()).status_code == 200
    product.is_active = False
    db_session.flush()

    shown = client.get("/home", headers=member_h).json()["banners"]
    assert [(b["id"], b["link_type"], b["link_id"]) for b in shown] == [
        (banner["id"], "product", str(product.id))
    ]
    assert shown[0]["link_name"] is None  # a hidden product's name is not revealed


def test_home_returns_the_live_product_of_the_day_and_eight_featured_in_order(
    client, admin_h, member_h, make_product
):
    day = make_product(name="Star Product", price=Decimal("250.00"))
    post_featured(client, admin_h, day, kind="product_of_day", discount_label="Today only")
    made = []
    for index in range(10):
        product = make_product(name=f"Featured {index}", price=Decimal("90.00") + index)
        made.append(product)
        # Reverse order numbers, so the admin's order is not the creation order.
        assert post_featured(
            client, admin_h, product, sort_order=100 - index, discount_label=f"{index}% OFF"
        ).status_code == 201

    home = client.get("/home", headers=member_h).json()
    assert home["product_of_the_day"]["id"] == str(day.id)
    assert home["product_of_the_day"]["price"] == "250.00"
    assert home["product_of_the_day"]["discount_label"] == "Today only"
    featured = home["featured"]
    assert [card["id"] for card in featured] == [str(p.id) for p in reversed(made)][:8]
    for card in featured:
        product = next(p for p in made if str(p.id) == card["id"])
        assert Decimal(card["price"]) == product.price  # the label never changes a price
        assert card["discount_label"] is not None
        assert "stock_qty" not in card


def test_a_discount_label_never_changes_what_the_cart_charges(
    client, admin_h, member_h, make_product
):
    product = make_product(price=Decimal("100.00"), gst_rate=Decimal("5.00"), moq=12, qty_step=12)
    post_featured(client, admin_h, product, kind="product_of_day", discount_label="50% OFF")

    card = client.get("/home", headers=member_h).json()["product_of_the_day"]
    assert card["price"] == "100.00"
    cart = client.put(f"/cart/items/{product.id}", headers=member_h, json={"quantity": 12})
    assert cart.status_code == 200, cart.text
    assert cart.json()["subtotal"] == "1200.00"
    assert cart.json()["lines"][0]["price"] == "100.00"


def test_scheduled_and_ended_entries_are_not_on_home_and_the_end_day_counts_whole(
    client, admin_h, member_h, make_product, monkeypatch
):
    today = today_ist()
    future, past, ending = make_product(), make_product(), make_product()
    scheduled = post_featured(
        client, admin_h, future, starts_on=str(today + timedelta(days=1))
    ).json()
    ended = post_featured(client, admin_h, past, ends_on=str(today - timedelta(days=1))).json()
    last_day = post_featured(client, admin_h, ending, ends_on=str(today)).json()

    assert scheduled["status"] == "scheduled"
    assert ended["status"] == "ended"
    assert last_day["status"] == "live"
    ids = [c["id"] for c in client.get("/home", headers=member_h).json()["featured"]]
    assert ids == [str(ending.id)]

    # 23:00 IST on the last day: still live.
    pin_clock(monkeypatch, datetime.combine(today, time(23, 0), tzinfo=IST))
    assert [c["id"] for c in client.get("/home", headers=member_h).json()["featured"]] == [
        str(ending.id)
    ]
    # 00:00 IST the next day: the last day is over and the scheduled entry has just started.
    pin_clock(monkeypatch, datetime.combine(today + timedelta(days=1), time(0, 0), tzinfo=IST))
    assert [c["id"] for c in client.get("/home", headers=member_h).json()["featured"]] == [
        str(future.id)
    ]
    listed = {
        i["id"]: i["status"]
        for i in client.get("/admin/promotions/featured", headers=admin_h).json()["items"]
    }
    assert listed[scheduled["id"]] == "live"
    assert listed[last_day["id"]] == "ended"


def test_featured_changes_are_audited(client, admin_h, make_product, db_session):
    product = make_product(name="Audit Tea")
    created = post_featured(client, admin_h, product, discount_label="5% OFF").json()
    url = f"/admin/promotions/featured/{created['id']}"
    assert client.patch(url, headers=admin_h, json={"is_active": False}).status_code == 200
    assert client.patch(url, headers=admin_h, json={"is_active": True}).status_code == 200
    updated = client.patch(url, headers=admin_h, json={"discount_label": "7% OFF"})
    assert updated.status_code == 200
    stale = client.patch(
        url, headers=admin_h,
        json={"sort_order": 5, "expected_updated_at": "2000-01-01T00:00:00Z"},
    )
    assert stale.status_code == 409
    assert stale.json()["code"] == "changed_elsewhere"
    assert client.delete(url, headers=admin_h).status_code == 204
    assert client.get(url, headers=admin_h).status_code == 404

    assert audit_actions(db_session, created["id"]) == [
        "featured.create", "featured.delete", "featured.hide", "featured.show", "featured.update",
    ]
    entry = db_session.scalars(
        select(AuditLog).where(
            AuditLog.entity_id == created["id"], AuditLog.action == "featured.update"
        )
    ).one()
    assert entry.entity_type == "featured_product"
    assert entry.details["product"] == "Audit Tea"
    assert entry.details["kind"] == "featured"
    assert entry.details["changed"]["discount_label"] == ["5% OFF", "7% OFF"]
    gone = select(FeaturedProduct).where(FeaturedProduct.id == created["id"])
    assert db_session.scalar(gone) is None


# ---- banner rules -----------------------------------------------------------------------------


def post_banner(client, headers, **body):
    body = {"title": "Offer", **body}
    return client.post("/admin/promotions/banners", headers=headers, json=body)


def banner_files(media_root: Path, banner_id: str) -> list[str]:
    folder = media_root / "promotions" / banner_id
    return sorted(path.name for path in folder.iterdir()) if folder.is_dir() else []


def test_banner_input_is_validated(client, admin_h, make_product):
    for title in ("", "   ", "x" * 61):
        assert post_banner(client, admin_h, title=title).status_code == 422
    assert post_banner(client, admin_h, title="x" * 60).status_code == 201
    assert post_banner(client, admin_h, subtitle="y" * 101).status_code == 422
    assert post_banner(client, admin_h, sort_order=1000).status_code == 422
    assert post_banner(client, admin_h, surprise=1).status_code == 422  # unknown field


def test_banner_links_must_point_at_something_active(
    client, admin_h, make_product, db_session
):
    active = make_product()
    inactive = make_product(is_active=False)
    category = db_session.get(Category, active.category_id)
    hidden_category = Category(slug="hidden-cat", name="Hidden", is_active=False)
    db_session.add(hidden_category)
    db_session.flush()

    def code(**body):
        response = post_banner(client, admin_h, **body)
        return response.status_code, response.json().get("code")

    assert code(link_type="product") == (422, "link_invalid")  # no target
    assert code(link_type="product", link_id=str(active.category_id)) == (422, "link_invalid")
    assert code(link_type="product", link_id=str(inactive.id)) == (422, "link_invalid")
    assert code(link_type="none", link_id=str(active.id)) == (422, "link_invalid")
    assert code(link_type="category", link_id=str(hidden_category.id)) == (422, "link_invalid")
    assert code(link_type="category") == (422, "link_invalid")
    assert code(link_type="shop", link_id=str(active.id))[0] == 422

    ok = post_banner(client, admin_h, link_type="category", link_id=str(category.id))
    assert ok.status_code == 201, ok.text
    parent = db_session.get(Category, category.parent_id)
    assert ok.json()["link_label"] == f"Category: {parent.name} / {category.name}"
    top = post_banner(client, admin_h, link_type="category", link_id=str(parent.id))
    assert top.json()["link_label"] == f"Category: {parent.name}"


def test_the_end_date_cannot_be_before_the_start_date(client, admin_h):
    response = post_banner(client, admin_h, starts_on="2026-12-10", ends_on="2026-12-09")
    assert response.status_code == 422
    assert response.json()["code"] == "invalid_date_range"
    same_day = post_banner(client, admin_h, starts_on="2026-12-10", ends_on="2026-12-10")
    assert same_day.status_code == 201


def test_a_banner_without_a_picture_never_appears_on_home(client, admin_h, member_h):
    created = post_banner(client, admin_h).json()
    assert created["status"] == "live"
    assert client.get("/home", headers=member_h).json()["banners"] == []
    assert put_image(client, admin_h, created["id"], png_bytes()).status_code == 200
    assert len(client.get("/home", headers=member_h).json()["banners"]) == 1


def test_banner_statuses_and_sorting_in_the_admin_list(client, admin_h):
    today = today_ist()
    live = post_banner(client, admin_h, title="Live", sort_order=3).json()
    scheduled = post_banner(
        client, admin_h, title="Soon", sort_order=1, starts_on=str(today + timedelta(days=2))
    ).json()
    ended = post_banner(
        client, admin_h, title="Done", sort_order=2, ends_on=str(today - timedelta(days=1))
    ).json()
    off = post_banner(client, admin_h, title="Off", sort_order=0, is_active=False).json()
    assert [b["status"] for b in (live, scheduled, ended, off)] == [
        "live", "scheduled", "ended", "off"
    ]

    by_order = client.get("/admin/promotions/banners", headers=admin_h).json()
    assert [b["title"] for b in by_order["items"]] == ["Off", "Soon", "Done", "Live"]
    assert by_order["total"] == 4
    assert {b["title"]: b["status"] for b in by_order["items"]} == {
        "Off": "off", "Soon": "scheduled", "Done": "ended", "Live": "live",
    }
    # Postgres puts empty dates last when ascending and first when descending.
    by_start = client.get("/admin/promotions/banners?sort=starts_at", headers=admin_h).json()
    assert by_start["items"][0]["title"] == "Soon"
    newest = client.get("/admin/promotions/banners?sort=-starts_at", headers=admin_h).json()
    assert newest["items"][-1]["title"] == "Soon"
    assert client.get("/admin/promotions/banners?sort=title", headers=admin_h).status_code == 422
    paged = client.get("/admin/promotions/banners?page=2&page_size=3", headers=admin_h).json()
    assert [b["title"] for b in paged["items"]] == ["Live"]


def test_a_banner_starts_at_midnight_ist_and_ends_after_its_last_day(
    client, admin_h, member_h, monkeypatch
):
    today = today_ist()
    created = post_banner(
        client, admin_h, starts_on=str(today), ends_on=str(today)
    ).json()
    assert put_image(client, admin_h, created["id"], png_bytes()).status_code == 200
    assert created["starts_on"] == str(today)
    assert created["ends_on"] == str(today)

    def shown(moment: datetime) -> bool:
        pin_clock(monkeypatch, moment)
        return bool(client.get("/home", headers=member_h).json()["banners"])

    day_start = datetime.combine(today, time(0, 0), tzinfo=IST)
    assert not shown(day_start - timedelta(minutes=1))
    assert shown(day_start)
    assert shown(day_start + timedelta(hours=23, minutes=59))
    assert not shown(day_start + timedelta(days=1))


def test_patch_selects_the_right_audit_code_and_refuses_stale_edits(
    client, admin_h, db_session
):
    created = post_banner(client, admin_h, title="Old").json()
    url = f"/admin/promotions/banners/{created['id']}"

    assert client.patch(url, headers=admin_h, json={"is_active": False}).json()["status"] == "off"
    assert client.patch(url, headers=admin_h, json={"is_active": True}).json()["status"] == "live"
    renamed = client.patch(url, headers=admin_h, json={"title": "New"})
    assert renamed.status_code == 200
    assert renamed.json()["title"] == "New"
    # Nothing changed, so nothing is audited.
    assert client.patch(url, headers=admin_h, json={"title": "New"}).status_code == 200

    stale = client.patch(
        url, headers=admin_h,
        json={"title": "Lost", "expected_updated_at": "2000-01-01T00:00:00Z"},
    )
    assert stale.status_code == 409
    assert stale.json()["code"] == "changed_elsewhere"
    assert client.get(url, headers=admin_h).json()["title"] == "New"

    current = client.patch(
        url, headers=admin_h,
        json={"sort_order": 4, "expected_updated_at": renamed.json()["updated_at"]},
    )
    assert current.status_code == 200
    assert client.patch(url, headers=admin_h, json={"title": None}).status_code == 422

    assert audit_actions(db_session, created["id"]) == [
        "banner.create", "banner.hide", "banner.show", "banner.update", "banner.update",
    ]
    update = db_session.scalars(
        select(AuditLog).where(
            AuditLog.entity_id == created["id"], AuditLog.action == "banner.update"
        )
    ).all()
    assert any(row.details["changed"].get("title") == ["Old", "New"] for row in update)


def test_a_banner_link_can_be_changed_and_cleared(client, admin_h, make_product):
    tea, rice = make_product(name="Tea"), make_product(name="Rice")
    created = post_banner(client, admin_h, link_type="product", link_id=str(tea.id)).json()
    url = f"/admin/promotions/banners/{created['id']}"

    moved = client.patch(url, headers=admin_h, json={"link_id": str(rice.id)}).json()
    assert (moved["link_type"], moved["link_id"]) == ("product", str(rice.id))
    cleared = client.patch(url, headers=admin_h, json={"link_type": "none"}).json()
    assert (cleared["link_type"], cleared["link_id"], cleared["link_label"]) == (
        "none", None, None
    )
    bad = client.patch(url, headers=admin_h, json={"link_type": "product"})
    assert (bad.status_code, bad.json()["code"]) == (422, "link_invalid")
    inverted = client.patch(
        url, headers=admin_h, json={"starts_on": "2026-12-10", "ends_on": "2026-12-01"}
    )
    assert inverted.json()["code"] == "invalid_date_range"


def test_replacing_a_picture_keeps_the_banner_and_removes_the_old_files(
    client, admin_h, media_root
):
    created = post_banner(client, admin_h).json()
    first = put_image(client, admin_h, created["id"], png_bytes(colour="red"))
    assert first.status_code == 200
    old_files = banner_files(media_root, created["id"])
    assert len(old_files) == 2

    second = put_image(client, admin_h, created["id"], png_bytes(colour="blue"), "image/png")
    assert second.status_code == 200
    assert second.json()["id"] == created["id"]
    new_files = banner_files(media_root, created["id"])
    assert len(new_files) == 2
    assert not set(old_files) & set(new_files)


def test_a_bad_picture_is_refused_and_the_old_one_stays(client, admin_h, media_root):
    created = post_banner(client, admin_h).json()
    assert put_image(client, admin_h, created["id"], png_bytes()).status_code == 200
    kept = banner_files(media_root, created["id"])

    garbage = put_image(client, admin_h, created["id"], b"this is not a picture")
    assert (garbage.status_code, garbage.json()["code"]) == (422, "image_unreadable")
    empty = put_image(client, admin_h, created["id"], b"")
    assert (empty.status_code, empty.json()["code"]) == (422, "image_unreadable")
    wrong_type = put_image(client, admin_h, created["id"], png_bytes(), "text/plain")
    assert (wrong_type.status_code, wrong_type.json()["code"]) == (415, "unsupported_media_type")
    gif = io.BytesIO()
    Image.new("P", (8, 8)).save(gif, "GIF")
    refused_gif = put_image(client, admin_h, created["id"], gif.getvalue(), "image/png")
    assert refused_gif.status_code == 422
    assert banner_files(media_root, created["id"]) == kept
    missing = put_image(client, admin_h, "00000000-0000-4000-8000-000000000000", png_bytes())
    assert missing.status_code == 404
    assert not (media_root / "promotions" / "00000000-0000-4000-8000-000000000000").exists()


def test_an_oversized_picture_is_413(make_app, db_session, admin_h, media_root):
    application = make_app(DATABASE_URL=None, MEDIA_ROOT=media_root, MEDIA_MAX_IMAGE_BYTES=1000)
    application.dependency_overrides[get_db] = lambda: db_session
    small = TestClient(application)
    created = post_banner(small, admin_h).json()
    response = put_image(small, admin_h, created["id"], b"x" * 2000)
    assert (response.status_code, response.json()["code"]) == (413, "image_too_large")


def test_deleting_a_banner_removes_it_its_files_and_is_audited(
    client, admin_h, media_root, db_session
):
    created = post_banner(client, admin_h).json()
    put_image(client, admin_h, created["id"], png_bytes())
    assert banner_files(media_root, created["id"])
    url = f"/admin/promotions/banners/{created['id']}"

    assert client.delete(url, headers=admin_h).status_code == 204
    assert client.get(url, headers=admin_h).status_code == 404
    assert client.delete(url, headers=admin_h).status_code == 404
    assert banner_files(media_root, created["id"]) == []
    assert "banner.delete" in audit_actions(db_session, created["id"])


def test_members_see_only_live_banner_pictures_and_admins_see_all(
    client, admin_h, member_h, monkeypatch
):
    today = today_ist()
    live = post_banner(client, admin_h, title="Live").json()
    off = post_banner(client, admin_h, title="Off", is_active=False).json()
    yesterday, tomorrow = str(today - timedelta(days=1)), str(today + timedelta(days=1))
    ended = post_banner(client, admin_h, title="Ended", ends_on=yesterday).json()
    soon = post_banner(client, admin_h, title="Soon", starts_on=tomorrow).json()
    plain = post_banner(client, admin_h, title="Plain").json()  # live but without a picture
    for banner in (live, off, ended, soon):
        assert put_image(client, admin_h, banner["id"], png_bytes()).status_code == 200

    for size in ("thumb", "full"):
        shown = client.get(f"/media/banners/{live['id']}/{size}", headers=member_h)
        assert shown.status_code == 200
        for hidden in (off, ended, soon):
            url = f"/media/banners/{hidden['id']}/{size}"
            assert client.get(url, headers=member_h).status_code == 404
            assert client.get(url, headers=admin_h).status_code == 200
    assert client.get(f"/media/banners/{plain['id']}/full", headers=admin_h).status_code == 404
    unknown = "/media/banners/00000000-0000-4000-8000-000000000000/full"
    assert client.get(unknown, headers=member_h).status_code == 404
    assert client.get(f"/media/banners/{live['id']}/huge", headers=member_h).status_code == 422
    assert client.get(f"/media/banners/{live['id']}/full").status_code == 401


def test_members_cannot_use_the_promotion_admin_routes(client, member_h, make_product):
    product = make_product()
    calls = [
        client.get("/admin/promotions/banners", headers=member_h),
        client.post("/admin/promotions/banners", headers=member_h, json={"title": "x"}),
        client.get("/admin/promotions/featured", headers=member_h),
        client.post(
            "/admin/promotions/featured", headers=member_h,
            json={"product_id": str(product.id), "kind": "featured"},
        ),
        client.put(
            "/admin/promotions/banners/00000000-0000-4000-8000-000000000000/image",
            headers={**member_h, "Content-Type": "image/png"}, content=png_bytes(),
        ),
        client.delete(
            "/admin/promotions/banners/00000000-0000-4000-8000-000000000000", headers=member_h
        ),
    ]
    for response in calls:
        assert response.status_code == 403
        assert response.json()["code"] == "admin_required"
    assert client.get("/admin/promotions/banners").status_code == 401
