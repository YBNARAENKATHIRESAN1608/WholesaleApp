"""GET /home: the contract the app's Home screen reads (Research Pattern 12)."""

from __future__ import annotations

from decimal import Decimal

import pytest

from app.models import FeaturedProduct, Promotion

pytestmark = pytest.mark.db


def test_home_with_nothing_promoted_has_its_four_keys_and_empty_promotions(
    db_client, make_member, member_headers, make_product
):
    make_product()  # creates an active parent and leaf category
    headers = member_headers(make_member())

    response = db_client.get("/home", headers=headers)
    assert response.status_code == 200, response.text
    home = response.json()
    assert set(home) == {"banners", "product_of_the_day", "featured", "categories"}
    assert home["banners"] == []
    assert home["product_of_the_day"] is None
    assert home["featured"] == []
    assert home["categories"], "the category tree is filled"
    assert home["categories"] == db_client.get("/categories", headers=headers).json()


def test_home_has_its_final_shape_with_filled_values(
    db_client, db_session, make_member, member_headers, make_product
):
    day = make_product(name="Day Tea", unit="1 kg", price=Decimal("120.00"))
    other = make_product(name="Side Rice", price=Decimal("80.00"))
    db_session.add_all(
        [
            FeaturedProduct(product_id=day.id, kind="product_of_day", discount_label="Today"),
            FeaturedProduct(product_id=other.id, kind="featured"),
            Promotion(
                title="Banner", image_path="promotions/x/y-full.webp",
                link_type="product", link_product_id=other.id,
            ),
            Promotion(title="No picture yet"),  # never shown: it has no image
        ]
    )
    db_session.flush()
    headers = member_headers(make_member())

    home = db_client.get("/home", headers=headers).json()
    assert set(home) == {"banners", "product_of_the_day", "featured", "categories"}
    assert [b["title"] for b in home["banners"]] == ["Banner"]
    assert set(home["banners"][0]) == {
        "id", "title", "subtitle", "image_url", "link_type", "link_id", "link_name",
    }
    assert home["banners"][0]["link_name"] == "Side Rice"
    assert home["product_of_the_day"]["name"] == "Day Tea"
    assert home["product_of_the_day"]["discount_label"] == "Today"
    assert home["product_of_the_day"]["price"] == "120.00"
    assert [c["name"] for c in home["featured"]] == ["Side Rice"]
    assert home["featured"][0]["discount_label"] is None
    assert home["categories"] == db_client.get("/categories", headers=headers).json()


def test_home_needs_a_login(db_client):
    response = db_client.get("/home")
    assert response.status_code == 401
