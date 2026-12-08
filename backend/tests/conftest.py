"""Shared test fixtures.

Database tests run in a random, timestamped ``test_`` schema of the same Postgres database,
migrated once per session and dropped afterwards. ``public`` is never touched.
"""

from __future__ import annotations

import os
import uuid

import jwt
import pytest
from cryptography.hazmat.primitives.asymmetric import rsa
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.core.config import Settings
from app.core.db import get_db, make_engine
from app.core.tokens import StaticJWKSProvider, TokenVerifier, mint_local_token
from app.main import create_app
from app.models import Profile
from app.services.auth_admin import LocalAuthAdmin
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


# ---- auth fixtures (no database needed) -------------------------------------------------

TEST_KID = "test-rsa-1"
TEST_ISSUER = "wholesale-local-auth"
TEST_AUDIENCE = "authenticated"


@pytest.fixture(scope="session")
def rsa_private_key():
    return rsa.generate_private_key(public_exponent=65537, key_size=2048)


@pytest.fixture(scope="session")
def local_jwks(rsa_private_key) -> dict:
    jwk = jwt.algorithms.RSAAlgorithm.to_jwk(rsa_private_key.public_key(), as_dict=True)
    jwk.update({"kid": TEST_KID, "alg": "RS256", "use": "sig"})
    return {"keys": [jwk]}


@pytest.fixture(scope="session")
def token_verifier(local_jwks) -> TokenVerifier:
    return TokenVerifier(TEST_ISSUER, TEST_AUDIENCE, StaticJWKSProvider(local_jwks))


@pytest.fixture(scope="session")
def make_token(rsa_private_key):
    """Mint a token. Overrides: exp_offset, iss, aud, kid, key, algorithm, drop, extra."""

    def _make(sub=None, *, exp_offset=3600, iss=TEST_ISSUER, aud=TEST_AUDIENCE, kid=TEST_KID,
              key=None, algorithm="RS256", drop=(), extra=None) -> str:
        signing_key = key or rsa_private_key
        sub = str(sub or uuid.uuid4())
        token = mint_local_token(
            signing_key, kid, sub, iss, aud, ttl_seconds=exp_offset, extra_claims=extra,
            algorithm=algorithm,
        )
        if drop:
            claims = jwt.decode(token, options={"verify_signature": False})
            for name in drop:
                claims.pop(name, None)
            token = jwt.encode(claims, signing_key, algorithm=algorithm, headers={"kid": kid})
        return token

    return _make


@pytest.fixture
def local_auth_admin(tmp_path) -> LocalAuthAdmin:
    return LocalAuthAdmin(tmp_path / "users.json")


@pytest.fixture
def make_app(make_settings, token_verifier, local_auth_admin):
    """Build an app on local auth. DATABASE_URL defaults to None so no engine is created."""

    def _make(*, token_verifier=token_verifier, auth_admin=local_auth_admin, **overrides):
        overrides.setdefault("DATABASE_URL", None)
        return create_app(
            make_settings(**overrides), token_verifier=token_verifier, auth_admin=auth_admin
        )

    return _make


@pytest.fixture
def db_app(make_app, db_session):
    app = make_app(DATABASE_URL=None)
    app.dependency_overrides[get_db] = lambda: db_session
    return app


@pytest.fixture
def db_client(db_app):
    return TestClient(db_app)


@pytest.fixture
def make_profile(db_session):
    def _make(**fields) -> Profile:
        fields.setdefault("id", uuid.uuid4())
        fields.setdefault("username", f"user{uuid.uuid4().hex[:8]}")
        fields.setdefault("must_change_password", False)
        profile = Profile(**fields)
        db_session.add(profile)
        db_session.flush()
        return profile

    return _make
