"""Push token routes (NTF-01): PUT /me/device and POST /me/device/remove."""

from __future__ import annotations

import logging
from datetime import UTC, datetime, timedelta

import pytest
from sqlalchemy import select

from app.models import DeviceToken

pytestmark = pytest.mark.db

TOKEN = "ExponentPushToken[abcdefghij12]"  # noqa: S105


@pytest.fixture
def member(make_member):
    return make_member()


@pytest.fixture
def other(make_member):
    return make_member(username="neighbour")


def register(client, headers, token=TOKEN, platform="android"):
    return client.put("/me/device", json={"token": token, "platform": platform}, headers=headers)


def rows(db_session):
    return list(db_session.scalars(select(DeviceToken)))


def test_a_member_registers_a_device(db_client, db_session, member, member_headers):
    response = register(db_client, member_headers(member))

    assert response.status_code == 204 and response.content == b""
    (row,) = rows(db_session)
    assert (row.member_id, row.expo_push_token, row.platform) == (member.id, TOKEN, "android")


def test_registering_the_same_token_again_keeps_one_row(
    db_client, db_session, member, member_headers
):
    register(db_client, member_headers(member), platform="android")
    assert register(db_client, member_headers(member), platform="ios").status_code == 204

    (row,) = rows(db_session)
    assert row.platform == "ios"


def test_a_token_moves_to_the_member_who_registers_it_last(
    db_client, db_session, member, other, member_headers
):
    register(db_client, member_headers(member))
    assert register(db_client, member_headers(other)).status_code == 204

    (row,) = rows(db_session)
    assert row.member_id == other.id


# ---- at most five tokens per member (WR-06) ----------------------------------------------------


def _phone(n: int) -> str:
    return f"ExponentPushToken[phone{n:02d}abcdef]"


def _seed_tokens(db_session, member, count: int) -> None:
    """``count`` tokens for ``member``, phone00 seen longest ago, each a day apart."""
    start = datetime(2026, 1, 1, tzinfo=UTC)
    for n in range(count):
        db_session.add(
            DeviceToken(
                member_id=member.id,
                expo_push_token=_phone(n),
                platform="android",
                last_seen_at=start + timedelta(days=n),
            )
        )
    db_session.flush()


def _tokens_of(db_session, member) -> set[str]:
    db_session.expire_all()
    return set(
        db_session.scalars(
            select(DeviceToken.expo_push_token).where(DeviceToken.member_id == member.id)
        )
    )


def test_a_sixth_token_deletes_the_least_recently_seen_one(
    db_client, db_session, member, member_headers
):
    _seed_tokens(db_session, member, 5)

    assert register(db_client, member_headers(member), token=_phone(99)).status_code == 204

    kept = _tokens_of(db_session, member)
    assert len(kept) == 5
    assert _phone(0) not in kept  # the oldest went
    assert kept == {_phone(1), _phone(2), _phone(3), _phone(4), _phone(99)}


def test_far_more_tokens_than_the_cap_still_leave_only_five(
    db_client, db_session, member, member_headers
):
    _seed_tokens(db_session, member, 12)
    assert register(db_client, member_headers(member), token=_phone(99)).status_code == 204
    assert _tokens_of(db_session, member) == {_phone(n) for n in (8, 9, 10, 11, 99)}


def test_refreshing_a_known_token_at_the_cap_deletes_nothing(
    db_client, db_session, member, member_headers
):
    _seed_tokens(db_session, member, 5)
    assert register(db_client, member_headers(member), token=_phone(0)).status_code == 204
    assert _tokens_of(db_session, member) == {_phone(n) for n in range(5)}


def test_the_cap_never_touches_another_members_tokens(
    db_client, db_session, member, other, member_headers
):
    _seed_tokens(db_session, other, 5)
    for n in range(6):
        register(db_client, member_headers(member), token=f"ExponentPushToken[mine{n:02d}abcdef]")
    assert _tokens_of(db_session, other) == {_phone(n) for n in range(5)}
    assert len(_tokens_of(db_session, member)) == 5


def test_a_token_taken_over_at_the_cap_still_moves_to_the_latest_caller(
    db_client, db_session, member, other, member_headers
):
    _seed_tokens(db_session, member, 5)
    # The same phone, reinstalled and signed in by another member: the token moves to them.
    assert register(db_client, member_headers(other), token=_phone(4)).status_code == 204
    assert _phone(4) in _tokens_of(db_session, other)
    assert _tokens_of(db_session, member) == {_phone(n) for n in range(4)}


@pytest.mark.parametrize(
    "body",
    [
        {"token": "garbage", "platform": "android"},
        {"token": "ExponentPushToken[short]", "platform": "android"},
        {"token": TOKEN, "platform": "web"},
        {"token": TOKEN},
        {"platform": "android"},
        {"token": TOKEN, "platform": "android", "member_id": "x"},
    ],
)
def test_a_bad_body_is_422(db_client, db_session, member, member_headers, body):
    response = db_client.put("/me/device", json=body, headers=member_headers(member))

    assert response.status_code == 422
    assert rows(db_session) == []


def test_the_expo_spelling_is_accepted_too(db_client, db_session, member, member_headers):
    token = "ExpoPushToken[abcdefghij12]"  # noqa: S105
    assert register(db_client, member_headers(member), token=token).status_code == 204


def test_an_admin_cannot_register_a_device(db_client, db_session, make_profile, member_headers):
    admin = make_profile(role="admin", username="owner")

    response = register(db_client, member_headers(admin))

    assert response.status_code == 403 and response.json()["code"] == "member_required"
    assert rows(db_session) == []


def test_both_routes_need_a_login(db_client):
    assert db_client.put("/me/device", json={"token": TOKEN, "platform": "ios"}).status_code == 401
    assert db_client.post("/me/device/remove", json={"token": TOKEN}).status_code == 401


def test_the_owner_removes_a_device(db_client, db_session, member, member_headers):
    register(db_client, member_headers(member))

    response = db_client.post(
        "/me/device/remove", json={"token": TOKEN}, headers=member_headers(member)
    )

    assert response.status_code == 204
    assert rows(db_session) == []


def test_another_member_cannot_remove_it(db_client, db_session, member, other, member_headers):
    register(db_client, member_headers(member))

    response = db_client.post(
        "/me/device/remove", json={"token": TOKEN}, headers=member_headers(other)
    )

    assert response.status_code == 204
    assert [r.member_id for r in rows(db_session)] == [member.id]


def test_removing_an_unknown_token_is_not_an_error(db_client, member, member_headers):
    response = db_client.post(
        "/me/device/remove", json={"token": TOKEN}, headers=member_headers(member)
    )
    assert response.status_code == 204


def test_the_remove_body_is_checked_too(db_client, member, member_headers):
    response = db_client.post(
        "/me/device/remove", json={"token": "garbage"}, headers=member_headers(member)
    )
    assert response.status_code == 422


def test_a_token_never_reaches_the_logs(db_client, member, other, member_headers, caplog):
    caplog.set_level(logging.DEBUG)
    register(db_client, member_headers(member))
    register(db_client, member_headers(other))
    db_client.post("/me/device/remove", json={"token": TOKEN}, headers=member_headers(other))
    db_client.put("/me/device", json={"token": "garbage-token-text", "platform": "x"},
                  headers=member_headers(member))

    assert TOKEN not in caplog.text
    assert "abcdefghij12" not in caplog.text
