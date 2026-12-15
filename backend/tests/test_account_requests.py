"""Public account requests (AUTH-08, D-13): POST /account-requests and GET /account-requests/status.

A request must grant no access: the auth user is created banned, the profile is an inactive
member and the request row is pending, holding only a hash of the status token.
"""

from __future__ import annotations

import json
import logging
import uuid

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select

from app.core.db import get_db
from app.models import AuditLog, Profile
from app.models.profile import AccountRequest
from app.services import account_requests as service
from app.services.account_requests import hash_token
from app.services.auth_admin import AuthAdminError, AuthAdminWeakPassword, member_email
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
def make_client(make_app, spy, db_session):
    """A client on a FRESH app (so rate-limit buckets are isolated), sharing the test session."""

    def _make(*, raise_server_exceptions: bool = True, **settings) -> TestClient:
        app = make_app(auth_admin=spy, **settings)
        app.dependency_overrides[get_db] = lambda: db_session
        return TestClient(app, raise_server_exceptions=raise_server_exceptions)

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


# ---- helpers for the guard tests -------------------------------------------------------------


def counts(db_session) -> tuple[int, int, int]:
    """(profiles, account requests, audit rows) currently visible to the test."""
    return (
        db_session.scalar(select(func.count()).select_from(Profile)),
        db_session.scalar(select(func.count()).select_from(AccountRequest)),
        db_session.scalar(select(func.count()).select_from(AuditLog)),
    )


def add_request_row(db_session, *, username=None, status="pending", token=None, reason=None):
    row = AccountRequest(
        username=username or f"u{uuid.uuid4().hex[:10]}",
        business_name="Filler Traders",
        contact_name="Filler",
        phone="9876543210",
        email="filler@gmail.com",
        address="1 Filler Street, Chennai",
        state="Tamil Nadu",
        state_code="33",
        status=status,
        reject_reason=reason,
        token_hash=hash_token(token or uuid.uuid4().hex),
    )
    db_session.add(row)
    db_session.flush()
    return row


def users_in_store(local_auth_admin) -> dict:
    path = local_auth_admin._path
    return json.loads(path.read_text(encoding="utf-8"))["users"] if path.is_file() else {}


# ---- rate limits, body cap -------------------------------------------------------------------


def test_the_sixth_request_from_one_address_in_an_hour_is_429(make_client):
    client = make_client()
    for n in range(5):
        assert submit(client, username=f"retailer{n}").status_code == 201
    response = submit(client, username="retailer5")
    assert response.status_code == 429
    assert response.json()["code"] == "rate_limited"


def test_a_fresh_app_has_fresh_rate_limit_buckets(make_client):
    for _ in range(2):
        client = make_client()
        assert submit(client).status_code in (201, 409)


def test_the_31st_status_poll_in_a_minute_is_429(make_client):
    client = make_client()
    token = "a" * 43
    for _ in range(30):
        assert status(client, token).status_code == 401
    response = status(client, token)
    assert response.status_code == 429
    assert response.json()["code"] == "rate_limited"


def test_the_limiter_runs_before_the_body_is_checked(make_client):
    client = make_client(RATE_LIMIT_ACCOUNT_REQUEST="1/hour")
    assert submit(client).status_code == 201
    assert client.post("/account-requests", json={"nonsense": 1}).status_code == 429


def test_a_failing_limit_store_fails_closed(make_client):
    client = make_client()

    class Broken:
        def hit(self, key):
            raise RuntimeError("store down")

    client.app.state.account_request_limiter = Broken()
    response = submit(client)
    assert response.status_code == 503
    assert response.json()["code"] == "rate_limit_unavailable"


def test_a_body_over_16_kib_is_413_and_creates_nothing(client, db_session):
    before = counts(db_session)
    response = client.post(
        "/account-requests", content=json.dumps(valid_body(address_line1="x" * (17 * 1024))),
        headers={"Content-Type": "application/json"},
    )
    assert response.status_code == 413
    assert counts(db_session) == before


def test_a_chunked_body_over_16_kib_is_413(client, db_session):
    before = counts(db_session)

    def chunks():
        for _ in range(3):
            yield b" " * 8000

    response = client.post(
        "/account-requests", content=chunks(), headers={"Content-Type": "application/json"}
    )
    assert response.status_code == 413
    assert counts(db_session) == before


# ---- strict validation -----------------------------------------------------------------------


def test_a_role_field_is_refused_and_no_admin_can_be_requested(client, db_session):
    before = counts(db_session)
    response = client.post("/account-requests", json={**valid_body(), "role": "admin"})
    assert response.status_code == 422
    assert response.json()["code"] == "validation_error"
    assert counts(db_session) == before


def test_any_other_unknown_field_is_422(client):
    body = {**valid_body(), "is_active": True}
    assert client.post("/account-requests", json=body).status_code == 422


def test_the_profile_of_a_request_is_always_an_inactive_member(client, db_session):
    assert submit(client).status_code == 201
    profile = db_session.scalars(select(Profile)).one()
    assert (profile.role, profile.is_active) == ("member", False)


def test_a_missing_email_is_422(client):
    body = valid_body()
    del body["email"]
    assert client.post("/account-requests", json=body).status_code == 422


@pytest.mark.parametrize(
    "email",
    [
        "",
        "no-at-sign",
        "a@b",
        "two@@gmail.com",
        "sp ace@gmail.com",
        "a?cc=x@evil.com",  # IN-03: would add a CC to a mailto: link
        "a&b@example.com",
        "a=b@example.com",
        "mailto:a@example.com",
        "<a>@example.com",
    ],
)
def test_a_badly_shaped_email_is_422(client, email):
    assert submit(client, email=email).status_code == 422


def test_a_provider_typo_gets_a_suggestion(client, db_session):
    before = counts(db_session)
    response = submit(client, email="user@gmial.com")
    assert response.status_code == 422
    messages = [error["msg"] for error in response.json()["detail"]]
    assert any("Did you mean user@gmail.com?" in message for message in messages)
    assert counts(db_session) == before


def test_gstin_is_optional_for_a_shop_that_is_not_gst_registered(client, db_session):
    assert submit(client, gst_registered=False, gstin=None).status_code == 201
    assert db_session.scalars(select(AccountRequest)).one().gstin is None


def test_a_gstin_with_a_wrong_check_digit_is_422(client):
    assert submit(client, gstin="33ABCDE1234F1Z5").status_code == 422


def test_a_gstin_whose_state_differs_from_the_state_code_is_422(client):
    assert submit(client, gstin="29ABCDE1234F1ZW", state_code="33").status_code == 422


def test_a_valid_gstin_for_another_state_is_accepted(client):
    assert submit(client, gstin="29ABCDE1234F1ZW", state_code="29").status_code == 201


def test_an_unknown_state_code_is_422(client):
    assert submit(client, state_code="98", gst_registered=False, gstin=None).status_code == 422


@pytest.mark.parametrize(
    "password", ["short-pw9", "x" * 73, "\u00e9" * 37]  # 9 chars; 73 bytes; 74 bytes in 37 chars
)
def test_a_password_outside_10_to_72_bytes_is_422(client, password):
    assert submit(client, password=password).status_code == 422


def test_a_password_of_exactly_72_bytes_is_accepted(client):
    assert submit(client, password="x" * 72).status_code == 201


@pytest.mark.parametrize("username", ["Abc", "a" * 31, "has space", "bad/char", "1shop", "a-b-c-d"])
def test_a_badly_formed_username_is_422(client, username):
    assert submit(client, username=username).status_code == 422


def test_the_username_is_stored_lower_case(client, db_session):
    assert submit(client, username="  Lakshmi.Stores ").status_code == 201
    assert db_session.scalars(select(Profile)).one().username == "lakshmi.stores"


@pytest.mark.parametrize("phone", ["12345", "abcdefghij", "0000"])
def test_a_bad_phone_is_422(client, phone):
    assert submit(client, phone=phone).status_code == 422


@pytest.mark.parametrize(
    "field", ["business_name", "contact_name", "address_line1", "area", "city", "district"]
)
def test_blank_required_text_is_422(client, field):
    assert submit(client, **{field: "   "}).status_code == 422


# ---- field rules (owner feedback in Phase 3 testing; same wording as the app) ----------------


def _field_message(response, field: str) -> str:
    assert response.status_code == 422
    for item in response.json()["detail"]:
        if item["loc"][-1] == field:
            return item["msg"].removeprefix("Value error, ")
    raise AssertionError(f"no error for {field}: {response.json()}")


@pytest.mark.parametrize("name", ["98400 12345", "Ravi123", "@@@", "Ra"])
def test_a_contact_name_with_numbers_or_symbols_is_422(client, name):
    assert submit(client, contact_name=name).status_code == 422


@pytest.mark.parametrize("name", ["Lakshmi", "S. Ravi Kumar", "O'Brien", "Anne-Marie"])
def test_a_real_contact_name_is_accepted(client, name):
    assert submit(client, contact_name=name, username=f"shop{len(name)}").status_code == 201


@pytest.mark.parametrize("name", ["A", "123", "12 34", "Shop@Home", "A" * 151])
def test_a_business_name_without_three_characters_and_letters_is_422(client, name):
    assert submit(client, business_name=name).status_code == 422


def test_a_phone_with_five_digits_is_422(client):
    assert submit(client, phone="98400").status_code == 422


def test_a_ten_digit_number_not_starting_6_to_9_is_422(client):
    response = submit(client, phone="1234567890")
    assert _field_message(response, "phone") == "A mobile number starts with 6, 7, 8 or 9."


@pytest.mark.parametrize("pincode", ["60001", "6000171", "060017", "60001A", ""])
def test_a_pin_code_that_is_not_six_digits_from_1_is_422(client, pincode):
    response = submit(client, pincode=pincode)
    assert _field_message(response, "pincode") == (
        "A PIN code has exactly 6 digits and does not start with 0."
    )


def test_the_address_is_stored_as_one_printable_line(client, db_session):
    assert submit(client, address_line2="Near Bus Stand").status_code == 201
    assert db_session.scalars(select(AccountRequest)).one().address == (
        "12 Market Street, Near Bus Stand, T Nagar, Chennai, Tamil Nadu - 600017"
    )


def test_a_door_number_line_under_5_characters_is_422(client):
    assert submit(client, address_line1="12").status_code == 422


def test_registered_without_a_gstin_asks_for_it(client):
    response = submit(client, gst_registered=True, gstin=None)
    assert _field_message(response, "gstin") == (
        "Enter your GSTIN, or choose No for GST registered."
    )


def test_not_registered_ignores_any_gstin_sent(client, db_session):
    assert submit(client, gst_registered=False, gstin="junk").status_code == 201
    assert db_session.scalars(select(AccountRequest)).one().gstin is None


def test_privacy_must_be_accepted(client):
    response = submit(client, privacy_accepted=False)
    assert _field_message(response, "privacy_accepted") == "Tick the box to agree before sending."


@pytest.mark.parametrize("username", ["admin", "Support", "owner"])
def test_a_reserved_username_is_422(client, username):
    assert _field_message(submit(client, username=username), "username") == (
        "That username is kept for the shop. Choose another."
    )


def test_capitals_in_a_username_are_fine_and_saved_small(client, db_session):
    assert submit(client, username="Kumar_Store").status_code == 201
    assert db_session.scalars(select(AccountRequest)).one().username == "kumar_store"


def test_the_e_mail_domain_is_saved_in_small_letters(client, db_session):
    assert submit(client, email="Lakshmi@GMAIL.COM").status_code == 201
    assert db_session.scalars(select(AccountRequest)).one().email == "Lakshmi@gmail.com"


def test_a_gstin_from_another_state_names_both_states(client):
    response = submit(client, gstin="33ABCDE1234F1Z7", state_code="29")
    assert _field_message(response, "gstin") == (
        "This GSTIN is registered in Tamil Nadu, but you chose Karnataka. "
        "Choose the right state or check the GSTIN."
    )


@pytest.mark.parametrize(
    ("gstin", "starts"),
    [
        ("64368368763875638575", "A GSTIN has exactly 15"),
        ("333333333333333", "This is not in the GSTIN format"),
        ("33ABCDE1234F1Z5", "This GSTIN's last character"),
    ],
)
def test_a_random_gstin_gets_a_clear_message(client, gstin, starts):
    assert _field_message(submit(client, gstin=gstin), "gstin").startswith(starts)


@pytest.mark.parametrize(
    ("username", "message"),
    [
        ("my shop", "A username cannot have spaces."),
        ("shop#1", "Use only letters, numbers, dot"),
        ("abc", "A username has 4 to 30 characters. You typed 3."),
        ("9shop", "A username must start with a letter."),
    ],
)
def test_a_bad_username_gets_a_clear_message(client, username, message):
    assert _field_message(submit(client, username=username), "username").startswith(message)


@pytest.mark.parametrize("email", ["anything", "a@b", "rebuild@gmail.comHHHH", "x@@y.com"])
def test_a_bad_email_is_422(client, email):
    assert submit(client, email=email).status_code == 422


# ---- honeypot --------------------------------------------------------------------------------


def test_a_filled_honeypot_looks_like_success_but_creates_nothing(
    client, spy, db_session, local_auth_admin, caplog
):
    before = counts(db_session)
    with caplog.at_level(logging.INFO):
        response = submit(client, website="http://spam")

    assert response.status_code == 201
    assert response.headers["cache-control"] == "no-store"
    token = response.json()["token"]
    assert response.json()["status"] == "pending"
    assert spy.called("create_user") == []
    assert users_in_store(local_auth_admin) == {}
    assert counts(db_session) == before
    assert "account request honeypot tripped" in caplog.text
    assert status(client, token).status_code == 401  # the token is not known anywhere


def test_a_honeypot_request_still_counts_against_the_limit(make_client):
    client = make_client(RATE_LIMIT_ACCOUNT_REQUEST="1/hour")
    assert submit(client, website="x").status_code == 201
    assert submit(client).status_code == 429


# ---- pending cap -----------------------------------------------------------------------------


def test_100_pending_requests_close_the_queue(client, spy, db_session):
    for _ in range(100):
        add_request_row(db_session)
    before = counts(db_session)

    response = submit(client)

    assert response.status_code == 503
    assert response.json()["code"] == "requests_closed"
    assert spy.called("create_user") == []
    assert counts(db_session) == before


def test_99_pending_requests_still_leave_room(client, db_session):
    for _ in range(99):
        add_request_row(db_session)
    assert submit(client).status_code == 201


def test_decided_requests_do_not_count_toward_the_cap(client, db_session):
    for _ in range(100):
        add_request_row(db_session, status="rejected", reason="no")
    assert submit(client).status_code == 201


def test_the_cap_is_a_setting(make_client, db_session):
    client = make_client(ACCOUNT_REQUEST_MAX_PENDING=2)
    add_request_row(db_session)
    add_request_row(db_session)
    assert submit(client).status_code == 503


# ---- taken usernames -------------------------------------------------------------------------


def test_a_username_used_by_a_member_is_409(client, spy, db_session, make_member):
    make_member(username="lakshmi.stores")
    before = counts(db_session)

    response = submit(client)

    assert response.status_code == 409
    assert response.json()["code"] == "username_taken"
    assert spy.called("create_user") == []
    assert counts(db_session) == before


def test_a_username_used_by_a_pending_request_is_409(client, db_session):
    assert submit(client).status_code == 201
    before = counts(db_session)

    response = submit(client, email="other@gmail.com")

    assert response.status_code == 409
    assert response.json()["code"] == "username_taken"
    assert counts(db_session) == before


def test_a_username_only_used_by_a_rejected_request_is_accepted(client, db_session):
    add_request_row(db_session, username="lakshmi.stores", status="rejected", reason="no")
    response = submit(client)
    assert response.status_code == 201
    assert status(client, response.json()["token"]).json() == {
        "status": "pending",
        "reason": None,
    }


def test_the_same_username_in_other_case_is_409(client, make_member):
    make_member(username="lakshmi.stores")
    assert submit(client, username="LAKSHMI.STORES").status_code == 409


def test_a_leftover_auth_user_without_a_profile_is_adopted_and_stays_banned(
    client, spy, db_session, local_auth_admin
):
    old_id = local_auth_admin.create_user(member_email("lakshmi.stores"), "Old-Passw0rd-xyz")

    response = submit(client)

    assert response.status_code == 201
    profile = db_session.scalars(select(Profile)).one()
    assert profile.id == old_id
    assert local_auth_admin.verify_password(member_email("lakshmi.stores"), PASSWORD) is None
    old_password = "Old-Passw0rd-xyz"  # noqa: S105
    assert local_auth_admin.verify_password(member_email("lakshmi.stores"), old_password) is None
    local_auth_admin.set_banned(old_id, False)  # what an accept will do
    assert local_auth_admin.verify_password(member_email("lakshmi.stores"), PASSWORD) == old_id
    assert spy.called("set_banned") != [] and spy.called("update_password") != []


# ---- sign-in service failures, compensation --------------------------------------------------


# ---- a lost answer: the same Idempotency-Key gets a new token (WR-03) ------------------------

KEY = "6f1c2b9e-3d4a-4c8e-9b71-2a5d0e8f4c13"
OTHER_KEY = "0a9b8c7d-6e5f-4a3b-8c2d-1e0f9a8b7c6d"


def submit_with_key(client, key, **overrides):
    return client.post(
        "/account-requests", json=valid_body(**overrides), headers={"Idempotency-Key": key}
    )


def test_a_retry_with_the_same_key_gets_a_new_token_for_the_same_request(
    client, spy, db_session
):
    first = submit_with_key(client, KEY)
    assert first.status_code == 201
    lost_token = first.json()["token"]
    before = counts(db_session)

    retry = submit_with_key(client, KEY)

    assert retry.status_code == 201
    assert retry.headers["cache-control"] == "no-store"
    assert retry.json()["status"] == "pending"
    new_token = retry.json()["token"]
    assert new_token != lost_token
    # No second request, profile or auth user: only one more audit row (the reissue).
    profiles, requests_, audits = counts(db_session)
    assert (profiles, requests_) == before[:2]
    assert audits == before[2] + 1
    assert len(spy.called("create_user")) == 1
    row = db_session.scalars(select(AccountRequest)).one()
    assert row.token_hash == hash_token(new_token)
    # The new token opens the request; the lost one no longer does.
    assert status(client, new_token).json() == {"status": "pending", "reason": None}
    assert status(client, lost_token).status_code == 401


def test_the_submit_audit_row_holds_only_a_hash_of_the_key(client, db_session):
    submit_with_key(client, KEY)
    entry = db_session.scalars(
        select(AuditLog).where(AuditLog.action == "account_request.submit")
    ).one()
    row = db_session.scalars(select(AccountRequest)).one()
    assert entry.details == {
        "username": "lakshmi.stores",
        "submit_key_sha256": hash_token(KEY),
        # D-20: the consent record travels with the submit row.
        "privacy_notice_version": service.CURRENT_PRIVACY_NOTICE_VERSION,
        "privacy_accepted_at": row.privacy_accepted_at.isoformat(),
    }
    assert KEY not in json.dumps(entry.details)


def test_a_different_key_for_a_pending_username_is_still_409(client, db_session):
    assert submit_with_key(client, KEY).status_code == 201
    before = counts(db_session)
    response = submit_with_key(client, OTHER_KEY)
    assert response.status_code == 409
    assert response.json()["code"] == "username_taken"
    assert counts(db_session) == before


def test_a_retry_without_a_key_is_still_409(client):
    assert submit_with_key(client, KEY).status_code == 201
    assert submit(client).status_code == 409


def test_a_request_sent_without_a_key_cannot_be_claimed_by_a_key(client):
    assert submit(client).status_code == 201
    assert submit_with_key(client, KEY).status_code == 409


def test_the_same_key_for_another_username_creates_that_request(client, db_session):
    assert submit_with_key(client, KEY).status_code == 201
    response = submit_with_key(client, KEY, username="other.shop")
    assert response.status_code == 201
    assert db_session.scalar(select(func.count()).select_from(AccountRequest)) == 2


def test_the_same_key_after_the_request_was_decided_is_409(client, db_session):
    assert submit_with_key(client, KEY).status_code == 201
    row = db_session.scalars(select(AccountRequest)).one()
    row.status = "approved"
    db_session.flush()
    # The username now belongs to an existing profile, and the request is no longer pending.
    assert submit_with_key(client, KEY).status_code == 409


def test_a_retry_with_the_same_key_works_even_when_the_queue_is_full(make_client, db_session):
    client = make_client(ACCOUNT_REQUEST_MAX_PENDING=1)
    assert submit_with_key(client, KEY).status_code == 201
    assert submit_with_key(client, KEY).status_code == 201
    assert submit_with_key(client, OTHER_KEY, username="other.shop").status_code == 503


@pytest.mark.parametrize("key", ["short", "x" * 65, "has space in it here", "bad/char/key-1234"])
def test_a_malformed_key_is_422_and_creates_nothing(client, db_session, key):
    before = counts(db_session)
    response = submit_with_key(client, key)
    assert response.status_code == 422
    assert response.json()["code"] == "invalid_idempotency_key"
    assert counts(db_session) == before


def test_a_failing_auth_service_is_502_and_leaves_nothing(client, spy, db_session):
    spy.fail["create_user"] = AuthAdminError("boom")
    before = counts(db_session)

    response = submit(client)

    assert response.status_code == 502
    assert response.json()["code"] == "auth_unavailable"
    assert counts(db_session) == before


WEAK = "Choose a stronger password: at least 10 characters, not easy to guess."


def test_a_refused_password_is_a_422_field_error_not_a_server_fault(client, spy, db_session):
    spy.fail["create_user"] = AuthAdminWeakPassword("weak")
    before = counts(db_session)

    response = submit(client)

    assert response.status_code == 422
    body = response.json()
    assert body["code"] == "weak_password"
    assert body["detail"] == WEAK
    assert body["fields"] == {"password": WEAK}
    assert counts(db_session) == before


def test_a_password_refused_while_adopting_a_leftover_user_is_also_422(
    client, spy, db_session, local_auth_admin
):
    local_auth_admin.create_user(member_email("lakshmi.stores"), "Old-Leftover-1!")
    spy.fail["update_password"] = AuthAdminWeakPassword("weak")
    before = counts(db_session)

    response = submit(client)

    assert response.status_code == 422
    assert response.json()["code"] == "weak_password"
    assert counts(db_session) == before


def test_after_a_refused_password_a_stronger_one_is_accepted(client, spy):
    spy.fail["create_user"] = AuthAdminWeakPassword("weak")
    assert submit(client).status_code == 422
    del spy.fail["create_user"]
    assert submit(client, password="A-much-stronger-Passw0rd!").status_code == 201


def test_a_database_failure_after_the_auth_user_exists_deletes_it(
    make_client, spy, db_session, local_auth_admin, monkeypatch
):
    client = make_client(raise_server_exceptions=False)
    before = counts(db_session)

    def boom(*args, **kwargs):
        raise RuntimeError("database went away")

    monkeypatch.setattr(service.audit, "record", boom)

    response = submit(client)

    assert response.status_code == 500
    assert len(spy.called("create_user")) == 1
    assert len(spy.called("delete_user")) == 1  # compensation
    assert users_in_store(local_auth_admin) == {}
    assert counts(db_session) == before


# ---- status answers --------------------------------------------------------------------------


def test_status_without_a_header_is_401(client):
    response = client.get("/account-requests/status")
    assert response.status_code == 401
    assert response.json()["code"] == "invalid_status_token"


@pytest.mark.parametrize("token", ["", "short", "x" * 129, "has space in it .........", "ü" * 30])
def test_status_with_a_malformed_token_is_401(client, token):
    try:
        response = client.get("/account-requests/status", headers={"X-Status-Token": token})
    except UnicodeEncodeError:
        return  # the client cannot even send it
    assert response.status_code == 401
    assert response.json()["code"] == "invalid_status_token"


def test_status_with_an_unknown_43_character_token_is_401(client):
    response = status(client, "a" * 43)
    assert response.status_code == 401
    assert response.json() == {"detail": "Invalid status token", "code": "invalid_status_token"}


def test_status_of_an_approved_request(client, db_session):
    token = submit(client).json()["token"]
    db_session.scalars(select(AccountRequest)).one().status = "approved"
    db_session.flush()

    response = status(client, token)

    assert response.status_code == 200
    assert response.json() == {"status": "approved", "reason": None}


def test_status_of_a_rejected_request_carries_the_reason(client, db_session):
    token = submit(client).json()["token"]
    row = db_session.scalars(select(AccountRequest)).one()
    row.status, row.reject_reason = "rejected", "GSTIN mismatch"
    db_session.flush()

    response = status(client, token)

    assert response.status_code == 200
    assert response.json() == {"status": "rejected", "reason": "GSTIN mismatch"}
    assert set(response.json()) == {"status", "reason"}


def test_a_reason_is_never_shown_for_a_request_that_is_not_rejected(client, db_session):
    token = submit(client).json()["token"]
    db_session.scalars(select(AccountRequest)).one().reject_reason = "left over"
    db_session.flush()
    assert status(client, token).json() == {"status": "pending", "reason": None}


def test_a_token_only_opens_its_own_request(client, db_session):
    first = submit(client).json()["token"]
    second = submit(client, username="other.retailer", email="o@gmail.com").json()["token"]
    rows = {r.username: r for r in db_session.scalars(select(AccountRequest))}
    rows["other.retailer"].status = "approved"
    db_session.flush()

    assert status(client, first).json()["status"] == "pending"
    assert status(client, second).json()["status"] == "approved"


def test_the_stored_hash_is_not_usable_as_a_token(client, db_session):
    submit(client)
    stored = db_session.scalars(select(AccountRequest)).one().token_hash
    assert status(client, stored).status_code == 401


def test_the_audit_row_holds_the_username_only(client, db_session):
    submit(client)
    entry = db_session.scalars(
        select(AuditLog).where(AuditLog.action == "account_request.submit")
    ).one()
    assert entry.actor_id is None
    # The username and the D-20 consent record only: no e-mail, phone, address or password.
    assert set(entry.details) == {"username", "privacy_notice_version", "privacy_accepted_at"}
    assert entry.details["username"] == "lakshmi.stores"


# ---- nothing private in the logs -------------------------------------------------------------


def test_logs_never_hold_the_password_token_email_or_phone(client, spy, caplog):
    with caplog.at_level(logging.DEBUG):
        created = submit(client)
        token = created.json()["token"]
        status(client, token)
        submit(client, website="http://spam", username="bot.one")
        submit(client, username="x")  # a 422
        spy.fail["create_user"] = AuthAdminError("boom")
        submit(client, username="fails.here")
        client.get("/account-requests/status", headers={"X-Status-Token": "b" * 43})

    text = caplog.text
    for private in (PASSWORD, token, "lakshmi@gmail.com", "9876543210", "98765 43210"):
        assert private not in text


# ---- code-review fixes (03-REVIEW-FORM.md) -------------------------------------------------------


def test_the_longest_allowed_address_fits_the_500_character_member_address(client, db_session):
    # CR-01: members and orders keep at most 500 characters of address.
    response = submit(
        client,
        address_line1="1" * 5 + "a" * 115,
        address_line2="b" * 100,
        area="c" * 50,
        city="d" * 50,
        district="e" * 50,
        state_code="26",  # the longest state name
        gstin=None,
        gst_registered=False,
    )
    assert response.status_code == 201, response.text
    assert len(db_session.scalars(select(AccountRequest)).one().address) <= 500


@pytest.mark.parametrize(
    ("field", "value"),
    [("address_line1", "a" * 121), ("address_line2", "b" * 101), ("city", "c" * 51)],
)
def test_an_address_part_over_its_limit_is_422(client, field, value):
    assert _field_message(submit(client, **{field: value}), field).startswith(
        "This line can have at most"
    )


@pytest.mark.parametrize("name", ["रवि १२", "रवि।", "Raví́́", "رضا"])
def test_the_server_and_the_app_agree_on_letters(client, name):
    # WR-01 / IN-03: Indian digits, danda, stacked accents and other scripts are refused on both.
    assert submit(client, contact_name=name).status_code == 422


@pytest.mark.parametrize("name", ["रवि कुमार", "ಶ್ರೀನಿವಾಸ", "Ramesh‌Kumar"])
def test_indian_language_names_are_accepted(client, name):
    assert submit(client, contact_name=name).status_code == 201


def test_curly_apostrophes_and_long_dashes_are_read_as_plain_ones(client, db_session):
    # WR-02: iPhone smart punctuation.
    response = submit(client, contact_name="D’Souza", business_name="Ravi — Sons")
    assert response.status_code == 201, response.text
    row = db_session.scalars(select(AccountRequest)).one()
    assert row.contact_name == "D'Souza"
    assert row.business_name == "Ravi - Sons"


@pytest.mark.parametrize("value", ["yes", "1", 1])
def test_privacy_must_be_a_real_true(client, value):
    # WR-04: no loose "yes" or 1.
    assert submit(client, privacy_accepted=value).status_code == 422


@pytest.mark.parametrize("username", ["admin1", "support_team", "the.official", "myhelpdesk"])
def test_a_username_containing_a_shop_word_is_422(client, username):
    # WR-05
    assert _field_message(submit(client, username=username), "username") == (
        "That username is kept for the shop. Choose another."
    )


@pytest.mark.parametrize("username", ["ravi.", "ravi_", "ra..vi", "ra__vi", "ra._vi"])
def test_a_username_ending_in_or_doubling_a_dot_or_underscore_is_422(client, username):
    # IN-06
    assert _field_message(submit(client, username=username), "username") == (
        "A username cannot end with a dot or underscore, or have two of them together."
    )


def test_a_phone_with_five_digits_says_how_many_were_typed(client):
    assert _field_message(submit(client, phone="98400"), "phone") == (
        "A mobile number has exactly 10 digits. You typed 5."
    )
