"""Admin categories and products: create, edit, hide, list, filter, search (CAT-05, CAT-06)."""

from __future__ import annotations

import re
from datetime import UTC, datetime, timedelta
from uuid import UUID

import pytest
from sqlalchemy import func, select

from app.models import BusinessSettings, Category, Product, StockMovement
from app.models.engagement import AuditLog
from app.seed import seed
from app.services.catalogue import slugify
from tests.test_deny_by_default import _api_routes, _methods

pytestmark = pytest.mark.db

ZERO_ID = "00000000-0000-4000-8000-000000000000"


@pytest.fixture
def admin(make_profile):
    return make_profile(role="admin", username="owner")


@pytest.fixture
def headers(admin, make_token):
    return {"Authorization": f"Bearer {make_token(admin.id)}"}


@pytest.fixture
def seeded(db_session, local_auth_admin):
    seed(db_session, local_auth_admin, password_for=lambda username: "Seed-Pass-1234")
    db_session.flush()


def _audit(db_session, action):
    return list(db_session.scalars(select(AuditLog).where(AuditLog.action == action)))


def _category_id(db_session, slug) -> UUID:
    return db_session.scalar(select(Category.id).where(Category.slug == slug))


def _product(db_session, sku) -> Product:
    return db_session.scalar(select(Product).where(Product.sku == sku))


# ---- slugs ------------------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("name", "expected"),
    [("Rice & Grains", "rice-grains"), ("  Tea  ", "tea"), ("Oils / Pulses 2", "oils-pulses-2")],
)
def test_slugify(name, expected):
    assert slugify(name) == expected


def test_a_name_without_latin_letters_gets_a_random_slug():
    assert re.fullmatch(r"cat-[0-9a-f]{6}", slugify("चावल"))


# ---- category create --------------------------------------------------------------------------


def test_create_a_top_level_category(db_client, headers, db_session, admin):
    response = db_client.post("/admin/categories", headers=headers, json={"name": "Rice & Grains"})
    assert response.status_code == 201
    body = response.json()
    assert body["slug"] == "rice-grains"
    assert body["parent_id"] is None
    assert body["sort_order"] == 0
    assert body["is_active"] is True
    assert body["has_children"] is False
    rows = _audit(db_session, "category.create")
    assert len(rows) == 1
    assert rows[0].actor_id == admin.id


def test_default_sort_order_is_the_highest_sibling_plus_one(db_client, headers):
    first = db_client.post(
        "/admin/categories", headers=headers, json={"name": "A", "sort_order": 7}
    )
    assert first.json()["sort_order"] == 7
    second = db_client.post("/admin/categories", headers=headers, json={"name": "B"})
    assert second.json()["sort_order"] == 8
    parent_id = first.json()["id"]
    child = db_client.post(
        "/admin/categories", headers=headers, json={"name": "A1", "parent_id": parent_id}
    )
    assert child.status_code == 201
    assert child.json()["sort_order"] == 0  # no sibling yet under this parent
    again = db_client.post(
        "/admin/categories", headers=headers, json={"name": "A2", "parent_id": parent_id}
    )
    assert again.json()["sort_order"] == 1


def test_a_slug_clash_is_409(db_client, headers):
    created = db_client.post("/admin/categories", headers=headers, json={"name": "Tea"})
    assert created.status_code == 201
    clash = db_client.post("/admin/categories", headers=headers, json={"name": "tea!"})
    assert clash.status_code == 409
    assert clash.json()["code"] == "slug_taken"


def test_a_sub_category_cannot_have_its_own_sub_category(db_client, headers):
    parent = db_client.post("/admin/categories", headers=headers, json={"name": "Parent"}).json()
    child = db_client.post(
        "/admin/categories", headers=headers, json={"name": "Child", "parent_id": parent["id"]}
    ).json()
    response = db_client.post(
        "/admin/categories", headers=headers, json={"name": "Grandchild", "parent_id": child["id"]}
    )
    assert response.status_code == 422
    assert response.json()["code"] == "category_depth"


def _product_in(db_client, headers, category_id: str, sku: str = "TST-1") -> None:
    response = db_client.post(
        "/admin/products",
        headers=headers,
        json={
            "sku": sku, "name": "Test", "category_id": category_id, "unit": "1 kg", "moq": 1,
            "qty_step": 1, "price": "10.00", "gst_rate": "5", "stock_qty": 0,
        },
    )
    assert response.status_code == 201, response.json()


def test_a_category_with_products_cannot_get_a_sub_category(db_client, headers, db_session):
    """WR-03: its products would sit in a non-leaf category and break every CSV import."""
    parent = db_client.post("/admin/categories", headers=headers, json={"name": "Parent"}).json()
    _product_in(db_client, headers, parent["id"])
    count = db_session.scalar(select(func.count()).select_from(Category))
    response = db_client.post(
        "/admin/categories", headers=headers, json={"name": "Child", "parent_id": parent["id"]}
    )
    assert response.status_code == 409
    assert response.json()["code"] == "category_has_products"
    assert db_session.scalar(select(func.count()).select_from(Category)) == count


def test_a_category_cannot_be_moved_under_a_category_with_products(
    db_client, headers, db_session
):
    parent = db_client.post("/admin/categories", headers=headers, json={"name": "Parent"}).json()
    other = db_client.post("/admin/categories", headers=headers, json={"name": "Other"}).json()
    _product_in(db_client, headers, parent["id"])
    response = db_client.patch(
        f"/admin/categories/{other['id']}", headers=headers, json={"parent_id": parent["id"]}
    )
    assert response.status_code == 409
    assert response.json()["code"] == "category_has_products"
    db_session.expire_all()
    assert db_session.get(Category, UUID(other["id"])).parent_id is None


def test_an_unknown_parent_is_a_validation_error(db_client, headers):
    response = db_client.post(
        "/admin/categories", headers=headers, json={"name": "Orphan", "parent_id": ZERO_ID}
    )
    assert response.status_code == 422
    assert response.json()["code"] == "validation_error"


@pytest.mark.parametrize(
    "body",
    [
        {"name": ""},
        {"name": "x" * 81},
        {"name": "ok", "surprise": 1},
        {"name": "ok", "sort_order": -1},
    ],
)
def test_invalid_category_input_is_422(db_client, headers, body):
    assert db_client.post("/admin/categories", headers=headers, json=body).status_code == 422


# ---- category edit ----------------------------------------------------------------------------


def _make_tree(db_client, headers):
    top = db_client.post("/admin/categories", headers=headers, json={"name": "Top"}).json()
    other = db_client.post("/admin/categories", headers=headers, json={"name": "Other"}).json()
    sub = db_client.post(
        "/admin/categories", headers=headers, json={"name": "Sub", "parent_id": top["id"]}
    ).json()
    return top, other, sub


def test_rename_keeps_the_slug_and_hide_works(db_client, headers, db_session):
    top, _other, _sub = _make_tree(db_client, headers)
    response = db_client.patch(
        f"/admin/categories/{top['id']}",
        headers=headers,
        json={"name": "Renamed", "is_active": False, "sort_order": 9, "icon": "🍚"},
    )
    assert response.status_code == 200
    body = response.json()
    assert (body["name"], body["slug"], body["is_active"], body["sort_order"], body["icon"]) == (
        "Renamed", "top", False, 9, "🍚",
    )
    assert body["has_children"] is True
    rows = _audit(db_session, "category.update")
    assert len(rows) == 1
    assert rows[0].details["changed"]["name"] == ["Top", "Renamed"]
    assert "slug" not in rows[0].details["changed"]

    back = db_client.patch(
        f"/admin/categories/{top['id']}", headers=headers, json={"is_active": True}
    )
    assert back.json()["is_active"] is True


def test_move_a_leaf_under_another_parent_and_back_to_top_level(db_client, headers):
    top, other, sub = _make_tree(db_client, headers)
    moved = db_client.patch(
        f"/admin/categories/{sub['id']}", headers=headers, json={"parent_id": other["id"]}
    )
    assert moved.status_code == 200
    assert moved.json()["parent_id"] == other["id"]
    lifted = db_client.patch(
        f"/admin/categories/{sub['id']}", headers=headers, json={"parent_id": None}
    )
    assert lifted.status_code == 200
    assert lifted.json()["parent_id"] is None


def test_a_category_with_sub_categories_cannot_get_a_parent(db_client, headers):
    top, other, _sub = _make_tree(db_client, headers)
    response = db_client.patch(
        f"/admin/categories/{top['id']}", headers=headers, json={"parent_id": other["id"]}
    )
    assert response.status_code == 422
    assert response.json()["code"] == "category_depth"


def test_a_category_cannot_be_its_own_parent(db_client, headers):
    top, _other, _sub = _make_tree(db_client, headers)
    response = db_client.patch(
        f"/admin/categories/{top['id']}", headers=headers, json={"parent_id": top["id"]}
    )
    assert response.status_code == 422
    assert response.json()["code"] == "category_depth"


def test_a_parent_must_be_top_level_when_editing_too(db_client, headers):
    _top, other, sub = _make_tree(db_client, headers)
    response = db_client.patch(
        f"/admin/categories/{other['id']}", headers=headers, json={"parent_id": sub["id"]}
    )
    assert response.status_code == 422
    assert response.json()["code"] == "category_depth"


def test_a_stale_category_edit_is_409(db_client, headers):
    top, _other, _sub = _make_tree(db_client, headers)
    stale = (datetime.now(UTC) - timedelta(days=1)).isoformat()
    response = db_client.patch(
        f"/admin/categories/{top['id']}",
        headers=headers,
        json={"name": "Late", "expected_updated_at": stale},
    )
    assert response.status_code == 409
    assert response.json()["code"] == "changed_elsewhere"
    fresh = db_client.patch(
        f"/admin/categories/{top['id']}",
        headers=headers,
        json={"name": "On time", "expected_updated_at": top["updated_at"]},
    )
    assert fresh.status_code == 200


def test_category_edit_rejects_clearing_required_fields_and_unknown_ones(db_client, headers):
    top, _other, _sub = _make_tree(db_client, headers)
    for body in ({"name": None}, {"is_active": None}, {"slug": "new"}):
        response = db_client.patch(f"/admin/categories/{top['id']}", headers=headers, json=body)
        assert response.status_code == 422, body
    missing = db_client.patch(f"/admin/categories/{ZERO_ID}", headers=headers, json={"name": "x"})
    assert missing.status_code == 404


def test_the_category_list_includes_hidden_ones_in_sort_order(db_client, headers):
    top, other, sub = _make_tree(db_client, headers)
    db_client.patch(f"/admin/categories/{other['id']}", headers=headers, json={"is_active": False})
    response = db_client.get("/admin/categories", headers=headers)
    assert response.status_code == 200
    rows = response.json()
    names = [row["name"] for row in rows]
    assert names == ["Top", "Sub", "Other"] or names == ["Sub", "Top", "Other"]
    by_name = {row["name"]: row for row in rows}
    assert by_name["Other"]["is_active"] is False
    assert by_name["Top"]["has_children"] is True
    assert by_name["Sub"]["has_children"] is False


# ---- product edit -----------------------------------------------------------------------------


@pytest.fixture
def rice(db_client, headers, seeded, db_session):
    return _product(db_session, "RIC-BAS")


def test_patch_changes_fields_and_audits_old_and_new(db_client, headers, rice, db_session):
    response = db_client.patch(
        f"/admin/products/{rice.id}",
        headers=headers,
        json={"name": "Basmati Rice Gold", "price": "99.50", "gst_rate": "12", "hsn_code": None},
    )
    assert response.status_code == 200
    body = response.json()
    assert body["name"] == "Basmati Rice Gold"
    assert body["price"] == "99.50"
    assert body["gst_rate"] == "12.00"
    assert body["hsn_code"] is None
    rows = _audit(db_session, "product.update")
    assert len(rows) == 1
    changed = rows[0].details["changed"]
    assert changed["name"] == ["Basmati Rice", "Basmati Rice Gold"]
    assert changed["price"] == ["95.00", "99.50"]
    assert changed["hsn_code"] == ["1006", None]
    assert set(changed) == {"name", "price", "gst_rate", "hsn_code"}


def test_a_no_op_patch_writes_no_audit_row(db_client, headers, rice, db_session):
    response = db_client.patch(f"/admin/products/{rice.id}", headers=headers, json={"moq": 12})
    assert response.status_code == 200
    assert _audit(db_session, "product.update") == []


def test_patch_cannot_change_stock(db_client, headers, rice, db_session):
    response = db_client.patch(
        f"/admin/products/{rice.id}", headers=headers, json={"stock_qty": 1}
    )
    assert response.status_code == 422
    assert db_session.get(Product, rice.id).stock_qty == 500
    movements = db_session.scalar(
        select(func.count()).select_from(StockMovement).where(StockMovement.product_id == rice.id)
    )
    assert movements == 1  # the seed's opening row only


def test_a_stale_product_edit_is_409(db_client, headers, rice):
    stale = (datetime.now(UTC) - timedelta(days=1)).isoformat()
    response = db_client.patch(
        f"/admin/products/{rice.id}",
        headers=headers,
        json={"name": "Late", "expected_updated_at": stale},
    )
    assert response.status_code == 409
    assert response.json()["code"] == "changed_elsewhere"
    current = db_client.get(f"/admin/products/{rice.id}", headers=headers).json()
    ok = db_client.patch(
        f"/admin/products/{rice.id}",
        headers=headers,
        json={"name": "On time", "expected_updated_at": current["updated_at"]},
    )
    assert ok.status_code == 200


def test_another_products_sku_is_409(db_client, headers, rice):
    response = db_client.patch(
        f"/admin/products/{rice.id}", headers=headers, json={"sku": "tea-250"}
    )
    assert response.status_code == 409
    assert response.json()["code"] == "sku_taken"
    same = db_client.patch(f"/admin/products/{rice.id}", headers=headers, json={"sku": "ric-bas"})
    assert same.status_code == 200  # its own SKU, different case


def test_a_lost_race_on_the_sku_during_edit_is_still_409(
    db_client, headers, rice, monkeypatch, db_session
):
    from app.services import catalogue

    monkeypatch.setattr(catalogue, "_sku_taken", lambda *a, **k: False)
    response = db_client.patch(
        f"/admin/products/{rice.id}", headers=headers, json={"sku": "TEA-250"}
    )
    assert response.status_code == 409
    assert response.json()["code"] == "sku_taken"
    assert db_session.scalar(select(func.count()).select_from(Product)) == 16


def test_moving_a_product_needs_a_leaf_category(db_client, headers, rice, db_session):
    parent = _category_id(db_session, "staples")
    response = db_client.patch(
        f"/admin/products/{rice.id}", headers=headers, json={"category_id": str(parent)}
    )
    assert response.status_code == 422
    assert response.json()["code"] == "category_not_leaf"
    flour = _category_id(db_session, "flour")
    ok = db_client.patch(
        f"/admin/products/{rice.id}", headers=headers, json={"category_id": str(flour)}
    )
    assert ok.status_code == 200
    assert ok.json()["category_name"] == "Flour"
    assert ok.json()["parent_category_name"] == "Staples"


def test_patch_rejects_clearing_required_fields(db_client, headers, rice):
    for body in ({"name": None}, {"price": None}, {"is_active": None}, {"sku": None}):
        response = db_client.patch(f"/admin/products/{rice.id}", headers=headers, json=body)
        assert response.status_code == 422, body
    missing = db_client.patch(f"/admin/products/{ZERO_ID}", headers=headers, json={"name": "x"})
    assert missing.status_code == 404


def test_a_hidden_product_stays_in_the_admin_list(db_client, headers, rice):
    response = db_client.patch(
        f"/admin/products/{rice.id}", headers=headers, json={"is_active": False}
    )
    assert response.json()["is_active"] is False
    listing = db_client.get("/admin/products?q=basmati", headers=headers).json()
    assert [item["sku"] for item in listing["items"]] == ["RIC-BAS"]
    assert listing["items"][0]["is_active"] is False
    hidden_only = db_client.get("/admin/products?is_active=false", headers=headers).json()
    assert hidden_only["total"] == 1
    shown_only = db_client.get("/admin/products?is_active=true", headers=headers).json()
    assert shown_only["total"] == 15


# ---- product list -----------------------------------------------------------------------------


def test_the_list_pages_25_by_default(db_client, headers, seeded):
    page = db_client.get("/admin/products", headers=headers).json()
    assert page["page_size"] == 25
    assert page["total"] == 16
    assert len(page["items"]) == 16
    names = [item["name"] for item in page["items"]]
    assert names == sorted(names)
    first = page["items"][0]
    assert {"stock_qty", "stock_status", "category_name", "parent_category_name"} <= set(first)
    assert first["thumb_url"] is None


def test_the_list_pages_stably(db_client, headers, seeded):
    seen = []
    for number in (1, 2, 3, 4):
        page = db_client.get(
            f"/admin/products?page={number}&page_size=5&sort=-price", headers=headers
        ).json()
        seen.extend(item["sku"] for item in page["items"])
    assert len(seen) == 16
    assert len(set(seen)) == 16
    prices = db_client.get("/admin/products?sort=-price&page_size=100", headers=headers).json()
    values = [float(item["price"]) for item in prices["items"]]
    assert values == sorted(values, reverse=True)


def test_a_typo_finds_the_product_first(db_client, headers, seeded):
    items = db_client.get("/admin/products?q=basmti", headers=headers).json()["items"]
    assert items[0]["name"] == "Basmati Rice"


def test_sku_prefix_search_and_literal_wildcards(db_client, headers, seeded):
    rice = db_client.get("/admin/products?q=RIC", headers=headers).json()
    assert {item["sku"] for item in rice["items"]} >= {"RIC-BAS", "RIC-SNA"}
    assert db_client.get("/admin/products?q=%25", headers=headers).json()["total"] == 0
    assert db_client.get("/admin/products?q=ri_", headers=headers).json()["total"] == 0
    exact = db_client.get("/admin/products?q=tea-250", headers=headers).json()["items"]
    assert exact[0]["sku"] == "TEA-250"


def test_category_filter_includes_the_sub_categories_of_a_parent(
    db_client, headers, seeded, db_session
):
    parent = _category_id(db_session, "staples")
    items = db_client.get(f"/admin/products?category_id={parent}", headers=headers).json()
    assert {item["sku"] for item in items["items"]} == {
        "RIC-BAS", "RIC-SNA", "FLR-ATA", "OIL-SUN", "PUL-TOO",
    }
    leaf = _category_id(db_session, "flour")
    only = db_client.get(f"/admin/products?category_id={leaf}", headers=headers).json()
    assert [item["sku"] for item in only["items"]] == ["FLR-ATA"]


def test_stock_filters_follow_the_saved_threshold(db_client, headers, seeded, db_session):
    tea = _product(db_session, "TEA-250")  # moq 12
    coffee = _product(db_session, "COF-INS")  # moq 6
    tea.stock_qty = 11  # below moq: out
    coffee.stock_qty = 8  # at or above moq, at or below 10: low
    db_session.flush()
    out = db_client.get("/admin/products?stock=out", headers=headers).json()
    assert [item["sku"] for item in out["items"]] == ["TEA-250"]
    assert out["items"][0]["stock_status"] == "out_of_stock"
    low = db_client.get("/admin/products?stock=low", headers=headers).json()
    assert [item["sku"] for item in low["items"]] == ["COF-INS"]
    assert low["items"][0]["stock_status"] == "low_stock"

    db_session.scalar(select(BusinessSettings)).low_stock_threshold = 600
    db_session.flush()
    low = db_client.get("/admin/products?stock=low", headers=headers).json()
    assert low["total"] == 15  # everyone else (500) is now low; TEA-250 is out
    assert db_client.get("/admin/products?stock=out", headers=headers).json()["total"] == 1


def test_unsafe_or_unknown_list_parameters_are_422(db_client, headers, seeded):
    for query in (
        "sort=name;drop",
        "sort=stock",
        "sort=-",
        "page_size=101",
        "page_size=0",
        "page=0",
        "stock=high",
        "category_id=not-a-uuid",
        "is_active=maybe",
    ):
        response = db_client.get(f"/admin/products?{query}", headers=headers)
        assert response.status_code == 422, query


def test_every_allow_listed_sort_works(db_client, headers, seeded):
    for key in ("name", "sku", "price", "stock_qty", "updated_at"):
        for prefix in ("", "-"):
            response = db_client.get(f"/admin/products?sort={prefix}{key}", headers=headers)
            assert response.status_code == 200, key


def test_an_explicit_sort_beats_relevance(db_client, headers, seeded):
    items = db_client.get("/admin/products?q=rice&sort=-price", headers=headers).json()["items"]
    prices = [float(item["price"]) for item in items]
    assert prices == sorted(prices, reverse=True)


# ---- access -----------------------------------------------------------------------------------


def test_a_member_is_refused_on_each_new_route(db_client, make_profile, make_token):
    member = make_profile(role="member")
    member_headers = {"Authorization": f"Bearer {make_token(member.id)}"}
    for method, path in (
        ("GET", "/admin/categories"),
        ("POST", "/admin/categories"),
        ("PATCH", f"/admin/categories/{ZERO_ID}"),
        ("GET", "/admin/products"),
        ("PATCH", f"/admin/products/{ZERO_ID}"),
    ):
        kwargs = {"json": {}} if method in {"POST", "PATCH"} else {}
        response = db_client.request(method, path, headers=member_headers, **kwargs)
        assert response.status_code == 403, (method, path)
        assert response.json()["code"] == "admin_required"


def test_the_walker_sees_the_new_routes(db_app):
    seen = {(m, r.path) for r in _api_routes(db_app) for m in _methods(r)}
    assert {
        ("GET", "/admin/categories"),
        ("POST", "/admin/categories"),
        ("PATCH", "/admin/categories/{category_id}"),
        ("GET", "/admin/products"),
        ("PATCH", "/admin/products/{product_id}"),
    } <= seen
