"""Account lifecycle through /admin/members against a real test_ schema (AUTH-01, 04, 05)."""

from __future__ import annotations

import json
import logging
import re
from uuid import UUID

import pytest
from sqlalchemy import select

from app.models import Profile
from app.models.engagement import AuditLog
from app.services.auth_admin import member_email
from tests.test_deny_by_default import _api_routes, _methods

pytestmark = pytest.mark.db

TEMP_RE = re.compile(r"^[A-HJ-NP-Za-km-z2-9]{4}-[A-HJ-NP-Za-km-z2-9]{4}-[A-HJ-NP-Za-km-z2-9]{4}$")

MEMBER = {
    "username": "lakshmi.stores",
    "role": "member",
    "business_name": "Lakshmi Stores",
    "contact_name": "Lakshmi",
    "phone": "98765 43210",
    "address": "5 Main Street, Madurai",
    "state_code": "33",
    "gstin": "33ABCDE1234F1Z5",
}


@pytest.fixture
def admin(make_profile):
    return make_profile(role="admin")


@pytest.fixture
def admin_headers(admin, make_token):
    return {"Authorization": f"Bearer {make_token(admin.id)}"}


def _create(client, headers, **overrides):
    return client.post("/admin/members", headers=headers, json={**MEMBER, **overrides})


def _loc_ends_with(response, field: str) -> bool:
    return any(error["loc"][-1] == field for error in response.json()["detail"])


# ---- create -----------------------------------------------------------------------------------


def test_create_member_returns_the_temporary_password_once(
    db_client, admin_headers, db_session, local_auth_admin
):
    response = _create(db_client, admin_headers)
    assert response.status_code == 201
    assert response.headers["Cache-Control"] == "no-store"
    body = response.json()
    temp = body["temporary_password"]
    assert TEMP_RE.match(temp)

    member = body["member"]
    assert member["username"] == "lakshmi.stores"
    assert member["role"] == "member"
    assert member["must_change_password"] is True
    assert member["is_active"] is True
    assert member["phone"] == "9876543210"
    assert member["state"] == "Tamil Nadu"

    profile = db_session.get(Profile, UUID(member["id"]))
    assert profile.must_change_password is True
    assert profile.role == "member"
    assert local_auth_admin.verify_password(member_email("lakshmi.stores"), temp) == profile.id


def test_create_admin_account(db_client, admin_headers):
    response = db_client.post(
        "/admin/members",
        headers=admin_headers,
        json={"username": "second.admin", "role": "admin", "contact_name": "Second Admin"},
    )
    assert response.status_code == 201
    assert response.json()["member"]["role"] == "admin"
    assert response.json()["member"]["must_change_password"] is True


def test_repeated_username_is_409_and_creates_no_second_auth_user(
    db_client, admin_headers, local_auth_admin
):
    assert _create(db_client, admin_headers).status_code == 201
    again = _create(db_client, admin_headers, username="Lakshmi.Stores")
    assert again.status_code == 409
    assert again.json()["code"] == "username_taken"
    users = json.loads(local_auth_admin._path.read_text(encoding="utf-8"))["users"]
    emails = [u["email"] for u in users.values() if u["email"] == "lakshmi.stores@members.invalid"]
    assert len(emails) == 1


@pytest.mark.parametrize(
    ("overrides", "field"),
    [
        ({"username": "AB"}, "username"),
        ({"phone": "12345"}, "phone"),
        ({"gstin": "29ABCDE1234F1Z5"}, "gstin"),
        ({"state_code": "25"}, "state_code"),
        ({"role": "owner"}, "role"),
        ({"surprise": "x"}, "surprise"),
    ],
)
def test_invalid_input_is_422(db_client, admin_headers, overrides, field):
    response = _create(db_client, admin_headers, **overrides)
    assert response.status_code == 422
    assert response.json()["code"] == "validation_error"
    assert _loc_ends_with(response, field)


def test_member_needs_business_name(db_client, admin_headers):
    payload = {k: v for k, v in MEMBER.items() if k != "business_name"}
    response = db_client.post("/admin/members", headers=admin_headers, json=payload)
    assert response.status_code == 422


def test_audit_row_names_the_admin_and_holds_no_password(
    db_client, admin_headers, admin, db_session
):
    response = _create(db_client, admin_headers)
    temp = response.json()["temporary_password"]
    rows = db_session.scalars(select(AuditLog).where(AuditLog.action == "member.create")).all()
    assert len(rows) == 1
    assert rows[0].actor_id == admin.id
    assert rows[0].entity_id == response.json()["member"]["id"]
    assert temp not in json.dumps(rows[0].details)
    assert rows[0].details == {"username": "lakshmi.stores", "role": "member"}


def test_the_temporary_password_is_never_logged(db_client, admin_headers, caplog):
    caplog.set_level(logging.DEBUG)
    temp = _create(db_client, admin_headers).json()["temporary_password"]
    assert temp not in caplog.text


# ---- read -------------------------------------------------------------------------------------


def test_list_and_get(db_client, admin_headers):
    created = _create(db_client, admin_headers).json()
    temp = created["temporary_password"]
    member_id = created["member"]["id"]

    listing = db_client.get("/admin/members", headers=admin_headers)
    assert listing.status_code == 200
    body = listing.json()
    assert set(body) == {"items", "page", "page_size", "total"}
    assert body["page_size"] == 20
    found = [m for m in body["items"] if m["id"] == member_id]
    assert found and found[0]["must_change_password"] is True
    assert temp not in listing.text

    single = db_client.get(f"/admin/members/{member_id}", headers=admin_headers)
    assert single.status_code == 200
    assert single.json()["username"] == "lakshmi.stores"
    assert temp not in single.text

    missing = db_client.get(
        "/admin/members/00000000-0000-4000-8000-000000000001", headers=admin_headers
    )
    assert missing.status_code == 404
    assert missing.json()["code"] == "not_found"


def test_search_filters_and_sorting(db_client, admin_headers):
    _create(db_client, admin_headers)
    by_name = db_client.get("/admin/members", headers=admin_headers, params={"q": "Lakshmi St"})
    assert [m["username"] for m in by_name.json()["items"]] == ["lakshmi.stores"]
    by_phone = db_client.get("/admin/members", headers=admin_headers, params={"q": "98765"})
    assert [m["username"] for m in by_phone.json()["items"]] == ["lakshmi.stores"]

    wildcard = db_client.get("/admin/members", headers=admin_headers, params={"q": "%"})
    assert wildcard.status_code == 200
    assert wildcard.json()["items"] == []
    assert wildcard.json()["total"] == 0

    members_only = db_client.get(
        "/admin/members", headers=admin_headers, params={"role": "member", "is_active": "true"}
    )
    assert all(m["role"] == "member" for m in members_only.json()["items"])

    assert (
        db_client.get("/admin/members", headers=admin_headers, params={"sort": "bogus"}).status_code
        == 422
    )
    assert (
        db_client.get(
            "/admin/members", headers=admin_headers, params={"sort": "-username"}
        ).status_code
        == 200
    )
    assert (
        db_client.get(
            "/admin/members", headers=admin_headers, params={"page_size": 101}
        ).status_code
        == 422
    )


def test_paging_slices_and_counts(db_client, admin_headers):
    for index in range(3):
        _create(db_client, admin_headers, username=f"paged.member{index}")
    page = db_client.get(
        "/admin/members",
        headers=admin_headers,
        params={"q": "paged.member", "page_size": 2, "sort": "username"},
    ).json()
    assert page["total"] == 3
    assert [m["username"] for m in page["items"]] == ["paged.member0", "paged.member1"]
    second = db_client.get(
        "/admin/members",
        headers=admin_headers,
        params={"q": "paged.member", "page_size": 2, "page": 2, "sort": "username"},
    ).json()
    assert [m["username"] for m in second["items"]] == ["paged.member2"]


# ---- access -----------------------------------------------------------------------------------


def test_a_member_token_is_refused(db_client, make_profile, make_token):
    member = make_profile(role="member")
    headers = {"Authorization": f"Bearer {make_token(member.id)}"}
    for response in (
        db_client.get("/admin/members", headers=headers),
        _create(db_client, headers),
        db_client.get(f"/admin/members/{member.id}", headers=headers),
    ):
        assert response.status_code == 403
        assert response.json()["code"] == "admin_required"


def test_the_walker_sees_the_member_routes(db_app):
    seen = {(m, r.path) for r in _api_routes(db_app) for m in _methods(r)}
    assert {
        ("POST", "/admin/members"),
        ("GET", "/admin/members"),
        ("GET", "/admin/members/{member_id}"),
    } <= seen
