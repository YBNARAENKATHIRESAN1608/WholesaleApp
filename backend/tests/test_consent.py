"""DPDP consent on account requests (D-20, T-04-74): the server records when the requester
accepted the privacy notice and which version, and shows both to the admin.
"""

from __future__ import annotations

import uuid
from datetime import UTC, datetime, timedelta

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select

from app.core.db import get_db
from app.models import AuditLog, Profile
from app.models.profile import AccountRequest
from app.services import account_requests as service
from tests.fakes import SpyAuthAdmin

pytestmark = pytest.mark.db

PASSWORD = "Chosen-Passw0rd!"  # noqa: S105
GSTIN = "33ABCDE1234F1Z7"
VERSION = "2026-12-10"


def valid_body(**overrides) -> dict:
    body = {
        "business_name": "Sri Lakshmi Stores",
        "contact_name": "Lakshmi",
        "phone": "+91 98765 43210",
        "email": "lakshmi@gmail.com",
        "gstin": GSTIN,
        "gst_registered": True,
        "address_line1": "12 Market Street",
        "area": "T Nagar",
        "city": "Chennai",
        "district": "Chennai",
        "pincode": "600017",
        "privacy_accepted": True,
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
def client(make_app, spy, db_session) -> TestClient:
    """A client on a fresh app (fresh rate-limit buckets) that shares the test session."""
    app = make_app(auth_admin=spy)
    app.dependency_overrides[get_db] = lambda: db_session
    return TestClient(app)


@pytest.fixture
def admin_headers(make_profile, member_headers):
    return member_headers(make_profile(role="admin", username="owner"))


def only_request(db_session) -> AccountRequest:
    return db_session.scalars(select(AccountRequest)).one()


def submit_audit(db_session, row: AccountRequest) -> AuditLog:
    return db_session.scalars(
        select(AuditLog).where(
            AuditLog.action == "account_request.submit", AuditLog.entity_id == str(row.id)
        )
    ).one()


def test_the_allow_list_holds_the_current_notice_version():
    assert service.CURRENT_PRIVACY_NOTICE_VERSION == VERSION
    assert service.PRIVACY_NOTICE_VERSIONS == (VERSION,)
    assert service.CURRENT_PRIVACY_NOTICE_VERSION in service.PRIVACY_NOTICE_VERSIONS


def test_a_request_records_the_server_time_and_the_version_the_app_sent(
    client, db_session
):
    before = datetime.now(UTC)

    response = client.post(
        "/account-requests", json=valid_body(privacy_notice_version=VERSION)
    )

    assert response.status_code == 201, response.text
    row = only_request(db_session)
    assert row.privacy_notice_version == VERSION
    assert row.privacy_accepted_at is not None
    assert before - timedelta(seconds=5) <= row.privacy_accepted_at <= before + timedelta(
        seconds=30
    )
    details = submit_audit(db_session, row).details
    assert details["privacy_notice_version"] == VERSION
    assert details["privacy_accepted_at"] == row.privacy_accepted_at.isoformat()
    assert details["username"] == "lakshmi.stores"


def test_a_request_from_an_older_app_gets_the_current_version(client, db_session):
    response = client.post("/account-requests", json=valid_body())

    assert response.status_code == 201, response.text
    row = only_request(db_session)
    assert row.privacy_notice_version == VERSION
    assert row.privacy_accepted_at is not None
    assert submit_audit(db_session, row).details["privacy_notice_version"] == VERSION


def test_a_null_version_counts_as_not_sent(client, db_session):
    response = client.post("/account-requests", json=valid_body(privacy_notice_version=None))

    assert response.status_code == 201, response.text
    assert only_request(db_session).privacy_notice_version == VERSION


@pytest.mark.parametrize("version", ["1999-01-01", "", "2026-12-10 ", "x" * 40])
def test_a_version_the_server_does_not_know_is_refused_and_nothing_is_created(
    client, spy, db_session, version
):
    response = client.post("/account-requests", json=valid_body(privacy_notice_version=version))

    assert response.status_code == 422
    assert response.json()["code"] == "validation_error"
    assert db_session.scalar(select(func.count()).select_from(AccountRequest)) == 0
    assert db_session.scalar(select(func.count()).select_from(Profile)) == 0
    assert spy.called("create_user") == []


@pytest.mark.parametrize("accepted", [False, None])
def test_the_privacy_tick_is_still_required(client, db_session, accepted):
    response = client.post(
        "/account-requests",
        json=valid_body(privacy_accepted=accepted, privacy_notice_version=VERSION),
    )

    assert response.status_code == 422
    assert db_session.scalar(select(func.count()).select_from(AccountRequest)) == 0


def test_the_tick_missing_is_still_refused(client, db_session):
    body = valid_body(privacy_notice_version=VERSION)
    del body["privacy_accepted"]

    response = client.post("/account-requests", json=body)

    assert response.status_code == 422
    assert db_session.scalar(select(func.count()).select_from(AccountRequest)) == 0


def test_the_admin_sees_both_consent_fields(client, db_session, admin_headers):
    client.post("/account-requests", json=valid_body(privacy_notice_version=VERSION))
    row = only_request(db_session)

    response = client.get(f"/admin/account-requests/{row.id}", headers=admin_headers)

    assert response.status_code == 200, response.text
    body = response.json()
    assert body["privacy_notice_version"] == VERSION
    stored = datetime.fromisoformat(body["privacy_accepted_at"])
    assert stored == row.privacy_accepted_at


def test_a_request_made_before_phase_4_shows_both_as_not_recorded(
    client, db_session, admin_headers
):
    old = AccountRequest(
        username="oldtimer",
        business_name="Old Traders",
        contact_name="Old Owner",
        phone="9876543211",
        email="old@gmail.com",
        address="1 Old Road, Chennai",
        state="Tamil Nadu",
        state_code="33",
        token_hash=uuid.uuid4().hex + uuid.uuid4().hex,
        privacy_accepted_at=None,
        privacy_notice_version=None,
    )
    db_session.add(old)
    db_session.flush()

    response = client.get(f"/admin/account-requests/{old.id}", headers=admin_headers)

    assert response.status_code == 200, response.text
    body = response.json()
    assert body["privacy_accepted_at"] is None
    assert body["privacy_notice_version"] is None


def test_the_version_column_refuses_more_than_20_characters(db_session):
    from sqlalchemy.exc import IntegrityError

    row = AccountRequest(
        username="longversion",
        business_name="Long Traders",
        contact_name="Long Owner",
        phone="9876543212",
        email="long@gmail.com",
        address="1 Long Road, Chennai",
        state="Tamil Nadu",
        state_code="33",
        token_hash=uuid.uuid4().hex + uuid.uuid4().hex,
        privacy_notice_version="v" * 21,
    )
    db_session.add(row)
    with pytest.raises(IntegrityError):
        db_session.flush()
