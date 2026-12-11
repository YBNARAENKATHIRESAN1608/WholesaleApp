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


# ---- reject ----------------------------------------------------------------------------------

REASON = "We could not match your GSTIN."


def reject(client, headers, request_id, reason=REASON):
    return client.post(
        f"/admin/account-requests/{request_id}/reject", headers=headers, json={"reason": reason}
    )


def approve(client, headers, request_id):
    return client.post(f"/admin/account-requests/{request_id}/approve", headers=headers)


def test_rejecting_deletes_the_account_keeps_the_reason_and_frees_the_username(
    client, admin, admin_headers, db_session, local_auth_admin
):
    token = submit(client)
    request_id = request_id_for(db_session)
    email = member_email("lakshmi.stores")
    user_id = local_auth_admin.find_user_id(email)
    assert user_id is not None

    response = reject(client, admin_headers, request_id)

    assert response.status_code == 200, response.text
    body = response.json()
    assert body["status"] == "rejected"
    assert body["reject_reason"] == REASON
    assert body["decided_by_username"] == "the.owner"
    assert local_auth_admin.find_user_id(email) is None
    assert db_session.get(Profile, user_id) is None

    row = db_session.get(AccountRequest, request_id)
    assert row.status == "rejected"
    assert row.reject_reason == REASON
    assert row.decided_by == admin.id
    assert row.decided_at is not None

    assert status_of(client, token).json() == {"status": "rejected", "reason": REASON}

    # The same person can apply again with the same username.
    assert client.post("/account-requests", json=valid_body()).status_code == 201

    rows = audit_rows(db_session, "account_request.reject")
    assert len(rows) == 1
    assert rows[0].actor_id == admin.id
    assert rows[0].details == {"username": "lakshmi.stores", "reason_given": True}


@pytest.mark.parametrize("reason", ["", "   ", None])
def test_a_blank_or_missing_reason_is_stored_as_null(
    client, admin_headers, db_session, reason, local_auth_admin
):
    token = submit(client)
    response = reject(client, admin_headers, request_id_for(db_session), reason)

    assert response.status_code == 200
    assert response.json()["reject_reason"] is None
    assert status_of(client, token).json() == {"status": "rejected", "reason": None}
    rows = audit_rows(db_session, "account_request.reject")
    assert rows[0].details["reason_given"] is False


def test_the_reason_is_at_most_500_characters_and_nothing_else_is_accepted(
    client, admin_headers, db_session
):
    submit(client)
    request_id = request_id_for(db_session)

    assert reject(client, admin_headers, request_id, "x" * 501).status_code == 422
    too_much = client.post(
        f"/admin/account-requests/{request_id}/reject",
        headers=admin_headers,
        json={"reason": "no", "status": "approved"},
    )
    assert too_much.status_code == 422
    assert db_session.get(AccountRequest, request_id).status == "pending"

    assert reject(client, admin_headers, request_id, "x" * 500).status_code == 200


@pytest.mark.parametrize("first", ["approve", "reject"])
@pytest.mark.parametrize("second", ["approve", "reject"])
def test_a_decided_request_cannot_be_decided_again(
    client, admin_headers, db_session, first, second
):
    submit(client)
    request_id = request_id_for(db_session)
    decide = {"approve": approve, "reject": reject}
    assert decide[first](client, admin_headers, request_id).status_code == 200

    again = decide[second](client, admin_headers, request_id)

    assert again.status_code == 409
    assert again.json()["code"] == "not_pending"
    # Only the first decision was audited; the refused second one left no row.
    assert len(audit_rows(db_session, f"account_request.{first}")) == 1
    if first != second:
        assert audit_rows(db_session, f"account_request.{second}") == []


def test_an_unknown_request_is_404(client, admin_headers):
    missing = "00000000-0000-4000-8000-000000000000"
    assert approve(client, admin_headers, missing).status_code == 404
    assert reject(client, admin_headers, missing).status_code == 404
    detail = client.get(f"/admin/account-requests/{missing}", headers=admin_headers)
    assert detail.status_code == 404


def test_a_failed_unban_returns_502_and_changes_nothing(
    client, spy, admin_headers, db_session, local_auth_admin
):
    from app.services.auth_admin import AuthAdminError

    submit(client)
    request_id = request_id_for(db_session)
    spy.fail["set_banned"] = AuthAdminError("boom")

    response = approve(client, admin_headers, request_id)

    assert response.status_code == 502
    assert response.json()["code"] == "auth_unavailable"
    row = db_session.get(AccountRequest, request_id)
    db_session.refresh(row)
    assert row.status == "pending"
    assert row.decided_by is None
    profile = db_session.scalars(select(Profile).where(Profile.username == "lakshmi.stores")).one()
    assert profile.is_active is False
    assert local_auth_admin.verify_password(member_email("lakshmi.stores"), PASSWORD) is None
    assert audit_rows(db_session, "account_request.approve") == []


def test_a_failed_auth_delete_returns_502_and_keeps_the_request(
    client, spy, admin_headers, db_session
):
    from app.services.auth_admin import AuthAdminError

    submit(client)
    request_id = request_id_for(db_session)
    spy.fail["delete_user"] = AuthAdminError("boom")

    response = reject(client, admin_headers, request_id)

    assert response.status_code == 502
    assert response.json()["code"] == "auth_unavailable"
    row = db_session.get(AccountRequest, request_id)
    db_session.refresh(row)
    assert row.status == "pending"
    assert row.reject_reason is None
    assert (
        db_session.scalars(select(Profile).where(Profile.username == "lakshmi.stores")).one()
        is not None
    )
    assert audit_rows(db_session, "account_request.reject") == []


# ---- list and detail -------------------------------------------------------------------------


def _backdate(db_session, request_id, minutes_ago: int) -> None:
    from datetime import UTC, datetime, timedelta

    row = db_session.get(AccountRequest, request_id)
    row.created_at = datetime.now(UTC) - timedelta(minutes=minutes_ago)
    db_session.flush()


@pytest.fixture
def three_requests(client, admin_headers, db_session):
    """oldest: approved, middle: rejected, newest: pending (plus a second pending, newer)."""
    submit(client, username="first.shop", business_name="Alpha Traders", contact_name="Asha",
           email="asha@gmail.com")
    submit(client, username="second.shop", business_name="Beta Stores", contact_name="Bala",
           email="bala@gmail.com")
    submit(client, username="third.shop", business_name="Gamma Mart", contact_name="Gita",
           email="gita@gmail.com")
    submit(client, username="fourth.shop", business_name="Delta Mart", contact_name="Dev",
           email="dev@gmail.com")
    ids = {
        name: request_id_for(db_session, f"{name}.shop")
        for name in ("first", "second", "third", "fourth")
    }
    # A name with a literal percent sign (kept from older data) for the search-escaping test.
    db_session.get(AccountRequest, ids["second"]).business_name = "Beta 100% Stores"
    db_session.flush()
    for minutes_ago, name in ((40, "first"), (30, "second"), (20, "third"), (10, "fourth")):
        _backdate(db_session, ids[name], minutes_ago)
    assert approve(client, admin_headers, ids["first"]).status_code == 200
    assert reject(client, admin_headers, ids["second"]).status_code == 200
    return ids


def usernames(response) -> list[str]:
    assert response.status_code == 200, response.text
    return [item["username"] for item in response.json()["items"]]


def test_the_list_shows_pending_first_oldest_first(client, admin_headers, three_requests):
    response = client.get("/admin/account-requests", headers=admin_headers)

    assert usernames(response) == ["third.shop", "fourth.shop"]
    body = response.json()
    assert body["total"] == 2
    assert body["page_size"] == 25
    assert set(body["items"][0]) == {
        "id", "business_name", "contact_name", "phone", "email", "username", "status",
        "requested_at", "decided_at",
    }


def test_status_all_is_newest_first_and_status_filters(client, admin_headers, three_requests):
    everything = client.get("/admin/account-requests?status=all", headers=admin_headers)
    assert usernames(everything) == ["fourth.shop", "third.shop", "second.shop", "first.shop"]

    approved = client.get("/admin/account-requests?status=approved", headers=admin_headers)
    assert usernames(approved) == ["first.shop"]
    rejected = client.get("/admin/account-requests?status=rejected", headers=admin_headers)
    assert usernames(rejected) == ["second.shop"]
    assert client.get(
        "/admin/account-requests?status=bogus", headers=admin_headers
    ).status_code == 422


def test_sort_allow_list(client, admin_headers, three_requests):
    by_name = client.get(
        "/admin/account-requests?status=all&sort=business_name", headers=admin_headers
    )
    assert usernames(by_name) == ["first.shop", "second.shop", "fourth.shop", "third.shop"]
    oldest = client.get(
        "/admin/account-requests?status=all&sort=requested_at", headers=admin_headers
    )
    assert usernames(oldest) == ["first.shop", "second.shop", "third.shop", "fourth.shop"]
    assert client.get(
        "/admin/account-requests?sort=token_hash", headers=admin_headers
    ).status_code == 422


def test_search_matches_business_contact_and_username_with_literal_wildcards(
    client, admin_headers, three_requests
):
    def found(q: str) -> list[str]:
        return usernames(
            client.get("/admin/account-requests", params={"status": "all", "q": q},
                       headers=admin_headers)
        )

    assert found("gamma") == ["third.shop"]  # business
    assert found("dev") == ["fourth.shop"]  # contact
    assert found("fourth.") == ["fourth.shop"]  # username
    assert found("%") == ["second.shop"]  # only the business with a literal percent sign
    assert found("_") == []  # no business, contact or username has a literal underscore
    assert found("zzz") == []
    too_long = client.get(
        "/admin/account-requests", params={"q": "x" * 65}, headers=admin_headers
    )
    assert too_long.status_code == 422


def test_paging(client, admin_headers, three_requests):
    page = client.get(
        "/admin/account-requests?status=all&page_size=2&page=2", headers=admin_headers
    )
    assert usernames(page) == ["second.shop", "first.shop"]
    assert page.json()["total"] == 4


def test_the_detail_has_every_field_and_no_secret(
    client, admin_headers, three_requests, db_session
):
    response = client.get(
        f"/admin/account-requests/{three_requests['second']}", headers=admin_headers
    )

    assert response.status_code == 200
    body = response.json()
    assert body["gstin"] == GSTIN
    assert body["address"] == "12 Market Street, T Nagar, Chennai, Tamil Nadu - 600017"
    assert body["state"] == "Tamil Nadu"
    assert body["state_code"] == "33"
    assert body["reject_reason"] == REASON
    assert body["decided_by_username"] == "the.owner"
    assert body["status"] == "rejected"
    assert not [key for key in body if "password" in key or "token" in key]
    pending = client.get(
        f"/admin/account-requests/{three_requests['third']}", headers=admin_headers
    ).json()
    assert pending["decided_by_username"] is None
    assert pending["decided_at"] is None


def test_a_member_token_is_refused_on_every_route(
    client, make_member, member_headers, three_requests
):
    headers = member_headers(make_member())
    request_id = three_requests["third"]
    calls = [
        client.get("/admin/account-requests", headers=headers),
        client.get(f"/admin/account-requests/{request_id}", headers=headers),
        client.post(f"/admin/account-requests/{request_id}/approve", headers=headers),
        client.post(
            f"/admin/account-requests/{request_id}/reject", headers=headers, json={"reason": None}
        ),
    ]
    for response in calls:
        assert response.status_code == 403
        assert response.json()["code"] == "admin_required"


def test_no_token_is_401_on_every_route(client, three_requests):
    request_id = three_requests["third"]
    assert client.get("/admin/account-requests").status_code == 401
    assert client.get(f"/admin/account-requests/{request_id}").status_code == 401
    assert client.post(f"/admin/account-requests/{request_id}/approve").status_code == 401
    assert client.post(
        f"/admin/account-requests/{request_id}/reject", json={"reason": None}
    ).status_code == 401


def test_the_not_pending_answer_has_a_plain_message(client, admin_headers, db_session):
    submit(client)
    request_id = request_id_for(db_session)
    approve(client, admin_headers, request_id)

    again = approve(client, admin_headers, request_id)

    assert again.status_code == 409
    assert again.json() == {
        "detail": "This request has already been decided",
        "code": "not_pending",
    }


def test_the_detail_warns_about_a_mobile_email_or_gstin_already_in_use(
    client, admin_headers, three_requests
):
    # All four fixture requests share one mobile and GSTIN; first.shop was accepted (a member),
    # third.shop is still waiting. Different e-mails, so no e-mail warning.
    body = client.get(
        f"/admin/account-requests/{three_requests['fourth']}", headers=admin_headers
    ).json()

    assert body["possible_duplicates"] == [
        "Same mobile number as member first.shop.",
        "Same mobile number as another waiting request (third.shop).",
        "Same GSTIN as member first.shop.",
        "Same GSTIN as another waiting request (third.shop).",
    ]


def test_a_request_with_nothing_in_common_has_no_warning(client, admin_headers, db_session):
    submit(client)
    request_id = request_id_for(db_session, "lakshmi.stores")
    body = client.get(f"/admin/account-requests/{request_id}", headers=admin_headers).json()
    assert body["possible_duplicates"] == []


def test_the_same_email_in_other_capitals_is_a_duplicate(client, admin_headers, db_session):
    # WR-03: an older row kept the address as typed.
    submit(client, username="ravi.one", email="ravi@gmail.com", phone="9840000011")
    first = request_id_for(db_session, "ravi.one")
    db_session.get(AccountRequest, first).email = "Ravi@Gmail.com"
    db_session.flush()
    submit(client, username="ravi.two", email="RAVI@gmail.com", phone="9840000012", gstin=None,
           gst_registered=False)
    second = request_id_for(db_session, "ravi.two")

    body = client.get(f"/admin/account-requests/{second}", headers=admin_headers).json()

    assert "Same e-mail as another waiting request (ravi.one)." in body["possible_duplicates"]


def test_a_decided_request_shows_no_duplicate_warning(client, admin_headers, three_requests):
    # IN-02: the warning is only for the decision; after it, it would list the request itself.
    body = client.get(
        f"/admin/account-requests/{three_requests['first']}", headers=admin_headers
    ).json()
    assert body["possible_duplicates"] == []
