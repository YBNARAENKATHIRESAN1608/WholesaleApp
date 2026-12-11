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
from app.models import FeaturedProduct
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
