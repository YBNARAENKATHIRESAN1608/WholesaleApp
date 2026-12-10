"""AuthAdmin adapters: the local scrypt store and the Supabase Admin API client (offline)."""

from __future__ import annotations

import json
from uuid import UUID, uuid4

import httpx
import pytest

from app.core.config import Settings
from app.services.auth_admin import (
    AuthAdminError,
    AuthAdminRateLimited,
    AuthAdminUserExists,
    AuthAdminWeakPassword,
    LocalAuthAdmin,
    SupabaseAuthAdmin,
    build_auth_admin,
    member_email,
)

LEGACY_KEY = "eyJtest.key.value"
NEW_KEY = "sb_secret_dummy"
ANON_KEY = "sb_publishable_dummy"
USER_TOKEN = "user.access.token"
BASE = "https://example.supabase.co"


def test_member_email():
    assert member_email("ramesh") == "ramesh@members.invalid"


# ---- local ---------------------------------------------------------------------------------


def test_local_create_verify_find_update(tmp_path):
    admin = LocalAuthAdmin(tmp_path / "nested" / "users.json")
    user_id = admin.create_user("Ramesh@members.invalid", "first-pass")
    assert isinstance(user_id, UUID)

    assert admin.find_user_id("ramesh@MEMBERS.invalid") == user_id
    assert admin.find_user_id("nobody@members.invalid") is None
    assert admin.verify_password("ramesh@members.invalid", "first-pass") == user_id
    assert admin.verify_password("ramesh@members.invalid", "wrong") is None
    assert admin.verify_password("nobody@members.invalid", "first-pass") is None

    admin.update_password(user_id, "second-pass")
    assert admin.verify_password("ramesh@members.invalid", "first-pass") is None
    assert admin.verify_password("ramesh@members.invalid", "second-pass") == user_id


def test_local_duplicate_email_is_refused(tmp_path):
    admin = LocalAuthAdmin(tmp_path / "users.json")
    admin.create_user("a@members.invalid", "pw")
    with pytest.raises(AuthAdminUserExists):
        admin.create_user("A@members.invalid", "pw2")


def test_local_store_holds_no_plaintext_and_leaves_no_temp_files(tmp_path):
    path = tmp_path / "users.json"
    admin = LocalAuthAdmin(path)
    user_id = admin.create_user("a@members.invalid", "plaintext-password")
    admin.update_password(user_id, "another-plaintext")
    raw = path.read_text(encoding="utf-8")
    assert "plaintext" not in raw
    assert set(json.loads(raw)["users"][str(user_id)]) == {"email", "salt", "hash"}
    assert [p.name for p in tmp_path.iterdir()] == ["users.json"]


def test_local_create_user_banned_cannot_sign_in_until_unbanned(tmp_path):
    admin = LocalAuthAdmin(tmp_path / "users.json")
    user_id = admin.create_user("a@members.invalid", "pw-banned-1", banned=True)
    assert admin.verify_password("a@members.invalid", "pw-banned-1") is None

    admin.set_banned(user_id, False)
    assert admin.verify_password("a@members.invalid", "pw-banned-1") == user_id


def test_local_update_unknown_user_fails(tmp_path):
    with pytest.raises(AuthAdminError):
        LocalAuthAdmin(tmp_path / "users.json").update_password(uuid4(), "x")


# ---- supabase ------------------------------------------------------------------------------


def make_admin(handler, key=LEGACY_KEY, anon_key=ANON_KEY):
    client = httpx.Client(transport=httpx.MockTransport(handler))
    return SupabaseAuthAdmin(BASE + "/", key, client=client, anon_key=anon_key)


def test_create_user_request_shape_legacy_key():
    seen = []
    new_id = uuid4()

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        return httpx.Response(200, json={"id": str(new_id), "email": "a@members.invalid"})

    assert make_admin(handler).create_user("a@members.invalid", "pw-1") == new_id
    (request,) = seen
    assert request.method == "POST"
    assert request.url.path == "/auth/v1/admin/users"
    assert json.loads(request.content) == {
        "email": "a@members.invalid",
        "password": "pw-1",
        "email_confirm": True,
    }
    assert request.headers["apikey"] == LEGACY_KEY
    assert request.headers["authorization"] == f"Bearer {LEGACY_KEY}"


def test_create_user_banned_is_one_call_with_a_ban_duration():
    seen = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        return httpx.Response(200, json={"id": str(uuid4())})

    make_admin(handler).create_user("a@members.invalid", "pw-1", banned=True)
    (request,) = seen  # one call: never a moment in which the account could sign in
    assert request.method == "POST"
    assert request.url.path == "/auth/v1/admin/users"
    assert json.loads(request.content) == {
        "email": "a@members.invalid",
        "password": "pw-1",
        "email_confirm": True,
        "ban_duration": "876000h",
    }


def test_create_user_not_banned_sends_no_ban_duration():
    seen = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        return httpx.Response(200, json={"id": str(uuid4())})

    make_admin(handler).create_user("a@members.invalid", "pw-1", banned=False)
    assert "ban_duration" not in json.loads(seen[0].content)


def test_new_style_key_goes_only_in_apikey_header():
    seen = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        return httpx.Response(200, json={"id": str(uuid4())})

    make_admin(handler, key=NEW_KEY).create_user("a@members.invalid", "pw")
    assert seen[0].headers["apikey"] == NEW_KEY
    assert "authorization" not in seen[0].headers


def test_create_user_exists_variants():
    for body in (
        {"code": 422, "error_code": "email_exists", "msg": "A user with this email exists"},
        {"code": 422, "error_code": "user_already_exists", "msg": "User already registered"},
        {"code": 422, "msg": "A user with this email address has already been registered"},
    ):
        admin = make_admin(lambda r, b=body: httpx.Response(422, json=b))
        with pytest.raises(AuthAdminUserExists):
            admin.create_user("a@members.invalid", "pw")
    admin = make_admin(lambda r: httpx.Response(400, json={"msg": "User already registered"}))
    with pytest.raises(AuthAdminUserExists):
        admin.create_user("a@members.invalid", "pw")
    admin = make_admin(lambda r: httpx.Response(400, json={"msg": "Password too weak"}))
    with pytest.raises(AuthAdminError) as info:
        admin.create_user("a@members.invalid", "pw")
    assert not isinstance(info.value, AuthAdminUserExists)


def test_update_password_request_shape():
    seen = []
    user_id = uuid4()

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        return httpx.Response(200, json={"id": str(user_id)})

    make_admin(handler).update_password(user_id, "new-pass")
    (request,) = seen
    assert request.method == "PUT"
    assert request.url.path == f"/auth/v1/admin/users/{user_id}"
    assert json.loads(request.content) == {"password": "new-pass"}


def test_find_user_id_pages_until_found_or_empty():
    target = uuid4()
    pages = {
        "1": [{"id": str(uuid4()), "email": "x@members.invalid"}],
        "2": [{"id": str(target), "email": "Target@Members.invalid"}],
    }
    requested = []

    def handler(request: httpx.Request) -> httpx.Response:
        requested.append(dict(request.url.params))
        return httpx.Response(200, json={"users": pages.get(request.url.params["page"], [])})

    admin = make_admin(handler)
    assert admin.find_user_id("target@members.invalid") == target
    assert [p["page"] for p in requested] == ["1", "2"]
    assert all(p["per_page"] == "200" for p in requested)

    requested.clear()
    assert admin.find_user_id("missing@members.invalid") is None
    assert [p["page"] for p in requested] == ["1", "2", "3"]  # stops at the first empty page


def test_errors_never_carry_the_key_or_the_response_body():
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(500, text="internal secret-body-detail")

    admin = make_admin(handler)
    for call in (
        lambda: admin.create_user("a@members.invalid", "pw"),
        lambda: admin.update_password(uuid4(), "pw"),
        lambda: admin.find_user_id("a@members.invalid"),
    ):
        with pytest.raises(AuthAdminError) as info:
            call()
        message = str(info.value)
        assert "500" in message
        assert LEGACY_KEY not in message
        assert "secret-body-detail" not in message


def test_network_errors_become_auth_admin_errors_without_details():
    def handler(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError(f"cannot reach {LEGACY_KEY}")

    with pytest.raises(AuthAdminError) as info:
        make_admin(handler).find_user_id("a@members.invalid")
    assert LEGACY_KEY not in str(info.value)


# ---- CR-01: current-password check and session revocation ---------------------------------


def test_verify_password_signs_in_with_the_anon_key_then_drops_that_session():
    seen = []
    user_id = uuid4()

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        if request.url.path == "/auth/v1/token":
            return httpx.Response(
                200, json={"access_token": "throwaway.session.token", "user": {"id": str(user_id)}}
            )
        return httpx.Response(204)

    admin = make_admin(handler)
    assert admin.verify_password("a@members.invalid", "current-pw") == user_id
    sign_in, logout = seen
    assert sign_in.method == "POST"
    assert sign_in.url.path == "/auth/v1/token"
    assert sign_in.url.params["grant_type"] == "password"
    assert json.loads(sign_in.content) == {"email": "a@members.invalid", "password": "current-pw"}
    assert sign_in.headers["apikey"] == ANON_KEY  # never the service key
    assert LEGACY_KEY not in str(sign_in.headers)
    assert logout.url.path == "/auth/v1/logout"
    assert logout.url.params["scope"] == "local"
    assert logout.headers["authorization"] == "Bearer throwaway.session.token"


def test_verify_password_wrong_credentials_is_none():
    admin = make_admin(
        lambda r: httpx.Response(400, json={"error_code": "invalid_credentials"})
    )
    assert admin.verify_password("a@members.invalid", "wrong") is None


def test_verify_password_ignores_a_failed_throwaway_logout():
    user_id = uuid4()

    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/auth/v1/token":
            return httpx.Response(200, json={"access_token": "t", "user": {"id": str(user_id)}})
        return httpx.Response(500)

    assert make_admin(handler).verify_password("a@members.invalid", "pw") == user_id


def test_verify_password_upstream_errors():
    with pytest.raises(AuthAdminRateLimited):
        make_admin(lambda r: httpx.Response(429)).verify_password("a@members.invalid", "pw")
    for response in (httpx.Response(500), httpx.Response(200, json={"user": {}})):
        with pytest.raises(AuthAdminError) as info:
            make_admin(lambda r, resp=response: resp).verify_password("a@members.invalid", "pw")
        assert not isinstance(info.value, AuthAdminRateLimited)


def test_verify_password_without_an_anon_key_fails_closed():
    calls = []
    admin = make_admin(lambda r: calls.append(r) or httpx.Response(200), anon_key=None)
    with pytest.raises(AuthAdminError):
        admin.verify_password("a@members.invalid", "pw")
    assert calls == []


def test_revoke_other_sessions_uses_the_callers_token_with_scope_others():
    seen = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        return httpx.Response(204)

    make_admin(handler).revoke_other_sessions(USER_TOKEN)
    (request,) = seen
    assert request.method == "POST"
    assert request.url.path == "/auth/v1/logout"
    assert request.url.params["scope"] == "others"
    assert request.headers["authorization"] == f"Bearer {USER_TOKEN}"
    assert request.headers["apikey"] == ANON_KEY


def test_revoke_other_sessions_failure_is_an_error_without_the_token():
    with pytest.raises(AuthAdminError) as info:
        make_admin(lambda r: httpx.Response(401)).revoke_other_sessions(USER_TOKEN)
    assert USER_TOKEN not in str(info.value)


def test_local_revoke_other_sessions_is_a_no_op(tmp_path):
    LocalAuthAdmin(tmp_path / "users.json").revoke_other_sessions("anything")


def test_build_auth_admin_requires_the_anon_key_in_supabase_mode():
    base = {
        "ENV": "development",
        "AUTH_MODE": "supabase",
        "SUPABASE_URL": BASE,
        "SUPABASE_SERVICE_ROLE_KEY": NEW_KEY,
    }
    with pytest.raises(RuntimeError, match="SUPABASE_ANON_KEY"):
        build_auth_admin(Settings(_env_file=None, **base))
    admin = build_auth_admin(Settings(_env_file=None, SUPABASE_ANON_KEY=ANON_KEY, **base))
    assert isinstance(admin, SupabaseAuthAdmin)


# ---- WR-06: a 422 is not always "user exists" ----------------------------------------------

WEAK = {
    "code": 422,
    "error_code": "weak_password",
    "msg": "Password should contain at least one character of each: ...",
    "weak_password": {"reasons": ["characters"]},
}


def test_create_user_weak_password_is_not_user_exists():
    admin = make_admin(lambda r: httpx.Response(422, json=WEAK))
    with pytest.raises(AuthAdminWeakPassword):
        admin.create_user("a@members.invalid", "pw")


def test_create_user_other_422_is_a_plain_error():
    admin = make_admin(
        lambda r: httpx.Response(422, json={"code": 422, "error_code": "validation_failed"})
    )
    with pytest.raises(AuthAdminError) as info:
        admin.create_user("a@members.invalid", "pw")
    assert type(info.value) is AuthAdminError
    assert "422" in str(info.value)


def test_update_password_weak_password_variants():
    for status, body in (
        (422, WEAK),
        (400, {"error_code": "weak_password", "msg": "weak"}),
        (422, {"code": 422, "msg": "Password should be at least 6 characters"}),
    ):
        admin = make_admin(lambda r, s=status, b=body: httpx.Response(s, json=b))
        with pytest.raises(AuthAdminWeakPassword):
            admin.update_password(uuid4(), "pw")


def test_update_password_other_failures_stay_plain_errors():
    for status, body in ((422, {"error_code": "validation_failed"}), (500, {"msg": "x"})):
        admin = make_admin(lambda r, s=status, b=body: httpx.Response(s, json=b))
        with pytest.raises(AuthAdminError) as info:
            admin.update_password(uuid4(), "pw")
        assert type(info.value) is AuthAdminError


# ---- plan 02-02: delete_user and revoke_all_sessions ---------------------------------------


def test_supabase_delete_user_request_shape_and_404_is_success():
    seen = []
    user_id = uuid4()

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        return httpx.Response(200)

    make_admin(handler).delete_user(user_id)
    (request,) = seen
    assert request.method == "DELETE"
    assert request.url.path == f"/auth/v1/admin/users/{user_id}"
    assert request.headers["apikey"] == LEGACY_KEY
    assert request.headers["authorization"] == f"Bearer {LEGACY_KEY}"

    make_admin(lambda r: httpx.Response(404)).delete_user(user_id)  # already gone


def test_supabase_delete_user_failure_carries_no_key_body_or_id():
    user_id = uuid4()
    admin = make_admin(lambda r: httpx.Response(500, text="secret-body-detail"))
    with pytest.raises(AuthAdminError) as info:
        admin.delete_user(user_id)
    message = str(info.value)
    assert "500" in message
    assert LEGACY_KEY not in message
    assert "secret-body-detail" not in message
    assert str(user_id) not in message


def test_supabase_revoke_all_sessions_signs_in_then_signs_out_globally():
    seen = []
    user_id = uuid4()

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        if request.url.path == "/auth/v1/token":
            return httpx.Response(
                200, json={"access_token": "fresh.session.token", "user": {"id": str(user_id)}}
            )
        return httpx.Response(204)

    make_admin(handler).revoke_all_sessions(user_id, "a@members.invalid", "Temp-Pass-1234")
    sign_in, logout = seen
    assert sign_in.method == "POST"
    assert sign_in.url.path == "/auth/v1/token"
    assert sign_in.url.params["grant_type"] == "password"
    assert json.loads(sign_in.content) == {
        "email": "a@members.invalid",
        "password": "Temp-Pass-1234",
    }
    assert sign_in.headers["apikey"] == ANON_KEY
    assert LEGACY_KEY not in str(sign_in.headers)
    assert logout.method == "POST"
    assert logout.url.path == "/auth/v1/logout"
    assert logout.url.params["scope"] == "global"
    assert logout.headers["authorization"] == "Bearer fresh.session.token"
    assert logout.headers["apikey"] == ANON_KEY


def test_supabase_revoke_all_sessions_refuses_a_different_account():
    seen = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        return httpx.Response(
            200, json={"access_token": "other.token", "user": {"id": str(uuid4())}}
        )

    with pytest.raises(AuthAdminError, match="does not match"):
        make_admin(handler).revoke_all_sessions(uuid4(), "a@members.invalid", "pw")
    assert [r.url.path for r in seen] == ["/auth/v1/token"]  # never signed out the wrong user


def test_supabase_revoke_all_sessions_error_paths_hold_no_secrets():
    user_id = uuid4()
    for response in (
        httpx.Response(400, json={"error_code": "invalid_credentials"}),
        httpx.Response(500, text="secret-body-detail"),
        httpx.Response(200, json={"user": {}}),
    ):
        admin = make_admin(lambda r, resp=response: resp)
        with pytest.raises(AuthAdminError) as info:
            admin.revoke_all_sessions(user_id, "a@members.invalid", "Temp-Pass-1234")
        message = str(info.value)
        for secret in (LEGACY_KEY, ANON_KEY, "Temp-Pass-1234", "a@members.invalid"):
            assert secret not in message
        assert "secret-body-detail" not in message
    with pytest.raises(AuthAdminRateLimited):
        make_admin(lambda r: httpx.Response(429)).revoke_all_sessions(user_id, "a@m.invalid", "x")


def test_supabase_revoke_all_sessions_logout_failure_is_an_error():
    user_id = uuid4()

    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/auth/v1/token":
            return httpx.Response(200, json={"access_token": "t", "user": {"id": str(user_id)}})
        return httpx.Response(500)

    with pytest.raises(AuthAdminError):
        make_admin(handler).revoke_all_sessions(user_id, "a@members.invalid", "pw")


def test_local_delete_user_removes_the_account(tmp_path):
    admin = LocalAuthAdmin(tmp_path / "users.json")
    user_id = admin.create_user("a@members.invalid", "pw-one")
    admin.delete_user(user_id)
    assert admin.find_user_id("a@members.invalid") is None
    assert admin.verify_password("a@members.invalid", "pw-one") is None
    with pytest.raises(AuthAdminError):
        admin.delete_user(user_id)


def test_local_revoke_all_sessions_needs_the_matching_password(tmp_path):
    admin = LocalAuthAdmin(tmp_path / "users.json")
    user_id = admin.create_user("a@members.invalid", "pw-one")
    admin.revoke_all_sessions(user_id, "a@members.invalid", "pw-one")  # no-op, no error
    with pytest.raises(AuthAdminError):
        admin.revoke_all_sessions(user_id, "a@members.invalid", "wrong")
    with pytest.raises(AuthAdminError):
        admin.revoke_all_sessions(uuid4(), "a@members.invalid", "pw-one")


# ---- plan 02-02: set_banned ----------------------------------------------------------------


@pytest.mark.parametrize(("banned", "duration"), [(True, "876000h"), (False, "none")])
def test_supabase_set_banned_request_shape(banned, duration):
    seen = []
    user_id = uuid4()

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        return httpx.Response(200, json={"id": str(user_id)})

    make_admin(handler).set_banned(user_id, banned)
    (request,) = seen
    assert request.method == "PUT"
    assert request.url.path == f"/auth/v1/admin/users/{user_id}"
    assert json.loads(request.content) == {"ban_duration": duration}
    assert request.headers["apikey"] == LEGACY_KEY
    assert request.headers["authorization"] == f"Bearer {LEGACY_KEY}"


def test_supabase_set_banned_failure_holds_no_key_body_or_id():
    user_id = uuid4()
    with pytest.raises(AuthAdminError) as info:
        make_admin(lambda r: httpx.Response(500, text="secret-body-detail")).set_banned(
            user_id, True
        )
    message = str(info.value)
    assert "500" in message
    assert LEGACY_KEY not in message
    assert "secret-body-detail" not in message
    assert str(user_id) not in message


def test_local_ban_blocks_the_password_until_lifted(tmp_path):
    admin = LocalAuthAdmin(tmp_path / "users.json")
    user_id = admin.create_user("a@members.invalid", "pw-one")
    admin.set_banned(user_id, True)
    assert admin.verify_password("a@members.invalid", "pw-one") is None
    with pytest.raises(AuthAdminError):
        admin.revoke_all_sessions(user_id, "a@members.invalid", "pw-one")
    admin.set_banned(user_id, False)
    assert admin.verify_password("a@members.invalid", "pw-one") == user_id


def test_local_set_banned_unknown_user_fails(tmp_path):
    with pytest.raises(AuthAdminError):
        LocalAuthAdmin(tmp_path / "users.json").set_banned(uuid4(), True)
