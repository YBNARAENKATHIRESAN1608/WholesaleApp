"""AuthAdmin adapters: the local scrypt store and the Supabase Admin API client (offline)."""

from __future__ import annotations

import json
from uuid import UUID, uuid4

import httpx
import pytest

from app.services.auth_admin import (
    AuthAdminError,
    AuthAdminUserExists,
    LocalAuthAdmin,
    SupabaseAuthAdmin,
    member_email,
)

LEGACY_KEY = "eyJtest.key.value"
NEW_KEY = "sb_secret_dummy"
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


def test_local_update_unknown_user_fails(tmp_path):
    with pytest.raises(AuthAdminError):
        LocalAuthAdmin(tmp_path / "users.json").update_password(uuid4(), "x")


# ---- supabase ------------------------------------------------------------------------------


def make_admin(handler, key=LEGACY_KEY):
    client = httpx.Client(transport=httpx.MockTransport(handler))
    return SupabaseAuthAdmin(BASE + "/", key, client=client)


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


def test_new_style_key_goes_only_in_apikey_header():
    seen = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        return httpx.Response(200, json={"id": str(uuid4())})

    make_admin(handler, key=NEW_KEY).create_user("a@members.invalid", "pw")
    assert seen[0].headers["apikey"] == NEW_KEY
    assert "authorization" not in seen[0].headers


def test_create_user_exists_variants():
    admin = make_admin(lambda r: httpx.Response(422, json={"msg": "anything"}))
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
