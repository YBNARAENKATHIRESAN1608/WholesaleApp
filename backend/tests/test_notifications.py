"""Notifications (NTF-01, NTF-02): the owner's new-order e-mail and the retailer's status push.

No test here opens a real SMTP or HTTP connection: the app is built with a recording notifier,
the SMTP class is replaced by a fake and the Expo service by ``httpx.MockTransport``.
"""

from __future__ import annotations

import logging
import smtplib
from decimal import Decimal

import pytest

from app.models import BusinessSettings
from app.services import orders
from app.services.notifications import (
    NewOrderEvent,
    NoopEmailSender,
    Notifier,
    SmtpEmailSender,
    build_notifier,
    clean_subject,
)
from tests.fakes import RecordingNotifier

OWNER_EMAIL = "owner@example.com"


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
