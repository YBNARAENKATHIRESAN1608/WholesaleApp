"""Account lifecycle through /admin/members against a real test_ schema (AUTH-01, 04, 05)."""

from __future__ import annotations

import json
import logging
import re
from datetime import datetime, timedelta
from uuid import UUID

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from app.core.db import get_db
from app.core.errors import ApiError
from app.models import Profile
from app.models.engagement import AuditLog, DeviceToken
from app.models.profile import AccountRequest
from app.routers.admin_members import MemberUpdateIn
from app.services import accounts, audit
from app.services.auth_admin import AuthAdminError, member_email
from app.services.profiles import Principal
from tests.fakes import SpyAuthAdmin
from tests.test_deny_by_default import _api_routes, _is_public, _methods, _request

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
    "gstin": "33ABCDE1234F1Z7",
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


def _gstin_messages(response) -> list[str]:
    return [
        error["msg"].removeprefix("Value error, ")
        for error in response.json()["detail"]
        if error["loc"][-1] == "gstin"
    ]


def test_create_with_a_wrong_gstin_check_letter_is_refused_with_the_message(
    db_client, admin_headers
):
    response = _create(db_client, admin_headers, gstin="33ABCDE1234F1Z5")
    assert response.status_code == 422
    assert response.json()["code"] == "validation_error"
    assert _gstin_messages(response) == [accounts.GSTIN_CHECK_MESSAGE]


def test_update_with_a_wrong_gstin_check_letter_is_refused_with_the_message(
    db_client, admin_headers, member_login
):
    member, _ = member_login
    response = db_client.patch(
        f"/admin/members/{member.id}",
        headers=admin_headers,
        json={"state_code": "33", "gstin": "33ABCDE1234F1Z5"},
    )
    assert response.status_code == 422
    assert _gstin_messages(response) == [accounts.GSTIN_CHECK_MESSAGE]


OLD_BAD_GSTIN = "33ABCDE1234F1Z5"  # saved before the check-digit rule (the right letter is 7)


def _member_with_an_old_bad_gstin(make_member, db_session) -> Profile:
    member = make_member(username="older.member")
    member.gstin = OLD_BAD_GSTIN
    member.state_code = "33"
    db_session.flush()
    return member


def test_a_member_with_an_old_bad_gstin_can_still_be_edited(
    db_client, admin_headers, make_member, db_session
):
    member = _member_with_an_old_bad_gstin(make_member, db_session)
    # The edit form sends every field, the unchanged GSTIN included (IN-10).
    response = db_client.patch(
        f"/admin/members/{member.id}",
        headers=admin_headers,
        json={"phone": "9876500000", "state_code": "33", "gstin": OLD_BAD_GSTIN.lower()},
    )
    assert response.status_code == 200, response.json()
    assert response.json()["phone"] == "9876500000"
    assert response.json()["gstin"] == OLD_BAD_GSTIN


def test_an_edit_that_leaves_out_the_gstin_does_not_check_the_stored_one(
    db_client, admin_headers, make_member, db_session
):
    member = _member_with_an_old_bad_gstin(make_member, db_session)
    response = db_client.patch(
        f"/admin/members/{member.id}", headers=admin_headers, json={"phone": "9876500001"}
    )
    assert response.status_code == 200, response.json()


def test_changing_an_old_bad_gstin_to_another_bad_one_is_refused_on_the_field(
    db_client, admin_headers, make_member, db_session
):
    member = _member_with_an_old_bad_gstin(make_member, db_session)
    response = db_client.patch(
        f"/admin/members/{member.id}", headers=admin_headers, json={"gstin": "33ABCDE1234F1Z6"}
    )
    assert response.status_code == 422
    assert response.json()["code"] == "validation_error"
    assert _gstin_messages(response) == [accounts.GSTIN_CHECK_MESSAGE]


def test_a_state_change_still_checks_the_stored_gstins_state_digits(
    db_client, admin_headers, make_member, db_session
):
    member = _member_with_an_old_bad_gstin(make_member, db_session)
    response = db_client.patch(
        f"/admin/members/{member.id}", headers=admin_headers, json={"state_code": "29"}
    )
    assert response.status_code == 422
    assert _gstin_messages(response) == [
        "The first two digits of the GSTIN must match the state code"
    ]


def test_only_the_right_last_character_of_a_gstin_is_accepted():
    valid = "33ABCDE1234F1Z7"
    assert accounts.normalise_gstin(valid, "33") == valid
    for char in "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ":
        if char == valid[-1]:
            continue
        with pytest.raises(ValueError, match="does not look right"):
            accounts.normalise_gstin(valid[:-1] + char, "33")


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


# ---- reset password (AUTH-05) and create compensation -------------------------------------------

OLD_PASSWORD = "Old-Passw0rd-xyz"  # noqa: S105


@pytest.fixture
def spy(local_auth_admin):
    return SpyAuthAdmin(local_auth_admin)


@pytest.fixture
def spy_client(make_app, spy, db_session):
    app = make_app(auth_admin=spy)
    app.dependency_overrides[get_db] = lambda: db_session
    return TestClient(app)


@pytest.fixture
def member_login(make_profile, local_auth_admin, make_token):
    """A member who has already replaced the temporary password: profile, login and a token."""
    user_id = local_auth_admin.create_user(member_email("old.member"), OLD_PASSWORD)
    profile = make_profile(
        id=user_id, username="old.member", role="member", must_change_password=False
    )
    return profile, make_token(profile.id)


def test_reset_gives_a_new_temporary_password_and_locks_the_old_token(
    db_client, admin_headers, member_login, local_auth_admin, db_session, admin
):
    member, token = member_login
    member_headers = {"Authorization": f"Bearer {token}"}
    assert db_client.get("/me", headers=member_headers).status_code == 200
    loaded = db_client.get(f"/admin/members/{member.id}", headers=admin_headers).json()

    response = db_client.post(f"/admin/members/{member.id}/reset-password", headers=admin_headers)
    assert response.status_code == 200
    assert response.headers["Cache-Control"] == "no-store"
    temp = response.json()["temporary_password"]
    assert TEMP_RE.match(temp)
    # WR-05: only the password and the version before and after; no other account data.
    assert set(response.json()) == {"temporary_password", "previous_updated_at", "updated_at"}
    assert response.json()["previous_updated_at"] == loaded["updated_at"]
    db_session.expire_all()
    assert datetime.fromisoformat(response.json()["updated_at"]) == db_session.get(
        Profile, member.id
    ).updated_at

    email = member_email("old.member")
    assert local_auth_admin.verify_password(email, temp) == member.id
    assert local_auth_admin.verify_password(email, OLD_PASSWORD) is None
    assert db_session.get(Profile, member.id).must_change_password is True

    stuck = db_client.get("/me", headers=member_headers)
    assert stuck.status_code == 403
    assert stuck.json()["code"] == "password_change_required"

    rows = db_session.scalars(
        select(AuditLog).where(AuditLog.action == "member.reset_password")
    ).all()
    assert len(rows) == 1
    assert rows[0].actor_id == admin.id
    assert temp not in json.dumps(rows[0].details)


def test_reset_of_an_unknown_account_is_404(db_client, admin_headers):
    response = db_client.post(
        "/admin/members/00000000-0000-4000-8000-000000000002/reset-password",
        headers=admin_headers,
    )
    assert response.status_code == 404


def test_reset_signs_every_session_out_after_the_new_password_is_set(
    spy_client, spy, admin_headers, member_login
):
    member, _ = member_login
    assert spy_client.post(
        f"/admin/members/{member.id}/reset-password", headers=admin_headers
    ).status_code == 200
    order = [call.split(":")[0] for call in spy.calls]
    assert order.index("update_password") < order.index("revoke_all_sessions")
    assert f"revoke_all_sessions:{member.id}" in spy.calls
    assert all("Passw0rd" not in call for call in spy.calls)


def test_reset_failing_at_the_password_update_keeps_the_flag_and_the_old_password(
    spy_client, spy, admin_headers, member_login, local_auth_admin, db_session
):
    member, _ = member_login
    spy.fail["update_password"] = AuthAdminError("x")
    response = spy_client.post(
        f"/admin/members/{member.id}/reset-password", headers=admin_headers
    )
    assert response.status_code == 502
    assert response.json()["code"] == "password_reset_failed"
    assert db_session.get(Profile, member.id).must_change_password is True
    assert (
        local_auth_admin.verify_password(member_email("old.member"), OLD_PASSWORD) == member.id
    )


def test_reset_still_succeeds_when_the_session_revoke_fails(
    spy_client, spy, admin_headers, member_login, local_auth_admin
):
    member, _ = member_login
    spy.fail["revoke_all_sessions"] = AuthAdminError("x")
    response = spy_client.post(
        f"/admin/members/{member.id}/reset-password", headers=admin_headers
    )
    assert response.status_code == 200
    temp = response.json()["temporary_password"]
    assert local_auth_admin.verify_password(member_email("old.member"), temp) == member.id


def test_a_create_that_fails_after_the_auth_user_exists_deletes_it_again(
    spy_client, spy, admin_headers, db_session, local_auth_admin, monkeypatch
):
    db_session.commit()  # keep the admin profile when the failed create rolls back
    real_record = audit.record

    def failing_record(session, actor_id, action, *args, **kwargs):
        if action == "member.create":
            raise RuntimeError("audit down")
        return real_record(session, actor_id, action, *args, **kwargs)

    monkeypatch.setattr(audit, "record", failing_record)
    failed = _create(spy_client, admin_headers)  # the error middleware turns it into a 500
    assert failed.status_code == 500
    assert failed.json()["code"] == "internal_error"
    assert len(spy.called("create_user")) == 1
    created = spy.called("create_user")[0]
    assert created == f"create_user:{member_email('lakshmi.stores')}"
    assert len(spy.called("delete_user")) == 1
    assert local_auth_admin.find_user_id(member_email("lakshmi.stores")) is None
    assert db_session.scalar(select(Profile).where(Profile.username == "lakshmi.stores")) is None

    monkeypatch.setattr(audit, "record", real_record)
    assert _create(spy_client, admin_headers).status_code == 201


def test_an_auth_user_without_a_profile_is_adopted(
    db_client, admin_headers, local_auth_admin
):
    orphan_id = local_auth_admin.create_user(member_email("lakshmi.stores"), OLD_PASSWORD)
    response = _create(db_client, admin_headers)
    assert response.status_code == 201
    assert response.json()["member"]["id"] == str(orphan_id)
    temp = response.json()["temporary_password"]
    email = member_email("lakshmi.stores")
    assert local_auth_admin.verify_password(email, temp) == orphan_id
    assert local_auth_admin.verify_password(email, OLD_PASSWORD) is None


def test_an_auth_user_whose_id_already_has_a_profile_is_not_adopted(
    db_client, admin_headers, local_auth_admin, make_profile
):
    taken_id = local_auth_admin.create_user(member_email("lakshmi.stores"), OLD_PASSWORD)
    make_profile(id=taken_id, username="someone.else")
    response = _create(db_client, admin_headers)
    assert response.status_code == 409
    assert response.json()["code"] == "username_taken"
    email = member_email("lakshmi.stores")
    assert local_auth_admin.verify_password(email, OLD_PASSWORD) == taken_id  # untouched


# ---- deactivate, activate, edit (AUTH-04; D-03, D-14) ---------------------------------------


def _principal(profile: Profile) -> Principal:
    return Principal(
        user_id=profile.id,
        username=profile.username,
        role=profile.role,
        is_active=True,
        must_change_password=False,
    )


def _audit(db_session, action: str) -> list[AuditLog]:
    return list(db_session.scalars(select(AuditLog).where(AuditLog.action == action)))


def test_deactivating_blocks_an_issued_token_on_every_route(
    db_client, db_app, admin_headers, member_login, local_auth_admin, db_session, admin
):
    member, token = member_login
    assert db_client.get("/me", headers={"Authorization": f"Bearer {token}"}).status_code == 200

    response = db_client.post(f"/admin/members/{member.id}/deactivate", headers=admin_headers)
    assert response.status_code == 200
    assert response.json()["member"]["is_active"] is False
    assert response.json()["warning"] is None
    assert local_auth_admin.verify_password(member_email("old.member"), OLD_PASSWORD) is None

    walked = []
    for route in _api_routes(db_app):
        if _is_public(route):
            continue
        for method in _methods(route):
            result = _request(db_client, method, route.path, token)
            walked.append(f"{method} {route.path}")
            assert result.status_code == 403, f"{method} {route.path}"
            assert result.json()["code"] == "account_inactive", f"{method} {route.path}"
    assert "GET /me" in walked
    assert "POST /me/password" in walked
    assert "POST /admin/members" in walked

    rows = _audit(db_session, "member.deactivate")
    assert len(rows) == 1
    assert rows[0].actor_id == admin.id
    assert rows[0].entity_id == str(member.id)


def test_a_failed_ban_still_deactivates_with_a_warning(
    spy_client, spy, admin_headers, member_login, db_session
):
    member, _ = member_login
    spy.fail["set_banned"] = AuthAdminError("x")
    response = spy_client.post(f"/admin/members/{member.id}/deactivate", headers=admin_headers)
    assert response.status_code == 200
    assert response.json()["warning"] == "login_block_pending"
    assert response.json()["member"]["is_active"] is False
    assert db_session.get(Profile, member.id).is_active is False
    assert len(_audit(db_session, "member.deactivate")) == 1


def test_deactivating_twice_changes_nothing_and_audits_once(
    db_client, admin_headers, member_login, db_session
):
    member, _ = member_login
    for _ in range(2):
        assert (
            db_client.post(
                f"/admin/members/{member.id}/deactivate", headers=admin_headers
            ).status_code
            == 200
        )
    assert len(_audit(db_session, "member.deactivate")) == 1


def test_activating_restores_the_token_and_the_login(
    db_client, admin_headers, member_login, local_auth_admin, db_session, admin
):
    member, token = member_login
    db_client.post(f"/admin/members/{member.id}/deactivate", headers=admin_headers)
    response = db_client.post(f"/admin/members/{member.id}/activate", headers=admin_headers)
    assert response.status_code == 200
    assert response.json()["member"]["is_active"] is True
    assert db_client.get("/me", headers={"Authorization": f"Bearer {token}"}).status_code == 200
    assert (
        local_auth_admin.verify_password(member_email("old.member"), OLD_PASSWORD) == member.id
    )
    rows = _audit(db_session, "member.activate")
    assert len(rows) == 1
    assert rows[0].actor_id == admin.id


def test_deactivate_and_activate_return_the_version_before_the_change(
    db_client, admin_headers, member_login, db_session
):
    """CR-02: the edit page moves its version on only when nobody else changed the account."""
    member, _ = member_login
    loaded = db_client.get(f"/admin/members/{member.id}", headers=admin_headers).json()
    off = db_client.post(f"/admin/members/{member.id}/deactivate", headers=admin_headers).json()
    assert off["previous_updated_at"] == loaded["updated_at"]

    # Another admin edits the account (the version is moved on by hand: one test is one
    # transaction, so the database clock does not move).
    profile = db_session.get(Profile, member.id)
    profile.business_name = "Edited Elsewhere"
    profile.updated_at = profile.updated_at + timedelta(seconds=1)
    db_session.flush()
    edited = profile.updated_at
    on = db_client.post(f"/admin/members/{member.id}/activate", headers=admin_headers).json()
    assert datetime.fromisoformat(on["previous_updated_at"]) == edited
    assert on["previous_updated_at"] != off["member"]["updated_at"]
    db_session.expire_all()
    assert datetime.fromisoformat(on["member"]["updated_at"]) == db_session.get(
        Profile, member.id
    ).updated_at


def test_activate_fails_closed_when_the_ban_cannot_be_lifted(
    db_client, spy_client, spy, admin_headers, member_login, db_session
):
    member, _ = member_login
    db_client.post(f"/admin/members/{member.id}/deactivate", headers=admin_headers)
    spy.fail["set_banned"] = AuthAdminError("x")
    response = spy_client.post(f"/admin/members/{member.id}/activate", headers=admin_headers)
    assert response.status_code == 502
    assert response.json()["code"] == "auth_unavailable"
    assert db_session.get(Profile, member.id).is_active is False
    assert _audit(db_session, "member.activate") == []


def test_an_admin_cannot_deactivate_or_demote_themselves(db_client, admin_headers, admin):
    deactivate = db_client.post(f"/admin/members/{admin.id}/deactivate", headers=admin_headers)
    assert deactivate.status_code == 409
    assert deactivate.json()["code"] == "cannot_modify_self"
    demote = db_client.patch(
        f"/admin/members/{admin.id}", headers=admin_headers, json={"role": "member"}
    )
    assert demote.status_code == 409
    assert demote.json()["code"] == "cannot_modify_self"
    assert db_client.get("/me", headers=admin_headers).status_code == 200


def test_the_last_active_admin_cannot_be_removed(
    db_client, admin_headers, admin, make_member, make_token, db_session, local_auth_admin
):
    # An admin with complete business details, so becoming a member is allowed.
    second = make_member(role="admin")
    demoted = db_client.patch(
        f"/admin/members/{second.id}", headers=admin_headers, json={"role": "member"}
    )
    assert demoted.status_code == 200
    assert demoted.json()["role"] == "member"

    # `second` still holds a valid token and acts as an admin from a stale view: one admin left.
    stale = _principal(second)
    with pytest.raises(ApiError) as demote:
        accounts.update_account(db_session, stale, admin.id, MemberUpdateIn(role="member"))
    assert demote.value.status_code == 409
    assert demote.value.code == "last_admin"
    with pytest.raises(ApiError) as deactivate:
        accounts.deactivate_account(db_session, local_auth_admin, stale, admin.id)
    assert deactivate.value.code == "last_admin"
    assert db_session.get(Profile, admin.id).role == "admin"
    assert db_session.get(Profile, admin.id).is_active is True


def test_patch_edits_details_and_audits_the_changed_fields(
    db_client, admin_headers, member_login, db_session
):
    member, _ = member_login
    current = db_client.get(f"/admin/members/{member.id}", headers=admin_headers).json()
    response = db_client.patch(
        f"/admin/members/{member.id}",
        headers=admin_headers,
        json={
            "business_name": "  New Traders ",
            "phone": "+91 99887-76655",
            "state_code": "29",
            "gstin": "29ABCDE1234F1ZW",
            "expected_updated_at": current["updated_at"],
        },
    )
    assert response.status_code == 200
    body = response.json()
    assert body["business_name"] == "New Traders"
    assert body["phone"] == "9988776655"
    assert body["state"] == "Karnataka"
    assert body["username"] == "old.member"

    (row,) = _audit(db_session, "member.update")
    changed = row.details["changed"]
    assert changed["business_name"] == [None, "New Traders"]
    assert changed["state_code"] == [None, "29"]
    assert "password" not in json.dumps(row.details)


def test_patch_refuses_the_username_and_unknown_or_bad_values(
    db_client, admin_headers, member_login
):
    member, _ = member_login
    url = f"/admin/members/{member.id}"
    rename = db_client.patch(url, headers=admin_headers, json={"username": "x.y.z"})
    assert rename.status_code == 422
    assert db_client.patch(url, headers=admin_headers, json={"phone": "123"}).status_code == 422
    assert db_client.patch(url, headers=admin_headers, json={"role": "owner"}).status_code == 422
    mismatch = db_client.patch(
        url, headers=admin_headers, json={"state_code": "29", "gstin": "33ABCDE1234F1Z5"}
    )
    assert mismatch.status_code == 422
    cleared = db_client.patch(url, headers=admin_headers, json={"business_name": None})
    assert cleared.status_code == 422  # a member keeps a business name
    missing = db_client.patch(
        "/admin/members/00000000-0000-4000-8000-000000000003",
        headers=admin_headers,
        json={"business_name": "x"},
    )
    assert missing.status_code == 404


def test_patch_with_a_stale_expected_updated_at_is_409(
    db_client, admin_headers, member_login, db_session
):
    member, _ = member_login
    stale = db_client.patch(
        f"/admin/members/{member.id}",
        headers=admin_headers,
        json={"business_name": "Stale Write", "expected_updated_at": "2000-01-01T00:00:00Z"},
    )
    assert stale.status_code == 409
    assert stale.json()["code"] == "changed_elsewhere"
    assert db_session.get(Profile, member.id).business_name is None
    assert _audit(db_session, "member.update") == []


def test_promoting_a_member_to_admin(db_client, admin_headers, member_login, make_token):
    member, token = member_login
    response = db_client.patch(
        f"/admin/members/{member.id}", headers=admin_headers, json={"role": "admin"}
    )
    assert response.status_code == 200
    assert response.json()["role"] == "admin"
    promoted = {"Authorization": f"Bearer {token}"}
    assert db_client.get("/admin/members", headers=promoted).status_code == 200


# ---- pending account requests stay on the Requests screen (Pitfall 8, D-13) ------------------

REQUEST_PASSWORD = "Chosen-Passw0rd!"  # noqa: S105


def _submit_request(client, username: str = "waiting.shop") -> str:
    body = {
        "business_name": "Waiting Shop",
        "contact_name": "Wati",
        "phone": "9876543210",
        "email": "wati@gmail.com",
        "gstin": "33ABCDE1234F1Z7",
        "gst_registered": True,
        "address_line1": "9 Lane Road",
        "area": "Mylapore",
        "city": "Chennai",
        "district": "Chennai",
        "pincode": "600004",
        "privacy_accepted": True,
        "state_code": "33",
        "username": username,
        "password": REQUEST_PASSWORD,
        "website": "",
    }
    assert client.post("/account-requests", json=body).status_code == 201
    return username


def _pending_profile(db_session, username: str = "waiting.shop") -> Profile:
    return db_session.scalars(select(Profile).where(Profile.username == username)).one()


def test_a_pending_profile_is_not_on_the_members_list_or_readable(
    spy_client, admin_headers, make_member, db_session
):
    visible = make_member(username="real.member")
    _submit_request(spy_client)
    waiting = _pending_profile(db_session)

    listed = spy_client.get("/admin/members?is_active=false", headers=admin_headers)
    assert listed.status_code == 200
    assert listed.json()["total"] == 0
    everyone = spy_client.get("/admin/members", headers=admin_headers).json()
    assert str(waiting.id) not in [item["id"] for item in everyone["items"]]
    assert str(visible.id) in [item["id"] for item in everyone["items"]]
    searched = spy_client.get("/admin/members?q=waiting", headers=admin_headers).json()
    assert searched["total"] == 0

    assert spy_client.get(f"/admin/members/{waiting.id}", headers=admin_headers).status_code == 404


def test_every_member_mutation_on_a_pending_profile_is_409_and_calls_nothing(
    spy_client, spy, admin_headers, db_session
):
    _submit_request(spy_client)
    waiting = _pending_profile(db_session)
    calls_before = list(spy.calls)

    responses = [
        spy_client.post(f"/admin/members/{waiting.id}/activate", headers=admin_headers),
        spy_client.patch(
            f"/admin/members/{waiting.id}", headers=admin_headers, json={"business_name": "X"}
        ),
        spy_client.post(f"/admin/members/{waiting.id}/reset-password", headers=admin_headers),
        spy_client.post(f"/admin/members/{waiting.id}/deactivate", headers=admin_headers),
    ]

    for response in responses:
        assert response.status_code == 409, response.text
        assert response.json()["code"] == "pending_request"
    assert spy.calls == calls_before  # no Supabase call was made
    db_session.refresh(waiting)
    assert waiting.is_active is False
    assert waiting.business_name == "Waiting Shop"
    assert waiting.must_change_password is False
    assert _audit(db_session, "member.activate") == []


def test_after_acceptance_the_member_appears_and_can_be_deactivated(
    spy_client, admin_headers, db_session
):
    _submit_request(spy_client)
    waiting = _pending_profile(db_session)
    request_id = db_session.scalars(select(AccountRequest.id)).one()
    assert spy_client.post(
        f"/admin/account-requests/{request_id}/approve", headers=admin_headers
    ).status_code == 200

    detail = spy_client.get(f"/admin/members/{waiting.id}", headers=admin_headers)
    assert detail.status_code == 200
    assert detail.json()["is_active"] is True
    listed = spy_client.get("/admin/members?q=waiting", headers=admin_headers).json()
    assert listed["total"] == 1
    off = spy_client.post(f"/admin/members/{waiting.id}/deactivate", headers=admin_headers)
    assert off.status_code == 200
    assert off.json()["member"]["is_active"] is False


def test_a_rejected_request_leaves_no_profile_to_show(spy_client, admin_headers, db_session):
    _submit_request(spy_client)
    waiting = _pending_profile(db_session)
    request_id = db_session.scalars(select(AccountRequest.id)).one()
    assert spy_client.post(
        f"/admin/account-requests/{request_id}/reject",
        headers=admin_headers,
        json={"reason": None},
    ).status_code == 200

    assert spy_client.get(f"/admin/members/{waiting.id}", headers=admin_headers).status_code == 404


def _token(db_session, member: Profile, token: str, platform: str = "android") -> None:
    db_session.add(DeviceToken(member_id=member.id, expo_push_token=token, platform=platform))
    db_session.flush()


def test_deactivating_a_member_deletes_their_device_tokens_only(
    db_client, admin_headers, make_member, db_session
):
    leaving = make_member(username="leaving.member")
    staying = make_member(username="staying.member")
    _token(db_session, leaving, "ExponentPushToken[leaving-one]")
    _token(db_session, leaving, "ExponentPushToken[leaving-two]", "ios")
    _token(db_session, staying, "ExponentPushToken[staying-one]")

    response = db_client.post(f"/admin/members/{leaving.id}/deactivate", headers=admin_headers)

    assert response.status_code == 200
    remaining = db_session.scalars(select(DeviceToken.expo_push_token)).all()
    assert sorted(remaining) == ["ExponentPushToken[staying-one]"]


def test_a_password_reset_deletes_that_members_device_tokens_only(
    db_client, admin_headers, member_login, make_member, db_session
):
    member, _ = member_login
    staying = make_member(username="staying.member")
    _token(db_session, member, "ExponentPushToken[lost-phone-one]")
    _token(db_session, member, "ExponentPushToken[lost-phone-two]", "ios")
    _token(db_session, staying, "ExponentPushToken[staying-one]")

    response = db_client.post(f"/admin/members/{member.id}/reset-password", headers=admin_headers)

    assert response.status_code == 200
    remaining = db_session.scalars(select(DeviceToken.expo_push_token)).all()
    assert sorted(remaining) == ["ExponentPushToken[staying-one]"]


def test_a_reset_whose_password_update_fails_still_deletes_the_tokens(
    spy_client, spy, admin_headers, member_login, db_session
):
    member, _ = member_login
    _token(db_session, member, "ExponentPushToken[lost-phone-one]")
    spy.fail["update_password"] = AuthAdminError("x")

    response = spy_client.post(f"/admin/members/{member.id}/reset-password", headers=admin_headers)

    # Fail closed: the flag and the token removal are committed before the password call.
    assert response.status_code == 502
    assert db_session.scalars(select(DeviceToken)).all() == []


def test_deactivating_twice_keeps_a_token_registered_after_the_first_time(
    db_client, admin_headers, make_member, db_session
):
    member = make_member(username="gone.member")
    assert db_client.post(
        f"/admin/members/{member.id}/deactivate", headers=admin_headers
    ).status_code == 200
    # An inactive account cannot register a token through the API, so a repeat is a no-op.
    assert db_client.post(
        f"/admin/members/{member.id}/deactivate", headers=admin_headers
    ).status_code == 200
    assert db_session.scalars(select(DeviceToken)).all() == []


def test_an_admin_without_business_details_cannot_become_a_member(
    db_client, admin_headers, make_profile, db_session
):
    # Audit fix: the role change checks the profile as it would be, not only the fields sent.
    second = make_profile(role="admin", contact_name="Second Admin")
    response = db_client.patch(
        f"/admin/members/{second.id}", headers=admin_headers, json={"role": "member"}
    )
    assert response.status_code == 422
    assert response.json()["detail"].startswith("Required for this role:")
    assert "business_name" in response.json()["detail"]
    assert db_session.get(Profile, second.id).role == "admin"


def test_an_admin_becomes_a_member_when_the_missing_details_are_sent_with_it(
    db_client, admin_headers, make_profile
):
    second = make_profile(role="admin", contact_name="Second Admin")
    response = db_client.patch(
        f"/admin/members/{second.id}",
        headers=admin_headers,
        json={
            "role": "member",
            "business_name": "Second Traders",
            "phone": "9876500001",
            "address": "2 Test Street, Chennai",
            "state_code": "33",
        },
    )
    assert response.status_code == 200, response.text
    assert response.json()["role"] == "member"
