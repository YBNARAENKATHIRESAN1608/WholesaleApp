"""Stock status rule, product creation with opening stock, and stock adjustments (STK-01, D-09)."""

from __future__ import annotations

from datetime import datetime, timedelta
from decimal import Decimal
from uuid import UUID

import pytest
from sqlalchemy import func, select

from app.models import Category, Product, StockMovement
from app.models.engagement import AuditLog
from app.services.catalogue import stock_status

# ---- the D-21 rule (no database) --------------------------------------------------------------


@pytest.mark.parametrize(
    ("stock", "moq", "threshold", "expected"),
    [
        (9, 10, 10, "out_of_stock"),
        (10, 10, 10, "low_stock"),
        (11, 10, 10, "in_stock"),
        (5, 1, 10, "low_stock"),
        (0, 1, 10, "out_of_stock"),
        (500, 12, 10, "in_stock"),
    ],
)
def test_stock_status_boundaries(stock, moq, threshold, expected):
    assert stock_status(stock, moq, threshold) == expected


# ---- database tests ---------------------------------------------------------------------------

db = pytest.mark.db


@pytest.fixture
def admin(make_profile):
    return make_profile(role="admin", username="owner")


@pytest.fixture
def admin_headers(admin, make_token):
    return {"Authorization": f"Bearer {make_token(admin.id)}"}


@pytest.fixture
def categories(db_session):
    parent = Category(slug="grocery", name="Grocery")
    db_session.add(parent)
    db_session.flush()
    child = Category(slug="rice", name="Rice", parent_id=parent.id)
    db_session.add(child)
    db_session.flush()
    return parent, child


def product_body(category_id, **overrides):
    body = {
        "sku": "RIC-001",
        "name": "Test Rice",
        "category_id": str(category_id),
        "unit": "1 kg",
        "moq": 12,
        "qty_step": 12,
        "price": "95.00",
        "gst_rate": "5",
        "stock_qty": 0,
    }
    body.update(overrides)
    return body


@pytest.fixture
def create(db_client, admin_headers, categories):
    def _create(**overrides):
        return db_client.post(
            "/admin/products",
            headers=admin_headers,
            json=product_body(categories[1].id, **overrides),
        )

    return _create


def _movements(db_session, product_id):
    return list(
        db_session.scalars(
            select(StockMovement)
            .where(StockMovement.product_id == UUID(str(product_id)))
            .order_by(StockMovement.created_at, StockMovement.id)
        )
    )


def _audit_count(db_session, action):
    stmt = select(func.count()).select_from(AuditLog).where(AuditLog.action == action)
    return db_session.scalar(stmt)


@db
def test_create_with_opening_stock_records_a_movement_and_an_audit_row(
    create, db_session, admin
):
    response = create(stock_qty=5)
    assert response.status_code == 201
    body = response.json()
    assert body["stock_qty"] == 5
    assert body["stock_status"] == "out_of_stock"  # 5 < moq 12
    assert body["price"] == "95.00"
    assert body["gst_rate"] == "5.00"
    assert body["images"] == []
    assert body["thumb_url"] is None
    assert body["category_name"] == "Rice"
    assert body["parent_category_name"] == "Grocery"

    moves = _movements(db_session, body["id"])
    assert len(moves) == 1
    assert (moves[0].change, moves[0].stock_after, moves[0].reason) == (5, 5, "admin_set")
    assert moves[0].actor_id == admin.id
    assert _audit_count(db_session, "product.create") == 1


@db
def test_create_with_zero_stock_writes_no_movement(create, db_session):
    body = create().json()
    assert _movements(db_session, body["id"]) == []


@db
def test_the_new_product_can_be_read_back(create, db_client, admin_headers):
    product_id = create(stock_qty=40).json()["id"]
    response = db_client.get(f"/admin/products/{product_id}", headers=admin_headers)
    assert response.status_code == 200
    assert response.json()["sku"] == "RIC-001"
    missing = db_client.get(
        "/admin/products/00000000-0000-4000-8000-000000000000", headers=admin_headers
    )
    assert missing.status_code == 404
    assert missing.json()["code"] == "not_found"


@db
def test_a_product_cannot_go_into_a_category_that_has_sub_categories(
    db_client, admin_headers, categories
):
    response = db_client.post(
        "/admin/products", headers=admin_headers, json=product_body(categories[0].id)
    )
    assert response.status_code == 422
    assert response.json()["code"] == "category_not_leaf"


@db
def test_an_unknown_category_is_a_validation_error(db_client, admin_headers):
    response = db_client.post(
        "/admin/products",
        headers=admin_headers,
        json=product_body("00000000-0000-4000-8000-000000000000"),
    )
    assert response.status_code == 422
    assert response.json()["code"] == "validation_error"


@db
def test_a_duplicate_sku_is_409(create):
    assert create().status_code == 201
    again = create(sku="ric-001")
    assert again.status_code == 409
    assert again.json()["code"] == "sku_taken"


@db
def test_a_lost_race_on_the_unique_sku_is_still_409(create, monkeypatch, db_session):
    from app.services import catalogue

    assert create().status_code == 201
    monkeypatch.setattr(catalogue, "_sku_taken", lambda *a, **k: False)
    again = create()
    assert again.status_code == 409
    assert again.json()["code"] == "sku_taken"
    # the earlier work in the same session survived the failed insert
    assert db_session.scalar(select(func.count()).select_from(Product)) == 1


@db
def test_gst_rate_bounds(create):
    assert create(sku="GST-40", gst_rate="40").status_code == 201
    assert create(sku="GST-405", gst_rate="40.5").status_code == 422
    assert create(sku="GST-NEG", gst_rate="-1").status_code == 422


@db
@pytest.mark.parametrize(
    "overrides",
    [
        {"sku": "bad sku!"},
        {"hsn_code": "12"},
        {"moq": 0},
        {"price": "-1"},
        {"price": "1.234"},
        {"name": "   "},
        {"surprise": "x"},
    ],
)
def test_invalid_product_input_is_422(create, overrides):
    assert create(**overrides).status_code == 422


@db
@pytest.mark.parametrize(
    "reason", ["new_delivery", "damaged", "returned", "count_correction", "other"]
)
def test_an_add_adjustment_writes_a_movement_for_every_reason(
    create, db_client, admin_headers, db_session, admin, reason
):
    product_id = create(stock_qty=10).json()["id"]
    response = db_client.post(
        f"/admin/products/{product_id}/stock-adjustments",
        headers=admin_headers,
        json={"mode": "add", "quantity": 20, "reason": reason, "note": "  pallet 7  "},
    )
    assert response.status_code == 200
    body = response.json()
    assert body["stock_qty"] == 30
    assert body["stock_status"] == "in_stock"
    assert body["movement"]["change"] == 20
    assert body["movement"]["actor_username"] == "owner"

    last = _movements(db_session, product_id)[-1]
    assert (last.change, last.stock_after, last.reason) == (20, 30, reason)
    assert last.actor_id == admin.id
    assert last.note == "pallet 7"
    assert db_session.get(Product, UUID(product_id)).stock_qty == 30
    assert _audit_count(db_session, "stock.adjust") == 1


@db
def test_remove_more_than_in_stock_is_409_and_writes_nothing(
    create, db_client, admin_headers, db_session
):
    product_id = create(stock_qty=10).json()["id"]
    before = len(_movements(db_session, product_id))
    response = db_client.post(
        f"/admin/products/{product_id}/stock-adjustments",
        headers=admin_headers,
        json={"mode": "remove", "quantity": 11, "reason": "damaged"},
    )
    assert response.status_code == 409
    assert response.json()["code"] == "stock_negative"
    assert db_session.get(Product, UUID(product_id)).stock_qty == 10
    assert len(_movements(db_session, product_id)) == before
    assert _audit_count(db_session, "stock.adjust") == 0


@db
def test_remove_exactly_the_stock_reaches_zero(create, db_client, admin_headers):
    product_id = create(stock_qty=10).json()["id"]
    response = db_client.post(
        f"/admin/products/{product_id}/stock-adjustments",
        headers=admin_headers,
        json={"mode": "remove", "quantity": 10, "reason": "damaged"},
    )
    assert response.status_code == 200
    assert response.json()["stock_qty"] == 0
    assert response.json()["stock_status"] == "out_of_stock"
    assert response.json()["movement"]["change"] == -10


@db
def test_set_to_the_current_value_is_refused(create, db_client, admin_headers, db_session):
    product_id = create(stock_qty=10).json()["id"]
    response = db_client.post(
        f"/admin/products/{product_id}/stock-adjustments",
        headers=admin_headers,
        json={"mode": "set", "quantity": 10, "reason": "count_correction"},
    )
    assert response.status_code == 422
    assert response.json()["code"] == "stock_unchanged"
    assert len(_movements(db_session, product_id)) == 1


@db
def test_set_to_zero_writes_a_negative_change(create, db_client, admin_headers, db_session):
    product_id = create(stock_qty=10).json()["id"]
    response = db_client.post(
        f"/admin/products/{product_id}/stock-adjustments",
        headers=admin_headers,
        json={"mode": "set", "quantity": 0, "reason": "count_correction"},
    )
    assert response.status_code == 200
    assert response.json()["movement"]["change"] == -10
    assert response.json()["movement"]["stock_after"] == 0
    assert db_session.get(Product, UUID(product_id)).stock_qty == 0


@db
def test_set_to_a_higher_count(create, db_client, admin_headers):
    product_id = create(stock_qty=10).json()["id"]
    response = db_client.post(
        f"/admin/products/{product_id}/stock-adjustments",
        headers=admin_headers,
        json={"mode": "set", "quantity": 300, "reason": "count_correction"},
    )
    assert response.json()["movement"]["change"] == 290
    assert response.json()["stock_status"] == "in_stock"


@db
def test_an_adjustment_returns_the_version_before_and_after(
    create, db_client, admin_headers, db_session
):
    """CR-02: the edit page moves its version on only when nobody else changed the product."""
    product_id = create(stock_qty=10).json()["id"]
    loaded = db_client.get(f"/admin/products/{product_id}", headers=admin_headers).json()
    response = db_client.post(
        f"/admin/products/{product_id}/stock-adjustments",
        headers=admin_headers,
        json={"mode": "add", "quantity": 5, "reason": "new_delivery"},
    )
    body = response.json()
    assert body["previous_updated_at"] == loaded["updated_at"]
    db_session.expire_all()
    product = db_session.get(Product, UUID(product_id))
    assert datetime.fromisoformat(body["updated_at"]) == product.updated_at


@db
def test_an_adjustment_after_someone_elses_edit_reports_their_version(
    create, db_client, admin_headers, db_session
):
    product_id = create(stock_qty=10).json()["id"]
    loaded = db_client.get(f"/admin/products/{product_id}", headers=admin_headers).json()
    # Another admin saves the product after this page loaded it. (One test is one transaction,
    # so the database clock does not move: the version is moved on by hand.)
    product = db_session.get(Product, UUID(product_id))
    product.price = Decimal("99.00")
    product.updated_at = product.updated_at + timedelta(seconds=1)
    db_session.flush()
    edited = product.updated_at

    response = db_client.post(
        f"/admin/products/{product_id}/stock-adjustments",
        headers=admin_headers,
        json={"mode": "add", "quantity": 5, "reason": "new_delivery"},
    )
    previous = datetime.fromisoformat(response.json()["previous_updated_at"])
    assert previous == edited
    assert previous != datetime.fromisoformat(loaded["updated_at"])


@db
@pytest.mark.parametrize(
    "body",
    [
        {"mode": "add", "quantity": 5, "reason": "seed"},
        {"mode": "add", "quantity": 5, "reason": "order_placed"},
        {"mode": "add", "quantity": 0, "reason": "other"},
        {"mode": "remove", "quantity": 0, "reason": "other"},
        {"mode": "add", "quantity": -5, "reason": "other"},
        {"mode": "add", "quantity": 1_000_001, "reason": "other"},
        {"mode": "multiply", "quantity": 5, "reason": "other"},
        {"mode": "add", "quantity": 5},
        {"mode": "add", "quantity": 5, "reason": "other", "note": "x" * 501},
        {"mode": "add", "quantity": 5, "reason": "other", "surprise": 1},
    ],
)
def test_invalid_adjustments_are_422(create, db_client, admin_headers, db_session, body):
    product_id = create(stock_qty=10).json()["id"]
    response = db_client.post(
        f"/admin/products/{product_id}/stock-adjustments", headers=admin_headers, json=body
    )
    assert response.status_code == 422
    assert db_session.get(Product, UUID(product_id)).stock_qty == 10


@db
def test_adjusting_an_unknown_product_is_404(db_client, admin_headers):
    response = db_client.post(
        "/admin/products/00000000-0000-4000-8000-000000000000/stock-adjustments",
        headers=admin_headers,
        json={"mode": "add", "quantity": 5, "reason": "other"},
    )
    assert response.status_code == 404


@db
def test_stock_movements_are_listed_newest_first_with_the_actor(
    create, db_client, admin_headers
):
    product_id = create(stock_qty=10).json()["id"]
    for mode, quantity, reason in (
        ("add", 5, "new_delivery"),
        ("remove", 3, "damaged"),
        ("set", 50, "count_correction"),
    ):
        response = db_client.post(
            f"/admin/products/{product_id}/stock-adjustments",
            headers=admin_headers,
            json={"mode": mode, "quantity": quantity, "reason": reason},
        )
        assert response.status_code == 200
    listing = db_client.get(f"/admin/products/{product_id}/stock-movements", headers=admin_headers)
    assert listing.status_code == 200
    page = listing.json()
    assert page["total"] == 4
    assert page["page_size"] == 10
    assert [item["reason"] for item in page["items"]] == [
        "count_correction",
        "damaged",
        "new_delivery",
        "admin_set",
    ]
    assert page["items"][0]["stock_after"] == 50
    assert all(item["actor_username"] == "owner" for item in page["items"])

    second = db_client.get(
        f"/admin/products/{product_id}/stock-movements?page=2&page_size=3", headers=admin_headers
    ).json()
    assert [item["reason"] for item in second["items"]] == ["admin_set"]


@db
def test_stock_movements_of_an_unknown_product_is_404(db_client, admin_headers):
    response = db_client.get(
        "/admin/products/00000000-0000-4000-8000-000000000000/stock-movements",
        headers=admin_headers,
    )
    assert response.status_code == 404


@db
def test_a_member_is_refused_on_every_new_route(db_client, make_profile, make_token):
    member = make_profile(role="member")
    headers = {"Authorization": f"Bearer {make_token(member.id)}"}
    pid = "00000000-0000-4000-8000-000000000000"
    calls = [
        ("POST", "/admin/products", {"json": {}}),
        ("GET", f"/admin/products/{pid}", {}),
        ("POST", f"/admin/products/{pid}/stock-adjustments", {"json": {}}),
        ("GET", f"/admin/products/{pid}/stock-movements", {}),
    ]
    for method, path, kwargs in calls:
        response = db_client.request(method, path, headers=headers, **kwargs)
        assert response.status_code == 403, (method, path)
        assert response.json()["code"] == "admin_required"


@db
def test_money_stays_exact(create, db_client, admin_headers):
    body = create(price="0.10", mrp="0.30", gst_rate="12.50").json()
    assert body["price"] == "0.10"
    assert body["mrp"] == "0.30"
    assert body["gst_rate"] == "12.50"
    assert Decimal(body["price"]) + Decimal("0.20") == Decimal("0.30")
