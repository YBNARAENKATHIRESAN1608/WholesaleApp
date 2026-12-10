"""GET /home: the contract the app's Home screen reads (Research Pattern 12)."""

from __future__ import annotations

import pytest

pytestmark = pytest.mark.db


def test_home_has_its_final_shape_with_empty_phase_4_parts(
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


def test_home_needs_a_login(db_client):
    response = db_client.get("/home")
    assert response.status_code == 401
