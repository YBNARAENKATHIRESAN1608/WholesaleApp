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

import html
import logging
import re
import smtplib
import ssl
from collections.abc import Callable, Sequence
from dataclasses import dataclass
from datetime import datetime
from decimal import Decimal, InvalidOperation
from email.message import EmailMessage
from typing import Any, Protocol
from zoneinfo import ZoneInfo

import httpx
from sqlalchemy import delete, select
from sqlalchemy.orm import Session, sessionmaker

from app.core.config import Settings
from app.models.engagement import DeviceToken

logger = logging.getLogger(__name__)

IST = ZoneInfo("Asia/Kolkata")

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


@dataclass(frozen=True)
class EmailAttachment:
    filename: str
    content: bytes
    maintype: str = "application"
    subtype: str = "pdf"


@dataclass(frozen=True)
class InvoiceEmailLine:
    description: str
    quantity: int
    rate: str
    gst_rate: str
    amount: str


@dataclass(frozen=True)
class OrderInvoiceEvent:
    to_email: str
    customer_name: str
    order_no: str
    invoice_no: str
    issued_date: str
    payment_label: str
    tax_type: str
    lines: tuple[InvoiceEmailLine, ...]
    taxable_total: str
    cgst_total: str
    sgst_total: str
    igst_total: str
    grand_total: str
    delivery_address: str | None
    shop_name: str
    shop_gstin: str | None
    shop_address: str | None
    shop_email: str | None
    pdf_bytes: bytes | None = None
    pdf_filename: str | None = None


# ---- e-mail ------------------------------------------------------------------------------------


class EmailSender(Protocol):
    def send(self, to: str, subject: str, body: str) -> None: ...


def clean_subject(subject: str) -> str:
    """One line, no control characters, at most ``MAX_SUBJECT_CHARS`` characters (T-03-20)."""
    return _CONTROL_CHARS.sub(" ", subject).strip()[:MAX_SUBJECT_CHARS].strip()


def clean_filename(filename: str) -> str:
    """Safe single attachment filename without path separators or control characters."""
    cleaned = _CONTROL_CHARS.sub("", filename).replace("/", "-").replace("\\", "-").strip()
    return cleaned or "invoice.pdf"


def one_line(value: object) -> str:
    """A user-supplied value made safe to put in an e-mail line (IN-04).

    CR, LF, the Unicode line and paragraph separators and every other control character become
    one space, so a business name such as "ABC\\nTotal: 10" cannot forge an extra line in a body.
    """
    return _CONTROL_CHARS.sub(" ", str(value)).strip()


class NoopEmailSender:
    """Used when no SMTP account is set up. Logs one fixed line and nothing else (D-11)."""

    def send(
        self,
        to: str,
        subject: str,
        body: str,
        *,
        html_body: str | None = None,
        attachments: Sequence[EmailAttachment] = (),
        reply_to: str | None = None,
    ) -> None:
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

    def send(
        self,
        to: str,
        subject: str,
        body: str,
        *,
        html_body: str | None = None,
        attachments: Sequence[EmailAttachment] = (),
        reply_to: str | None = None,
    ) -> None:
        message = EmailMessage()  # raises on a line break in a header value
        message["From"] = self._from
        message["To"] = to
        message["Subject"] = clean_subject(subject)
        if reply_to:
            cleaned_reply = one_line(reply_to)
            if cleaned_reply:
                message["Reply-To"] = cleaned_reply
        message.set_content(body)
        if html_body:
            message.add_alternative(html_body, subtype="html")
        for attachment in attachments:
            message.add_attachment(
                attachment.content,
                maintype=attachment.maintype,
                subtype=attachment.subtype,
                filename=clean_filename(attachment.filename),
            )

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

    def order_invoiced(self, event: OrderInvoiceEvent) -> None:
        try:
            if not event.to_email:
                logger.info("no customer e-mail set")
                return
            order_no = one_line(event.order_no)
            invoice_no = one_line(event.invoice_no)
            subject = clean_subject(f"Thank you for your order {order_no} - Invoice {invoice_no}")
            text_body = _render_order_invoice_text(event)
            html_body = _render_order_invoice_html(event)
            attachments: tuple[EmailAttachment, ...] = ()
            if event.pdf_bytes and event.pdf_filename:
                attachments = (
                    EmailAttachment(
                        filename=clean_filename(event.pdf_filename),
                        content=event.pdf_bytes,
                        maintype="application",
                        subtype="pdf",
                    ),
                )
            self._email.send(
                event.to_email,
                subject,
                text_body,
                html_body=html_body,
                attachments=attachments,
                reply_to=event.shop_email,
            )
        except Exception as exc:  # noqa: BLE001 - a notification must never break an order
            logger.warning("invoice e-mail failed: %s", type(exc).__name__)


def _format_ist_date(iso_value: str | None) -> str:
    if not iso_value:
        return ""
    try:
        dt = datetime.fromisoformat(iso_value)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=ZoneInfo("UTC"))
        return dt.astimezone(IST).strftime("%d %b %Y")
    except ValueError:
        return one_line(iso_value)


def _render_order_invoice_text(event: OrderInvoiceEvent) -> str:
    shop_name = one_line(event.shop_name)
    customer = one_line(event.customer_name)
    order_no = one_line(event.order_no)
    invoice_no = one_line(event.invoice_no)
    issued_date = one_line(event.issued_date)
    payment_label = one_line(event.payment_label)

    parts = [
        f"Hello {customer},",
        "",
        f"Thank you for ordering from {shop_name}!",
        "",
        f"Order number: {order_no}",
        f"Invoice number: {invoice_no}",
    ]
    if issued_date:
        parts.append(f"Date: {issued_date}")
    parts.append(f"Payment: {payment_label}")
    parts.append("")
    parts.append("Order summary:")
    for line in event.lines:
        parts.append(
            f"- {one_line(line.description)} x {line.quantity} "
            f"@ ₹{_money(line.rate)} (GST {one_line(line.gst_rate)}%) = ₹{_money(line.amount)}"
        )
    parts.append("")
    parts.append(f"Subtotal (before GST): ₹{_money(event.taxable_total)}")
    if event.tax_type == "cgst_sgst":
        parts.append(f"CGST: ₹{_money(event.cgst_total)}")
        parts.append(f"SGST: ₹{_money(event.sgst_total)}")
    else:
        parts.append(f"IGST: ₹{_money(event.igst_total)}")
    parts.append(f"Grand total: ₹{_money(event.grand_total)}")
    if event.delivery_address:
        parts.extend(["", f"Delivery address: {one_line(event.delivery_address)}"])
    parts.append("")
    if event.pdf_bytes and event.pdf_filename:
        parts.append(
            f"Your GST tax invoice ({clean_filename(event.pdf_filename)}) "
            "is attached to this e-mail."
        )
    else:
        parts.append(
            "You can download your GST tax invoice from the app once our business details "
            "are completed."
        )
    parts.extend(
        [
            "",
            "We are preparing your order. You can track its status anytime inside the app.",
        ]
    )
    footer_lines = [shop_name]
    if event.shop_gstin:
        footer_lines.append(f"GSTIN: {one_line(event.shop_gstin)}")
    if event.shop_address:
        footer_lines.append(one_line(event.shop_address))
    if event.shop_email:
        footer_lines.append(f"Reply to: {one_line(event.shop_email)}")
    parts.extend(["", "---", *footer_lines])
    return "\n".join(parts) + "\n"


def _render_order_invoice_html(event: OrderInvoiceEvent) -> str:
    esc = html.escape
    shop_name = esc(one_line(event.shop_name))
    customer = esc(one_line(event.customer_name))
    order_no = esc(one_line(event.order_no))
    invoice_no = esc(one_line(event.invoice_no))
    issued_date = esc(one_line(event.issued_date))
    payment_label = esc(one_line(event.payment_label))

    rows_html = []
    for line in event.lines:
        rows_html.append(
            "<tr>"
            f'<td style="padding:8px 6px;border-bottom:1px solid #eee;">'
            f"{esc(one_line(line.description))}</td>"
            f'<td style="padding:8px 6px;border-bottom:1px solid #eee;text-align:center;">'
            f"{line.quantity}</td>"
            f'<td style="padding:8px 6px;border-bottom:1px solid #eee;text-align:right;">'
            f"&#8377;{_money(line.rate)}</td>"
            f'<td style="padding:8px 6px;border-bottom:1px solid #eee;text-align:right;">'
            f"{esc(one_line(line.gst_rate))}%</td>"
            f'<td style="padding:8px 6px;border-bottom:1px solid #eee;text-align:right;">'
            f"&#8377;{_money(line.amount)}</td>"
            "</tr>"
        )

    if event.tax_type == "cgst_sgst":
        tax_rows = (
            '<tr><td colspan="4" style="padding:4px 6px;text-align:right;color:#555;">CGST</td>'
            '<td style="padding:4px 6px;text-align:right;">'
            f"&#8377;{_money(event.cgst_total)}</td></tr>"
            '<tr><td colspan="4" style="padding:4px 6px;text-align:right;color:#555;">SGST</td>'
            '<td style="padding:4px 6px;text-align:right;">'
            f"&#8377;{_money(event.sgst_total)}</td></tr>"
        )
    else:
        tax_rows = (
            '<tr><td colspan="4" style="padding:4px 6px;text-align:right;color:#555;">IGST</td>'
            '<td style="padding:4px 6px;text-align:right;">'
            f"&#8377;{_money(event.igst_total)}</td></tr>"
        )

    date_html = f"<strong>Date:</strong> {issued_date}<br>" if issued_date else ""
    address_html = (
        f'<div style="margin-top:16px;padding:12px;background:#f9f9f9;border-radius:6px;">'
        f"<strong>Delivery address</strong><br>"
        f"{esc(one_line(event.delivery_address))}</div>"
        if event.delivery_address
        else ""
    )
    if event.pdf_bytes and event.pdf_filename:
        pdf_note = (
            f"Your GST tax invoice (<strong>{esc(clean_filename(event.pdf_filename))}</strong>) "
            "is attached to this e-mail."
        )
    else:
        pdf_note = (
            "You can download your GST tax invoice from the app once our business details "
            "are completed."
        )

    footer_parts = [f"<strong>{shop_name}</strong>"]
    if event.shop_gstin:
        footer_parts.append(f"GSTIN: {esc(one_line(event.shop_gstin))}")
    if event.shop_address:
        footer_parts.append(esc(one_line(event.shop_address)))
    if event.shop_email:
        footer_parts.append(f"Questions? Reply to {esc(one_line(event.shop_email))}")

    return (
        '<!doctype html><html><body style="margin:0;padding:16px;background:#f4f4f4;'
        'font-family:Arial,Helvetica,sans-serif;color:#222;line-height:1.5;">'
        '<div style="max-width:600px;margin:0 auto;background:#fff;border-radius:8px;'
        'overflow:hidden;border:1px solid #e5e5e5;">'
        '<div style="background:#d9480f;color:#fff;padding:20px 24px;">'
        f'<h1 style="margin:0;font-size:20px;">Thank you for your order!</h1>'
        f'<p style="margin:4px 0 0;font-size:14px;opacity:0.95;">{shop_name}</p>'
        "</div>"
        '<div style="padding:20px 24px;">'
        f"<p>Hello <strong>{customer}</strong>,</p>"
        f"<p>Thank you for ordering from <strong>{shop_name}</strong>. "
        "We have received your order and are getting it ready.</p>"
        '<div style="padding:12px;background:#fff4e6;border-left:4px solid #d9480f;'
        'border-radius:4px;margin:16px 0;font-size:14px;">'
        f"<strong>Order number:</strong> {order_no}<br>"
        f"<strong>Invoice number:</strong> {invoice_no}<br>"
        f"{date_html}"
        f"<strong>Payment:</strong> {payment_label}"
        "</div>"
        '<table style="width:100%;border-collapse:collapse;font-size:13px;margin-top:12px;">'
        "<thead>"
        '<tr style="background:#fafafa;">'
        '<th style="padding:8px 6px;border-bottom:2px solid #ddd;text-align:left;">Item</th>'
        '<th style="padding:8px 6px;border-bottom:2px solid #ddd;text-align:center;">Qty</th>'
        '<th style="padding:8px 6px;border-bottom:2px solid #ddd;text-align:right;">Rate</th>'
        '<th style="padding:8px 6px;border-bottom:2px solid #ddd;text-align:right;">GST</th>'
        '<th style="padding:8px 6px;border-bottom:2px solid #ddd;text-align:right;">Amount</th>'
        "</tr>"
        "</thead>"
        f"<tbody>{''.join(rows_html)}</tbody>"
        "<tfoot>"
        f'<tr><td colspan="4" style="padding:8px 6px 4px;text-align:right;color:#555;">'
        "Subtotal (before GST)</td>"
        f'<td style="padding:8px 6px 4px;text-align:right;">'
        f"&#8377;{_money(event.taxable_total)}</td></tr>"
        f"{tax_rows}"
        f'<tr><td colspan="4" style="padding:8px 6px;text-align:right;'
        'font-weight:bold;font-size:15px;border-top:2px solid #222;">Grand total</td>'
        f'<td style="padding:8px 6px;text-align:right;'
        'font-weight:bold;font-size:15px;border-top:2px solid #222;">'
        f"&#8377;{_money(event.grand_total)}</td></tr>"
        "</tfoot>"
        "</table>"
        f"{address_html}"
        f'<p style="margin-top:16px;font-size:14px;">{pdf_note}</p>'
        '<p style="font-size:14px;color:#555;">You can track your order status anytime '
        "inside the app.</p>"
        '<hr style="border:none;border-top:1px solid #eee;margin:20px 0;">'
        f'<div style="font-size:12px;color:#666;">{"<br>".join(footer_parts)}</div>'
        "</div></div></body></html>"
    )


def build_order_invoice_event(
    db: Session,
    settings: Settings,
    order_id: Any,
    *,
    actor_id: Any | None = None,
    notifier: Notifier | None = None,
) -> OrderInvoiceEvent | None:
    """Build a plain-value ``OrderInvoiceEvent`` (with PDF bytes if printable).

    Returns ``None`` when SMTP is not configured, no invoice exists, or the customer has no e-mail.
    Never raises: a mail or PDF problem must never break a payment or order status change.
    """
    if notifier is not None and not notifier.email_configured:
        return None
    try:
        from app.models.commerce import Order
        from app.models.engagement import BusinessSettings
        from app.models.profile import Profile
        from app.services import invoices

        order = db.get(Order, order_id)
        if order is None:
            return None
        invoice = invoices.invoice_for_order(db, order.id)
        if invoice is None:
            return None
        profile = db.get(Profile, order.member_id)
        to_email = (profile.email if profile else None) or ""
        to_email = to_email.strip()
        if not to_email:
            logger.info("no customer e-mail set")
            return None

        business = db.scalars(select(BusinessSettings).limit(1)).first()
        snapshot = invoice.snapshot or {}
        seller = snapshot.get("seller") or {}
        buyer = snapshot.get("buyer") or {}
        totals = snapshot.get("totals") or {}
        payment = snapshot.get("payment") or {}

        pdf_bytes: bytes | None = None
        pdf_filename: str | None = None
        try:
            pdf_bytes = invoices.invoice_pdf_bytes(db, settings, invoice, actor_id)
            pdf_filename = clean_filename(f"{invoice.invoice_no}.pdf")
        except Exception as exc:  # noqa: BLE001 - still send the thank-you summary without the PDF
            logger.info("invoice PDF not attached: %s", type(exc).__name__)

        lines = tuple(
            InvoiceEmailLine(
                description=str(item.get("description") or ""),
                quantity=int(item.get("quantity") or 0),
                rate=str(item.get("rate") or "0.00"),
                gst_rate=str(item.get("gst_rate") or "0"),
                amount=str(item.get("amount") or "0.00"),
            )
            for item in (snapshot.get("lines") or [])
        )
        shop_name = (
            seller.get("legal_name")
            or (business.legal_name if business else None)
            or "Wholesale Shop"
        )
        customer_name = (
            buyer.get("business_name")
            or (profile.contact_name if profile else None)
            or (profile.username if profile else None)
            or "Customer"
        )
        return OrderInvoiceEvent(
            to_email=to_email,
            customer_name=str(customer_name),
            order_no=order.order_no,
            invoice_no=invoice.invoice_no,
            issued_date=_format_ist_date(snapshot.get("issued_at")),
            payment_label=str(payment.get("label") or "Paid"),
            tax_type=str(snapshot.get("tax_type") or invoice.tax_type or "cgst_sgst"),
            lines=lines,
            taxable_total=str(totals.get("taxable") or invoice.taxable_value),
            cgst_total=str(totals.get("cgst") or invoice.cgst),
            sgst_total=str(totals.get("sgst") or invoice.sgst),
            igst_total=str(totals.get("igst") or invoice.igst),
            grand_total=str(totals.get("total") or invoice.total),
            delivery_address=buyer.get("address") or order.delivery_address,
            shop_name=str(shop_name),
            shop_gstin=seller.get("gstin") or (business.gstin if business else None),
            shop_address=seller.get("address") or (business.address if business else None),
            shop_email=(business.alert_email if business else None) or None,
            pdf_bytes=pdf_bytes,
            pdf_filename=pdf_filename,
        )
    except Exception as exc:  # noqa: BLE001
        logger.warning("invoice e-mail event failed: %s", type(exc).__name__)
        return None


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
    "EmailAttachment",
    "EmailSender",
    "ExpoPushSender",
    "InvoiceEmailLine",
    "NewOrderEvent",
    "NoopEmailSender",
    "Notifier",
    "OrderInvoiceEvent",
    "PushSender",
    "run_safely",
    "SmtpEmailSender",
    "StatusEvent",
    "build_email_sender",
    "build_notifier",
    "build_order_invoice_event",
    "clean_filename",
    "clean_subject",
    "one_line",
]
