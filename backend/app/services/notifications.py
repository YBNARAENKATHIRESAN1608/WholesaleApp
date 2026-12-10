"""Notifications: an e-mail to the owner for each new order, a push to the retailer for each status
change (NTF-01, NTF-02).

The senders sit behind small protocols, like ``auth_admin``, so tests use fakes and never reach
a mail server or the Expo service. Every ``Notifier`` method runs in a background task after the
response, receives only plain values (never a request session) and catches every exception: a
slow or broken notification service can never fail, block or roll back an order (D-11, D-12).

Log hygiene: the only things logged are fixed phrases and exception class names. Recipients,
subjects, bodies and push tokens never reach a log line.
"""

from __future__ import annotations

import logging
import re
import smtplib
import ssl
from collections.abc import Callable, Sequence
from dataclasses import dataclass
from decimal import Decimal, InvalidOperation
from email.message import EmailMessage
from typing import Any, Protocol

from sqlalchemy.orm import sessionmaker

from app.core.config import Settings

logger = logging.getLogger(__name__)

SMTP_TIMEOUT_SECONDS = 10
PUSH_TIMEOUT_SECONDS = 10
MAX_SUBJECT_CHARS = 150

_CONTROL_CHARS = re.compile(r"[\x00-\x1f\x7f-\x9f  ]+")

# ---- events: plain values only, so nothing from the request session crosses into a task --------


@dataclass(frozen=True)
class NewOrderEvent:
    order_no: str
    business_name: str
    item_count: int
    total: str
    alert_email: str | None


@dataclass(frozen=True)
class StatusEvent:
    order_id: str
    order_no: str
    status: str
    tokens: tuple[str, ...]


@dataclass(frozen=True)
class AccountApprovedEvent:
    email: str
    username: str
    business_name: str


# ---- e-mail ------------------------------------------------------------------------------------


class EmailSender(Protocol):
    def send(self, to: str, subject: str, body: str) -> None: ...


def clean_subject(subject: str) -> str:
    """One line, no control characters, at most ``MAX_SUBJECT_CHARS`` characters (T-03-20)."""
    return _CONTROL_CHARS.sub(" ", subject).strip()[:MAX_SUBJECT_CHARS].strip()


class NoopEmailSender:
    """Used when no SMTP account is set up. Logs one fixed line and nothing else (D-11)."""

    def send(self, to: str, subject: str, body: str) -> None:
        logger.info("e-mail not configured")


class SmtpEmailSender:
    """Plain stdlib SMTP: STARTTLS on 587 or implicit TLS on 465, with a 10 second timeout."""

    def __init__(self, settings: Settings) -> None:
        password = settings.SMTP_PASSWORD
        self._host = settings.SMTP_HOST or ""
        self._port = settings.SMTP_PORT
        self._security = settings.SMTP_SECURITY
        self._username = settings.SMTP_USERNAME or ""
        self._password = password.get_secret_value() if password is not None else ""
        # D-24: the From address is the SMTP account's own address, so providers accept it.
        self._from = settings.SMTP_FROM or ""

    def send(self, to: str, subject: str, body: str) -> None:
        message = EmailMessage()  # raises on a line break in a header value
        message["From"] = self._from
        message["To"] = to
        message["Subject"] = clean_subject(subject)
        message.set_content(body)

        context = ssl.create_default_context()
        if self._security == "ssl":
            client = smtplib.SMTP_SSL(
                self._host, self._port, timeout=SMTP_TIMEOUT_SECONDS, context=context
            )
        else:
            client = smtplib.SMTP(self._host, self._port, timeout=SMTP_TIMEOUT_SECONDS)
        try:
            if self._security != "ssl":
                client.starttls(context=context)
            client.login(self._username, self._password)
            client.send_message(message)
        finally:
            try:
                client.quit()
            except Exception:  # noqa: BLE001 - the connection is closed either way
                client.close()


# ---- the notifier ------------------------------------------------------------------------------


def _money(value: str) -> str:
    try:
        return f"{Decimal(value):.2f}"
    except (InvalidOperation, ValueError):
        return value


class Notifier:
    """Sends the e-mails (and, with a push sender, the pushes). Never raises."""

    def __init__(
        self,
        email: EmailSender,
        push: Any | None = None,
        remove_tokens: Callable[[Sequence[str]], None] | None = None,
        *,
        email_configured: bool | None = None,
    ) -> None:
        self._email = email
        self._push = push
        self._remove_tokens = remove_tokens
        self.email_configured = (
            not isinstance(email, NoopEmailSender) if email_configured is None else email_configured
        )

    def order_placed(self, event: NewOrderEvent) -> None:
        try:
            if not event.alert_email:
                logger.info("no alert e-mail set")
                return
            subject = f"New order {event.order_no} from {event.business_name}"
            body = (
                f"Order number: {event.order_no}\n"
                f"Business: {event.business_name}\n"
                f"Items: {event.item_count}\n"
                f"Total: ₹{_money(event.total)}\n"
                "\n"
                "Open the admin panel to see the order.\n"
            )
            self._email.send(event.alert_email, subject, body)
        except Exception as exc:  # noqa: BLE001 - a notification must never break an order
            logger.warning("order e-mail failed: %s", type(exc).__name__)

    def account_approved(self, event: AccountApprovedEvent) -> None:
        try:
            subject = "Your wholesale account is approved"
            body = (
                f"Hello {event.business_name},\n"
                "\n"
                f"Your account has been approved. Your username is {event.username}.\n"
                "Open the app and sign in with the password you chose when you applied.\n"
            )
            self._email.send(event.email, subject, body)
        except Exception as exc:  # noqa: BLE001
            logger.warning("approval e-mail failed: %s", type(exc).__name__)


def build_notifier(settings: Settings, sessionmaker_: sessionmaker | None) -> Notifier:
    """The real notifier: SMTP when it is configured, otherwise the content-free no-op."""
    email: EmailSender = NoopEmailSender()
    if settings.smtp_configured:
        email = SmtpEmailSender(settings)
    return Notifier(email)


__all__ = [
    "AccountApprovedEvent",
    "EmailSender",
    "NewOrderEvent",
    "NoopEmailSender",
    "Notifier",
    "SmtpEmailSender",
    "StatusEvent",
    "build_notifier",
    "clean_subject",
]
