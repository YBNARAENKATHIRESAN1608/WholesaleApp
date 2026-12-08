"""Migration 0001, the lock-down checks, the downgrade guard and the Settings fail-closed rules."""

from __future__ import annotations

import time

import pytest
from pydantic import ValidationError
from sqlalchemy import text

from app.core.config import REPO_ROOT, Settings
from app.core.db import make_engine
from app.core.dbsecurity import (
    DowngradeRefused,
    assert_downgrade_allowed,
    lockdown_violations,
)
from tests import dbutil

pytestmark = pytest.mark.db

_ENV_NAMES = ("ENV", "AUTH_MODE", "SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY", "ADMIN_ORIGIN")


# ---- database tests ---------------------------------------------------------------------


def test_profiles_table_exists_and_is_locked_down(db_engine, db_schema):
    with db_engine.connect() as conn:
        oid = conn.execute(
            text("SELECT to_regclass(:name)::oid"), {"name": f'"{db_schema}".profiles'}
        ).scalar_one()
        assert oid is not None
        assert lockdown_violations(conn, db_schema) == []
        conn.rollback()


def test_lockdown_check_reads_pg_tables_not_a_list(db_engine, db_schema):
    with db_engine.connect() as conn:
        conn.execute(text("CREATE TABLE zz_unlocked (id integer)"))
        try:
            problems = lockdown_violations(conn, db_schema)
        finally:
            conn.rollback()
    assert any("zz_unlocked" in p and "row level security" in p for p in problems)


def test_downgrade_guard_without_database():
    with pytest.raises(DowngradeRefused):
        assert_downgrade_allowed("public", environ={})
    with pytest.raises(DowngradeRefused):
        assert_downgrade_allowed("app", environ={})
    assert_downgrade_allowed(dbutil.new_schema_name(), environ={})
    assert_downgrade_allowed("public", environ={"ALLOW_PUBLIC_DOWNGRADE": "yes"})
    with pytest.raises(DowngradeRefused):
        assert_downgrade_allowed("public", environ={"ALLOW_PUBLIC_DOWNGRADE": "no"})


def test_refused_downgrade_leaves_tables_in_place(test_database_url):
    schema = dbutil.new_schema_name()
    engine = make_engine(test_database_url, schema, pool_size=1, max_overflow=0)
    try:
        with engine.connect() as conn:
            dbutil.create_schema(conn, schema)
            dbutil.migrate(conn, schema)
            # Pretending test_ is not the unprotected prefix makes this schema count as protected.
            with pytest.raises(DowngradeRefused):
                dbutil.downgrade(conn, schema, allowed_prefix="nomatch_")
            exists = conn.execute(
                text("SELECT to_regclass(:name)"), {"name": f'"{schema}".profiles'}
            ).scalar_one()
            assert exists is not None
            conn.rollback()
            # A plain downgrade of a test_ schema is allowed and removes the table.
            dbutil.downgrade(conn, schema)
            exists = conn.execute(
                text("SELECT to_regclass(:name)"), {"name": f'"{schema}".profiles'}
            ).scalar_one()
            assert exists is None
            conn.rollback()
    finally:
        with engine.connect() as conn:
            dbutil.drop_schema(conn, schema)
        engine.dispose()


def test_sweep_removes_only_stale_test_schemas(db_engine):
    stale = dbutil.new_schema_name(now=time.time() - 7200)
    fresh = dbutil.new_schema_name()
    with db_engine.connect() as conn:
        try:
            dbutil.create_schema(conn, stale)
            dbutil.create_schema(conn, fresh)
            dropped = dbutil.sweep_stale_schemas(conn, 3600)
            remaining = {
                row[0]
                for row in conn.execute(
                    text("SELECT nspname FROM pg_namespace WHERE nspname = ANY(:names)"),
                    {"names": [stale, fresh]},
                )
            }
            conn.rollback()
        finally:
            dbutil.drop_schema(conn, stale)
            dbutil.drop_schema(conn, fresh)
    assert stale in dropped
    assert fresh not in dropped
    assert remaining == {fresh}


def test_assert_test_schema_refuses_other_names():
    for name in ("public", "test_", "test_abc", "app", "test_1234567890_zzzzzz"):
        with pytest.raises(ValueError):
            dbutil.assert_test_schema(name)
    dbutil.assert_test_schema(dbutil.new_schema_name())


# ---- Settings tests (no database) -------------------------------------------------------

_PROD_KWARGS = {
    "AUTH_MODE": "supabase",
    "SUPABASE_URL": "https://example.supabase.co",
    "SUPABASE_SERVICE_ROLE_KEY": "dummy",
    "ADMIN_ORIGIN": "https://admin.example.com",
}


@pytest.fixture
def clean_env(monkeypatch):
    for name in _ENV_NAMES:
        monkeypatch.delenv(name, raising=False)


def test_env_defaults_to_production(clean_env):
    settings = Settings(_env_file=None, **_PROD_KWARGS)
    assert settings.is_production is True
    assert settings.jwt_issuer == "https://example.supabase.co/auth/v1"
    assert settings.jwks_url == "https://example.supabase.co/auth/v1/.well-known/jwks.json"


def test_production_refuses_local_auth_mode(clean_env):
    with pytest.raises(ValidationError):
        Settings(_env_file=None, **{**_PROD_KWARGS, "AUTH_MODE": "local"})


def test_production_requires_service_key_and_https_origin(clean_env):
    with pytest.raises(ValidationError):
        Settings(_env_file=None, **{**_PROD_KWARGS, "SUPABASE_SERVICE_ROLE_KEY": None})
    with pytest.raises(ValidationError):
        Settings(_env_file=None, **{**_PROD_KWARGS, "ADMIN_ORIGIN": "http://admin.example.com"})


def test_seed_passwords_file_must_be_outside_repo(clean_env):
    with pytest.raises(ValidationError):
        Settings(
            _env_file=None,
            ENV="test",
            AUTH_MODE="local",
            SEED_PASSWORDS_FILE=REPO_ROOT / "backend" / "passwords.txt",
        )


def test_database_url_is_normalised_and_placeholder_replaced(clean_env):
    settings = Settings(
        _env_file=None,
        ENV="test",
        AUTH_MODE="local",
        DATABASE_URL="postgresql://postgres.ref:<password>@host.example:5432/postgres",
        SUPABASE_DB_PASSWORD="p@ss/word",
    )
    assert settings.DATABASE_URL == (
        "postgresql+psycopg://postgres.ref:p%40ss%2Fword@host.example:5432/postgres"
    )
    plain = Settings(
        _env_file=None,
        ENV="test",
        AUTH_MODE="local",
        DATABASE_URL="postgres://u:real@host.example:5432/postgres",
    )
    assert plain.DATABASE_URL == "postgresql+psycopg://u:real@host.example:5432/postgres"


def test_settings_repr_hides_secrets(clean_env):
    settings = Settings(
        _env_file=None,
        ENV="test",
        AUTH_MODE="local",
        DATABASE_URL="postgresql://u:topsecret@h:5432/db",
        SUPABASE_SERVICE_ROLE_KEY="service-secret",
    )
    rendered = repr(settings) + str(settings)
    assert "topsecret" not in rendered
    assert "service-secret" not in rendered


def test_jwks_limits_are_enforced(clean_env):
    base = {"ENV": "test", "AUTH_MODE": "local"}
    with pytest.raises(ValidationError):
        Settings(_env_file=None, JWKS_CACHE_TTL_SECONDS=601, **base)
    with pytest.raises(ValidationError):
        Settings(_env_file=None, JWKS_UNKNOWN_KID_COOLDOWN_SECONDS=29, **base)
    with pytest.raises(ValidationError):
        Settings(_env_file=None, ADMIN_ORIGIN="*", **base)
    with pytest.raises(ValidationError):
        Settings(_env_file=None, DB_SCHEMA="Public;drop", **base)
