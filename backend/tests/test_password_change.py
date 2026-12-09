"""AUTH-03: forced password change. Offline except for one real Postgres write."""

from __future__ import annotations

import uuid

import pytest
from fastapi.testclient import TestClient

from app.services.auth_admin import (
    AuthAdminError,
    AuthAdminRateLimited,
    AuthAdminWeakPassword,
    member_email,
)
from tests.fakes import InMemoryProfileRepository, add_profile, use_fake_repo

TEMP = "Temp@12345"
NEW = "NewSecret#2026"


def _bearer(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def _change(new: str = NEW, current: str = TEMP) -> dict[str, str]:
    return {"current_password": current, "new_password": new}


@pytest.fixture
def must_change_member(local_auth_admin):
    """A member whose account holds a temporary password and must change it."""
    repo = InMemoryProfileRepository()
    user_id = local_auth_admin.create_user(member_email("ramesh"), TEMP)
    add_profile(repo, user_id=user_id, username="ramesh", must_change_password=True)
    return repo, user_id


def test_must_change_member_is_refused_everywhere_but_the_password_route(
    make_app, make_token, must_change_member
):
    repo, user_id = must_change_member
    app = make_app()
    use_fake_repo(app, repo)
    client = TestClient(app)
    response = client.get("/me", headers=_bearer(make_token(user_id)))
    assert response.status_code == 403
    assert response.json() == {
        "detail": "Password change required",
        "code": "password_change_required",
    }


def test_must_change_member_is_refused_on_admin_routes_but_can_still_change_the_password(
    make_app, make_token, must_change_member
):
    """UAT item 7: the admin panel must refuse ramesh, not offer him its password screen."""
    repo, user_id = must_change_member
    app = make_app()
    use_fake_repo(app, repo)
    client = TestClient(app)
    headers = _bearer(make_token(user_id))
    for path in ("/admin/session", "/admin/settings", "/admin/members"):
        response = client.get(path, headers=headers)
        assert response.status_code == 403, path
        assert response.json() == {"detail": "Admin access required", "code": "admin_required"}
    assert repo.profiles[user_id].must_change_password is True

    response = client.post("/me/password", json=_change(), headers=headers)
    assert response.status_code == 204
    assert repo.profiles[user_id].must_change_password is False
    # Still a member after the change: /admin stays closed.
    assert client.get("/admin/session", headers=headers).json()["code"] == "admin_required"


@pytest.mark.parametrize("password", ["a" * 9, "a" * 71 + "é", "a" * 73, ""])
def test_short_or_overlong_passwords_are_422(make_app, make_token, must_change_member, password):
    repo, user_id = must_change_member
    app = make_app()
    use_fake_repo(app, repo)
    response = TestClient(app).post(
        "/me/password", json=_change(password), headers=_bearer(make_token(user_id))
    )
    assert response.status_code == 422
    assert repo.profiles[user_id].must_change_password is True


def test_bytes_not_characters_decide_the_72_limit(make_app, make_token, must_change_member):
    # 72 characters but 73 UTF-8 bytes -> refused; 72 plain bytes -> accepted.
    repo, user_id = must_change_member
    app = make_app()
    use_fake_repo(app, repo)
    client = TestClient(app)
    headers = _bearer(make_token(user_id))
    assert client.post("/me/password", json=_change("a" * 71 + "é"),
                       headers=headers).status_code == 422
    assert client.post("/me/password", json=_change("a" * 72),
                       headers=headers).status_code == 204


def test_password_change_clears_flag_and_kills_old_password(
    make_app, make_token, must_change_member, local_auth_admin
):
    repo, user_id = must_change_member
    app = make_app()
    use_fake_repo(app, repo)
    client = TestClient(app)
    headers = _bearer(make_token(user_id))

    response = client.post("/me/password", json=_change(), headers=headers)
    assert response.status_code == 204
    assert response.content == b""

    assert repo.profiles[user_id].must_change_password is False
    assert local_auth_admin.verify_password(member_email("ramesh"), TEMP) is None
    assert local_auth_admin.verify_password(member_email("ramesh"), NEW) == user_id
    assert client.get("/me", headers=headers).status_code == 200


def test_member_without_the_flag_can_change_the_password_too(
    make_app, make_token, local_auth_admin
):
    repo = InMemoryProfileRepository()
    user_id = local_auth_admin.create_user(member_email("suresh"), TEMP)
    add_profile(repo, user_id=user_id, username="suresh")
    app = make_app()
    use_fake_repo(app, repo)
    client = TestClient(app)
    headers = _bearer(make_token(user_id))
    assert client.post("/me/password", json=_change(),
                       headers=headers).status_code == 204
    assert client.get("/me", headers=headers).status_code == 200
    assert local_auth_admin.verify_password(member_email("suresh"), NEW) == user_id


def test_password_route_needs_a_token(make_app):
    response = TestClient(make_app()).post("/me/password", json=_change())
    assert response.status_code == 401
    assert response.json()["code"] == "not_authenticated"


def test_inactive_member_cannot_change_password(make_app, make_token, local_auth_admin):
    repo = InMemoryProfileRepository()
    user_id = local_auth_admin.create_user(member_email("gone"), TEMP)
    add_profile(repo, user_id=user_id, username="gone", is_active=False)
    app = make_app()
    use_fake_repo(app, repo)
    response = TestClient(app).post(
        "/me/password", json=_change(), headers=_bearer(make_token(user_id))
    )
    assert response.status_code == 403
    assert response.json()["code"] == "account_inactive"


class _ScriptedAuthAdmin:
    """Answers verify_password with ``verified`` and records every other call."""

    def __init__(self, verified=None, update_error=None, verify_error=None, revoke_error=None):
        self.verified = verified
        self.update_error = update_error
        self.verify_error = verify_error
        self.revoke_error = revoke_error
        self.calls: list[tuple] = []

    def create_user(self, email, password):  # pragma: no cover - unused
        raise AssertionError

    def find_user_id(self, email):  # pragma: no cover - unused
        raise AssertionError

    def verify_password(self, email, password):
        self.calls.append(("verify_password", email))
        if self.verify_error is not None:
            raise self.verify_error
        return self.verified

    def update_password(self, user_id, password):
        self.calls.append(("update_password", user_id))
        if self.update_error is not None:
            raise self.update_error

    def revoke_other_sessions(self, access_token):
        self.calls.append(("revoke_other_sessions", access_token))
        if self.revoke_error is not None:
            raise self.revoke_error


def _scripted_app(make_app, auth_admin, must_change=True):
    repo = InMemoryProfileRepository()
    user_id = add_profile(repo, username="ramesh", must_change_password=must_change)
    if auth_admin.verified == "self":
        auth_admin.verified = user_id
    app = make_app(auth_admin=auth_admin)
    use_fake_repo(app, repo)
    return app, repo, user_id


def test_auth_backend_failure_is_502_and_flag_stays(make_app, make_token):
    admin = _ScriptedAuthAdmin(
        verified="self",
        update_error=AuthAdminError("PUT /auth/v1/admin/users/{id} failed with HTTP 500"),
    )
    app, repo, user_id = _scripted_app(make_app, admin)
    response = TestClient(app).post(
        "/me/password", json=_change(), headers=_bearer(make_token(user_id))
    )
    assert response.status_code == 502
    assert response.json() == {
        "detail": "Password update failed",
        "code": "password_update_failed",
    }
    assert "HTTP 500" not in response.text  # no upstream detail leaks
    assert repo.profiles[user_id].must_change_password is True
    assert repo.password_changed == []


@pytest.mark.db
def test_password_change_writes_the_real_database_row(
    db_client, db_session, make_profile, make_token, local_auth_admin
):
    user_id = local_auth_admin.create_user(member_email("ramesh"), TEMP)
    profile = make_profile(id=user_id, username="ramesh", must_change_password=True)
    assert profile.password_changed_at is None
    headers = _bearer(make_token(user_id))

    assert db_client.get("/me", headers=headers).status_code == 403
    response = db_client.post("/me/password", json=_change(), headers=headers)
    assert response.status_code == 204

    db_session.refresh(profile)
    assert profile.must_change_password is False
    assert profile.password_changed_at is not None
    assert local_auth_admin.verify_password(member_email("ramesh"), TEMP) is None
    assert db_client.get("/me", headers=headers).status_code == 200


def test_unknown_uuid_helper_is_not_a_member(make_app, make_token):
    """A valid token for a user with no profile cannot reach the password route."""
    repo = InMemoryProfileRepository()
    app = make_app()
    use_fake_repo(app, repo)
    response = TestClient(app).post(
        "/me/password", json=_change(), headers=_bearer(make_token(uuid.uuid4()))
    )
    assert response.status_code == 401


# ---- CR-01: the current password is proven before anything changes ----------------------


def test_missing_current_password_is_422(make_app, make_token, must_change_member):
    repo, user_id = must_change_member
    app = make_app()
    use_fake_repo(app, repo)
    response = TestClient(app).post(
        "/me/password", json={"new_password": NEW}, headers=_bearer(make_token(user_id))
    )
    assert response.status_code == 422
    assert response.json()["code"] == "validation_error"
    assert repo.profiles[user_id].must_change_password is True


def test_wrong_current_password_is_403_and_changes_nothing(
    make_app, make_token, must_change_member, local_auth_admin
):
    repo, user_id = must_change_member
    app = make_app()
    use_fake_repo(app, repo)
    response = TestClient(app).post(
        "/me/password",
        json=_change(current="not-the-password"),
        headers=_bearer(make_token(user_id)),
    )
    assert response.status_code == 403
    assert response.json() == {
        "detail": "Current password is wrong",
        "code": "invalid_current_password",
    }
    assert repo.profiles[user_id].must_change_password is True
    assert local_auth_admin.verify_password(member_email("ramesh"), TEMP) == user_id
    assert local_auth_admin.verify_password(member_email("ramesh"), NEW) is None


def test_another_accounts_password_does_not_count(
    make_app, make_token, must_change_member, local_auth_admin
):
    """A stolen token for ramesh plus suresh's password is still refused."""
    repo, ramesh = must_change_member
    local_auth_admin.create_user(member_email("suresh"), "Suresh-Pw-123")
    app = make_app()
    use_fake_repo(app, repo)
    response = TestClient(app).post(
        "/me/password",
        json=_change(current="Suresh-Pw-123"),
        headers=_bearer(make_token(ramesh)),
    )
    assert response.status_code == 403
    assert local_auth_admin.verify_password(member_email("ramesh"), TEMP) == ramesh


def test_verification_answering_for_a_different_account_is_refused(make_app, make_token):
    admin = _ScriptedAuthAdmin(verified=uuid.uuid4())
    app, repo, user_id = _scripted_app(make_app, admin)
    response = TestClient(app).post(
        "/me/password", json=_change(), headers=_bearer(make_token(user_id))
    )
    assert response.status_code == 403
    assert response.json()["code"] == "invalid_current_password"
    assert [c[0] for c in admin.calls] == ["verify_password"]
    assert repo.profiles[user_id].must_change_password is True


def test_current_password_is_checked_against_the_callers_own_email(make_app, make_token):
    admin = _ScriptedAuthAdmin(verified="self")
    app, _repo, user_id = _scripted_app(make_app, admin)
    token = make_token(user_id)
    assert TestClient(app).post(
        "/me/password", json=_change(), headers=_bearer(token)
    ).status_code == 204
    assert admin.calls == [
        ("verify_password", member_email("ramesh")),
        ("update_password", user_id),
        ("revoke_other_sessions", token),
    ]


def test_verification_upstream_failure_is_502_and_nothing_changes(make_app, make_token):
    admin = _ScriptedAuthAdmin(verify_error=AuthAdminError("POST /auth/v1/token failed"))
    app, repo, user_id = _scripted_app(make_app, admin)
    response = TestClient(app).post(
        "/me/password", json=_change(), headers=_bearer(make_token(user_id))
    )
    assert response.status_code == 502
    assert response.json()["code"] == "password_update_failed"
    assert [c[0] for c in admin.calls] == ["verify_password"]
    assert repo.profiles[user_id].must_change_password is True


def test_upstream_sign_in_throttling_is_429(make_app, make_token):
    admin = _ScriptedAuthAdmin(verify_error=AuthAdminRateLimited("throttled"))
    app, repo, user_id = _scripted_app(make_app, admin)
    response = TestClient(app).post(
        "/me/password", json=_change(), headers=_bearer(make_token(user_id))
    )
    assert response.status_code == 429
    assert response.json() == {"detail": "Too many requests", "code": "rate_limited"}
    assert repo.profiles[user_id].must_change_password is True


def test_other_sessions_are_revoked_only_after_a_successful_change(make_app, make_token):
    admin = _ScriptedAuthAdmin(verified="self", update_error=AuthAdminError("boom"))
    app, _repo, user_id = _scripted_app(make_app, admin)
    TestClient(app).post("/me/password", json=_change(), headers=_bearer(make_token(user_id)))
    assert "revoke_other_sessions" not in [c[0] for c in admin.calls]


def test_failed_session_revocation_keeps_the_change_and_is_logged(
    make_app, make_token, caplog
):
    admin = _ScriptedAuthAdmin(verified="self", revoke_error=AuthAdminError("logout failed"))
    app, repo, user_id = _scripted_app(make_app, admin)
    with caplog.at_level("WARNING", logger="app.routers.me"):
        response = TestClient(app).post(
            "/me/password", json=_change(), headers=_bearer(make_token(user_id))
        )
    assert response.status_code == 204
    assert repo.profiles[user_id].must_change_password is False
    assert any("could not be revoked" in r.getMessage() for r in caplog.records)



# ---- WR-01: the temporary password cannot be "changed" to itself --------------------------


def test_new_password_equal_to_the_current_one_is_422(
    make_app, make_token, must_change_member, local_auth_admin
):
    repo, user_id = must_change_member
    app = make_app()
    use_fake_repo(app, repo)
    response = TestClient(app).post(
        "/me/password",
        json=_change(new=TEMP, current=TEMP),
        headers=_bearer(make_token(user_id)),
    )
    assert response.status_code == 422
    assert response.json() == {
        "detail": "New password must differ from the current password",
        "code": "password_unchanged",
    }
    assert repo.profiles[user_id].must_change_password is True  # the flag is not cleared
    assert local_auth_admin.verify_password(member_email("ramesh"), TEMP) == user_id


def test_password_unchanged_is_decided_before_any_upstream_call(make_app, make_token):
    admin = _ScriptedAuthAdmin(verified="self")
    app, _repo, user_id = _scripted_app(make_app, admin)
    response = TestClient(app).post(
        "/me/password",
        json=_change(new="Same-Pass-123", current="Same-Pass-123"),
        headers=_bearer(make_token(user_id)),
    )
    assert response.status_code == 422
    assert admin.calls == []


# ---- WR-06: a policy refusal is a 422 the app can explain, not a 502 ----------------------


def test_weak_new_password_is_422_weak_password_and_flag_stays(make_app, make_token):
    admin = _ScriptedAuthAdmin(
        verified="self", update_error=AuthAdminWeakPassword("Password does not meet the policy")
    )
    app, repo, user_id = _scripted_app(make_app, admin)
    response = TestClient(app).post(
        "/me/password", json=_change(), headers=_bearer(make_token(user_id))
    )
    assert response.status_code == 422
    assert response.json() == {
        "detail": "Password does not meet the password policy",
        "code": "weak_password",
    }
    assert repo.profiles[user_id].must_change_password is True
    assert "revoke_other_sessions" not in [c[0] for c in admin.calls]


# ---- IN-04: GET /me reads through the repository authenticate already used ---------------


def test_me_reuses_the_auth_repository(make_app, make_token):
    from app.services.profiles import get_profile_repository

    repo = InMemoryProfileRepository()
    user_id = add_profile(repo, username="ramesh")
    built: list[InMemoryProfileRepository] = []

    def factory():
        built.append(repo)
        return repo

    app = make_app()
    app.dependency_overrides[get_profile_repository] = factory
    response = TestClient(app).get("/me", headers=_bearer(make_token(user_id)))
    assert response.status_code == 200
    assert response.json()["username"] == "ramesh"
    assert len(built) == 1  # one repository (one Session) per request
