"""Online payments: the payment session, and the one function that decides an order is paid.

Prices, totals and payment status are decided only by the server (SEC-04, D-03). An order becomes
``paid`` only through ``mark_paid``, which every proof path calls (the signed webhook today, the
checkout-page confirmation in a later plan). It is idempotent, compares the amount and currency with
the order's own total, and takes locks in one fixed order: the payment row, then the order row,
then (inside ``invoices.issue_for_order``) the invoice counter row. One commit per call makes the
payment, the order, the invoice number and the audit rows atomic.
"""

from __future__ import annotations

import hashlib
import logging
import re
import secrets
from dataclasses import dataclass
from datetime import datetime, timedelta
from decimal import Decimal
from typing import Any, Literal
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.exc import OperationalError
from sqlalchemy.orm import Session

from app.core.config import Settings
from app.core.errors import ApiError
from app.models import BusinessSettings, Order, Payment, PaymentSession
from app.services import audit, invoices
from app.services.catalogue import now_utc
from app.services.orders import _busy, _is_lock_timeout, _set_lock_timeout
from app.services.razorpay import (
    RazorpayError,
    RazorpayGateway,
    checkout_signature_ok,
    to_paise,
)

logger = logging.getLogger(__name__)

DEFAULT_TIMEOUT_MINUTES = 10
# A confirm may arrive this long after the page link expired: the signature, not the token, is
# the proof of payment, and a member can finish a slow bank step after the link ran out.
CONFIRM_GRACE = timedelta(minutes=30)
DEFAULT_BUSINESS_NAME = "Wholesale"
MIN_CHECKOUT_TIMEOUT_SECONDS = 60
MAX_RETURN_URL = 300
CURRENCY = "INR"

# The app's own deep link always; Expo Go links (exp://, exps://) only outside production.
RETURN_URL_RE = re.compile(r"(?P<scheme>wholesale|exps?)://[^\s\x00-\x1f\x7f]*")

MarkPaidResult = Literal["paid", "already_paid", "late", "ignored"]
PageState = Literal["ready", "expired", "not_payable", "not_configured"]


# ---- payment window -----------------------------------------------------------------------------


def timeout_minutes(db: Session) -> int:
    """The owner's payment timeout in minutes (Settings), 10 when no settings row exists yet."""
    value = db.scalar(select(BusinessSettings.payment_timeout_minutes).limit(1))
    return value if value is not None else DEFAULT_TIMEOUT_MINUTES


def payment_due_at(order: Order, minutes: int) -> datetime | None:
    """When an unpaid online order stops being payable; None when it is not waiting for payment."""
    if (
        order.payment_method == "online"
        and order.status == "placed"
        and order.payment_status in ("pending", "failed")
    ):
        return order.placed_at + timedelta(minutes=minutes)
    return None


def is_payable(order: Order, now: datetime, minutes: int) -> bool:
    due = payment_due_at(order, minutes)
    return due is not None and now < due


def check_return_url(url: str, settings: Settings) -> str:
    """The app link the payment page sends the member back to (T-04-06: no open redirect)."""
    bad = ApiError(422, "The return link is not valid", "invalid_return_url")
    if len(url) > MAX_RETURN_URL:
        raise bad
    match = RETURN_URL_RE.fullmatch(url)
    if match is None:
        raise bad
    if match.group("scheme") != "wholesale" and settings.is_production:
        raise bad
    return url


# ---- payment session ----------------------------------------------------------------------------


def start_payment_session(
    db: Session,
    gateway: RazorpayGateway | None,
    settings: Settings,
    member_id: UUID,
    order_id: UUID,
    return_url: str,
) -> tuple[str, datetime]:
    """Open a payment page for the member's own online order. Returns ``(token, expires_at)``.

    The Razorpay order is created once per order and reused by later sessions. Only the sha256 of
    the token is stored; the raw token is returned here and kept nowhere.
    """
    try:
        return _start_payment_session(db, gateway, settings, member_id, order_id, return_url)
    except OperationalError as exc:
        if not _is_lock_timeout(exc):
            raise
        db.rollback()
        raise _busy() from None


def _start_payment_session(
    db: Session,
    gateway: RazorpayGateway | None,
    settings: Settings,
    member_id: UUID,
    order_id: UUID,
    return_url: str,
) -> tuple[str, datetime]:
    if gateway is None or not settings.payments_configured:
        raise ApiError(503, "Online payment is not available yet", "payments_not_configured")
    return_url = check_return_url(return_url, settings)

    _set_lock_timeout(db)
    # The order row lock serialises two taps on "pay now": the second finds the first one's
    # Razorpay order instead of creating another.
    order = db.execute(
        select(Order)
        .where(Order.id == order_id, Order.member_id == member_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    ).scalar_one_or_none()
    if order is None:
        raise ApiError(404, "Not found", "not_found")

    minutes = timeout_minutes(db)
    now = now_utc()
    due = payment_due_at(order, minutes)
    if due is None or now >= due:
        raise ApiError(409, "This order can no longer be paid online", "not_payable")

    payment = db.execute(
        select(Payment)
        .where(
            Payment.order_id == order.id,
            Payment.provider == "razorpay",
            Payment.status.in_(("created", "failed")),
            Payment.razorpay_order_id.is_not(None),
        )
        .order_by(Payment.created_at.desc(), Payment.id)
        .limit(1)
    ).scalar_one_or_none()
    if payment is None:
        try:
            created = gateway.create_order(
                amount_paise=to_paise(order.total),
                currency=CURRENCY,
                receipt=order.order_no,
                notes={"order_id": str(order.id)},
            )
            razorpay_order_id = created["id"]
        except (RazorpayError, KeyError, TypeError):
            # Nothing was written yet; the session is closed (and the lock freed) by the request.
            raise ApiError(
                502, "The payment service did not answer, try again", "payment_gateway_error"
            ) from None
        payment = Payment(
            order_id=order.id,
            provider="razorpay",
            razorpay_order_id=razorpay_order_id,
            amount=order.total,
            currency=CURRENCY,
            status="created",
        )
        db.add(payment)

    token = secrets.token_urlsafe(32)
    expires_at = min(now + timedelta(minutes=settings.PAYMENT_SESSION_MINUTES), due)
    db.add(
        PaymentSession(
            order_id=order.id,
            member_id=member_id,
            token_hash=hashlib.sha256(token.encode("ascii")).hexdigest(),
            razorpay_order_id=payment.razorpay_order_id,
            return_url=return_url,
            expires_at=expires_at,
        )
    )
    db.commit()
    return token, expires_at


# ---- proof of payment ---------------------------------------------------------------------------


def mark_paid(
    db: Session,
    *,
    razorpay_order_id: str,
    razorpay_payment_id: str,
    amount_paise: int | None,
    currency: str | None,
    source: Literal["checkout", "webhook"],
    now: datetime | None = None,
) -> MarkPaidResult:
    """Record a verified payment. Safe to call any number of times for the same payment.

    * ``paid``: the order is now paid and its invoice issued (one commit);
    * ``already_paid``: this payment was recorded before; nothing changes;
    * ``late``: the order was cancelled meanwhile; the payment is recorded and flagged, the order
      and its stock are left alone (D-09);
    * ``ignored``: unknown Razorpay order, or the amount or currency is not the order's.

    The caller has already proved the sender (webhook HMAC or checkout signature).
    """
    try:
        return _mark_paid(
            db,
            razorpay_order_id=razorpay_order_id,
            razorpay_payment_id=razorpay_payment_id,
            amount_paise=amount_paise,
            currency=currency,
            source=source,
            now=now,
        )
    except OperationalError as exc:
        if not _is_lock_timeout(exc):
            raise
        db.rollback()
        raise _busy() from None


def _mark_paid(
    db: Session,
    *,
    razorpay_order_id: str,
    razorpay_payment_id: str,
    amount_paise: int | None,
    currency: str | None,
    source: str,
    now: datetime | None,
) -> MarkPaidResult:
    _set_lock_timeout(db)
    payment = db.execute(
        select(Payment)
        .where(Payment.razorpay_order_id == razorpay_order_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    ).scalar_one_or_none()
    if payment is None:
        return "ignored"
    order = db.execute(
        select(Order)
        .where(Order.id == payment.order_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    ).scalar_one()

    if (amount_paise is not None and amount_paise != to_paise(order.total)) or (
        currency is not None and currency != CURRENCY
    ):
        audit.record(
            db,
            None,
            "payment.amount_mismatch",
            "payment",
            str(order.id),
            {
                "order_no": order.order_no,
                "expected_paise": to_paise(order.total),
                "received_paise": amount_paise,
                "currency": currency,
                "source": source,
            },
        )
        db.commit()
        return "ignored"

    if payment.status in ("paid", "refunded"):
        if payment.razorpay_payment_id != razorpay_payment_id:
            logger.warning("a second payment id arrived for an already paid Razorpay order")
        return "already_paid"

    paid_at = now or now_utc()
    payment.status = "paid"
    payment.razorpay_payment_id = razorpay_payment_id
    payment.paid_at = paid_at
    details = {
        "order_no": order.order_no,
        "razorpay_payment_id": razorpay_payment_id,
        "source": source,
    }

    if order.status == "cancelled":
        audit.record(db, None, "payment.late", "payment", str(order.id), details)
        db.commit()
        return "late"

    order.payment_status = "paid"
    invoices.issue_for_order(db, order, None, now=paid_at)
    audit.record(db, None, "payment.paid", "payment", str(order.id), details)
    db.commit()
    return "paid"


# ---- the checkout page --------------------------------------------------------------------------


@dataclass(frozen=True)
class PageContext:
    """What the public checkout page may show. Public values only: never a secret or a token."""

    state: PageState
    business_name: str
    key_id: str = ""
    amount_paise: int = 0
    currency: str = CURRENCY
    razorpay_order_id: str = ""
    order_id: str = ""
    order_no: str = ""
    total_display: str = ""
    timeout_seconds: int = MIN_CHECKOUT_TIMEOUT_SECONDS
    confirm_path: str = ""
    return_url: str = ""


def _token_hash(token: str) -> str:
    return hashlib.sha256(token.encode("ascii", "replace")).hexdigest()


def _rupees(amount: Decimal) -> str:
    """The amount with the rupee sign and Indian digit grouping, such as ``₹1,23,456.50``."""
    whole, _, paise = f"{amount:.2f}".partition(".")
    head, tail = whole[:-3], whole[-3:]
    groups = []
    while len(head) > 2:
        groups.insert(0, head[-2:])
        head = head[:-2]
    if head:
        groups.insert(0, head)
    return "₹" + ",".join([*groups, tail]) + "." + paise


def page_context(
    db: Session, settings: Settings, gateway: RazorpayGateway | None, token: str
) -> PageContext:
    """The state of the payment page for ``token`` (read only; the page never changes anything)."""
    legal_name = db.scalar(select(BusinessSettings.legal_name).limit(1))
    business_name = (legal_name or "").strip() or DEFAULT_BUSINESS_NAME

    session = db.scalar(
        select(PaymentSession).where(PaymentSession.token_hash == _token_hash(token))
    )
    now = now_utc()
    if session is None:
        return PageContext("expired", business_name)
    # The link back to the app is the session's own, so a stopped payment still returns there.
    known = {"order_id": str(session.order_id), "return_url": session.return_url}
    if session.used_at is not None or now >= session.expires_at:
        return PageContext("expired", business_name, **known)

    order = db.get(Order, session.order_id)
    minutes = timeout_minutes(db)
    if order is None or not is_payable(order, now, minutes):
        return PageContext("not_payable", business_name, **known)
    if gateway is None or not settings.payments_configured:
        return PageContext("not_configured", business_name, **known)

    due = payment_due_at(order, minutes)
    assert due is not None  # noqa: S101 - is_payable was true
    return PageContext(
        state="ready",
        business_name=business_name,
        key_id=gateway.key_id,
        amount_paise=to_paise(order.total),
        currency=CURRENCY,
        razorpay_order_id=session.razorpay_order_id,
        order_id=str(order.id),
        order_no=order.order_no,
        total_display=_rupees(order.total),
        timeout_seconds=max(MIN_CHECKOUT_TIMEOUT_SECONDS, int((due - now).total_seconds())),
        confirm_path=f"/pay/{token}/confirm",
        return_url=session.return_url,
    )


def confirm_checkout(
    db: Session,
    settings: Settings,
    token: str,
    *,
    razorpay_order_id: str,
    razorpay_payment_id: str,
    razorpay_signature: str,
) -> Literal["paid", "already_paid", "late"]:
    """The page's success callback, proved by Razorpay's signature (PAY-02, D-03).

    The signature is checked against the SESSION's own Razorpay order id, never an id the browser
    sent, so a valid signature for some other payment cannot pay this order. A refusal changes
    nothing. The session is marked used in the same commit that marks the order paid.
    """
    try:
        return _confirm_checkout(
            db,
            settings,
            token,
            razorpay_order_id=razorpay_order_id,
            razorpay_payment_id=razorpay_payment_id,
            razorpay_signature=razorpay_signature,
        )
    except OperationalError as exc:
        if not _is_lock_timeout(exc):
            raise
        db.rollback()
        raise _busy() from None


def _confirm_checkout(
    db: Session,
    settings: Settings,
    token: str,
    *,
    razorpay_order_id: str,
    razorpay_payment_id: str,
    razorpay_signature: str,
) -> Literal["paid", "already_paid", "late"]:
    expired = ApiError(410, "This payment link has expired", "session_expired")
    _set_lock_timeout(db)
    session = db.execute(
        select(PaymentSession)
        .where(PaymentSession.token_hash == _token_hash(token))
        .with_for_update()
        .execution_options(populate_existing=True)
    ).scalar_one_or_none()
    now = now_utc()
    if session is None or now > session.expires_at + CONFIRM_GRACE:
        raise expired

    if session.used_at is not None:
        payment_status = db.scalar(
            select(Payment.status).where(Payment.razorpay_order_id == session.razorpay_order_id)
        )
        if payment_status in ("paid", "refunded"):
            return "already_paid"
        raise expired

    if razorpay_order_id != session.razorpay_order_id or not checkout_signature_ok(
        session.razorpay_order_id,
        razorpay_payment_id,
        razorpay_signature,
        settings.RAZORPAY_KEY_SECRET,
    ):
        raise ApiError(400, "Invalid signature", "invalid_signature")

    session.used_at = now
    result = mark_paid(
        db,
        razorpay_order_id=session.razorpay_order_id,
        razorpay_payment_id=razorpay_payment_id,
        amount_paise=None,
        currency=None,
        source="checkout",
    )
    if result == "ignored":  # the Razorpay order is not known any more: nothing was committed
        db.rollback()
        raise expired
    if result == "already_paid":
        db.commit()  # mark_paid changed nothing; keep the session closed for good
    return result


# ---- webhook events -----------------------------------------------------------------------------


def _entity(event: dict, section: str) -> dict[str, Any]:
    """``payload.<section>.entity`` as a dict, or an empty dict when it is missing or malformed."""
    payload = event.get("payload")
    block = payload.get(section) if isinstance(payload, dict) else None
    entity = block.get("entity") if isinstance(block, dict) else None
    return entity if isinstance(entity, dict) else {}


def _text(value: Any) -> str | None:
    return value if isinstance(value, str) and value else None


def _amount(value: Any) -> int | None:
    return value if isinstance(value, int) and not isinstance(value, bool) else None


def apply_webhook_event(db: Session, event: dict) -> str:
    """Act on one verified Razorpay event; returns the outcome word (never raises on bad data).

    Handled: ``payment.captured`` and ``order.paid``. Anything else, or a payload that is missing
    a field, is ``ignored``. Both events end in ``mark_paid``, so a duplicate delivery or the same
    payment arriving as both events changes nothing the second time.
    """
    if not isinstance(event, dict):
        return "ignored"
    name = event.get("event")
    if name == "payment.captured":
        payment = _entity(event, "payment")
        payment_id = _text(payment.get("id"))
        order_id = _text(payment.get("order_id"))
        amount = _amount(payment.get("amount"))
        currency = _text(payment.get("currency"))
    elif name == "order.paid":
        payment = _entity(event, "payment")
        order = _entity(event, "order")
        payment_id = _text(payment.get("id"))
        order_id = _text(order.get("id")) or _text(payment.get("order_id"))
        amount = _amount(order.get("amount_paid"))
        currency = _text(order.get("currency")) or _text(payment.get("currency"))
    else:
        return "ignored"
    # Amount and currency are mandatory proof: an event without them is never trusted.
    if payment_id is None or order_id is None or amount is None or currency is None:
        return "ignored"
    return mark_paid(
        db,
        razorpay_order_id=order_id,
        razorpay_payment_id=payment_id,
        amount_paise=amount,
        currency=currency,
        source="webhook",
    )
