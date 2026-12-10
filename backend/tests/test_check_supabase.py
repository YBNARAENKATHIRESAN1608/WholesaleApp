"""check_supabase.py: the temporary sign-in user never survives a run (IN-03). Offline."""

from __future__ import annotations

import importlib.util
import json
import uuid
from pathlib import Path

import httpx
import pytest
from alembic.config import Config
from alembic.script import ScriptDirectory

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
        # Realistic sign-in, ban and sign-out behaviour for ban_and_global_signout. Off by
        # default: the older tests rely on every password grant being refused.
        self.realistic = False
        self.enforce_ban = True
        self.global_signout_works = True
        self.passwords: dict[str, str] = {}
        self.banned: dict[str, bool] = {}
        self.access: dict[str, str] = {}
        self.refresh: dict[str, str] = {}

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
            self.passwords[user_id] = body.get("password", "")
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
        if path.startswith("/auth/v1/admin/users/") and request.method == "PUT":
            user_id = path.rsplit("/", 1)[1]
            if user_id not in self.users:
                return httpx.Response(404)
            body = json.loads(request.content)
            if "ban_duration" in body:
                self.banned[user_id] = body["ban_duration"] != "none"
            return httpx.Response(200, json=self.users[user_id])
        if path == "/auth/v1/token":
            return self._token(request)
        if path == "/auth/v1/logout" and request.method == "POST":
            return self._logout(request)
        return httpx.Response(404)

    def _session(self, user_id: str) -> httpx.Response:
        n = len(self.access) + 1
        access, refresh = f"access-{n}", f"refresh-{n}"
        self.access[access] = user_id
        self.refresh[refresh] = user_id
        return httpx.Response(
            200, json={"access_token": access, "refresh_token": refresh, "user": {"id": user_id}}
        )

    def _token(self, request: httpx.Request) -> httpx.Response:
        refused = httpx.Response(400, json={"error_code": "invalid_credentials"})
        if not self.realistic:
            return refused
        body = json.loads(request.content)
        if request.url.params["grant_type"] == "refresh_token":
            user_id = self.refresh.get(body.get("refresh_token", ""))
            return self._session(user_id) if user_id else refused
        for user_id, user in self.users.items():
            if user["email"] == body.get("email") and self.passwords.get(user_id) == body.get(
                "password"
            ):
                if self.banned.get(user_id) and self.enforce_ban:
                    return refused
                return self._session(user_id)
        return refused

    def _logout(self, request: httpx.Request) -> httpx.Response:
        bearer = request.headers.get("authorization", "").removeprefix("Bearer ")
        user_id = self.access.get(bearer)
        if user_id is None:
            return httpx.Response(401)
        if request.url.params["scope"] == "global" and self.global_signout_works:
            self.refresh = {t: u for t, u in self.refresh.items() if u != user_id}
        return httpx.Response(204)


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


# ---- ban_and_global_signout (Phase 2, plan 02-02) -------------------------------------------


def test_ban_and_global_signout_passes_and_deletes_the_temporary_user(checker, fake):
    fake.realistic = True
    checker.ban_and_global_signout()
    assert fake.users == {}
    assert len(fake.deleted) == 1


def test_ban_not_enforced_is_reported_and_the_user_is_still_deleted(checker, script, fake):
    fake.realistic = True
    fake.enforce_ban = False
    with pytest.raises(script.CheckFailed, match="banned user could still sign in"):
        checker.ban_and_global_signout()
    assert fake.users == {}


def test_a_refresh_token_that_survives_global_signout_is_reported(checker, script, fake):
    fake.realistic = True
    fake.global_signout_works = False
    with pytest.raises(script.CheckFailed, match="refresh token survived"):
        checker.ban_and_global_signout()
    assert fake.users == {}


def test_a_failed_ban_call_is_reported_without_secrets(checker, script, fake):
    fake.realistic = True
    original = fake.handler

    def failing(request: httpx.Request) -> httpx.Response:
        if request.method == "PUT":
            return httpx.Response(500, text="secret-body-detail")
        return original(request)

    checker.client = httpx.Client(transport=httpx.MockTransport(failing))
    with pytest.raises(script.CheckFailed) as info:
        checker.ban_and_global_signout()
    message = str(info.value)
    assert "HTTP 500" in message
    assert "secret-body-detail" not in message
    assert "sb_secret_dummy" not in message
    assert fake.users == {}


def test_main_runs_the_ban_check_between_real_token_and_the_cleanup(script):
    source = SCRIPT.read_text(encoding="utf-8")
    assert (
        source.index('"real_token"')
        < source.index('"ban_and_global_signout"')
        < source.index('"smoke_users_cleaned"')
    )


# ---- the live table check follows the live revision -------------------------------------------

MODEL_TABLES = {"profiles", "products", "account_requests", "number_counters"}
PENDING = ("account_requests", "number_counters")


@pytest.fixture(scope="module")
def script_dir():
    return ScriptDirectory.from_config(
        Config(str(Path(__file__).resolve().parents[1] / "alembic.ini"))
    )


def test_pending_tables_are_the_new_tables_of_newer_revisions(script, script_dir):
    assert script.pending_tables(script_dir, "0003", "0004") == PENDING
    assert script.pending_tables(script_dir, "0002", "0004") == PENDING
    assert script.pending_tables(script_dir, "0004", "0004") == ()


@pytest.mark.parametrize("live", ["9999", None])
def test_a_live_revision_outside_this_history_fails(script, script_dir, live):
    with pytest.raises(script.CheckFailed, match="not in this code's history"):
        script.pending_tables(script_dir, live, "0004")


def test_a_missing_table_at_head_fails_and_names_it(script):
    present = MODEL_TABLES - {"number_counters"}
    fail, info = script.compare_tables(MODEL_TABLES, present, "0004", "0004", ())
    assert fail == "missing tables: number_counters"
    assert info is None
    # At head nothing is exempt, even a table some old revision declared.
    fail, _ = script.compare_tables(MODEL_TABLES, present, "0004", "0004", PENDING)
    assert fail == "missing tables: number_counters"


def test_pending_tables_are_info_not_failure_behind_head_with_the_flag(script):
    present = MODEL_TABLES - set(PENDING)
    fail, info = script.compare_tables(
        MODEL_TABLES, present, "0003", "0004", PENDING, allow_pending=True
    )
    assert fail is None
    assert "upgrade pending" in info
    assert "live schema at 0003, code head 0004" in info
    assert "account_requests, number_counters" in info


def test_a_table_no_pending_revision_declares_still_fails_behind_head(script):
    present = MODEL_TABLES - set(PENDING) - {"products"}
    fail, info = script.compare_tables(
        MODEL_TABLES, present, "0003", "0004", PENDING, allow_pending=True
    )
    assert fail == "missing tables: products"
    assert "upgrade pending" in info


def test_everything_present_behind_head_only_notes_the_pending_upgrade_with_the_flag(script):
    fail, info = script.compare_tables(
        MODEL_TABLES, MODEL_TABLES, "0003", "0004", PENDING, allow_pending=True
    )
    assert fail is None
    assert "upgrade pending" in info
    fail, info = script.compare_tables(MODEL_TABLES, MODEL_TABLES, "0004", "0004", ())
    assert (fail, info) == (None, None)


# ---- behind head fails unless the pre-upgrade flag is given (WR-05) ----------------------------


def test_behind_head_fails_by_default_even_with_every_table_present(script):
    fail, info = script.compare_tables(MODEL_TABLES, MODEL_TABLES, "0003", "0004", PENDING)
    assert info is None
    assert fail is not None
    assert "live schema at 0003, code head 0004: run the upgrade" in fail
    assert "--allow-pending-upgrade" in fail


def test_behind_head_without_the_flag_also_names_unexpected_missing_tables(script):
    present = MODEL_TABLES - set(PENDING) - {"products"}
    fail, _ = script.compare_tables(MODEL_TABLES, present, "0003", "0004", PENDING)
    assert "run the upgrade" in fail
    assert fail.endswith("missing tables: products")


def test_at_head_the_flag_changes_nothing(script):
    fail, info = script.compare_tables(
        MODEL_TABLES, MODEL_TABLES, "0004", "0004", (), allow_pending=True
    )
    assert (fail, info) == (None, None)
    present = MODEL_TABLES - {"number_counters"}
    fail, info = script.compare_tables(
        MODEL_TABLES, present, "0004", "0004", (), allow_pending=True
    )
    assert (fail, info) == ("missing tables: number_counters", None)


def test_the_flag_is_off_unless_given(script):
    assert script.parse_args([]).allow_pending_upgrade is False
    assert script.parse_args(["--allow-pending-upgrade"]).allow_pending_upgrade is True
    with pytest.raises(SystemExit):
        script.parse_args(["--allow-pending"])  # no abbreviation of the flag is accepted


def test_the_checker_passes_the_flag_to_the_table_comparison(script, make_settings):
    settings = make_settings(AUTH_MODE="supabase", SUPABASE_URL=BASE)
    assert script.Checker(settings).allow_pending_upgrade is False
    assert script.Checker(settings, allow_pending_upgrade=True).allow_pending_upgrade is True
    source = SCRIPT.read_text(encoding="utf-8")
    assert "allow_pending=self.allow_pending_upgrade" in source
    assert "allow_pending_upgrade=args.allow_pending_upgrade" in source


# ---- the seed check lets ramesh have set their own password -----------------------------------


def test_seed_passes_with_a_note_when_ramesh_changed_the_password(script):
    profiles = {"ramesh": ("member", False), "admin": ("admin", False)}
    assert script.seed_problems(16, profiles) == (None, "ramesh has set their own password")


def test_seed_passes_quietly_while_ramesh_has_the_temporary_password(script):
    profiles = {"ramesh": ("member", True), "admin": ("admin", False)}
    assert script.seed_problems(16, profiles) == (None, None)


def test_seed_fails_when_ramesh_admin_or_products_are_missing(script):
    ok = {"ramesh": ("member", True), "admin": ("admin", False)}
    fail, _ = script.seed_problems(16, {"admin": ("admin", False)})
    assert "ramesh" in fail
    fail, _ = script.seed_problems(16, {**ok, "ramesh": ("admin", True)})
    assert "ramesh" in fail
    fail, _ = script.seed_problems(16, {"ramesh": ("member", True)})
    assert "admin" in fail
    fail, _ = script.seed_problems(15, ok)
    assert "15 products" in fail
