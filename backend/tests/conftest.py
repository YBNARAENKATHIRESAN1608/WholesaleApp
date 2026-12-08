"""Shared test fixtures.

Database tests run in a random, timestamped ``test_`` schema of the same Postgres database,
migrated once per session and dropped afterwards. ``public`` is never touched.
"""

from __future__ import annotations

import os

import pytest
from sqlalchemy.orm import Session

from app.core.config import Settings
from app.core.db import make_engine
from tests import dbutil


def pytest_addoption(parser: pytest.Parser) -> None:
    parser.addoption(
        "--require-db", action="store_true", help="fail (instead of skip) without a database"
    )
    parser.addoption("--no-db", action="store_true", help="skip every database test")


@pytest.fixture(scope="session")
def make_settings():
    """Build Settings for tests: never read from backend/.env, local auth, ENV=test."""

    def _make(**overrides) -> Settings:
        values = {
            "ENV": "test",
            "AUTH_MODE": "local",
            "LOCAL_JWT_ISSUER": "wholesale-local-auth",
            "SUPABASE_JWT_AUDIENCE": "authenticated",
            "ADMIN_ORIGIN": "http://localhost:5173",
        }
        values.update(overrides)
        return Settings(_env_file=None, **values)

    return _make


@pytest.fixture(scope="session")
def test_database_url(request: pytest.FixtureRequest) -> str:
    message = "No database URL — DB tests skipped (set DATABASE_URL in backend/.env)"
    missing = pytest.fail if request.config.getoption("--require-db") else pytest.skip
    if request.config.getoption("--no-db"):
        pytest.skip(message)
    url = os.environ.get("TEST_DATABASE_URL")
    if not url:
        settings = Settings(ENV="test")  # reads backend/.env; the URL is never printed
        url = settings.TEST_DATABASE_URL or settings.DATABASE_URL
    if not url:
        missing(message)
    return url


@pytest.fixture(scope="session")
def db_schema() -> str:
    return dbutil.new_schema_name()


@pytest.fixture(scope="session")
def db_engine(test_database_url: str, db_schema: str):
    engine = make_engine(test_database_url, db_schema, pool_size=2, max_overflow=0)
    try:
        with engine.connect() as conn:
            dbutil.sweep_stale_schemas(conn, 3600)
            dbutil.create_schema(conn, db_schema)
            dbutil.migrate(conn, db_schema)
        yield engine
    finally:
        try:
            with engine.connect() as conn:
                dbutil.drop_schema(conn, db_schema)
        finally:
            engine.dispose()


@pytest.fixture
def db_session(db_engine):
    conn = db_engine.connect()
    trans = conn.begin()
    session = Session(bind=conn, join_transaction_mode="create_savepoint", expire_on_commit=False)
    try:
        yield session
    finally:
        session.close()
        trans.rollback()
        conn.close()
