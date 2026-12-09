"""The member catalogue API over the seeded catalogue, signed in as ramesh (CAT-01..CAT-04)."""

from __future__ import annotations

from uuid import UUID

import pytest
from sqlalchemy import func, select

from app.models import BusinessSettings, Category, Product, ProductImage, Profile
from app.seed import seed
from tests.test_deny_by_default import _api_routes, _methods

pytestmark = pytest.mark.db

ZERO_ID = "00000000-0000-4000-8000-000000000000"
STOCK_FIELD = "stock_qty"  # the exact-stock field name: it must never reach a member


@pytest.fixture
def seeded(db_session, local_auth_admin):
    seed(db_session, local_auth_admin, password_for=lambda username: "Seed-Pass-1234")
    ramesh = db_session.scalar(select(Profile).where(Profile.username == "ramesh"))
    ramesh.must_change_password = False
    db_session.flush()
    return ramesh


@pytest.fixture
def headers(seeded, make_token):
    return {"Authorization": f"Bearer {make_token(seeded.id)}"}


def _category(db_session, slug) -> Category:
    return db_session.scalar(select(Category).where(Category.slug == slug))


def _product(db_session, sku) -> Product:
    return db_session.scalar(select(Product).where(Product.sku == sku))


def _get(client, headers, path):
    response = client.get(path, headers=headers)
    assert STOCK_FIELD not in response.text, path
    return response


# ---- categories (CAT-01) ----------------------------------------------------------------------


def test_the_category_tree_is_in_sort_order_with_sub_categories(db_client, headers):
    response = _get(db_client, headers, "/categories")
    assert response.status_code == 200
    tree = response.json()
    assert [node["name"] for node in tree] == ["Beverages", "Staples", "Snacks"]
    assert [child["name"] for child in tree[0]["children"]] == ["Tea", "Coffee", "Juices"]
    assert [child["name"] for child in tree[1]["children"]] == [
        "Rice & Grains", "Flour", "Oils & Pulses",
    ]
    assert set(tree[0]) == {"id", "name", "slug", "icon", "sort_order", "children"}
    assert set(tree[0]["children"][0]) == {"id", "name", "slug", "icon", "sort_order"}


def test_a_hidden_sub_category_disappears(db_client, headers, db_session):
    _category(db_session, "coffee").is_active = False
    db_session.flush()
    tree = _get(db_client, headers, "/categories").json()
    assert [child["name"] for child in tree[0]["children"]] == ["Tea", "Juices"]


def test_a_hidden_parent_takes_its_sub_categories_with_it(db_client, headers, db_session):
    _category(db_session, "beverages").is_active = False
    db_session.flush()
    tree = _get(db_client, headers, "/categories").json()
    assert [node["name"] for node in tree] == ["Staples", "Snacks"]
    assert "Tea" not in str(tree)


# ---- the list (CAT-01, CAT-03) ----------------------------------------------------------------


def test_the_list_pages_20_by_default(db_client, headers):
    page = _get(db_client, headers, "/products").json()
    assert (page["page"], page["page_size"], page["total"]) == (1, 20, 16)
    assert len(page["items"]) == 16
    names = [item["name"] for item in page["items"]]
    assert names == sorted(names)


def test_paging_with_a_small_page_size(db_client, headers):
    last = _get(db_client, headers, "/products?page_size=5&page=4").json()
    assert last["total"] == 16
    assert len(last["items"]) == 1
    seen = []
    for number in (1, 2, 3, 4):
        seen += [
            item["sku"]
            for item in _get(db_client, headers, f"/products?page_size=5&page={number}").json()[
                "items"
            ]
        ]
    assert len(set(seen)) == 16
    assert _get(db_client, headers, "/products?page_size=5&page=5").json()["items"] == []
    assert db_client.get("/products?page_size=101", headers=headers).status_code == 422


def test_a_product_card_has_the_browse_fields(db_client, headers):
    items = _get(db_client, headers, "/products?q=basmati").json()["items"]
    card = items[0]
    assert set(card) == {
        "id", "sku", "name", "unit", "pack_size", "icon", "thumb_url", "price", "mrp",
        "gst_rate", "moq", "qty_step", "stock_status",
    }
    assert card["name"] == "Basmati Rice"
    assert card["price"] == "95.00"
    assert card["mrp"] == "120.00"
    assert card["gst_rate"] == "5.00"
    assert card["stock_status"] == "in_stock"
    assert card["thumb_url"] is None


def test_the_category_filter_of_a_parent_includes_its_sub_categories(
    db_client, headers, db_session
):
    staples = _category(db_session, "staples").id
    skus = {
        item["sku"]
        for item in _get(db_client, headers, f"/products?category_id={staples}").json()["items"]
    }
    assert skus == {"RIC-BAS", "RIC-SNA", "FLR-ATA", "OIL-SUN", "PUL-TOO"}
    rice = _category(db_session, "rice-grains").id
    only = _get(db_client, headers, f"/products?category_id={rice}").json()
    assert {item["sku"] for item in only["items"]} == {"RIC-BAS", "RIC-SNA"}


def test_a_typo_still_finds_basmati_rice_first(db_client, headers):
    items = _get(db_client, headers, "/products?q=basmti").json()["items"]
    assert items[0]["name"] == "Basmati Rice"


def test_a_prefix_finds_the_rice_skus(db_client, headers):
    items = _get(db_client, headers, "/products?q=RIC").json()["items"]
    assert {"RIC-BAS", "RIC-SNA"} <= {item["sku"] for item in items}
    assert {item["sku"] for item in items[:2]} == {"RIC-BAS", "RIC-SNA"}


def test_an_exact_sku_comes_first(db_client, headers):
    items = _get(db_client, headers, "/products?q=tea-250").json()["items"]
    assert items[0]["sku"] == "TEA-250"


def test_wildcards_are_matched_literally(db_client, headers, db_session):
    assert _get(db_client, headers, "/products?q=%25").json()["total"] == 0
    assert _get(db_client, headers, "/products?q=ri_").json()["total"] == 0
    assert _get(db_client, headers, "/products?q=%25%25%25").json()["total"] == 0
    _product(db_session, "RIC-BAS").name = "Basmati 100% Rice"
    db_session.flush()
    found = _get(db_client, headers, "/products?q=100%25").json()
    assert [item["sku"] for item in found["items"]] == ["RIC-BAS"]


def test_search_inside_a_category(db_client, headers, db_session):
    snacks = _category(db_session, "snacks").id
    none = _get(db_client, headers, f"/products?q=basmti&category_id={snacks}").json()
    assert none["total"] == 0


def test_a_long_search_is_422(db_client, headers):
    assert db_client.get(f"/products?q={'a' * 65}", headers=headers).status_code == 422


def test_search_text_that_looks_like_sql_is_just_text(db_client, headers):
    for q in ("'; DROP TABLE products; --", "a\\b", "Robert'); --"):
        response = _get(db_client, headers, f"/products?q={q}")
        assert response.status_code == 200, q
    assert _get(db_client, headers, "/products").json()["total"] == 16


# ---- detail (CAT-02, D-06, D-07) --------------------------------------------------------------


def test_the_detail_has_every_cat_02_field(db_client, headers, db_session):
    product = _product(db_session, "RIC-BAS")
    response = _get(db_client, headers, f"/products/{product.id}")
    assert response.status_code == 200
    body = response.json()
    assert body["id"] == str(product.id)
    assert body["name"] == "Basmati Rice"
    assert body["sku"] == "RIC-BAS"
    assert body["unit"] == "1 kg"
    assert body["pack_size"] == "Carton of 12"
    assert body["moq"] == 12
    assert body["qty_step"] == 12
    assert body["price"] == "95.00"
    assert body["mrp"] == "120.00"
    assert body["gst_rate"] == "5.00"
    assert body["hsn_code"] == "1006"
    assert body["category_name"] == "Rice & Grains"
    assert body["category_id"] == str(product.category_id)
    assert "description" in body
    assert body["stock_status"] == "in_stock"
    assert body["images"] == []
    assert body["thumb_url"] is None


def test_the_stock_status_follows_moq_and_the_saved_threshold(db_client, headers, db_session):
    product = _product(db_session, "RIC-BAS")  # moq 12, stock 500
    path = f"/products/{product.id}"
    assert _get(db_client, headers, path).json()["stock_status"] == "in_stock"

    product.stock_qty = 5
    db_session.flush()
    assert _get(db_client, headers, path).json()["stock_status"] == "out_of_stock"
    listed = _get(db_client, headers, "/products?q=RIC-BAS").json()["items"][0]
    assert listed["stock_status"] == "out_of_stock"

    product.stock_qty = 500
    db_session.scalar(select(BusinessSettings)).low_stock_threshold = 600
    db_session.flush()
    assert _get(db_client, headers, path).json()["stock_status"] == "low_stock"


def test_no_response_ever_contains_the_exact_stock(db_client, headers, db_session):
    product = _product(db_session, "RIC-BAS")
    for path in (
        "/categories",
        "/products",
        "/products?q=basmti",
        f"/products/{product.id}",
        f"/products/{ZERO_ID}",
    ):
        response = db_client.get(path, headers=headers)
        assert STOCK_FIELD not in response.text, path


def test_an_unknown_product_is_404(db_client, headers):
    response = db_client.get(f"/products/{ZERO_ID}", headers=headers)
    assert response.status_code == 404
    assert response.json()["code"] == "not_found"
    assert db_client.get("/products/not-a-uuid", headers=headers).status_code == 422


# ---- images (D-06) ----------------------------------------------------------------------------


def test_images_come_back_in_sort_order_with_media_urls(db_client, headers, db_session):
    product = _product(db_session, "RIC-BAS")
    second = ProductImage(
        product_id=product.id, full_path="b.jpg", thumb_path="bt.jpg", sort_order=2
    )
    first = ProductImage(
        product_id=product.id, full_path="a.jpg", thumb_path="at.jpg", sort_order=1
    )
    db_session.add_all([second, first])
    db_session.flush()

    body = _get(db_client, headers, f"/products/{product.id}").json()
    assert body["images"] == [
        {"thumb_url": f"/media/{first.id}/thumb", "full_url": f"/media/{first.id}/full"},
        {"thumb_url": f"/media/{second.id}/thumb", "full_url": f"/media/{second.id}/full"},
    ]
    assert body["thumb_url"] == f"/media/{first.id}/thumb"
    listed = _get(db_client, headers, "/products?q=RIC-BAS").json()["items"][0]
    assert listed["thumb_url"] == f"/media/{first.id}/thumb"
    other = _get(db_client, headers, "/products?q=TEA-250").json()["items"][0]
    assert other["thumb_url"] is None


# ---- hidden items (CAT-04) --------------------------------------------------------------------


def _assert_hidden(db_client, headers, db_session, product):
    skus = {item["sku"] for item in _get(db_client, headers, "/products").json()["items"]}
    assert product.sku not in skus
    assert _get(db_client, headers, "/products").json()["total"] == 15
    searched = _get(db_client, headers, f"/products?q={product.sku}").json()
    assert product.sku not in {item["sku"] for item in searched["items"]}
    response = db_client.get(f"/products/{product.id}", headers=headers)
    assert response.status_code == 404
    assert response.json()["code"] == "not_found"
    # the row is kept for old orders
    assert db_session.scalar(select(func.count()).select_from(Product)) == 16
    assert db_session.get(Product, product.id) is not None


def test_a_hidden_product_is_hidden_but_kept(db_client, headers, db_session):
    product = _product(db_session, "RIC-BAS")
    product.is_active = False
    db_session.flush()
    _assert_hidden(db_client, headers, db_session, product)


def test_a_product_in_a_hidden_sub_category_is_hidden(db_client, headers, db_session):
    product = _product(db_session, "FLR-ATA")  # the only product in Flour
    _category(db_session, "flour").is_active = False
    db_session.flush()
    _assert_hidden(db_client, headers, db_session, product)


def test_a_product_under_a_hidden_parent_is_hidden(db_client, headers, db_session):
    product = _product(db_session, "NAM-MIX")
    _category(db_session, "snacks").is_active = False  # the parent of Namkeen
    db_session.flush()
    skus = {item["sku"] for item in _get(db_client, headers, "/products").json()["items"]}
    assert not {"NAM-MIX", "NAM-BHU", "BIS-GLU", "BIS-CRM"} & skus
    response = db_client.get(f"/products/{product.id}", headers=headers)
    assert response.status_code == 404
    assert db_session.get(Product, product.id) is not None


def test_a_hidden_category_filter_is_empty(db_client, headers, db_session):
    flour = _category(db_session, "flour")
    flour.is_active = False
    db_session.flush()
    assert _get(db_client, headers, f"/products?category_id={flour.id}").json()["total"] == 0


# ---- access -----------------------------------------------------------------------------------


def test_an_admin_can_read_the_member_routes_too(db_client, make_profile, make_token, seeded):
    admin = make_profile(role="admin", username="owner")
    admin_headers = {"Authorization": f"Bearer {make_token(admin.id)}"}
    assert db_client.get("/categories", headers=admin_headers).status_code == 200
    assert db_client.get("/products", headers=admin_headers).status_code == 200


def test_no_token_is_401(db_client, seeded, db_session):
    product = _product(db_session, "RIC-BAS")
    for path in ("/categories", "/products", f"/products/{product.id}"):
        response = db_client.get(path)
        assert response.status_code == 401, path
        assert response.json()["code"] == "not_authenticated"


def test_a_temporary_password_holder_is_refused(db_client, make_token, seeded, db_session):
    seeded.must_change_password = True
    db_session.flush()
    token = {"Authorization": f"Bearer {make_token(seeded.id)}"}
    product = _product(db_session, "RIC-BAS")
    for path in ("/categories", "/products", f"/products/{product.id}"):
        response = db_client.get(path, headers=token)
        assert response.status_code == 403, path
        assert response.json()["code"] == "password_change_required"


def test_the_walker_sees_the_member_catalogue_routes(db_app):
    seen = {(m, r.path) for r in _api_routes(db_app) for m in _methods(r)}
    assert {
        ("GET", "/categories"),
        ("GET", "/products"),
        ("GET", "/products/{product_id}"),
    } <= seen


def test_the_seeded_member_is_the_demo_member(seeded):
    assert isinstance(seeded.id, UUID)
    assert seeded.role == "member"
