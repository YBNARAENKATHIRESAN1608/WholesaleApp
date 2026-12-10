"""Public account requests (AUTH-08, D-13): POST /account-requests and GET /account-requests/status.

A request must grant no access: the auth user is created banned, the profile is an inactive
member and the request row is pending, holding only a hash of the status token.
"""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from app.core.db import get_db
from app.models import Profile
from app.models.profile import AccountRequest
from app.services.account_requests import hash_token
from app.services.auth_admin import member_email
from tests.fakes import SpyAuthAdmin

pytestmark = pytest.mark.db

PASSWORD = "Chosen-Passw0rd!"  # noqa: S105
GSTIN = "33ABCDE1234F1Z7"


def valid_body(**overrides) -> dict:
    body = {
        "business_name": "Sri Lakshmi Stores",
        "contact_name": "Lakshmi",
        "phone": "+91 98765 43210",
        "email": "lakshmi@gmail.com",
        "gstin": GSTIN,
        "address": "12 Market Street, Chennai 600001",
        "state_code": "33",
        "username": "lakshmi.stores",
        "password": PASSWORD,
        "website": "",
    }
    body.update(overrides)
    return body


@pytest.fixture
def spy(local_auth_admin):
    return SpyAuthAdmin(local_auth_admin)


@pytest.fixture
def make_client(make_app, spy, db_session):
    """A client on a FRESH app (so rate-limit buckets are isolated), sharing the test session."""

    def _make(**settings) -> TestClient:
        app = make_app(auth_admin=spy, **settings)
        app.dependency_overrides[get_db] = lambda: db_session
        return TestClient(app)

    return _make


@pytest.fixture
def client(make_client):
    return make_client()


def submit(client, **overrides):
    return client.post("/account-requests", json=valid_body(**overrides))


def status(client, token):
    return client.get("/account-requests/status", headers={"X-Status-Token": token})


# ---- tracer: a request grants nothing, and the status answers pending ----------------------


def test_a_request_is_pending_banned_and_inactive(
    client, spy, db_session, local_auth_admin
):
    response = submit(client)

    assert response.status_code == 201
    assert response.headers["cache-control"] == "no-store"
    body = response.json()
    assert set(body) == {"status", "token"}
    assert body["status"] == "pending"
    token = body["token"]
    assert len(token) >= 40

    # One auth user, created in one call; the chosen password cannot sign in (it is banned).
    assert spy.called("create_user") == [f"create_user:{member_email('lakshmi.stores')}"]
    assert local_auth_admin.verify_password(member_email("lakshmi.stores"), PASSWORD) is None

    profile = db_session.scalars(select(Profile).where(Profile.username == "lakshmi.stores")).one()
    assert profile.role == "member"
    assert profile.is_active is False
    assert profile.must_change_password is False
    assert profile.phone == "9876543210"
    assert profile.state == "Tamil Nadu"
    assert profile.email == "lakshmi@gmail.com"

    row = db_session.scalars(select(AccountRequest)).one()
    assert row.status == "pending"
    assert row.user_id == profile.id
    assert row.token_hash == hash_token(token)
    assert row.token_hash != token
    assert token not in repr(
        [row.username, row.business_name, row.email, row.phone, row.address, row.token_hash]
    )

    polled = status(client, token)
    assert polled.status_code == 200
    assert polled.json() == {"status": "pending", "reason": None}
    assert polled.headers["cache-control"] == "no-store"
