"""Shared test fixtures.

Database tests run in a random, timestamped ``test_`` schema of the same Postgres database,
migrated once per session and dropped afterwards. ``public`` is never touched.
"""

from __future__ import annotations

import os
import uuid
from decimal import Decimal

import jwt
import pytest
from cryptography.hazmat.primitives.asymmetric import rsa
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.core.config import Settings
from app.core.db import get_db, make_engine
from app.core.tokens import StaticJWKSProvider, TokenVerifier, mint_local_token
from app.main import create_app
from app.models import Category, Order, OrderItem, Product, Profile
from app.services import money, numbering, order_states
from app.services.auth_admin import LocalAuthAdmin
from app.services.catalogue import now_utc
from tests import dbutil
from tests.fakes import FakeRazorpay, RecordingNotifier

TEST_RAZORPAY_KEY_ID = "rzp_test_fake123"
TEST_RAZORPAY_KEY_SECRET = "razorpay-test-key-secret"  # noqa: S105 - a test value, not a secret
TEST_WEBHOOK_SECRET = "whsec_test_payments"  # noqa: S105 - a test value, not a secret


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

    def _make(
        *,
        token_verifier=token_verifier,
        auth_admin=local_auth_admin,
        notifier=None,
        razorpay=None,
        **overrides,
    ):
        overrides.setdefault("DATABASE_URL", None)
        # Always a recording notifier and a fake gateway, so no test can reach an SMTP server,
        # the Expo service or Razorpay.
        return create_app(
            make_settings(**overrides),
            token_verifier=token_verifier,
            auth_admin=auth_admin,
            notifier=notifier or RecordingNotifier(),
            razorpay=razorpay or FakeRazorpay(),
        )

    return _make


@pytest.fixture
def db_app(make_app, db_session):
    app = make_app(
        DATABASE_URL=None,
        RAZORPAY_KEY_ID=TEST_RAZORPAY_KEY_ID,
        RAZORPAY_KEY_SECRET=TEST_RAZORPAY_KEY_SECRET,
        RAZORPAY_WEBHOOK_SECRET=TEST_WEBHOOK_SECRET,
    )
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


@pytest.fixture
def make_member(make_profile):
    """A member profile with valid business fields (Tamil Nadu, state code 33)."""

    def _make(**fields) -> Profile:
        fields.setdefault("role", "member")
        fields.setdefault("business_name", "Test Traders")
        fields.setdefault("contact_name", "Test Owner")
        fields.setdefault("phone", "9876543210")
        fields.setdefault("address", "1 Test Street, Chennai")
        fields.setdefault("state", "Tamil Nadu")
        fields.setdefault("state_code", "33")
        return make_profile(**fields)

    return _make


@pytest.fixture
def member_headers(make_token):
    """Authorization headers for a profile (a fresh token each call)."""

    def _headers(profile: Profile) -> dict:
        return {"Authorization": f"Bearer {make_token(profile.id)}"}

    return _headers


@pytest.fixture
def make_product(db_session):
    """A product in an active leaf category (one active parent + leaf pair per test)."""
    leaf: list[Category] = []

    def _leaf() -> Category:
        if not leaf:
            suffix = uuid.uuid4().hex[:8]
            parent = Category(slug=f"parent-{suffix}", name=f"Parent {suffix}")
            db_session.add(parent)
            db_session.flush()
            child = Category(slug=f"leaf-{suffix}", name=f"Leaf {suffix}", parent_id=parent.id)
            db_session.add(child)
            db_session.flush()
            leaf.append(child)
        return leaf[0]

    def _make(**fields) -> Product:
        suffix = uuid.uuid4().hex[:8].upper()
        fields.setdefault("category_id", _leaf().id)
        fields.setdefault("sku", f"SKU-{suffix}")
        fields.setdefault("name", f"Product {suffix}")
        fields.setdefault("price", Decimal("100.00"))
        fields.setdefault("gst_rate", Decimal("5.00"))
        fields.setdefault("moq", 12)
        fields.setdefault("qty_step", 12)
        fields.setdefault("stock_qty", 120)
        product = Product(**fields)
        db_session.add(product)
        db_session.flush()
        db_session.refresh(product)  # the values exactly as the database stores them
        return product

    return _make


@pytest.fixture
def make_order(db_session):
    """A real order for ``member`` with ``lines=[(product, quantity), ...]``.

    Written through the same helpers as placement (``numbering``, ``money.line_amounts``) so the
    number, the snapshot lines and the totals look exactly like a placed order. It does not touch
    stock or the cart, and a status past ``placed`` also sets the earlier timeline columns.
    """

    def _make(member: Profile, lines, status: str = "placed", **fields) -> Order:
        placed_at = fields.pop("placed_at", None) or now_utc()
        start_year, _ = numbering.financial_year(placed_at)
        seq = numbering.next_number(db_session, "order", placed_at)
        amounts = [
            money.line_amounts(product.price, quantity, product.gst_rate)
            for product, quantity in lines
        ]
        zero = Decimal("0.00")
        fields.setdefault("delivery_address", member.address or "1 Test Street, Chennai")
        fields.setdefault("buyer_state_code", member.state_code)
        fields.setdefault("payment_method", "online")
        fields.setdefault("payment_status", "pending")
        order = Order(
            order_no=numbering.format_order_no(start_year, seq),
            member_id=member.id,
            status=status,
            subtotal=sum((a[0] for a in amounts), zero),
            gst_total=sum((a[1] for a in amounts), zero),
            total=sum((a[2] for a in amounts), zero),
            placed_at=placed_at,
            **fields,
        )
        db_session.add(order)
        db_session.flush()
        for (product, quantity), (subtotal, gst, total) in zip(lines, amounts, strict=True):
            db_session.add(
                OrderItem(
                    order_id=order.id,
                    product_id=product.id,
                    sku=product.sku,
                    product_name=product.name,
                    unit=product.unit,
                    hsn_code=product.hsn_code,
                    unit_price=product.price,
                    quantity=quantity,
                    gst_rate=product.gst_rate,
                    line_subtotal=subtotal,
                    line_gst=gst,
                    line_total=total,
                )
            )
        path = ["placed", "confirmed", "packed", "dispatched", "delivered"]
        reached = path[1 : path.index(status) + 1] if status in path else [status]
        for reached_status in reached:
            setattr(order, order_states.TIMESTAMP_FIELD[reached_status], placed_at)
        db_session.flush()
        db_session.refresh(order)
        return order

    return _make
