"""AUTH-03: forced password change. Offline except for one real Postgres write."""

from __future__ import annotations

import uuid

import pytest
from fastapi.testclient import TestClient

from app.services.auth_admin import AuthAdminError, member_email
from tests.fakes import InMemoryProfileRepository, add_profile, use_fake_repo

TEMP = "Temp@12345"
NEW = "NewSecret#2026"


def _bearer(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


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


@pytest.mark.parametrize("password", ["a" * 9, "a" * 71 + "é", "a" * 73, ""])
def test_short_or_overlong_passwords_are_422(make_app, make_token, must_change_member, password):
    repo, user_id = must_change_member
    app = make_app()
    use_fake_repo(app, repo)
    response = TestClient(app).post(
        "/me/password", json={"new_password": password}, headers=_bearer(make_token(user_id))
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
    assert client.post("/me/password", json={"new_password": "a" * 71 + "é"},
                       headers=headers).status_code == 422
    assert client.post("/me/password", json={"new_password": "a" * 72},
                       headers=headers).status_code == 204


def test_password_change_clears_flag_and_kills_old_password(
    make_app, make_token, must_change_member, local_auth_admin
):
    repo, user_id = must_change_member
    app = make_app()
    use_fake_repo(app, repo)
    client = TestClient(app)
    headers = _bearer(make_token(user_id))

    response = client.post("/me/password", json={"new_password": NEW}, headers=headers)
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
    assert client.post("/me/password", json={"new_password": NEW},
                       headers=headers).status_code == 204
    assert client.get("/me", headers=headers).status_code == 200
    assert local_auth_admin.verify_password(member_email("suresh"), NEW) == user_id


def test_password_route_needs_a_token(make_app):
    response = TestClient(make_app()).post("/me/password", json={"new_password": NEW})
    assert response.status_code == 401
    assert response.json()["code"] == "not_authenticated"


def test_inactive_member_cannot_change_password(make_app, make_token, local_auth_admin):
    repo = InMemoryProfileRepository()
    user_id = local_auth_admin.create_user(member_email("gone"), TEMP)
    add_profile(repo, user_id=user_id, username="gone", is_active=False)
    app = make_app()
    use_fake_repo(app, repo)
    response = TestClient(app).post(
        "/me/password", json={"new_password": NEW}, headers=_bearer(make_token(user_id))
    )
    assert response.status_code == 403
    assert response.json()["code"] == "account_inactive"


class _FailingAuthAdmin:
    def create_user(self, email, password):  # pragma: no cover - unused
        raise AssertionError

    def find_user_id(self, email):  # pragma: no cover - unused
        raise AssertionError

    def update_password(self, user_id, password):
        raise AuthAdminError("PUT /auth/v1/admin/users/{id} failed with HTTP 500")


def test_auth_backend_failure_is_502_and_flag_stays(make_app, make_token):
    repo = InMemoryProfileRepository()
    user_id = add_profile(repo, username="ramesh", must_change_password=True)
    app = make_app(auth_admin=_FailingAuthAdmin())
    use_fake_repo(app, repo)
    response = TestClient(app).post(
        "/me/password", json={"new_password": NEW}, headers=_bearer(make_token(user_id))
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
    response = db_client.post("/me/password", json={"new_password": NEW}, headers=headers)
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
        "/me/password", json={"new_password": NEW}, headers=_bearer(make_token(uuid.uuid4()))
    )
    assert response.status_code == 401
