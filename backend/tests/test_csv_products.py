"""Product CSV export and import: round trip, validation and all-or-nothing (CAT-07, D-10..D-12)."""

from __future__ import annotations

import csv
import io
import re

import pytest
from sqlalchemy import func, select

from app.models import Category, Product, StockMovement
from app.models.engagement import AuditLog
from app.seed import seed
from tests.test_deny_by_default import _api_routes, _methods

pytestmark = pytest.mark.db

BOM = b"\xef\xbb\xbf"
EXPORT = "/admin/products/export.csv"
IMPORT = "/admin/products/import"


@pytest.fixture
def admin(make_profile):
    return make_profile(role="admin", username="owner")


@pytest.fixture
def headers(admin, make_token):
    return {"Authorization": f"Bearer {make_token(admin.id)}"}


@pytest.fixture
def member_headers(make_profile, make_token):
    member = make_profile(role="member", username="retailer")
    return {"Authorization": f"Bearer {make_token(member.id)}"}


@pytest.fixture
def seeded(db_session, local_auth_admin):
    seed(db_session, local_auth_admin, password_for=lambda username: "Seed-Pass-1234")
    db_session.flush()


def _product(db_session, sku) -> Product:
    return db_session.scalar(select(Product).where(Product.sku == sku))


def _snapshot(db_session) -> dict:
    """Everything an import could change, to prove a refused or dry-run file changed nothing."""
    db_session.expire_all()
    products = db_session.execute(
        select(Product.sku, Product.name, Product.price, Product.stock_qty, Product.updated_at)
        .order_by(Product.sku)
    ).all()
    return {
        "products": [tuple(row) for row in products],
        "movements": db_session.scalar(select(func.count()).select_from(StockMovement)),
        "audits": db_session.scalar(select(func.count()).select_from(AuditLog)),
    }


def _export(db_client, headers) -> bytes:
    response = db_client.get(EXPORT, headers=headers)
    assert response.status_code == 200
    return response.content


def _rows(data: bytes) -> list[list[str]]:
    return list(csv.reader(io.StringIO(data.decode("utf-8-sig"), newline="")))


def _to_csv(rows: list[list[str]]) -> bytes:
    buffer = io.StringIO(newline="")
    csv.writer(buffer).writerows(rows)
    return buffer.getvalue().encode("utf-8")


def _post(db_client, headers, data: bytes, *, dry_run: bool, content_type="text/csv"):
    return db_client.post(
        f"{IMPORT}?dry_run={'true' if dry_run else 'false'}",
        content=data,
        headers={**headers, "Content-Type": content_type},
    )


# ---- export ------------------------------------------------------------------------------------


def test_export_downloads_every_product_as_utf8_with_a_bom(db_client, headers, seeded):
    response = db_client.get(EXPORT, headers=headers)
    assert response.status_code == 200
    assert response.headers["content-type"] == "text/csv; charset=utf-8"
    assert re.fullmatch(
        r'attachment; filename="products-\d{8}\.csv"', response.headers["content-disposition"]
    )
    assert response.content.startswith(BOM)
    lines = response.content[len(BOM):].decode("utf-8").split("\r\n")
    assert lines[0] == (
        "sku,name,category_slug,description,unit,pack_size,hsn_code,moq,qty_step,"
        "price,mrp,gst_rate,stock_qty,is_active"
    )
    rows = _rows(response.content)
    assert len(rows) == 17
    assert [r[0] for r in rows[1:]] == sorted(r[0] for r in rows[1:])
    rice = next(dict(zip(rows[0], r, strict=True)) for r in rows[1:] if r[0] == "RIC-BAS")
    assert rice["hsn_code"] == "1006"
    assert rice["price"] == "95.00"
    assert rice["category_slug"] == "rice-grains"
    assert rice["is_active"] == "true"


def test_export_includes_hidden_products(db_client, headers, seeded, db_session):
    _product(db_session, "TEA-250").is_active = False
    db_session.flush()
    rows = _rows(_export(db_client, headers))
    assert len(rows) == 17
    tea = next(r for r in rows if r[0] == "TEA-250")
    assert tea[-1] == "false"


# ---- round trip ----------------------------------------------------------------------------------


def test_exporting_then_importing_the_same_file_changes_nothing(
    db_client, headers, seeded, db_session
):
    data = _export(db_client, headers)
    before = _snapshot(db_session)

    dry = _post(db_client, headers, data, dry_run=True)
    assert dry.status_code == 200
    body = dry.json()
    assert body["valid"] is True
    assert body["errors"] == []
    assert body["summary"] == {"create": 0, "update": 0, "unchanged": 16}
    assert _snapshot(db_session) == before

    applied = _post(db_client, headers, data, dry_run=False)
    assert applied.status_code == 200
    assert applied.json()["applied"] == {
        "created": 0, "updated": 0, "unchanged": 16, "stock_changes": 0,
    }
    after = _snapshot(db_session)
    # Nothing in the products or the stock ledger moved; only the import itself is audited.
    assert after["products"] == before["products"]
    assert after["movements"] == before["movements"]
    assert after["audits"] == before["audits"] + 1


def _edited(data: bytes) -> bytes:
    rows = _rows(data)
    header = rows[0]
    for row in rows[1:]:
        cells = dict(zip(header, row, strict=True))
        if cells["sku"] == "RIC-BAS":
            row[header.index("price")] = "99.00"
        if cells["sku"] == "TEA-250":
            row[header.index("stock_qty")] = "480"
    new = dict.fromkeys(header, "")
    new.update(
        sku="NEW-001", name="New Tea", category_slug="tea", unit="500 g", moq="1", qty_step="1",
        price="50.00", gst_rate="5", stock_qty="24", is_active="true",
    )
    rows.append([new[name] for name in header])
    return _to_csv(rows)


def test_a_dry_run_reports_creates_and_updates_without_changing_anything(
    db_client, headers, seeded, db_session
):
    data = _edited(_export(db_client, headers))
    before = _snapshot(db_session)
    response = _post(db_client, headers, data, dry_run=True)
    assert response.status_code == 200
    body = response.json()
    assert body["valid"] is True
    assert body["summary"] == {"create": 1, "update": 2, "unchanged": 14}
    assert "applied" not in body
    assert _snapshot(db_session) == before


def test_apply_creates_updates_writes_movements_and_one_audit_row(
    db_client, headers, seeded, db_session, admin
):
    data = _edited(_export(db_client, headers))
    old_stock = _product(db_session, "TEA-250").stock_qty
    audits_before = _snapshot(db_session)["audits"]

    response = _post(db_client, headers, data, dry_run=False)
    assert response.status_code == 200
    body = response.json()
    assert body["applied"] == {"created": 1, "updated": 2, "unchanged": 14, "stock_changes": 2}

    db_session.expire_all()
    assert str(_product(db_session, "RIC-BAS").price) == "99.00"
    tea = _product(db_session, "TEA-250")
    assert tea.stock_qty == 480
    new = _product(db_session, "NEW-001")
    assert new is not None
    assert new.stock_qty == 24
    assert new.category_id == db_session.scalar(select(Category.id).where(Category.slug == "tea"))

    tea_moves = list(
        db_session.scalars(
            select(StockMovement).where(
                StockMovement.product_id == tea.id, StockMovement.reason == "csv_import"
            )
        )
    )
    assert [(m.change, m.stock_after, m.actor_id) for m in tea_moves] == [
        (480 - old_stock, 480, admin.id)
    ]
    new_moves = list(
        db_session.scalars(select(StockMovement).where(StockMovement.product_id == new.id))
    )
    assert [(m.change, m.stock_after, m.reason, m.actor_id) for m in new_moves] == [
        (24, 24, "csv_import", admin.id)
    ]

    audits = list(db_session.scalars(select(AuditLog).where(AuditLog.action == "product.import")))
    assert len(audits) == 1
    assert audits[0].actor_id == admin.id
    assert audits[0].details == {"created": 1, "updated": 2, "unchanged": 14, "stock_changes": 2}
    assert _snapshot(db_session)["audits"] == audits_before + 1


# ---- access ------------------------------------------------------------------------------------


def test_a_member_is_refused_on_both_csv_routes(db_client, member_headers, seeded):
    assert db_client.get(EXPORT, headers=member_headers).status_code == 403
    response = _post(db_client, member_headers, b"sku\r\n", dry_run=True)
    assert response.status_code == 403


def test_no_token_is_401_on_both_csv_routes(db_client, seeded):
    assert db_client.get(EXPORT).status_code == 401
    response = db_client.post(IMPORT, content=b"x", headers={"Content-Type": "text/csv"})
    assert response.status_code == 401


def test_the_csv_routes_exist_and_export_is_not_taken_by_the_product_detail_route(
    db_client, headers, seeded
):
    app = db_client.app
    seen = {(m, r.path) for r in _api_routes(app) for m in _methods(r)}
    assert ("GET", EXPORT) in seen
    assert ("POST", IMPORT) in seen
    assert db_client.get(EXPORT, headers=headers).status_code == 200  # not 422 from {product_id}
