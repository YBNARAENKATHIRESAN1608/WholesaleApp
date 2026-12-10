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

import httpx
from sqlalchemy import delete
from sqlalchemy.orm import sessionmaker

from app.core.config import Settings
from app.models.engagement import DeviceToken

logger = logging.getLogger(__name__)

SMTP_TIMEOUT_SECONDS = 10
PUSH_TIMEOUT_SECONDS = 10
MAX_SUBJECT_CHARS = 150
PUSH_BATCH_SIZE = 100  # the Expo push service accepts at most 100 messages per request

PUSH_TITLE = "Order update"
PUSH_BODIES = {
    "confirmed": "Order {no} is confirmed.",
    "packed": "Order {no} has been packed.",
    "dispatched": "Order {no} is on its way.",
    "delivered": "Order {no} has been delivered.",
    "cancelled": "Order {no} was cancelled.",
}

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


def one_line(value: object) -> str:
    """A user-supplied value made safe to put in an e-mail line (IN-04).

    CR, LF, the Unicode line and paragraph separators and every other control character become
    one space, so a business name such as "ABC\\nTotal: 10" cannot forge an extra line in a body.
    """
    return _CONTROL_CHARS.sub(" ", str(value)).strip()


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


# ---- push --------------------------------------------------------------------------------------


class PushSender(Protocol):
    def send(self, messages: list[dict[str, Any]]) -> list[str]:
        """Send the messages. Returns the tokens the push service says no longer exist."""
        ...


class ExpoPushSender:
    """Posts messages to the Expo push service in batches of at most 100 (best effort, D-12).

    Reads the ticket of each message; a ``DeviceNotRegistered`` ticket marks that token dead. A
    failed batch is logged by exception class only and the remaining batches are still sent.
    Receipts are not polled in this phase.
    """

    def __init__(self, client: httpx.Client, url: str) -> None:
        self._client = client
        self._url = url

    def send(self, messages: list[dict[str, Any]]) -> list[str]:
        dead: list[str] = []
        for start in range(0, len(messages), PUSH_BATCH_SIZE):
            batch = messages[start : start + PUSH_BATCH_SIZE]
            try:
                response = self._client.post(
                    self._url,
                    json=batch,
                    headers={"Accept": "application/json", "Content-Type": "application/json"},
                )
                response.raise_for_status()
                tickets = response.json().get("data", [])
                for message, ticket in zip(batch, tickets, strict=False):
                    details = ticket.get("details") or {}
                    if ticket.get("status") == "error" and (
                        details.get("error") == "DeviceNotRegistered"
                    ):
                        dead.append(message["to"])
            except Exception as exc:  # noqa: BLE001 - best effort; never log the batch
                logger.warning("push batch failed: %s", type(exc).__name__)
        return dead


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
            order_no = one_line(event.order_no)
            business = one_line(event.business_name)
            subject = f"New order {order_no} from {business}"
            body = (
                f"Order number: {order_no}\n"
                f"Business: {business}\n"
                f"Items: {event.item_count}\n"
                f"Total: ₹{_money(event.total)}\n"
                "\n"
                "Open the admin panel to see the order.\n"
            )
            self._email.send(event.alert_email, subject, body)
        except Exception as exc:  # noqa: BLE001 - a notification must never break an order
            logger.warning("order e-mail failed: %s", type(exc).__name__)

    def order_status_changed(self, event: StatusEvent) -> None:
        try:
            template = PUSH_BODIES.get(event.status)
            if template is None or not event.tokens or self._push is None:
                return
            body = template.format(no=event.order_no)
            messages = [
                {
                    "to": token,
                    "title": PUSH_TITLE,
                    "body": body,
                    "data": {"orderId": event.order_id, "type": "order_status"},
                    "channelId": "orders",
                }
                for token in event.tokens
            ]
            dead = self._push.send(messages)
            if dead and self._remove_tokens is not None:
                self._remove_tokens(dead)
        except Exception as exc:  # noqa: BLE001 - a notification must never break a status change
            logger.warning("order push failed: %s", type(exc).__name__)

    def account_approved(self, event: AccountApprovedEvent) -> None:
        try:
            subject = "Your wholesale account is approved"
            body = (
                f"Hello {one_line(event.business_name)},\n"
                "\n"
                f"Your account has been approved. Your username is {one_line(event.username)}.\n"
                "Open the app and sign in with the password you chose when you applied.\n"
            )
            self._email.send(event.email, subject, body)
        except Exception as exc:  # noqa: BLE001
            logger.warning("approval e-mail failed: %s", type(exc).__name__)


def run_safely(task: Callable[..., None], *args: Any) -> None:
    """Run a notification task and swallow anything it raises (logs the class name only).

    The real ``Notifier`` already never raises; this is the second line of defence so that any
    other notifier, or a future bug, still cannot turn a finished order into an error.
    """
    try:
        task(*args)
    except Exception as exc:  # noqa: BLE001
        logger.warning("notification task failed: %s", type(exc).__name__)


def build_email_sender(settings: Settings) -> EmailSender:
    """SMTP when all four SMTP settings are present, otherwise the content-free no-op."""
    return SmtpEmailSender(settings) if settings.smtp_configured else NoopEmailSender()


def build_notifier(settings: Settings, sessionmaker_: sessionmaker | None) -> Notifier:
    """The real notifier: SMTP when it is configured, otherwise the content-free no-op."""
    email = build_email_sender(settings)
    push = ExpoPushSender(httpx.Client(timeout=PUSH_TIMEOUT_SECONDS), settings.EXPO_PUSH_URL)

    def remove_tokens(tokens: Sequence[str]) -> None:
        """Delete dead tokens on a short-lived session of its own, never the request's."""
        if sessionmaker_ is None or not tokens:
            return
        with sessionmaker_() as session:
            session.execute(delete(DeviceToken).where(DeviceToken.expo_push_token.in_(tokens)))
            session.commit()

    return Notifier(email, push, remove_tokens)


__all__ = [
    "PUSH_BODIES",
    "PUSH_TITLE",
    "AccountApprovedEvent",
    "EmailSender",
    "ExpoPushSender",
    "NewOrderEvent",
    "NoopEmailSender",
    "Notifier",
    "PushSender",
    "run_safely",
    "SmtpEmailSender",
    "StatusEvent",
    "build_email_sender",
    "build_notifier",
    "clean_subject",
    "one_line",
]
