"""The demo seed, its password handling, the seed CLI and the local-auth dev tooling."""

from __future__ import annotations

import importlib.util
import uuid
from decimal import Decimal
from types import SimpleNamespace

import jwt
import pytest
from cryptography.hazmat.primitives import serialization
from pydantic import SecretStr
from sqlalchemy import text
from sqlalchemy.orm import Session

from app.core.db import make_engine
from app.core.tokens import StaticJWKSProvider, TokenVerifier, mint_local_token
from app.models import (
    BusinessSettings,
    Category,
    Product,
    Profile,
    StockMovement,
)
from app.seed import SeedReport, seed
from app.seed import __main__ as seed_cli
from app.services.auth_admin import LocalAuthAdmin, member_email
from tests import dbutil

# ---- helpers ----------------------------------------------------------------------------


class CountingPasswords:
    """password_for stand-in that records every call, with a record of the call order."""

    def __init__(self, events: list | None = None) -> None:
        self.calls: list[str] = []
        self.events = events if events is not None else []

    def __call__(self, username: str) -> str:
        self.calls.append(username)
        self.events.append(("password_for", username))
        return f"Pw-{username}-{uuid.uuid4().hex[:8]}"


class SpyAuthAdmin:
    """Wraps an AuthAdmin and records each call (name, email or id) in order."""

    def __init__(self, inner, events: list | None = None) -> None:
        self.inner = inner
        self.events = events if events is not None else []

    def create_user(self, email, password):
        self.events.append(("create_user", email))
        return self.inner.create_user(email, password)

    def update_password(self, user_id, password):
        self.events.append(("update_password", str(user_id)))
        return self.inner.update_password(user_id, password)

    def find_user_id(self, email):
        return self.inner.find_user_id(email)


def _lines(path) -> list[list[str]]:
    """Password-file lines split on the two-space separator: [timestamp, KIND, email, pw?]."""
    return [line.split("  ") for line in path.read_text(encoding="utf-8").splitlines() if line]


def _kinds(path, email: str | None = None) -> list[str]:
    return [p[1] for p in _lines(path) if email is None or p[2] == email]


def _password(path, email: str) -> str:
    """The newest PENDING password recorded for ``email``."""
    return [p[3] for p in _lines(path) if p[1] == "PENDING" and p[2] == email][-1]


# ---- seed(): data and idempotency (DB) --------------------------------------------------


@pytest.mark.db
def test_seed_loads_catalogue_settings_and_accounts(db_session, local_auth_admin):
    passwords = CountingPasswords()
    report = seed(db_session, local_auth_admin, password_for=passwords)

    assert isinstance(report, SeedReport)
    assert sorted(report.created_users) == ["admin", "ramesh"]
    assert report.linked_users == []

    categories = db_session.query(Category).all()
    assert len(categories) == 11
    assert sum(1 for c in categories if c.parent_id is None) == 3
    assert sum(1 for c in categories if c.parent_id is not None) == 8

    products = db_session.query(Product).all()
    assert len(products) == 16
    assert all(p.is_active and p.stock_qty > 0 for p in products)

    movements = db_session.query(StockMovement).all()
    assert len(movements) == 16
    assert {m.reason for m in movements} == {"seed"}
    stock_by_product = {p.id: p.stock_qty for p in products}
    assert all(m.change == m.stock_after == stock_by_product[m.product_id] for m in movements)

    assert db_session.query(BusinessSettings).count() == 1

    ramesh = db_session.query(Profile).filter_by(username="ramesh").one()
    assert ramesh.role == "member"
    assert ramesh.must_change_password is True
    assert ramesh.credit_allowed is False
    assert ramesh.state_code == "33"
    assert ramesh.business_name == "Ramesh Traders"
    admin = db_session.query(Profile).filter_by(username="admin").one()
    assert admin.role == "admin"
    assert admin.must_change_password is True

    # The profile id is the auth user id.
    assert ramesh.id == local_auth_admin.find_user_id(member_email("ramesh"))
    assert admin.id == local_auth_admin.find_user_id(member_email("admin"))


@pytest.mark.db
def test_order_example_is_exact_in_decimal(db_session, local_auth_admin):
    seed(db_session, local_auth_admin, password_for=CountingPasswords())
    tea = db_session.query(Product).filter_by(sku="TEA-250").one()
    rice = db_session.query(Product).filter_by(sku="RIC-BAS").one()
    assert isinstance(tea.price, Decimal)

    subtotal = 24 * tea.price + 24 * rice.price
    gst = 24 * tea.price * tea.gst_rate / 100 + 24 * rice.price * rice.gst_rate / 100
    assert subtotal == Decimal("4680.00")
    assert gst == Decimal("234.00")
    assert subtotal + gst == Decimal("4914.00")


@pytest.mark.db
def test_password_for_runs_once_per_created_user_just_before_create_user(
    db_session, local_auth_admin
):
    events: list = []
    spy = SpyAuthAdmin(local_auth_admin, events)
    passwords = CountingPasswords(events)
    seed(db_session, spy, password_for=passwords)

    assert sorted(passwords.calls) == ["admin", "ramesh"]
    for username in ("ramesh", "admin"):
        email = member_email(username)
        i = events.index(("password_for", username))
        assert events[i + 1] == ("create_user", email)


@pytest.mark.db
def test_second_run_creates_nothing_and_never_touches_passwords(db_session, local_auth_admin):
    seed(db_session, local_auth_admin, password_for=CountingPasswords())
    counts_before = {
        t: db_session.execute(text(f"SELECT count(*) FROM {t}")).scalar_one()  # noqa: S608
        for t in ("categories", "products", "stock_movements", "business_settings", "profiles")
    }

    events: list = []
    spy = SpyAuthAdmin(local_auth_admin, events)
    passwords = CountingPasswords(events)
    report = seed(db_session, spy, password_for=passwords)

    assert report.created_users == [] and report.linked_users == []
    assert passwords.calls == []
    assert not [e for e in events if e[0] in {"create_user", "update_password"}]
    counts_after = {
        t: db_session.execute(text(f"SELECT count(*) FROM {t}")).scalar_one()  # noqa: S608
        for t in counts_before
    }
    assert counts_after == counts_before


@pytest.mark.db
def test_existing_auth_user_without_profile_is_linked(db_session, local_auth_admin):
    existing_id = local_auth_admin.create_user(member_email("ramesh"), "Existing-Pw-123")
    events: list = []
    spy = SpyAuthAdmin(local_auth_admin, events)
    passwords = CountingPasswords(events)
    report = seed(db_session, spy, password_for=passwords)

    assert report.linked_users == ["ramesh"]
    assert report.created_users == ["admin"]
    assert passwords.calls == ["admin"]
    assert ("create_user", member_email("ramesh")) not in events
    ramesh = db_session.query(Profile).filter_by(username="ramesh").one()
    assert ramesh.id == existing_id
    assert ramesh.must_change_password is True
    # The existing password is untouched.
    still_valid = local_auth_admin.verify_password(member_email("ramesh"), "Existing-Pw-123")
    assert still_valid == existing_id


# ---- CLI (own schema per test, committed rows) ------------------------------------------


@pytest.fixture
def cli(test_database_url, make_settings, tmp_path):
    schema = dbutil.new_schema_name()
    engine = make_engine(test_database_url, schema, pool_size=1, max_overflow=0)
    pw_file = tmp_path / "pw.txt"
    users = tmp_path / "users.json"
    try:
        with engine.connect() as conn:
            dbutil.create_schema(conn, schema)
            dbutil.migrate(conn, schema)
        settings = make_settings(
            DATABASE_URL=test_database_url,
            DB_SCHEMA=schema,
            LOCAL_AUTH_STORE_PATH=users,
            SEED_PASSWORDS_FILE=pw_file,
            SEED_ADMIN_PASSWORD=None,
            SEED_MEMBER_TEMP_PASSWORD=None,
        )
        yield SimpleNamespace(
            settings=settings,
            engine=engine,
            schema=schema,
            pw_file=pw_file,
            auth=LocalAuthAdmin(users),
        )
    finally:
        with engine.connect() as conn:
            dbutil.drop_schema(conn, schema)
        engine.dispose()


def _profile(cli, username: str) -> Profile:
    with Session(cli.engine) as session:
        return session.query(Profile).filter_by(username=username).one()


@pytest.mark.db
def test_cli_records_pending_before_create_and_created_after(cli, capsys, monkeypatch):
    seen_before_create: dict[str, str] = {}

    class FileReadingAdmin(SpyAuthAdmin):
        def create_user(self, email, password):
            seen_before_create[email] = (
                cli.pw_file.read_text(encoding="utf-8") if cli.pw_file.exists() else ""
            )
            seen_before_create[email + "|pw"] = password
            return super().create_user(email, password)

    monkeypatch.setattr(seed_cli, "build_auth_admin", lambda _s: FileReadingAdmin(cli.auth))

    assert seed_cli.main(cli.settings, []) == 0
    out = capsys.readouterr().out

    for username in ("ramesh", "admin"):
        email = member_email(username)
        password = seen_before_create[email + "|pw"]
        # The PENDING line (with the password) was already on disk when create_user ran.
        assert f"PENDING  {email}  {password}" in seen_before_create[email]
        assert password not in out
        assert _kinds(cli.pw_file, email) == ["PENDING", "CREATED"]
        created = [p for p in _lines(cli.pw_file) if p[1] == "CREATED" and p[2] == email][0]
        assert len(created) == 3  # no password on the CREATED line
        assert cli.auth.verify_password(email, _password(cli.pw_file, email)) is not None

    assert str(cli.pw_file) in out
    assert cli.pw_file.is_absolute()
    assert "ramesh" in out and "admin" in out

    before = cli.pw_file.read_bytes()
    assert seed_cli.main(cli.settings, []) == 0
    assert cli.pw_file.read_bytes() == before
    assert "No new passwords" in capsys.readouterr().out


@pytest.mark.db
def test_cli_uses_configured_passwords_without_writing_them(cli, capsys):
    settings = cli.settings.model_copy(
        update={
            "SEED_ADMIN_PASSWORD": SecretStr("Admin-Known-Pw-1"),
            "SEED_MEMBER_TEMP_PASSWORD": SecretStr("Temp-Pw-9"),
        }
    )
    assert seed_cli.main(settings, []) == 0
    out = capsys.readouterr().out
    assert "No new passwords" in out
    assert "PENDING" not in cli.pw_file.read_text(encoding="utf-8")
    assert "Admin-Known-Pw-1" not in out + cli.pw_file.read_text(encoding="utf-8")
    assert cli.auth.verify_password(member_email("admin"), "Admin-Known-Pw-1") is not None
    assert cli.auth.verify_password(member_email("ramesh"), "Temp-Pw-9") is not None


@pytest.mark.db
def test_crash_after_create_user_keeps_the_password_and_rerun_links(cli, capsys, monkeypatch):
    def boom(*_args, **_kwargs):
        raise RuntimeError("simulated crash before commit")

    with monkeypatch.context() as patch:
        patch.setattr("app.seed._add_profile", boom)
        assert seed_cli.main(cli.settings, []) == 1
    out = capsys.readouterr().out
    assert "re-run" in out.lower()

    email = member_email("ramesh")
    # The account exists on the auth side, the profile was rolled back, the password is on file.
    assert _kinds(cli.pw_file, email) == ["PENDING"]
    crashed_password = _password(cli.pw_file, email)
    assert cli.auth.verify_password(email, crashed_password) is not None
    with Session(cli.engine) as session:
        assert session.query(Profile).count() == 0

    assert seed_cli.main(cli.settings, []) == 0
    capsys.readouterr()
    # Re-run links the existing auth user: no new password for it, and the old one still works.
    assert _kinds(cli.pw_file, email) == ["PENDING", "LINKED"]
    assert cli.auth.verify_password(email, crashed_password) is not None
    assert _profile(cli, "ramesh").id == cli.auth.find_user_id(email)
    assert _kinds(cli.pw_file, member_email("admin"))[-1] == "CREATED"


@pytest.mark.db
def test_reset_password_records_first_then_replaces_the_password(cli, capsys, monkeypatch):
    assert seed_cli.main(cli.settings, []) == 0
    capsys.readouterr()
    email = member_email("ramesh")
    old_password = _password(cli.pw_file, email)

    # Pretend ramesh already changed his password, so the reset has something to restore.
    with Session(cli.engine) as session:
        session.query(Profile).filter_by(username="ramesh").update({"must_change_password": False})
        session.commit()

    seen_before_update: list[str] = []

    class Spy(SpyAuthAdmin):
        def update_password(self, user_id, password):
            seen_before_update.append(cli.pw_file.read_text(encoding="utf-8"))
            seen_before_update.append(password)
            return super().update_password(user_id, password)

    monkeypatch.setattr(seed_cli, "build_auth_admin", lambda _s: Spy(cli.auth))
    assert seed_cli.main(cli.settings, ["--reset-password", "ramesh"]) == 0
    out = capsys.readouterr().out

    new_password = seen_before_update[1]
    assert f"PENDING  {email}  {new_password}" in seen_before_update[0]  # recorded first
    assert new_password not in out and new_password != old_password
    assert _kinds(cli.pw_file, email) == ["PENDING", "CREATED", "PENDING", "RESET"]
    assert cli.auth.verify_password(email, old_password) is None
    assert cli.auth.verify_password(email, new_password) is not None
    assert _profile(cli, "ramesh").must_change_password is True


def _committed_flag(cli, username: str) -> bool:
    """must_change_password as another connection sees it (only committed data)."""
    with Session(cli.engine) as session:
        return session.query(Profile).filter_by(username=username).one().must_change_password


def _seed_and_clear_flag(cli, capsys) -> None:
    assert seed_cli.main(cli.settings, []) == 0
    capsys.readouterr()
    with Session(cli.engine) as session:
        session.query(Profile).filter_by(username="ramesh").update({"must_change_password": False})
        session.commit()


@pytest.mark.db
def test_reset_commits_the_flag_before_changing_the_password(cli, capsys, monkeypatch):
    _seed_and_clear_flag(cli, capsys)
    flag_at_update: list[bool] = []

    class Spy(SpyAuthAdmin):
        def update_password(self, user_id, password):
            flag_at_update.append(_committed_flag(cli, "ramesh"))
            return super().update_password(user_id, password)

    monkeypatch.setattr(seed_cli, "build_auth_admin", lambda _s: Spy(cli.auth))
    assert seed_cli.main(cli.settings, ["--reset-password", "ramesh"]) == 0
    assert flag_at_update == [True]  # already committed when the password changed


@pytest.mark.db
def test_reset_with_a_failing_password_change_leaves_the_flag_set(cli, capsys, monkeypatch):
    _seed_and_clear_flag(cli, capsys)
    email = member_email("ramesh")
    old_password = _password(cli.pw_file, email)

    class Failing(SpyAuthAdmin):
        def update_password(self, user_id, password):
            raise RuntimeError("auth backend down")

    monkeypatch.setattr(seed_cli, "build_auth_admin", lambda _s: Failing(cli.auth))
    assert seed_cli.main(cli.settings, ["--reset-password", "ramesh"]) == 1
    out = capsys.readouterr().out
    assert "must change password" in out
    assert _committed_flag(cli, "ramesh") is True  # fail closed
    assert cli.auth.verify_password(email, old_password) is not None  # nothing else changed
    assert "RESET" not in _kinds(cli.pw_file, email)


@pytest.mark.db
def test_reset_whose_commit_fails_never_touches_the_password(cli, capsys, monkeypatch):
    _seed_and_clear_flag(cli, capsys)
    email = member_email("ramesh")
    old_password = _password(cli.pw_file, email)
    before = cli.pw_file.read_bytes()
    calls: list[str] = []

    class Spy(SpyAuthAdmin):
        def update_password(self, user_id, password):
            calls.append(password)
            return super().update_password(user_id, password)

    class FailingCommitSession(Session):
        def commit(self):
            raise RuntimeError("connection dropped")

    monkeypatch.setattr(seed_cli, "build_auth_admin", lambda _s: Spy(cli.auth))
    monkeypatch.setattr(seed_cli, "Session", FailingCommitSession)
    assert seed_cli.main(cli.settings, ["--reset-password", "ramesh"]) == 1
    assert "nothing was changed" in capsys.readouterr().out
    assert calls == []
    assert cli.pw_file.read_bytes() == before  # no PENDING line for a password never set
    assert cli.auth.verify_password(email, old_password) is not None
    assert _committed_flag(cli, "ramesh") is False


@pytest.mark.db
def test_reset_password_for_unknown_user_changes_nothing(cli, capsys):
    assert seed_cli.main(cli.settings, ["--reset-password", "nobody"]) == 1
    assert not cli.pw_file.exists()
    assert "nobody" in capsys.readouterr().out


# ---- no database needed -----------------------------------------------------------------


def test_cli_refuses_production(make_settings, tmp_path, capsys):
    pw_file = tmp_path / "pw.txt"
    settings = make_settings(
        ENV="production",
        AUTH_MODE="supabase",
        SUPABASE_URL="https://example.supabase.co",
        SUPABASE_SERVICE_ROLE_KEY="dummy",
        ADMIN_ORIGIN="https://admin.example.com",
        SEED_PASSWORDS_FILE=pw_file,
    )
    assert seed_cli.main(settings, []) == 2
    assert not pw_file.exists()
    assert "production" in capsys.readouterr().out.lower()
    assert seed_cli.main(settings, ["--reset-password", "ramesh"]) == 2
    assert not pw_file.exists()


def _load_local_auth_script():
    path = dbutil.BACKEND_DIR / "scripts" / "local_auth.py"
    spec = importlib.util.spec_from_file_location("local_auth_script", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def test_gen_keys_writes_a_key_pair_that_verifies_tokens(tmp_path):
    script = _load_local_auth_script()
    private_path = tmp_path / "keys" / "private.pem"
    jwks_path = tmp_path / "keys" / "jwks.json"
    script.gen_keys(private_path, jwks_path)

    with pytest.raises(FileExistsError):
        script.gen_keys(private_path, jwks_path)
    script.gen_keys(private_path, jwks_path, force=True)

    import json

    jwks = json.loads(jwks_path.read_text(encoding="utf-8"))
    assert jwks["keys"][0]["kid"] == "local-1"
    assert "d" not in jwks["keys"][0]  # public half only
    key = serialization.load_pem_private_key(private_path.read_bytes(), password=None)
    sub = str(uuid.uuid4())
    token = mint_local_token(key, "local-1", sub, "issuer-x", "authenticated")
    verifier = TokenVerifier("issuer-x", "authenticated", StaticJWKSProvider(jwks))
    assert str(verifier.verify(token).sub) == sub
    assert jwt.get_unverified_header(token)["kid"] == "local-1"


def test_mint_token_checks_the_local_password(tmp_path, make_settings):
    script = _load_local_auth_script()
    private_path = tmp_path / "private.pem"
    jwks_path = tmp_path / "jwks.json"
    script.gen_keys(private_path, jwks_path)
    store = LocalAuthAdmin(tmp_path / "users.json")
    user_id = store.create_user(member_email("ramesh"), "Right-Pw-1")
    settings = make_settings(
        LOCAL_PRIVATE_KEY_PATH=private_path,
        LOCAL_JWKS_PATH=jwks_path,
        LOCAL_AUTH_STORE_PATH=tmp_path / "users.json",
    )

    assert script.mint_token(settings, "ramesh", "Wrong-Pw") is None
    token = script.mint_token(settings, "ramesh", "Right-Pw-1")
    import json

    verifier = TokenVerifier(
        settings.jwt_issuer,
        settings.jwt_audience,
        StaticJWKSProvider(json.loads(jwks_path.read_text(encoding="utf-8"))),
    )
    assert verifier.verify(token).sub == user_id
