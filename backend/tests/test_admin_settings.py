"""GET/PUT /admin/settings against a real test_ schema, plus the audit helper."""

from __future__ import annotations

from decimal import Decimal

import pytest
from sqlalchemy import select

from app.models.engagement import AuditLog, BusinessSettings
from app.services import audit
from app.services.gst_states import gstin_check_char, gstin_checksum_ok

pytestmark = pytest.mark.db

_CHARSET = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ"


def _with_check(first14: str) -> str:
    """Append the mod-36 check digit, re-stated here so the tests do not trust the code."""
    total = 0
    for index, char in enumerate(first14):
        product = _CHARSET.index(char) * (2 if index % 2 else 1)
        total += product // 36 + product % 36
    return first14 + _CHARSET[(36 - total % 36) % 36]


# Made-up GSTINs (not real businesses) with a correct check digit.
GSTIN_TN = _with_check("33ABCDE1234F1Z")
GSTIN_KA = _with_check("29ABCDE1234F1Z")
GENERATED = [
    _with_check(base)
    for base in (
        "33ABCDE1234F1Z",
        "29PQRST6789K2Z",
        "07ZZZZZ0000A9Z",
        "27AAAAA9999ZAZ",
        "36MNOPQ5555LBZ",
        "99XYZAB1357C1Z",
    )
]


def _typo(gstin: str, position: int) -> str:
    """Change one character to another of the same kind (digit for digit, letter for letter)."""
    char = gstin[position]
    if char.isdigit():
        replacement = str((int(char) + 1) % 10)
    else:
        replacement = chr((ord(char) - ord("A") + 1) % 26 + ord("A"))
    return gstin[:position] + replacement + gstin[position + 1 :]


VALID = {
    "legal_name": "Sri Ganesh Traders",
    "gstin": GSTIN_TN,
    "address": "12 Market Road, Chennai - 600001",
    "state_code": "33",
    "invoice_prefix": "INV",
    "alert_email": "owner@example.com",
    "low_stock_threshold": 10,
    "payment_timeout_minutes": 10,
}


@pytest.fixture
def admin_headers(make_profile, make_token):
    admin = make_profile(role="admin")
    return {"Authorization": f"Bearer {make_token(admin.id)}"}, admin


def _put(client, headers, **overrides):
    return client.put("/admin/settings", headers=headers, json={**VALID, **overrides})


def _loc_ends_with(response, field: str) -> bool:
    return any(error["loc"][-1] == field for error in response.json()["detail"])


def _message(response, field: str) -> str:
    for error in response.json()["detail"]:
        if error["loc"][-1] == field:
            return error["msg"].removeprefix("Value error, ")
    raise AssertionError(f"no error for {field}: {response.json()}")


def test_get_without_a_row_returns_defaults(db_client, admin_headers):
    headers, _ = admin_headers
    response = db_client.get("/admin/settings", headers=headers)
    assert response.status_code == 200
    body = response.json()
    assert body["legal_name"] is None
    assert body["gstin"] is None
    assert body["invoice_prefix"] == "INV"
    assert body["low_stock_threshold"] == 10
    assert body["payment_timeout_minutes"] == 10
    assert body["updated_at"] is None


def test_put_saves_and_get_returns_it(db_client, admin_headers):
    headers, _ = admin_headers
    response = _put(db_client, headers)
    assert response.status_code == 200
    saved = response.json()
    assert saved["state"] == "Tamil Nadu"
    assert saved["legal_name"] == "Sri Ganesh Traders"
    assert saved["updated_at"] is not None

    again = db_client.get("/admin/settings", headers=headers).json()
    assert again == saved


def test_put_normalises_gstin_and_prefix_and_blank_email(db_client, admin_headers):
    headers, _ = admin_headers
    response = _put(
        db_client, headers, gstin=f" {GSTIN_TN.lower()} ", invoice_prefix=" kw24 ", alert_email="  "
    )
    assert response.status_code == 200
    body = response.json()
    assert body["gstin"] == GSTIN_TN
    assert body["invoice_prefix"] == "KW24"
    assert body["alert_email"] is None


@pytest.mark.parametrize(("minutes", "status"), [(9, 422), (1441, 422), (10, 200), (1440, 200)])
def test_payment_timeout_bounds(db_client, admin_headers, minutes, status):
    headers, _ = admin_headers
    response = _put(db_client, headers, payment_timeout_minutes=minutes)
    assert response.status_code == status
    if status == 422:
        assert _loc_ends_with(response, "payment_timeout_minutes")


@pytest.mark.parametrize(("level", "status"), [(-1, 422), (100001, 422), (0, 200), (100000, 200)])
def test_low_stock_bounds(db_client, admin_headers, level, status):
    headers, _ = admin_headers
    response = _put(db_client, headers, low_stock_threshold=level)
    assert response.status_code == status
    if status == 422:
        assert _loc_ends_with(response, "low_stock_threshold")


@pytest.mark.parametrize(
    ("overrides", "field"),
    [
        ({"gstin": "BADGSTIN"}, "gstin"),
        ({"gstin": GSTIN_KA}, "gstin"),
        ({"state_code": "25"}, "state_code"),
        ({"invoice_prefix": "inv@1"}, "invoice_prefix"),
        ({"invoice_prefix": "ABCDEFGHIJK"}, "invoice_prefix"),
        ({"alert_email": "not-an-email"}, "alert_email"),
    ],
)
def test_invalid_details_are_refused(db_client, admin_headers, overrides, field):
    headers, _ = admin_headers
    response = _put(db_client, headers, **overrides)
    assert response.status_code == 422
    assert response.json()["code"] == "validation_error"
    assert _loc_ends_with(response, field)


@pytest.mark.parametrize("gstin", GENERATED)
def test_generated_gstins_pass_the_check_digit(gstin):
    assert len(gstin) == 15
    assert gstin_checksum_ok(gstin)
    assert gstin_check_char(gstin[:14]) == gstin[14]


@pytest.mark.parametrize("gstin", GENERATED)
def test_every_one_character_typo_fails_the_check_digit(gstin):
    for position in range(15):
        if position == 13:
            continue  # always "Z"; the format check catches a change there
        typo = _typo(gstin, position)
        assert typo != gstin
        assert not gstin_checksum_ok(typo), (gstin, position, typo)


def test_check_digit_refuses_bad_characters_and_lengths():
    assert not gstin_checksum_ok("")
    assert not gstin_checksum_ok(GSTIN_TN[:14])
    assert not gstin_checksum_ok(GSTIN_TN + "1")
    assert not gstin_checksum_ok(GSTIN_TN.lower())
    assert gstin_check_char("33ABCDE1234F1*") is None
    assert gstin_check_char("33ABCDE1234F1") is None


FORMAT_MESSAGE = "This GSTIN doesn't follow the GST format, for example 33ABCDE1234F1Z7."
CHECKSUM_MESSAGE = "This GSTIN's last character doesn't match — please check for a typo."


@pytest.mark.parametrize(
    ("gstin", "message"),
    [
        ("33ABC", "A GSTIN has exactly 15 characters. You typed 5."),
        (GSTIN_TN + "9", "A GSTIN has exactly 15 characters. You typed 16."),
        (GSTIN_TN[:14], "A GSTIN has exactly 15 characters. You typed 14."),
        ("33ABCDE1234F1X5", FORMAT_MESSAGE),
        ("3XABCDE1234F1Z5", FORMAT_MESSAGE),
        (_typo(GSTIN_TN, 14), CHECKSUM_MESSAGE),
        (_typo(GSTIN_TN, 6), CHECKSUM_MESSAGE),
        (GSTIN_KA, "The first two digits of the GSTIN must match the state code"),
    ],
)
def test_gstin_messages(db_client, admin_headers, gstin, message):
    headers, _ = admin_headers
    response = _put(db_client, headers, gstin=gstin)
    assert response.status_code == 422
    assert _message(response, "gstin") == message


@pytest.mark.parametrize("prefix", ["", "INV/1", "IN-V", "ABCDEF", "INVOICE", "inv@1", "IN V"])
def test_invoice_prefix_is_1_to_5_letters_or_numbers(db_client, admin_headers, prefix):
    headers, _ = admin_headers
    response = _put(db_client, headers, invoice_prefix=prefix)
    assert response.status_code == 422
    assert _message(response, "invoice_prefix") == (
        "Invoice prefix is 1 to 5 letters or numbers, for example INV."
    )


@pytest.mark.parametrize(("prefix", "saved"), [("i", "I"), ("inv", "INV"), ("ab123", "AB123")])
def test_invoice_prefix_is_upper_cased(db_client, admin_headers, prefix, saved):
    headers, _ = admin_headers
    response = _put(db_client, headers, invoice_prefix=prefix)
    assert response.status_code == 200
    assert response.json()["invoice_prefix"] == saved


@pytest.mark.parametrize(
    ("email", "suggestion"),
    [
        ("rebuild-test@gmail.comHHHHHH", "rebuild-test@gmail.com"),
        ("name@gmail.comx", "name@gmail.com"),
        ("name@gmial.com", "name@gmail.com"),
        ("name@gmai.com", "name@gmail.com"),
        ("name@gmail.co", "name@gmail.com"),
        ("name@gmail..com", "name@gmail.com"),
        ("Name.Test@GMAIL.CON", "Name.Test@gmail.com"),
        ("name@yaho.com", "name@yahoo.com"),
        ("name@yahoo.co.on", "name@yahoo.co.in"),
        ("name@hotmial.com", "name@hotmail.com"),
        ("name@outlok.com", "name@outlook.com"),
        ("name@rediffmial.com", "name@rediffmail.com"),
        ("name@icloud.co", "name@icloud.com"),
        ("name@googlemail.cmo", "name@googlemail.com"),
        ("name@live.co", "name@live.com"),
    ],
)
def test_alert_email_typo_suggests_the_provider(db_client, admin_headers, email, suggestion):
    headers, _ = admin_headers
    response = _put(db_client, headers, alert_email=email)
    assert response.status_code == 422
    assert _message(response, "alert_email") == f"Did you mean {suggestion}?"


@pytest.mark.parametrize(
    "email",
    [
        "not-an-email",
        "name@example",
        "name@example.c",
        "name@example.abcdefghijklmnopqrstuvwxy",
        "name@example.c0m",
        "name@example..com",
        "name..x@example.com",
        ".name@example.com",
        "name.@example.com",
        "na me@example.com",
        "name@@example.com",
        "a@b@example.com",
        "name@-example.com",
        "name@exa mple.com",
        "@example.com",
        "name@",
        "x" * 250 + "@example.com",
        "a?cc=x@example.com",
        "a&b@example.com",
        "mailto:owner@example.com",
    ],
)
def test_alert_email_shape_is_refused(db_client, admin_headers, email):
    headers, _ = admin_headers
    response = _put(db_client, headers, alert_email=email)
    assert response.status_code == 422
    assert _message(response, "alert_email") == "Enter an e-mail address like name@example.com."


@pytest.mark.parametrize(
    "email",
    [
        "owner@example.com",
        "owner@gmail.com",
        "Owner.Name+orders@Gmail.com",
        "owner@yahoo.co.in",
        "owner@rediffmail.com",
        "owner@ymail.com",
        "owner@mail.com",
        "owner@yahoo.co.uk",
        "owner@shop.example.in",
        "owner@my-shop.example.co.in",
        "owner@example.photography",
        "o'brien@example.com",
    ],
)
def test_alert_email_good_addresses_are_kept(db_client, admin_headers, email):
    headers, _ = admin_headers
    response = _put(db_client, headers, alert_email=email)
    assert response.status_code == 200, response.json()
    assert response.json()["alert_email"] == email


@pytest.mark.parametrize("email", [None, "", "   "])
def test_alert_email_stays_optional(db_client, admin_headers, email):
    headers, _ = admin_headers
    response = _put(db_client, headers, alert_email=email)
    assert response.status_code == 200
    assert response.json()["alert_email"] is None


@pytest.mark.parametrize(
    "address",
    [
        "",
        "   ",
        "Chennai 600001",  # 14 characters
        "12 Market Road, Chennai",  # no PIN code
        "12 Market Road, Chennai 60001",  # 5 digits
        "12 Market Road, Chennai 6000011",  # 7 digits
        "12 Market Road, Chennai 012345",  # PIN codes do not start with 0
        "12 Market Road, Chennai PIN600001X",
    ],
)
def test_address_needs_the_full_address_and_pin(db_client, admin_headers, address):
    headers, _ = admin_headers
    response = _put(db_client, headers, address=address)
    assert response.status_code == 422
    assert _message(response, "address") == "Include the full address with the 6-digit PIN code."


@pytest.mark.parametrize(
    "address",
    [
        "Chennai - 600001",
        "  12 Market Road, Chennai 600001  ",
        "600001, 12 Market Road, Chennai",
        "12 Market Road,\nChennai,\nTamil Nadu 600 001 (PIN 600001)",
        "Shop 4, 2nd Floor, Market Road, Chennai-600001.",
    ],
)
def test_address_with_a_pin_is_accepted(db_client, admin_headers, address):
    headers, _ = admin_headers
    response = _put(db_client, headers, address=address)
    assert response.status_code == 200, response.json()
    assert response.json()["address"] == address.strip()


def test_address_over_500_characters_is_refused(db_client, admin_headers):
    headers, _ = admin_headers
    response = _put(db_client, headers, address="12 Market Road, Chennai 600001 " + "x" * 480)
    assert response.status_code == 422
    assert _loc_ends_with(response, "address")


@pytest.mark.parametrize("name", ["", "   ", "AB", " A ", "123", "1234567", "-- 12 --", "..."])
def test_legal_name_needs_3_characters_and_a_letter(db_client, admin_headers, name):
    headers, _ = admin_headers
    response = _put(db_client, headers, legal_name=name)
    assert response.status_code == 422
    assert _message(response, "legal_name") == (
        "Legal name needs at least 3 characters, including letters."
    )


@pytest.mark.parametrize("name", ["ABC", " M&S ", "3M India Ltd", "Sri Ganesh Traders", "சரவணா"])
def test_legal_name_with_letters_is_accepted(db_client, admin_headers, name):
    headers, _ = admin_headers
    response = _put(db_client, headers, legal_name=name)
    assert response.status_code == 200, response.json()
    assert response.json()["legal_name"] == name.strip()


def test_legal_name_over_200_characters_is_refused(db_client, admin_headers):
    headers, _ = admin_headers
    response = _put(db_client, headers, legal_name="A" * 201)
    assert response.status_code == 422
    assert _loc_ends_with(response, "legal_name")


def test_unknown_field_is_refused(db_client, admin_headers):
    headers, _ = admin_headers
    response = _put(db_client, headers, state="Goa")
    assert response.status_code == 422


def test_stale_expected_updated_at_is_a_conflict(db_client, db_session, admin_headers):
    headers, _ = admin_headers
    assert _put(db_client, headers).status_code == 200
    response = _put(
        db_client,
        headers,
        legal_name="Someone Else Ltd",
        expected_updated_at="2001-01-01T00:00:00Z",
    )
    assert response.status_code == 409
    assert response.json()["code"] == "changed_elsewhere"
    row = db_session.execute(select(BusinessSettings)).scalar_one()
    assert row.legal_name == "Sri Ganesh Traders"


def test_matching_expected_updated_at_is_accepted(db_client, admin_headers):
    headers, _ = admin_headers
    first = _put(db_client, headers).json()
    response = _put(
        db_client, headers, legal_name="Renamed", expected_updated_at=first["updated_at"]
    )
    assert response.status_code == 200
    assert response.json()["legal_name"] == "Renamed"


def test_every_save_writes_one_audit_row(db_client, db_session, admin_headers):
    headers, admin = admin_headers
    assert _put(db_client, headers).status_code == 200
    assert _put(db_client, headers, low_stock_threshold=25).status_code == 200
    rows = (
        db_session.execute(select(AuditLog).where(AuditLog.action == "settings.update"))
        .scalars()
        .all()
    )
    assert len(rows) == 2
    assert all(r.actor_id == admin.id and r.entity_type == "business_settings" for r in rows)
    rows.sort(key=lambda r: r.details["changed"].get("low_stock_threshold") == [10, 25])
    first, second = rows
    assert first.details["changed"]["legal_name"] == [None, "Sri Ganesh Traders"]
    assert first.details["changed"]["state"] == [None, "Tamil Nadu"]
    assert second.details["changed"] == {"low_stock_threshold": [10, 25]}


def test_audit_record_drops_secret_keys_and_converts_decimals(db_session):
    entry = audit.record(
        db_session,
        None,
        "settings.update",
        "business_settings",
        "1",
        {"new_password": "x", "nested": {"api_token": "y", "ok": 1}, "price": Decimal("1.50")},
    )
    db_session.flush()
    assert entry.details == {"nested": {"ok": 1}, "price": "1.50"}


def test_changed_fields_lists_only_differences():
    result = audit.changed_fields({"a": 1, "b": 2}, {"a": 1, "b": 3})
    assert result == {"changed": {"b": [2, 3]}}


def test_member_is_refused(db_client, make_profile, make_token):
    member = make_profile(role="member")
    headers = {"Authorization": f"Bearer {make_token(member.id)}"}
    for response in (db_client.get("/admin/settings", headers=headers), _put(db_client, headers)):
        assert response.status_code == 403
        assert response.json()["code"] == "admin_required"


def test_no_token_is_unauthorised(db_client):
    assert db_client.get("/admin/settings").status_code == 401
    assert db_client.put("/admin/settings", json=VALID).status_code == 401
