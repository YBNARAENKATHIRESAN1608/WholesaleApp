"""check_supabase.py: the temporary sign-in user never survives a run (IN-03). Offline."""

from __future__ import annotations

import importlib.util
import json
import uuid
from pathlib import Path

import httpx
import pytest

BASE = "https://abcdefgh.supabase.co"
SCRIPT = Path(__file__).resolve().parents[1] / "scripts" / "check_supabase.py"


@pytest.fixture(scope="module")
def script():
    spec = importlib.util.spec_from_file_location("check_supabase_script", SCRIPT)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


class FakeAuth:
    """A tiny stand-in for the Supabase Auth admin API."""

    def __init__(self) -> None:
        self.users: dict[str, dict] = {}
        self.create_body = None  # None: a normal JSON body with the new id
        self.delete_status = 200
        self.deleted: list[str] = []

    def add(self, email: str, marker: bool) -> str:
        user_id = str(uuid.uuid4())
        meta = {"wholesale_smoke_test": True} if marker else {}
        self.users[user_id] = {"id": user_id, "email": email, "app_metadata": meta}
        return user_id

    def handler(self, request: httpx.Request) -> httpx.Response:
        path = request.url.path
        if path == "/auth/v1/admin/users" and request.method == "POST":
            body = json.loads(request.content)
            user_id = self.add(body["email"], marker=bool(body.get("app_metadata")))
            self.users[user_id]["app_metadata"] = body.get("app_metadata", {})
            if self.create_body is not None:
                return httpx.Response(200, content=self.create_body)
            return httpx.Response(200, json=self.users[user_id])
        if path == "/auth/v1/admin/users" and request.method == "GET":
            page = int(request.url.params["page"])
            users = list(self.users.values()) if page == 1 else []
            return httpx.Response(200, json={"users": users})
        if path.startswith("/auth/v1/admin/users/") and request.method == "DELETE":
            user_id = path.rsplit("/", 1)[1]
            if self.delete_status >= 400:
                return httpx.Response(self.delete_status)
            self.deleted.append(user_id)
            self.users.pop(user_id, None)
            return httpx.Response(200)
        if path == "/auth/v1/token":
            return httpx.Response(400, json={"error_code": "invalid_credentials"})
        return httpx.Response(404)


@pytest.fixture
def fake():
    return FakeAuth()


@pytest.fixture
def checker(script, make_settings, fake):
    settings = make_settings(
        AUTH_MODE="supabase",
        SUPABASE_URL=BASE,
        SUPABASE_SERVICE_ROLE_KEY="sb_secret_dummy",
        SUPABASE_ANON_KEY="sb_publishable_dummy",
    )
    checker = script.Checker(settings)
    checker.client = httpx.Client(transport=httpx.MockTransport(fake.handler))
    return checker


def test_failed_run_still_deletes_the_temporary_user(checker, script, fake):
    with pytest.raises(script.CheckFailed, match="password sign-in"):
        checker.real_token()
    assert fake.users == {}
    assert len(fake.deleted) == 1


def test_unreadable_create_body_still_deletes_the_temporary_user(checker, script, fake):
    fake.create_body = b"not json"
    with pytest.raises(script.CheckFailed, match="unexpected body"):
        checker.real_token()
    assert fake.users == {}  # found by pattern and marker, not by the unread id


def test_leftovers_of_an_earlier_run_are_swept_first(checker, script, fake):
    leftover = fake.add("smoke-0a1b2c3d@members.invalid", marker=True)
    with pytest.raises(script.CheckFailed):
        checker.real_token()
    assert leftover in fake.deleted


@pytest.mark.parametrize(
    ("email", "marker"),
    [
        ("smoke-0a1b2c3d@members.invalid", False),  # no marker: maybe a real member
        ("smoke-ramesh@members.invalid", True),  # wrong shape
        ("ramesh@members.invalid", True),
        ("smoke-0a1b2c3d@members.invalid.evil", True),
    ],
)
def test_sweep_never_touches_users_it_did_not_create(checker, script, fake, email, marker):
    keep = fake.add(email, marker=marker)
    checker.smoke_users_cleaned()
    assert keep in fake.users
    assert fake.deleted == []


def test_a_failed_delete_is_reported(checker, script, fake):
    fake.add("smoke-0a1b2c3d@members.invalid", marker=True)
    fake.delete_status = 500
    with pytest.raises(script.CheckFailed, match="HTTP 500"):
        checker.smoke_users_cleaned()


def test_main_runs_the_cleanup_check_after_real_token(script):
    source = SCRIPT.read_text(encoding="utf-8")
    assert source.index('"real_token"') < source.index('"smoke_users_cleaned"')
