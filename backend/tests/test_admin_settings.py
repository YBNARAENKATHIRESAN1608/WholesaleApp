"""GET/PUT /admin/settings against a real test_ schema, plus the audit helper."""

from __future__ import annotations

from decimal import Decimal

import pytest
from sqlalchemy import select

from app.models.engagement import AuditLog, BusinessSettings
from app.services import audit

pytestmark = pytest.mark.db

VALID = {
    "legal_name": "Sri Ganesh Traders",
    "gstin": "33ABCDE1234F1Z5",
    "address": "12 Market Road, Chennai",
    "state_code": "33",
    "invoice_prefix": "INV",
    "alert_email": "owner@example.com",
    "low_stock_threshold": 10,
    "payment_timeout_minutes": 10,
}


@pytest.fixture
def admin_headers(make_profile, make_token):
    admin = make_profile(role="admin")
    return {"Authorization": f"Bearer {make_token(admin.id)}"}, admin


def _put(client, headers, **overrides):
    return client.put("/admin/settings", headers=headers, json={**VALID, **overrides})


def _loc_ends_with(response, field: str) -> bool:
    return any(error["loc"][-1] == field for error in response.json()["detail"])


def test_get_without_a_row_returns_defaults(db_client, admin_headers):
    headers, _ = admin_headers
    response = db_client.get("/admin/settings", headers=headers)
    assert response.status_code == 200
    body = response.json()
    assert body["legal_name"] is None
    assert body["gstin"] is None
    assert body["invoice_prefix"] == "INV"
    assert body["low_stock_threshold"] == 10
    assert body["payment_timeout_minutes"] == 10
    assert body["updated_at"] is None


def test_put_saves_and_get_returns_it(db_client, admin_headers):
    headers, _ = admin_headers
    response = _put(db_client, headers)
    assert response.status_code == 200
    saved = response.json()
    assert saved["state"] == "Tamil Nadu"
    assert saved["legal_name"] == "Sri Ganesh Traders"
    assert saved["updated_at"] is not None

    again = db_client.get("/admin/settings", headers=headers).json()
    assert again == saved


def test_put_normalises_gstin_and_prefix_and_blank_email(db_client, admin_headers):
    headers, _ = admin_headers
    response = _put(
        db_client, headers, gstin=" 33abcde1234f1z5 ", invoice_prefix="inv/24", alert_email="  "
    )
    assert response.status_code == 200
    body = response.json()
    assert body["gstin"] == "33ABCDE1234F1Z5"
    assert body["invoice_prefix"] == "INV/24"
    assert body["alert_email"] is None


@pytest.mark.parametrize(("minutes", "status"), [(9, 422), (1441, 422), (10, 200), (1440, 200)])
def test_payment_timeout_bounds(db_client, admin_headers, minutes, status):
    headers, _ = admin_headers
    response = _put(db_client, headers, payment_timeout_minutes=minutes)
    assert response.status_code == status
    if status == 422:
        assert _loc_ends_with(response, "payment_timeout_minutes")


@pytest.mark.parametrize(("level", "status"), [(-1, 422), (100001, 422), (0, 200), (100000, 200)])
def test_low_stock_bounds(db_client, admin_headers, level, status):
    headers, _ = admin_headers
    response = _put(db_client, headers, low_stock_threshold=level)
    assert response.status_code == status
    if status == 422:
        assert _loc_ends_with(response, "low_stock_threshold")


@pytest.mark.parametrize(
    ("overrides", "field"),
    [
        ({"gstin": "BADGSTIN"}, "gstin"),
        ({"gstin": "29ABCDE1234F1Z5"}, "gstin"),
        ({"state_code": "25"}, "state_code"),
        ({"invoice_prefix": "inv@1"}, "invoice_prefix"),
        ({"invoice_prefix": "ABCDEFGHIJK"}, "invoice_prefix"),
        ({"alert_email": "not-an-email"}, "alert_email"),
    ],
)
def test_invalid_details_are_refused(db_client, admin_headers, overrides, field):
    headers, _ = admin_headers
    response = _put(db_client, headers, **overrides)
    assert response.status_code == 422
    assert response.json()["code"] == "validation_error"
    assert _loc_ends_with(response, field)


def test_unknown_field_is_refused(db_client, admin_headers):
    headers, _ = admin_headers
    response = _put(db_client, headers, state="Goa")
    assert response.status_code == 422


def test_stale_expected_updated_at_is_a_conflict(db_client, db_session, admin_headers):
    headers, _ = admin_headers
    assert _put(db_client, headers).status_code == 200
    response = _put(
        db_client,
        headers,
        legal_name="Someone Else Ltd",
        expected_updated_at="2001-01-01T00:00:00Z",
    )
    assert response.status_code == 409
    assert response.json()["code"] == "changed_elsewhere"
    row = db_session.execute(select(BusinessSettings)).scalar_one()
    assert row.legal_name == "Sri Ganesh Traders"


def test_matching_expected_updated_at_is_accepted(db_client, admin_headers):
    headers, _ = admin_headers
    first = _put(db_client, headers).json()
    response = _put(
        db_client, headers, legal_name="Renamed", expected_updated_at=first["updated_at"]
    )
    assert response.status_code == 200
    assert response.json()["legal_name"] == "Renamed"


def test_every_save_writes_one_audit_row(db_client, db_session, admin_headers):
    headers, admin = admin_headers
    assert _put(db_client, headers).status_code == 200
    assert _put(db_client, headers, low_stock_threshold=25).status_code == 200
    rows = (
        db_session.execute(select(AuditLog).where(AuditLog.action == "settings.update"))
        .scalars()
        .all()
    )
    assert len(rows) == 2
    assert all(r.actor_id == admin.id and r.entity_type == "business_settings" for r in rows)
    rows.sort(key=lambda r: r.details["changed"].get("low_stock_threshold") == [10, 25])
    first, second = rows
    assert first.details["changed"]["legal_name"] == [None, "Sri Ganesh Traders"]
    assert first.details["changed"]["state"] == [None, "Tamil Nadu"]
    assert second.details["changed"] == {"low_stock_threshold": [10, 25]}


def test_audit_record_drops_secret_keys_and_converts_decimals(db_session):
    entry = audit.record(
        db_session,
        None,
        "test.action",
        "thing",
        "1",
        {"new_password": "x", "nested": {"api_token": "y", "ok": 1}, "price": Decimal("1.50")},
    )
    db_session.flush()
    assert entry.details == {"nested": {"ok": 1}, "price": "1.50"}


def test_changed_fields_lists_only_differences():
    result = audit.changed_fields({"a": 1, "b": 2}, {"a": 1, "b": 3})
    assert result == {"changed": {"b": [2, 3]}}


def test_member_is_refused(db_client, make_profile, make_token):
    member = make_profile(role="member")
    headers = {"Authorization": f"Bearer {make_token(member.id)}"}
    for response in (db_client.get("/admin/settings", headers=headers), _put(db_client, headers)):
        assert response.status_code == 403
        assert response.json()["code"] == "admin_required"


def test_no_token_is_unauthorised(db_client):
    assert db_client.get("/admin/settings").status_code == 401
    assert db_client.put("/admin/settings", json=VALID).status_code == 401
