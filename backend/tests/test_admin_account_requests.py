"""Admin decisions on account requests (AUTH-08, NTF-01 clean-up, D-13, D-14)."""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from app.core.db import get_db
from app.models import AuditLog, Profile
from app.models.profile import AccountRequest
from app.services.auth_admin import member_email
from app.services.notifications import AccountApprovedEvent
from tests.fakes import RecordingNotifier, SpyAuthAdmin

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
def notifier():
    return RecordingNotifier()


@pytest.fixture
def make_client(make_app, spy, db_session):
    """A client on a fresh app (fresh rate-limit buckets) that shares the test session."""

    def _make(*, notifier=None, **settings) -> TestClient:
        app = make_app(auth_admin=spy, notifier=notifier, **settings)
        app.dependency_overrides[get_db] = lambda: db_session
        return TestClient(app)

    return _make


@pytest.fixture
def client(make_client, notifier):
    return make_client(notifier=notifier)


@pytest.fixture
def admin(make_profile):
    return make_profile(role="admin", username="the.owner")


@pytest.fixture
def admin_headers(admin, make_token):
    return {"Authorization": f"Bearer {make_token(admin.id)}"}


def submit(client, **overrides) -> str:
    """A public request; returns its status token."""
    response = client.post("/account-requests", json=valid_body(**overrides))
    assert response.status_code == 201, response.text
    return response.json()["token"]


def request_id_for(db_session, username: str = "lakshmi.stores"):
    return db_session.scalars(
        select(AccountRequest).where(AccountRequest.username == username)
    ).one().id


def status_of(client, token):
    return client.get("/account-requests/status", headers={"X-Status-Token": token})


def audit_rows(db_session, action: str) -> list[AuditLog]:
    return list(db_session.scalars(select(AuditLog).where(AuditLog.action == action)))


# ---- tracer: accept a real request and the retailer can sign in ------------------------------


def test_accepting_a_request_lets_the_retailer_sign_in_and_queues_the_email(
    client, notifier, admin, admin_headers, db_session, local_auth_admin, make_token
):
    token = submit(client)
    request_id = request_id_for(db_session)
    email = member_email("lakshmi.stores")
    # Still banned: the chosen password does not work yet.
    assert local_auth_admin.verify_password(email, PASSWORD) is None

    response = client.post(f"/admin/account-requests/{request_id}/approve", headers=admin_headers)

    assert response.status_code == 200, response.text
    body = response.json()
    assert body["email_queued"] is False  # the recording notifier has no sender set up
    assert body["request"]["status"] == "approved"
    assert body["request"]["decided_by_username"] == "the.owner"
    assert body["request"]["decided_at"] is not None

    user_id = local_auth_admin.verify_password(email, PASSWORD)
    assert user_id is not None
    profile = db_session.get(Profile, user_id)
    assert profile.is_active is True
    assert profile.username == "lakshmi.stores"

    me = client.get("/me", headers={"Authorization": f"Bearer {make_token(user_id)}"})
    assert me.status_code == 200
    assert me.json()["role"] == "member"

    assert status_of(client, token).json() == {"status": "approved", "reason": None}

    assert notifier.approvals == [
        AccountApprovedEvent(
            email="lakshmi@gmail.com", username="lakshmi.stores", business_name="Sri Lakshmi Stores"
        )
    ]
    rows = audit_rows(db_session, "account_request.approve")
    assert len(rows) == 1
    assert rows[0].actor_id == admin.id
    assert rows[0].entity_id == str(request_id)
    decided = db_session.get(AccountRequest, request_id)
    assert decided.decided_by == admin.id
    assert decided.decided_at is not None


def test_email_queued_is_true_when_a_sender_is_set_up(
    make_client, admin_headers, db_session
):
    notifier = RecordingNotifier(email_configured=True)
    client = make_client(notifier=notifier)
    submit(client)

    response = client.post(
        f"/admin/account-requests/{request_id_for(db_session)}/approve", headers=admin_headers
    )

    assert response.status_code == 200
    assert response.json()["email_queued"] is True
    assert len(notifier.approvals) == 1


def test_a_broken_notifier_does_not_fail_an_accepted_request(
    make_client, admin_headers, db_session
):
    client = make_client(notifier=RecordingNotifier(fail=True))
    submit(client)

    response = client.post(
        f"/admin/account-requests/{request_id_for(db_session)}/approve", headers=admin_headers
    )

    assert response.status_code == 200
    assert response.json()["request"]["status"] == "approved"


def test_a_member_token_is_refused_on_approve(client, make_member, member_headers, db_session):
    submit(client)
    member = make_member()
    response = client.post(
        f"/admin/account-requests/{request_id_for(db_session)}/approve",
        headers=member_headers(member),
    )
    assert response.status_code == 403
    assert response.json()["code"] == "admin_required"
