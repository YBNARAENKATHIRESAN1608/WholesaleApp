"""Notifications (NTF-01, NTF-02): the owner's new-order e-mail and the retailer's status push.

No test here opens a real SMTP or HTTP connection: the app is built with a recording notifier,
the SMTP class is replaced by a fake and the Expo service by ``httpx.MockTransport``.
"""

from __future__ import annotations

import importlib.util
import json
import logging
import smtplib
import uuid
from decimal import Decimal
from pathlib import Path

import httpx
import pytest
from pydantic import ValidationError
from sqlalchemy import select
from sqlalchemy.orm import Session, sessionmaker

from app.models import BusinessSettings, DeviceToken, Profile
from app.services import orders
from app.services.notifications import (
    PUSH_BODIES,
    PUSH_TITLE,
    AccountApprovedEvent,
    ExpoPushSender,
    NewOrderEvent,
    NoopEmailSender,
    Notifier,
    SmtpEmailSender,
    StatusEvent,
    build_notifier,
    clean_subject,
    one_line,
)
from tests.fakes import RecordingNotifier

OWNER_EMAIL = "owner@example.com"

_SCRIPT = Path(__file__).resolve().parents[1] / "scripts" / "send_test_email.py"
_spec = importlib.util.spec_from_file_location("send_test_email", _SCRIPT)
assert _spec is not None and _spec.loader is not None
send_test_email = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(send_test_email)


class FakeSMTP:
    """Records what the sender does; ``instances`` collects every connection it opens."""

    instances: list[FakeSMTP] = []
    fail_with: Exception | None = None

    def __init__(self, host, port, timeout=None, context=None):
        self.host, self.port, self.timeout = host, port, timeout
        self.calls: list[str] = []
        self.messages: list = []
        self.closed = False
        FakeSMTP.instances.append(self)

    def starttls(self, context=None):
        self.calls.append("starttls")

    def login(self, user, password):
        self.calls.append("login")
        self.login_args = (user, password)
        if FakeSMTP.fail_with is not None:
            raise FakeSMTP.fail_with

    def send_message(self, message):
        self.calls.append("send_message")
        self.messages.append(message)

    def quit(self):
        self.closed = True

    def close(self):
        self.closed = True


@pytest.fixture
def fake_smtp(monkeypatch):
    FakeSMTP.instances = []
    FakeSMTP.fail_with = None
    monkeypatch.setattr(smtplib, "SMTP", FakeSMTP)
    monkeypatch.setattr(smtplib, "SMTP_SSL", FakeSMTP)
    return FakeSMTP


@pytest.fixture
def smtp_settings(make_settings):
    return make_settings(
        SMTP_HOST="smtp.example.test",
        SMTP_PORT=587,
        SMTP_USERNAME="mailer-account",
        SMTP_PASSWORD="mailer-secret-value",
        SMTP_FROM="shop@example.com",
    )


def set_alert_email(db_session, value):
    row = db_session.query(BusinessSettings).first()
    if row is None:
        row = BusinessSettings(singleton=True)
        db_session.add(row)
    row.alert_email = value
    db_session.flush()


# ---- the tracer: placing an order queues one e-mail event after commit ------------------------


@pytest.fixture
def frozen_clock(monkeypatch):
    from datetime import UTC, datetime

    monkeypatch.setattr(orders, "now_utc", lambda: datetime(2026, 12, 10, 10, 0, tzinfo=UTC))


@pytest.fixture
def tea(make_product):
    return make_product(sku="TEA-250", name="Premium Tea", price=Decimal("100.00"))


@pytest.fixture
def rice(make_product):
    return make_product(sku="RIC-BAS", name="Basmati Rice", price=Decimal("95.00"))


@pytest.fixture
def member(make_member):
    return make_member(business_name="Ramesh Traders")


@pytest.fixture
def headers(member, member_headers):
    return member_headers(member)


def put_cart(client, headers, product, quantity):
    response = client.put(
        f"/cart/items/{product.id}", json={"quantity": quantity}, headers=headers
    )
    assert response.status_code == 200, response.text


@pytest.mark.db
def test_placing_an_order_queues_one_owner_e_mail_after_commit(
    db_client, db_app, db_session, frozen_clock, headers, tea, rice
):
    set_alert_email(db_session, OWNER_EMAIL)
    put_cart(db_client, headers, tea, 24)
    put_cart(db_client, headers, rice, 24)

    keyed = {**headers, "Idempotency-Key": "key-0000-0001"}
    response = db_client.post("/orders", json={}, headers=keyed)
    assert response.status_code == 201, response.text

    events = db_app.state.notifier.new_orders
    assert events == [
        NewOrderEvent(
            order_no=response.json()["order_no"],
            business_name="Ramesh Traders",
            item_count=2,
            total="4914.00",
            alert_email=OWNER_EMAIL,
        )
    ]


@pytest.mark.db
def test_a_refused_placement_queues_nothing(db_client, db_app, db_session, headers, tea):
    set_alert_email(db_session, OWNER_EMAIL)
    put_cart(db_client, headers, tea, 24)
    tea.stock_qty = 0  # the cart is no longer valid
    db_session.flush()

    response = db_client.post("/orders", json={}, headers=headers)
    assert response.status_code == 409
    assert db_app.state.notifier.new_orders == []


@pytest.mark.db
def test_replaying_the_same_idempotency_key_queues_nothing_new(
    db_client, db_app, db_session, frozen_clock, headers, tea
):
    set_alert_email(db_session, OWNER_EMAIL)
    put_cart(db_client, headers, tea, 24)
    keyed = {**headers, "Idempotency-Key": "key-0000-0002"}

    first = db_client.post("/orders", json={}, headers=keyed)
    again = db_client.post("/orders", json={}, headers=keyed)

    assert (first.status_code, again.status_code) == (201, 200)
    assert len(db_app.state.notifier.new_orders) == 1


@pytest.mark.db
def test_no_alert_address_still_queues_the_event_and_the_notifier_skips_it(
    db_client, db_app, db_session, headers, tea
):
    set_alert_email(db_session, None)
    put_cart(db_client, headers, tea, 24)

    assert db_client.post("/orders", json={}, headers=headers).status_code == 201
    assert [e.alert_email for e in db_app.state.notifier.new_orders] == [None]


# ---- SMTP sender -----------------------------------------------------------------------------


EVENT = NewOrderEvent(
    order_no="ORD/26-27/00001",
    business_name="Ramesh Traders",
    item_count=2,
    total="4914.00",
    alert_email=OWNER_EMAIL,
)


def test_the_smtp_sender_connects_secures_logs_in_and_sends_one_message(fake_smtp, smtp_settings):
    Notifier(SmtpEmailSender(smtp_settings)).order_placed(EVENT)

    (connection,) = fake_smtp.instances
    assert (connection.host, connection.port, connection.timeout) == (
        "smtp.example.test",
        587,
        10,
    )
    assert connection.calls == ["starttls", "login", "send_message"]
    assert connection.login_args == ("mailer-account", "mailer-secret-value")
    (message,) = connection.messages
    assert message["To"] == OWNER_EMAIL
    assert message["From"] == "shop@example.com"
    assert message["Subject"] == "New order ORD/26-27/00001 from Ramesh Traders"
    body = message.get_content()
    assert "ORD/26-27/00001" in body and "Ramesh Traders" in body
    assert "Items: 2" in body and "₹4914.00" in body
    assert "Open the admin panel to see the order." in body
    assert connection.closed


def test_ssl_mode_skips_starttls(fake_smtp, make_settings):
    settings = make_settings(
        SMTP_HOST="smtp.example.test",
        SMTP_PORT=465,
        SMTP_SECURITY="ssl",
        SMTP_USERNAME="u",
        SMTP_PASSWORD="p",
        SMTP_FROM="shop@example.com",
    )
    SmtpEmailSender(settings).send(OWNER_EMAIL, "hello", "body")

    (connection,) = fake_smtp.instances
    assert connection.calls == ["login", "send_message"]
    assert connection.port == 465


def test_a_line_break_in_the_business_name_cannot_add_a_header(fake_smtp, smtp_settings):
    hostile = NewOrderEvent(
        order_no="ORD/26-27/00002",
        business_name="Evil\r\nBcc: attacker@example.com",
        item_count=1,
        total="10.00",
        alert_email=OWNER_EMAIL,
    )
    Notifier(SmtpEmailSender(smtp_settings)).order_placed(hostile)

    (message,) = fake_smtp.instances[0].messages
    assert "\n" not in message["Subject"] and "\r" not in message["Subject"]
    assert message["Bcc"] is None  # no header was injected
    assert list(message.keys()).count("Subject") == 1


class _CapturingSender:
    def __init__(self) -> None:
        self.sent: list[tuple[str, str, str]] = []

    def send(self, to: str, subject: str, body: str) -> None:
        self.sent.append((to, subject, body))


@pytest.mark.parametrize("separator", ["\n", "\r\n", "\r", " ", " "])
def test_a_line_break_in_the_business_name_cannot_forge_a_body_line(separator):
    sender = _CapturingSender()
    hostile = NewOrderEvent(
        order_no="ORD/26-27/00003",
        business_name=f"ABC{separator}Total: ₹10",
        item_count=1,
        total="4914.00",
        alert_email=OWNER_EMAIL,
    )
    Notifier(sender, email_configured=True).order_placed(hostile)

    ((_, subject, body),) = sender.sent
    lines = body.splitlines()
    assert "Business: ABC Total: ₹10" in lines
    assert [line for line in lines if line.startswith("Total:")] == ["Total: ₹4914.00"]
    assert subject == "New order ORD/26-27/00003 from ABC Total: ₹10"


def test_the_approval_e_mail_folds_line_breaks_in_name_and_username():
    sender = _CapturingSender()
    event = AccountApprovedEvent(
        email="shop@example.com", username="shop.one", business_name="Shop\r\nPS: call 999"
    )
    Notifier(sender, email_configured=True).account_approved(event)

    ((_, _, body),) = sender.sent
    assert body.splitlines()[0] == "Hello Shop PS: call 999,"
    assert not any(line.startswith("PS:") for line in body.splitlines())


def test_one_line_folds_control_characters_and_keeps_ordinary_text():
    assert one_line("a\r\nb\tc d") == "a b c d"
    assert one_line("  Sri Lakshmi Stores  ") == "Sri Lakshmi Stores"
    assert one_line("ORD/26-27/00001") == "ORD/26-27/00001"


def test_the_subject_is_one_line_and_capped():
    assert clean_subject("a\r\nb\tc") == "a b c"
    assert len(clean_subject("x" * 500)) == 150


def test_an_alert_address_with_a_line_break_sends_nothing(fake_smtp, smtp_settings, caplog):
    caplog.set_level(logging.DEBUG)
    bad = NewOrderEvent("ORD/1", "Shop", 1, "1.00", "a@example.com\r\nBcc: b@example.com")
    Notifier(SmtpEmailSender(smtp_settings)).order_placed(bad)

    assert all(not c.messages for c in fake_smtp.instances)
    assert "Bcc" not in caplog.text


# ---- the no-op sender and the builder ----------------------------------------------------------


def test_the_no_op_sender_logs_one_fixed_line_with_no_content(caplog):
    caplog.set_level(logging.DEBUG, logger="app.services.notifications")
    Notifier(NoopEmailSender()).order_placed(EVENT)

    lines = [r.getMessage() for r in caplog.records]
    assert lines == ["e-mail not configured"]
    assert OWNER_EMAIL not in caplog.text
    assert "New order" not in caplog.text and "Ramesh" not in caplog.text


def test_build_notifier_is_a_no_op_without_smtp_settings(make_settings):
    notifier = build_notifier(make_settings(), None)
    assert notifier.email_configured is False


def test_build_notifier_uses_smtp_when_all_four_settings_are_set(smtp_settings):
    notifier = build_notifier(smtp_settings, None)
    assert notifier.email_configured is True


def test_a_partial_smtp_setting_is_not_configured(make_settings):
    assert make_settings(SMTP_HOST="smtp.example.test").smtp_configured is False


def test_the_recording_notifier_can_fail_on_demand():
    notifier = RecordingNotifier(fail=True)
    with pytest.raises(RuntimeError):
        notifier.order_placed(EVENT)


# ---- push on every admin status change (NTF-01) ----------------------------------------------

TOKEN_A = "ExponentPushToken[aaaaaaaaaa01]"  # noqa: S105
TOKEN_B = "ExponentPushToken[bbbbbbbbbb02]"  # noqa: S105
PUSH_URL = "https://push.example.test/send"


@pytest.fixture
def admin(make_profile):
    return make_profile(role="admin", username="owner")


@pytest.fixture
def admin_headers(admin, member_headers):
    return member_headers(admin)


def add_token(db_session, member, token, platform="android"):
    db_session.add(DeviceToken(member_id=member.id, expo_push_token=token, platform=platform))
    db_session.flush()


def set_status(client, headers, order, status):
    return client.post(f"/admin/orders/{order.id}/status", json={"status": status}, headers=headers)


@pytest.mark.db
def test_confirming_an_order_queues_one_push_for_both_of_the_members_devices(
    db_client, db_app, db_session, admin_headers, member, make_order, tea
):
    add_token(db_session, member, TOKEN_A)
    add_token(db_session, member, TOKEN_B, "ios")
    order = make_order(member, [(tea, 24)])

    assert set_status(db_client, admin_headers, order, "confirmed").status_code == 200

    (event,) = db_app.state.notifier.status_changes
    assert (event.order_id, event.order_no, event.status) == (
        str(order.id),
        order.order_no,
        "confirmed",
    )
    assert sorted(event.tokens) == [TOKEN_A, TOKEN_B]


@pytest.mark.db
def test_a_member_with_no_device_still_gets_an_event_with_no_tokens(
    db_client, db_app, admin_headers, member, make_order, tea
):
    order = make_order(member, [(tea, 24)])

    assert set_status(db_client, admin_headers, order, "confirmed").status_code == 200
    assert [e.tokens for e in db_app.state.notifier.status_changes] == [()]


@pytest.mark.db
def test_a_refused_status_move_queues_no_push(
    db_client, db_app, admin_headers, member, make_order, tea
):
    order = make_order(member, [(tea, 24)])

    assert set_status(db_client, admin_headers, order, "delivered").status_code == 409
    assert db_app.state.notifier.status_changes == []


@pytest.mark.db
def test_the_other_members_devices_are_not_in_the_event(
    db_client, db_app, db_session, admin_headers, member, make_member, make_order, tea
):
    other = make_member(username="someoneelse")
    add_token(db_session, other, TOKEN_B)
    add_token(db_session, member, TOKEN_A)
    order = make_order(member, [(tea, 24)])

    set_status(db_client, admin_headers, order, "confirmed")

    assert db_app.state.notifier.status_changes[0].tokens == (TOKEN_A,)


@pytest.mark.db
def test_admin_cancel_pushes_but_a_member_cancel_does_not(
    db_client, db_app, db_session, admin_headers, headers, member, make_order, tea
):
    add_token(db_session, member, TOKEN_A)
    by_admin = make_order(member, [(tea, 12)])
    by_member = make_order(member, [(tea, 12)])

    assert set_status(db_client, admin_headers, by_admin, "cancelled").status_code == 200
    assert [e.status for e in db_app.state.notifier.status_changes] == ["cancelled"]

    cancelled = db_client.post(f"/orders/{by_member.id}/cancel", headers=headers)
    assert cancelled.status_code == 200, cancelled.text
    assert [e.order_no for e in db_app.state.notifier.status_changes] == [by_admin.order_no]


def _expo_service(dead: set[str] | None = None):
    """A fake Expo push service: records every request and answers one ticket per message."""
    requests: list[list[dict]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        messages = json.loads(request.content)
        requests.append(messages)
        tickets = []
        for message in messages:
            if message["to"] in (dead or set()):
                tickets.append(
                    {
                        "status": "error",
                        "message": "gone",
                        "details": {"error": "DeviceNotRegistered"},
                    }
                )
            else:
                tickets.append({"status": "ok", "id": "ticket-id"})
        return httpx.Response(200, json={"data": tickets})

    return requests, httpx.Client(transport=httpx.MockTransport(handler))


def _push_notifier(client, removed):
    return Notifier(NoopEmailSender(), ExpoPushSender(client, PUSH_URL), removed.extend)


def test_the_push_message_has_the_ui_spec_copy_data_and_channel():
    requests, client = _expo_service()
    notifier = _push_notifier(client, [])

    notifier.order_status_changed(
        StatusEvent("order-id-1", "ORD/26-27/00001", "confirmed", (TOKEN_A,))
    )

    assert requests == [
        [
            {
                "to": TOKEN_A,
                "title": "Order update",
                "body": "Order ORD/26-27/00001 is confirmed.",
                "data": {"orderId": "order-id-1", "type": "order_status"},
                "channelId": "orders",
            }
        ]
    ]


def test_every_status_has_its_ui_spec_body():
    assert PUSH_TITLE == "Order update"
    assert PUSH_BODIES == {
        "confirmed": "Order {no} is confirmed.",
        "packed": "Order {no} has been packed.",
        "dispatched": "Order {no} is on its way.",
        "delivered": "Order {no} has been delivered.",
        "cancelled": "Order {no} was cancelled.",
    }


def test_a_status_with_no_copy_sends_nothing():
    requests, client = _expo_service()
    _push_notifier(client, []).order_status_changed(StatusEvent("i", "ORD/1", "placed", (TOKEN_A,)))
    assert requests == []


def test_no_tokens_means_no_request():
    requests, client = _expo_service()
    _push_notifier(client, []).order_status_changed(StatusEvent("i", "ORD/1", "confirmed", ()))
    assert requests == []


def test_150_tokens_go_out_as_two_requests_of_100_and_50():
    requests, client = _expo_service()
    tokens = tuple(f"ExponentPushToken[token{i:06d}]" for i in range(150))

    _push_notifier(client, []).order_status_changed(
        StatusEvent("i", "ORD/1", "packed", tokens)
    )

    assert [len(r) for r in requests] == [100, 50]
    assert [m["to"] for r in requests for m in r] == list(tokens)


def test_a_device_not_registered_ticket_removes_exactly_that_token():
    _, client = _expo_service(dead={TOKEN_B})
    removed: list[str] = []

    _push_notifier(client, removed).order_status_changed(
        StatusEvent("i", "ORD/1", "confirmed", (TOKEN_A, TOKEN_B))
    )

    assert removed == [TOKEN_B]


def test_remove_tokens_runs_on_its_own_short_lived_session(db_engine, make_settings):
    """build_notifier's clean-up deletes the dead rows through ``sessionmaker()``, not a request."""
    conn = db_engine.connect()
    trans = conn.begin()
    try:
        factory = sessionmaker(bind=conn, join_transaction_mode="create_savepoint")
        with Session(bind=conn, join_transaction_mode="create_savepoint") as setup:
            member = Profile(
                id=uuid.uuid4(), username=f"u{uuid.uuid4().hex[:8]}", must_change_password=False
            )
            setup.add(member)
            setup.flush()
            setup.add_all(
                [
                    DeviceToken(member_id=member.id, expo_push_token=TOKEN_A, platform="android"),
                    DeviceToken(member_id=member.id, expo_push_token=TOKEN_B, platform="ios"),
                ]
            )
            setup.commit()

        notifier = build_notifier(make_settings(), factory)
        notifier._remove_tokens([TOKEN_A])

        with factory() as check:
            assert check.scalars(select(DeviceToken.expo_push_token)).all() == [TOKEN_B]
    finally:
        trans.rollback()
        conn.close()


def test_build_notifier_without_a_database_removes_nothing_and_does_not_fail(make_settings):
    build_notifier(make_settings(), None)._remove_tokens([TOKEN_A])


def test_a_failing_push_service_raises_nothing_and_logs_only_the_class(caplog):
    caplog.set_level(logging.DEBUG)

    def boom(request):
        raise httpx.ConnectError("no route to " + str(request.url))

    client = httpx.Client(transport=httpx.MockTransport(boom))
    removed: list[str] = []

    _push_notifier(client, removed).order_status_changed(
        StatusEvent("i", "ORD/26-27/00009", "confirmed", (TOKEN_A,))
    )

    assert removed == []
    assert "ConnectError" in caplog.text
    assert TOKEN_A not in caplog.text and "ORD/26-27/00009" not in caplog.text


def test_a_500_from_the_push_service_raises_nothing(caplog):
    caplog.set_level(logging.DEBUG)
    client = httpx.Client(transport=httpx.MockTransport(lambda r: httpx.Response(500)))

    _push_notifier(client, []).order_status_changed(
        StatusEvent("i", "ORD/1", "confirmed", (TOKEN_A,))
    )

    assert TOKEN_A not in caplog.text


def test_push_logs_never_hold_a_token(caplog):
    caplog.set_level(logging.DEBUG)
    _, client = _expo_service(dead={TOKEN_B})

    _push_notifier(client, []).order_status_changed(
        StatusEvent("i", "ORD/1", "confirmed", (TOKEN_A, TOKEN_B))
    )

    assert TOKEN_A not in caplog.text and TOKEN_B not in caplog.text


# ---- failure isolation, log hygiene, owner script, settings (D-11, D-12) -----------------------


@pytest.mark.db
def test_a_broken_notifier_cannot_fail_or_undo_an_order(
    db_client, db_app, db_session, headers, tea
):
    from app.models import Order

    set_alert_email(db_session, OWNER_EMAIL)
    db_app.state.notifier = RecordingNotifier(fail=True)
    put_cart(db_client, headers, tea, 24)

    response = db_client.post("/orders", json={}, headers=headers)

    assert response.status_code == 201, response.text
    assert db_session.scalar(select(Order.id).where(Order.order_no == response.json()["order_no"]))


@pytest.mark.db
def test_a_broken_notifier_cannot_fail_or_undo_a_status_change(
    db_client, db_app, admin_headers, member, make_order, tea
):
    db_app.state.notifier = RecordingNotifier(fail=True)
    order = make_order(member, [(tea, 24)])

    response = set_status(db_client, admin_headers, order, "confirmed")

    assert response.status_code == 200 and response.json()["status"] == "confirmed"


def test_an_smtp_failure_escapes_nothing_and_logs_only_the_class(
    fake_smtp, smtp_settings, caplog
):
    caplog.set_level(logging.DEBUG)
    fake_smtp.fail_with = smtplib.SMTPAuthenticationError(535, b"bad credentials for owner")

    Notifier(SmtpEmailSender(smtp_settings)).order_placed(EVENT)

    assert "SMTPAuthenticationError" in caplog.text
    for secret in (OWNER_EMAIL, "New order", "Ramesh", "4914", "bad credentials", "mailer-secret"):
        assert secret not in caplog.text
    assert fake_smtp.instances[0].closed


def test_a_smtp_connection_error_escapes_nothing(monkeypatch, smtp_settings, caplog):
    caplog.set_level(logging.DEBUG)

    def refuse(*args, **kwargs):
        raise ConnectionRefusedError("smtp.example.test:587")

    monkeypatch.setattr(smtplib, "SMTP", refuse)

    Notifier(SmtpEmailSender(smtp_settings)).order_placed(EVENT)

    assert "ConnectionRefusedError" in caplog.text
    assert "smtp.example.test" not in caplog.text


def test_a_status_push_survives_every_kind_of_push_failure(caplog):
    caplog.set_level(logging.DEBUG)
    event = StatusEvent("i", "ORD/1", "confirmed", (TOKEN_A,))
    for transport in (
        httpx.MockTransport(lambda r: httpx.Response(500)),
        httpx.MockTransport(lambda r: httpx.Response(200, text="not json")),
        httpx.MockTransport(lambda r: httpx.Response(200, json={"data": "nope"})),
    ):
        _push_notifier(httpx.Client(transport=transport), []).order_status_changed(event)
    assert TOKEN_A not in caplog.text


def test_run_safely_swallows_whatever_a_task_raises(caplog):
    from app.services.notifications import run_safely

    caplog.set_level(logging.DEBUG)

    def boom(value):
        raise KeyError(value)

    run_safely(boom, "secret-looking-value")

    assert "KeyError" in caplog.text and "secret-looking-value" not in caplog.text


def test_the_owner_script_says_so_when_smtp_is_not_set_up(make_settings, capsys):
    code = send_test_email.main(["--to", OWNER_EMAIL], settings=make_settings())

    assert code == 1
    assert capsys.readouterr().out.strip() == (
        "E-mail is not set up (SMTP settings are missing in backend/.env)."
    )


def test_the_owner_script_sends_one_message_and_prints_no_secret(
    fake_smtp, smtp_settings, capsys
):
    code = send_test_email.main(["--to", OWNER_EMAIL], settings=smtp_settings)

    out = capsys.readouterr().out
    assert code == 0 and out.strip() == "Test e-mail sent."
    (connection,) = fake_smtp.instances
    (message,) = connection.messages
    assert message["Subject"] == "Wholesale test e-mail" and message["To"] == OWNER_EMAIL
    for secret in ("mailer-account", "mailer-secret-value", "smtp.example.test", OWNER_EMAIL):
        assert secret not in out


def test_the_owner_script_reports_a_failure_by_class_only(fake_smtp, smtp_settings, capsys):
    fake_smtp.fail_with = smtplib.SMTPAuthenticationError(535, b"bad credentials for owner")

    code = send_test_email.main(["--to", OWNER_EMAIL], settings=smtp_settings)

    out = capsys.readouterr().out
    assert code == 1 and out.strip() == "Sending failed (SMTPAuthenticationError)."
    assert "bad credentials" not in out


def test_the_owner_script_needs_an_address(smtp_settings):
    with pytest.raises(SystemExit):
        send_test_email.main([], settings=smtp_settings)


@pytest.mark.parametrize(
    "overrides",
    [
        {"SMTP_PORT": 0},
        {"SMTP_PORT": 70000},
        {"SMTP_SECURITY": "plain"},
        {"EXPO_PUSH_URL": "http://exp.host/--/api/v2/push/send"},
        {"SMTP_FROM": "not-an-email"},
    ],
)
def test_bad_notification_settings_are_refused(make_settings, overrides):
    with pytest.raises(ValidationError):
        make_settings(**overrides)


@pytest.mark.parametrize("value", ["not-an-email", "a@b", "two words@example.com"])
def test_a_bad_from_address_is_refused_and_never_echoed(make_settings, value):
    with pytest.raises(ValidationError) as caught:
        make_settings(SMTP_FROM=value)
    assert value not in str(caught.value)


def test_the_smtp_password_is_a_secret_in_the_settings_repr(smtp_settings):
    assert "mailer-secret-value" not in repr(smtp_settings)
    assert smtp_settings.smtp_configured is True


def test_order_invoiced_sends_html_text_reply_to_and_pdf_attachment(fake_smtp, smtp_settings):
    from app.services.notifications import InvoiceEmailLine, OrderInvoiceEvent

    event = OrderInvoiceEvent(
        to_email="buyer@example.test",
        customer_name="<b>Ramesh</b>\nStore",
        order_no="ORD/26-27/00010",
        invoice_no="INV/26-27/0005",
        issued_date="20 Dec 2026",
        payment_label="Paid online (Razorpay)",
        tax_type="cgst_sgst",
        lines=(
            InvoiceEmailLine(
                description="Masala Tea 1kg",
                quantity=2,
                rate="500.00",
                gst_rate="5",
                amount="1050.00",
            ),
        ),
        taxable_total="1000.00",
        cgst_total="25.00",
        sgst_total="25.00",
        igst_total="0.00",
        grand_total="1050.00",
        delivery_address="12 Main Road, Chennai 600001",
        shop_name="Sri Traders",
        shop_gstin="33ABCDE1234F1Z5",
        shop_address="45 Market Street, Chennai",
        shop_email="shop@example.test",
        pdf_bytes=b"%PDF-1.4 fake-pdf-bytes",
        pdf_filename="INV/26-27/0005.pdf",
    )

    Notifier(SmtpEmailSender(smtp_settings)).order_invoiced(event)

    (connection,) = fake_smtp.instances
    (message,) = connection.messages
    assert message["To"] == "buyer@example.test"
    assert message["Reply-To"] == "shop@example.test"
    assert message["Subject"] == "Thank you for your order ORD/26-27/00010 - Invoice INV/26-27/0005"

    plain_part = message.get_body(preferencelist=("plain",))
    html_part = message.get_body(preferencelist=("html",))
    assert plain_part is not None and html_part is not None
    plain_text = plain_part.get_content()
    html_text = html_part.get_content()
    assert "Thank you for ordering from Sri Traders!" in plain_text
    assert "Masala Tea 1kg x 2" in plain_text
    assert "CGST: ₹25.00" in plain_text and "SGST: ₹25.00" in plain_text
    assert "Grand total: ₹1050.00" in plain_text
    assert "12 Main Road, Chennai 600001" in plain_text
    assert "<b>Ramesh</b>" not in html_text
    assert "&lt;b&gt;Ramesh&lt;/b&gt;" in html_text
    assert "Sri Traders" in html_text
    assert "INV-26-27-0005.pdf" in html_text

    attachments = list(message.iter_attachments())
    assert len(attachments) == 1
    assert attachments[0].get_filename() == "INV-26-27-0005.pdf"
    assert attachments[0].get_content_type() == "application/pdf"
    assert attachments[0].get_payload(decode=True) == b"%PDF-1.4 fake-pdf-bytes"


def test_order_invoiced_without_pdf_still_sends_thank_you(fake_smtp, smtp_settings):
    from app.services.notifications import InvoiceEmailLine, OrderInvoiceEvent

    event = OrderInvoiceEvent(
        to_email="buyer@example.test",
        customer_name="Ramesh Store",
        order_no="ORD/26-27/00011",
        invoice_no="INV/26-27/0006",
        issued_date="20 Dec 2026",
        payment_label="On credit, to be settled with the shop",
        tax_type="igst",
        lines=(
            InvoiceEmailLine(
                description="Sugar 5kg",
                quantity=1,
                rate="200.00",
                gst_rate="5",
                amount="210.00",
            ),
        ),
        taxable_total="200.00",
        cgst_total="0.00",
        sgst_total="0.00",
        igst_total="10.00",
        grand_total="210.00",
        delivery_address=None,
        shop_name="Sri Traders",
        shop_gstin=None,
        shop_address=None,
        shop_email=None,
        pdf_bytes=None,
        pdf_filename=None,
    )

    Notifier(SmtpEmailSender(smtp_settings)).order_invoiced(event)

    (connection,) = fake_smtp.instances
    (message,) = connection.messages
    assert message["Reply-To"] is None
    assert list(message.iter_attachments()) == []
    plain_text = message.get_body(preferencelist=("plain",)).get_content()
    assert "IGST: ₹10.00" in plain_text
    assert "once our business details are completed" in plain_text
