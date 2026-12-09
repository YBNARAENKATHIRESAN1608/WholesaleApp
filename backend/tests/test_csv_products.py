"""Product CSV export and import: round trip, validation and all-or-nothing (CAT-07, D-10..D-12)."""

from __future__ import annotations

import csv
import io
import re
from datetime import UTC, datetime, timedelta

import pytest
from sqlalchemy import func, select

from app.models import Category, Product, StockMovement
from app.models.engagement import AuditLog
from app.routers.admin_csv import export_file_name
from app.seed import seed
from app.services import csv_products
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


@pytest.mark.parametrize(
    ("utc", "name"),
    [
        (datetime(2026, 12, 9, 9, 0, tzinfo=UTC), "products-20261209-1430.csv"),
        (datetime(2026, 12, 9, 18, 45, tzinfo=UTC), "products-20261210-0015.csv"),  # next day
        (datetime(2027, 3, 31, 18, 29, tzinfo=UTC), "products-20270331-2359.csv"),
    ],
)
def test_export_file_name_has_the_india_date_and_time(utc, name):
    assert export_file_name(utc) == name


def test_two_exports_a_minute_apart_get_different_names():
    first = datetime(2026, 12, 9, 9, 0, tzinfo=UTC)
    assert export_file_name(first) != export_file_name(first + timedelta(minutes=1))


def test_export_downloads_every_product_as_utf8_with_a_bom(db_client, headers, seeded, db_session):
    response = db_client.get(EXPORT, headers=headers)
    assert response.status_code == 200
    assert response.headers["content-type"] == "text/csv; charset=utf-8"
    assert re.fullmatch(
        r'attachment; filename="products-\d{8}-\d{4}\.csv"',
        response.headers["content-disposition"],
    )
    assert response.content.startswith(BOM)
    lines = response.content[len(BOM):].decode("utf-8").split("\r\n")
    assert lines[0] == (
        "sku,name,category_slug,description,unit,pack_size,hsn_code,moq,qty_step,"
        "price,mrp,gst_rate,stock_qty,is_active,version"
    )
    rows = _rows(response.content)
    assert len(rows) == 17
    assert [r[0] for r in rows[1:]] == sorted(r[0] for r in rows[1:])
    rice = next(dict(zip(rows[0], r, strict=True)) for r in rows[1:] if r[0] == "RIC-BAS")
    assert rice["hsn_code"] == "1006"
    assert rice["price"] == "95.00"
    assert rice["category_slug"] == "rice-grains"
    assert rice["is_active"] == "true"
    assert rice["version"] == csv_products.version_text(_product(db_session, "RIC-BAS").updated_at)


def test_export_includes_hidden_products(db_client, headers, seeded, db_session):
    _product(db_session, "TEA-250").is_active = False
    db_session.flush()
    rows = _rows(_export(db_client, headers))
    assert len(rows) == 17
    tea = next(r for r in rows if r[0] == "TEA-250")
    assert tea[rows[0].index("is_active")] == "false"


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
    assert body["changes"] == []
    assert body["changes_truncated"] is False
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


def test_stock_above_a_million_round_trips(db_client, headers, seeded, db_session):
    """WR-02: an adjustment can take stock up to 1,000,000,000, so import must accept it too."""
    _product(db_session, "TEA-250").stock_qty = 1_000_000_000
    _product(db_session, "TEA-GRN").stock_qty = 5_000_000
    db_session.flush()
    data = _export(db_client, headers)
    before = _snapshot(db_session)
    body = _post(db_client, headers, data, dry_run=False).json()
    assert body["valid"] is True, body["errors"]
    assert body["applied"]["unchanged"] == 16
    assert _snapshot(db_session)["products"] == before["products"]

    raised = _with_cell(data, "TEA-GRN", "stock_qty", "6000000")
    body = _post(db_client, headers, raised, dry_run=False).json()
    assert body["applied"]["stock_changes"] == 1
    db_session.expire_all()
    assert _product(db_session, "TEA-GRN").stock_qty == 6_000_000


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
    tea_stock = _product(db_session, "TEA-250").stock_qty
    before = _snapshot(db_session)
    response = _post(db_client, headers, data, dry_run=True)
    assert response.status_code == 200
    body = response.json()
    assert body["valid"] is True
    assert body["summary"] == {"create": 1, "update": 2, "unchanged": 14}
    assert "applied" not in body
    assert _snapshot(db_session) == before
    # The owner sees every stock and price change, old to new, before importing.
    changes = {change["sku"]: change for change in body["changes"]}
    assert set(changes) == {"RIC-BAS", "TEA-250", "NEW-001"}
    assert changes["RIC-BAS"]["action"] == "update"
    assert changes["RIC-BAS"]["fields"] == [{"field": "price", "old": "95.00", "new": "99.00"}]
    assert changes["TEA-250"]["fields"] == [
        {"field": "stock_qty", "old": str(tea_stock), "new": "480"}
    ]
    assert changes["NEW-001"]["action"] == "create"
    assert changes["NEW-001"]["fields"] == [
        {"field": "price", "old": None, "new": "50.00"},
        {"field": "stock_qty", "old": None, "new": "24"},
    ]
    assert body["changes_truncated"] is False


def _with_cell(data: bytes, sku: str, column: str, value: str) -> bytes:
    rows = _rows(data)
    header = rows[0]
    for row in rows[1:]:
        if row[0] == sku:
            row[header.index(column)] = value
    return _to_csv(rows)


def test_a_file_exported_before_a_change_in_the_app_is_refused(
    db_client, headers, seeded, db_session
):
    """CR-01: an old export must never undo a stock adjustment or price edit made since."""
    data = _with_cell(_export(db_client, headers), "RIC-BAS", "price", "99.00")
    tea = _product(db_session, "TEA-250")
    # Someone changes TEA-250 in the app after the download (one test is one transaction, so
    # the database clock does not move: the version is moved on by hand).
    tea.stock_qty = tea.stock_qty + 5
    tea.updated_at = tea.updated_at + timedelta(seconds=1)
    db_session.flush()
    body = _refused(db_client, headers, db_session, data)
    error = _only_error(body)
    assert (error["column"], error["code"]) == ("version", "changed_since_export")
    assert error["message"] == (
        "This product was changed in the app after you downloaded the file. "
        "Download a fresh file and re-apply your edits."
    )
    db_session.expire_all()
    assert str(_product(db_session, "RIC-BAS").price) == "95.00"


def test_a_version_older_than_the_product_is_refused(db_client, headers, seeded, db_session):
    data = _with_cell(
        _export(db_client, headers), "TEA-250", "version", "2000-01-01T00:00:00.000000+00:00"
    )
    error = _only_error(_refused(db_client, headers, db_session, data))
    assert (error["column"], error["code"]) == ("version", "changed_since_export")


def test_an_existing_product_without_a_version_is_refused(
    db_client, headers, seeded, db_session
):
    data = _with_cell(_export(db_client, headers), "TEA-250", "version", "")
    error = _only_error(_refused(db_client, headers, db_session, data))
    assert (error["column"], error["code"]) == ("version", "version_required")


@pytest.mark.parametrize("version", ["yesterday", "2026-12-09 10:00:00", "9" * 41])
def test_a_version_that_was_not_exported_is_refused(
    db_client, headers, seeded, db_session, version
):
    data = _with_cell(_export(db_client, headers), "TEA-250", "version", version)
    error = _only_error(_refused(db_client, headers, db_session, data))
    assert (error["column"], error["code"]) == ("version", "invalid_version")


def test_a_file_of_new_products_needs_no_version_column(db_client, headers, seeded, header):
    without = [name for name in header if name != "version"]
    row = [cell for name, cell in zip(header, _row(header), strict=True) if name != "version"]
    body = _post(db_client, headers, _to_csv([without, row]), dry_run=False).json()
    assert body["valid"] is True
    assert body["applied"]["created"] == 1


def test_a_change_saved_between_the_check_and_the_lock_is_not_overwritten(
    db_client, headers, seeded, db_session, monkeypatch
):
    data = _with_cell(_export(db_client, headers), "TEA-250", "stock_qty", "480")
    settings = db_client.app.state.settings
    checked = csv_products.check_products_csv(db_session, data, settings)
    assert checked.valid
    tea = _product(db_session, "TEA-250")
    tea.stock_qty = 7
    tea.updated_at = tea.updated_at + timedelta(seconds=1)
    db_session.flush()
    monkeypatch.setattr(csv_products, "check_products_csv", lambda *args: checked)
    before = _snapshot(db_session)
    response = _post(db_client, headers, data, dry_run=False)
    assert response.status_code == 409
    assert response.json()["code"] == "changed_elsewhere"
    assert _snapshot(db_session) == before
    assert _product(db_session, "TEA-250").stock_qty == 7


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

    # WR-06: one row per changed or created product, with the values before and after.
    def rows(action):
        found = db_session.scalars(select(AuditLog).where(AuditLog.action == action)).all()
        return {row.details["sku"]: row for row in found}

    updates = rows("product.import_update")
    assert set(updates) == {"RIC-BAS", "TEA-250"}
    rice = updates["RIC-BAS"]
    assert rice.actor_id == admin.id
    assert rice.entity_id == str(_product(db_session, "RIC-BAS").id)
    assert rice.details["changed"] == {"price": ["95.00", "99.00"]}
    assert updates["TEA-250"].details["changed"] == {"stock_qty": [old_stock, 480]}
    creates = rows("product.import_create")
    assert set(creates) == {"NEW-001"}
    assert creates["NEW-001"].details["changed"]["price"] == [None, "50.00"]
    assert creates["NEW-001"].details["changed"]["stock_qty"] == [None, 24]
    assert _snapshot(db_session)["audits"] == audits_before + 4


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


# ---- bad files: whole-file refusals ----------------------------------------------------------


@pytest.fixture
def header() -> list[str]:
    return [
        "sku", "name", "category_slug", "description", "unit", "pack_size", "hsn_code", "moq",
        "qty_step", "price", "mrp", "gst_rate", "stock_qty", "is_active", "version",
    ]


def _row(header, **overrides) -> list[str]:
    """A valid new-product row, with the given cells replaced."""
    cells = {
        "sku": "NEW-001", "name": "New Tea", "category_slug": "tea", "description": "",
        "unit": "500 g", "pack_size": "", "hsn_code": "", "moq": "1", "qty_step": "1",
        "price": "50.00", "mrp": "", "gst_rate": "5", "stock_qty": "24", "is_active": "true",
        "version": "",
    }
    cells.update(overrides)
    return [cells[name] for name in header]


def _refused(db_client, headers, db_session, data: bytes) -> dict:
    """The same refusal from the dry run and from apply, and apply changed nothing."""
    before = _snapshot(db_session)
    dry = _post(db_client, headers, data, dry_run=True)
    assert dry.status_code == 200
    body = dry.json()
    assert body["valid"] is False
    applied = _post(db_client, headers, data, dry_run=False)
    assert applied.status_code == 422
    refusal = applied.json()
    assert refusal["code"] == "csv_invalid"
    assert refusal["valid"] is False
    assert refusal["errors"] == body["errors"]
    assert refusal["truncated"] == body["truncated"]
    assert _snapshot(db_session) == before
    return body


def _only_error(body: dict) -> dict:
    assert len(body["errors"]) == 1, body["errors"]
    return body["errors"][0]


def test_a_file_that_is_not_utf8_is_refused(db_client, headers, seeded, db_session, header):
    data = _to_csv([header, _row(header, name="Caf\u00e9 Tea")]).decode("utf-8").encode("cp1252")
    error = _only_error(_refused(db_client, headers, db_session, data))
    assert (error["row"], error["code"]) == (1, "not_utf8")
    assert "UTF-8" in error["message"]


def test_a_semicolon_separated_file_is_refused(db_client, headers, seeded, db_session, header):
    data = (";".join(header) + "\r\n" + ";".join(_row(header)) + "\r\n").encode("utf-8")
    error = _only_error(_refused(db_client, headers, db_session, data))
    assert (error["row"], error["code"]) == (1, "semicolon_separated")


def test_wrong_column_names_list_what_is_missing_and_unknown(
    db_client, headers, seeded, db_session, header
):
    renamed = ["colour" if name == "price" else name for name in header]
    data = _to_csv([renamed, _row(header)])
    error = _only_error(_refused(db_client, headers, db_session, data))
    assert (error["row"], error["code"]) == (1, "header_mismatch")
    assert error["missing"] == ["price"]
    assert error["unknown"] == ["colour"]


def test_column_order_is_free(db_client, headers, seeded, header):
    flipped = list(reversed(header))
    row = list(reversed(_row(header)))
    body = _post(db_client, headers, _to_csv([flipped, row]), dry_run=True).json()
    assert body["valid"] is True
    assert body["summary"] == {"create": 1, "update": 0, "unchanged": 0}


def test_too_many_rows_is_refused(db_client, headers, seeded, db_session, header):
    rows = [_row(header, sku=f"BULK-{n}") for n in range(5001)]
    error = _only_error(_refused(db_client, headers, db_session, _to_csv([header, *rows])))
    assert error["code"] == "too_many_rows"
    assert "5,000" in error["message"]


def test_exactly_the_row_limit_is_accepted(db_client, headers, seeded, header):
    rows = [_row(header, sku=f"BULK-{n}") for n in range(5000)]
    body = _post(db_client, headers, _to_csv([header, *rows]), dry_run=True).json()
    assert body["valid"] is True
    assert body["summary"]["create"] == 5000


@pytest.mark.parametrize("data", [b"", b"\xef\xbb\xbf", b"\r\n\r\n"])
def test_an_empty_file_is_refused(db_client, headers, seeded, db_session, data):
    error = _only_error(_refused(db_client, headers, db_session, data))
    assert error["code"] == "empty_file"


def test_a_file_with_only_a_header_is_refused(db_client, headers, seeded, db_session, header):
    error = _only_error(_refused(db_client, headers, db_session, _to_csv([header])))
    assert error["code"] == "empty_file"


def test_an_unreadable_file_is_refused(db_client, headers, seeded, db_session, header):
    data = _to_csv([header, _row(header)]).replace(b"New Tea", b"New\x00Tea")
    error = _only_error(_refused(db_client, headers, db_session, data))
    assert error["code"] == "unreadable"


def test_a_file_over_two_mebibytes_is_413(db_client, headers, seeded):
    limit = 2 * 1024 * 1024
    response = _post(db_client, headers, b"a" * (limit + 1), dry_run=True)
    assert response.status_code == 413
    assert response.json()["code"] == "csv_too_large"
    assert _post(db_client, headers, b"a" * limit, dry_run=True).status_code == 200


def test_another_content_type_is_415(db_client, headers, seeded):
    response = _post(db_client, headers, b"{}", dry_run=True, content_type="application/json")
    assert response.status_code == 415
    assert response.json()["code"] == "unsupported_csv"


def test_a_charset_on_the_content_type_is_fine(db_client, headers, seeded, header):
    data = _to_csv([header, _row(header)])
    response = _post(db_client, headers, data, dry_run=True, content_type="text/csv; charset=utf-8")
    assert response.status_code == 200
    assert response.json()["valid"] is True


# ---- bad files: row rules ---------------------------------------------------------------------


@pytest.mark.parametrize(
    ("overrides", "column", "code"),
    [
        ({"sku": ""}, "sku", "required"),
        ({"sku": "AB C"}, "sku", "invalid_sku"),
        ({"name": ""}, "name", "required"),
        ({"name": "x" * 201}, "name", "too_long"),
        ({"description": "x" * 2001}, "description", "too_long"),
        ({"unit": ""}, "unit", "required"),
        ({"unit": "x" * 41}, "unit", "too_long"),
        ({"pack_size": "x" * 81}, "pack_size", "too_long"),
        ({"category_slug": ""}, "category_slug", "required"),
        ({"category_slug": "nope"}, "category_slug", "unknown_category"),
        ({"moq": "0"}, "moq", "invalid_number"),
        ({"moq": "1.5"}, "moq", "invalid_number"),
        ({"moq": "-3"}, "moq", "invalid_number"),
        ({"qty_step": "0"}, "qty_step", "invalid_number"),
        ({"qty_step": "1000001"}, "qty_step", "invalid_number"),
        ({"stock_qty": "-1"}, "stock_qty", "invalid_number"),
        ({"stock_qty": "2.5"}, "stock_qty", "invalid_number"),
        # WR-01: a cell far longer than any limit is a row error, not a 500.
        ({"moq": "9" * 5000}, "moq", "invalid_number"),
        ({"qty_step": "9" * 5000}, "qty_step", "invalid_number"),
        ({"stock_qty": "9" * 5000}, "stock_qty", "invalid_number"),
        ({"stock_qty": "12345678901"}, "stock_qty", "invalid_number"),
        ({"stock_qty": "1000000001"}, "stock_qty", "invalid_number"),
        ({"price": "abc"}, "price", "invalid_money"),
        ({"price": "1e3"}, "price", "invalid_money"),
        ({"price": "NaN"}, "price", "invalid_money"),
        ({"price": "Infinity"}, "price", "invalid_money"),
        ({"price": "-5"}, "price", "invalid_money"),
        ({"price": "12.345"}, "price", "invalid_money"),
        ({"price": ""}, "price", "required"),
        ({"mrp": "abc"}, "mrp", "invalid_money"),
        ({"gst_rate": "41"}, "gst_rate", "invalid_gst"),
        ({"gst_rate": "abc"}, "gst_rate", "invalid_gst"),
        ({"gst_rate": "-1"}, "gst_rate", "invalid_gst"),
        ({"hsn_code": "12AB"}, "hsn_code", "invalid_hsn"),
        ({"hsn_code": "12"}, "hsn_code", "invalid_hsn"),
        ({"hsn_code": "123456789"}, "hsn_code", "invalid_hsn"),
        ({"is_active": "maybe"}, "is_active", "invalid_bool"),
        ({"is_active": ""}, "is_active", "required"),
        ({"stock_qty": ""}, "stock_qty", "stock_required"),
    ],
)
def test_a_bad_cell_is_reported_with_row_column_and_code_and_nothing_is_imported(
    db_client, headers, seeded, db_session, header, overrides, column, code
):
    data = _to_csv([header, _row(header, **overrides)])
    error = _only_error(_refused(db_client, headers, db_session, data))
    assert (error["row"], error["column"], error["code"]) == (2, column, code)
    assert error["message"]
    assert _product(db_session, "NEW-001") is None


def test_a_category_with_sub_categories_is_refused(db_client, headers, seeded, db_session, header):
    parent = db_session.scalar(select(Category.slug).where(Category.parent_id.is_(None)).limit(1))
    data = _to_csv([header, _row(header, category_slug=parent)])
    error = _only_error(_refused(db_client, headers, db_session, data))
    assert (error["column"], error["code"]) == ("category_slug", "category_not_leaf")


def test_a_repeated_sku_is_reported_on_the_second_row_naming_the_first(
    db_client, headers, seeded, db_session, header
):
    data = _to_csv([header, _row(header), _row(header, name="Other"), _row(header, sku="x-9")])
    body = _refused(db_client, headers, db_session, data)
    error = _only_error(body)
    assert (error["row"], error["column"], error["code"]) == (3, "sku", "duplicate_sku")
    assert "row 2" in error["message"]


def test_the_sku_is_matched_in_upper_case(db_client, headers, seeded, db_session, header):
    version = csv_products.version_text(_product(db_session, "TEA-250").updated_at)
    data = _to_csv(
        [header, _row(header, sku="tea-250", name="Premium Tea", stock_qty="", version=version)]
    )
    body = _post(db_client, headers, data, dry_run=True).json()
    assert body["summary"]["create"] == 0
    assert body["summary"]["update"] + body["summary"]["unchanged"] == 1


def test_a_row_with_the_wrong_number_of_cells_is_refused(
    db_client, headers, seeded, db_session, header
):
    short = _row(header)[:-1]
    error = _only_error(_refused(db_client, headers, db_session, _to_csv([header, short])))
    assert (error["row"], error["code"]) == (2, "column_count")


def test_every_bad_row_is_reported_and_row_numbers_are_spreadsheet_rows(
    db_client, headers, seeded, db_session, header
):
    rows = [
        _row(header, sku="OK-1"),
        [""] * len(header),  # a blank row is skipped but still counts as a row
        _row(header, sku="OK-2", price="abc"),
        _row(header, sku="OK-3", moq="0", gst_rate="99"),
    ]
    body = _refused(db_client, headers, db_session, _to_csv([header, *rows]))
    assert [(e["row"], e["column"], e["code"]) for e in body["errors"]] == [
        (4, "price", "invalid_money"),
        (5, "moq", "invalid_number"),
        (5, "gst_rate", "invalid_gst"),
    ]


def test_more_than_200_problems_are_cut_off_and_marked_truncated(
    db_client, headers, seeded, db_session, header
):
    rows = [_row(header, sku=f"BAD-{n}", moq="0") for n in range(250)]
    body = _refused(db_client, headers, db_session, _to_csv([header, *rows]))
    assert len(body["errors"]) == 200
    assert body["truncated"] is True
    assert body["errors"][0]["row"] == 2


def test_formatted_money_is_accepted(db_client, headers, seeded, db_session, header):
    data = _to_csv([header, _row(header, price="\u20b91,234.50", mrp=" 1,500 ")])
    assert _post(db_client, headers, data, dry_run=False).status_code == 200
    db_session.expire_all()
    product = _product(db_session, "NEW-001")
    assert str(product.price) == "1234.50"
    assert str(product.mrp) == "1500.00"


def test_a_three_digit_hsn_is_padded_with_a_warning_not_an_error(
    db_client, headers, seeded, db_session, header
):
    data = _to_csv([header, _row(header, hsn_code="902")])
    dry = _post(db_client, headers, data, dry_run=True).json()
    assert dry["valid"] is True
    assert dry["warnings"] == [
        {"row": 2, "column": "hsn_code", "message": "hsn_code: 902 was changed to 0902."}
    ]
    assert _post(db_client, headers, data, dry_run=False).status_code == 200
    db_session.expire_all()
    assert _product(db_session, "NEW-001").hsn_code == "0902"


def test_a_blank_stock_keeps_the_stock_of_an_existing_product(
    db_client, headers, seeded, db_session, header
):
    before_stock = _product(db_session, "TEA-250").stock_qty
    before = _snapshot(db_session)
    rows = _rows(_export(db_client, headers))
    for row in rows[1:]:
        row[header.index("stock_qty")] = ""
    body = _post(db_client, headers, _to_csv(rows), dry_run=False).json()
    assert body["applied"]["unchanged"] == 16
    assert body["applied"]["stock_changes"] == 0
    after = _snapshot(db_session)
    assert after["products"] == before["products"]
    assert after["movements"] == before["movements"]
    assert _product(db_session, "TEA-250").stock_qty == before_stock


# ---- spreadsheet formulas and apostrophes -----------------------------------------------------


def test_a_formula_looking_name_is_written_with_an_apostrophe_and_read_back_without(
    db_client, headers, seeded, db_session, header
):
    data = _to_csv([header, _row(header, name="'=SUM(A1)")])
    assert _post(db_client, headers, data, dry_run=False).status_code == 200
    db_session.expire_all()
    assert _product(db_session, "NEW-001").name == "=SUM(A1)"
    exported = {r[0]: r for r in _rows(_export(db_client, headers))}
    assert exported["NEW-001"][1] == "'=SUM(A1)"


@pytest.mark.parametrize("name", ["=x", "+x", "-x", "@x", "\tx", "\uff1dx", "\uff0bx", "\uff0dx"])
def test_every_dangerous_prefix_is_neutralised_and_round_trips(
    db_client, headers, seeded, db_session, name
):
    _product(db_session, "TEA-250").name = name
    db_session.flush()
    data = _export(db_client, headers)
    exported = {r[0]: r for r in _rows(data)}
    assert exported["TEA-250"][1] == "'" + name
    before = _snapshot(db_session)
    body = _post(db_client, headers, data, dry_run=True).json()
    assert body["summary"] == {"create": 0, "update": 0, "unchanged": 16}
    assert _post(db_client, headers, data, dry_run=False).status_code == 200
    assert _snapshot(db_session)["products"] == before["products"]


def test_names_that_start_with_an_apostrophe_round_trip_exactly(
    db_client, headers, seeded, db_session
):
    _product(db_session, "TEA-250").name = "'=x"
    _product(db_session, "TEA-GRN").name = "'abc"
    db_session.flush()
    data = _export(db_client, headers)
    exported = {r[0]: r for r in _rows(data)}
    assert exported["TEA-250"][1] == "''=x"
    assert exported["TEA-GRN"][1] == "''abc"

    body = _post(db_client, headers, data, dry_run=True).json()
    assert body["summary"] == {"create": 0, "update": 0, "unchanged": 16}
    assert _post(db_client, headers, data, dry_run=False).status_code == 200
    db_session.expire_all()
    assert _product(db_session, "TEA-250").name == "'=x"
    assert _product(db_session, "TEA-GRN").name == "'abc"


def test_ordinary_text_is_not_changed_by_export(db_client, headers, seeded):
    exported = {r[0]: r for r in _rows(_export(db_client, headers))}
    assert exported["TEA-250"][1] == "Premium Tea"
