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

from sqlalchemy import ColumnElement, and_, exists, func, or_, select
from sqlalchemy.exc import OperationalError
from sqlalchemy.orm import Session

from app.core.config import Settings
from app.core.errors import ApiError
from app.models import BusinessSettings, Order, Payment, PaymentSession
from app.services import audit, inbox, invoices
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

MarkPaidResult = Literal["paid", "already_paid", "late", "duplicate", "ignored"]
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


# ---- payment state: the one rule every response, filter and export shares (PAY-03, D-06) --------

PaymentState = Literal["pending", "paid", "failed", "refunded", "credit_unpaid", "none"]
FAILURE_FALLBACK = "The bank declined the payment."
MAX_FAILURE_REASON = 300
MAX_FAILED_IDS = 50  # failed payment ids remembered per payment row, to count each attempt once
_CONTROL_RE = re.compile(r"[\x00-\x1f\x7f-\x9f]")
_SPACES_RE = re.compile(r"\s+")


def payment_state(order: Order, has_paid_payment: bool) -> PaymentState:
    """What the member and the owner are told about the money for ``order``.

    Order of precedence: refunded, paid (the order is paid, or a verified payment sits on a
    cancelled order), then, for orders that are not cancelled, credit unpaid, failed, pending.
    A cancelled order that never took a payment has none.
    """
    if order.payment_status == "refunded":
        return "refunded"
    if order.payment_status == "paid" or (order.status == "cancelled" and has_paid_payment):
        return "paid"
    if order.status != "cancelled":
        if order.payment_method == "credit" and order.payment_status == "pending":
            return "credit_unpaid"
        if order.payment_method == "online" and order.payment_status == "failed":
            return "failed"
        if order.payment_method == "online" and order.payment_status == "pending":
            return "pending"
    return "none"


def paid_payment_exists() -> ColumnElement[bool]:
    """SQL ``EXISTS``: the order has a paid (not refunded) payment row. Correlated to Order."""
    return (
        exists()
        .where(Payment.order_id == Order.id, Payment.status == "paid")
        .correlate(Order)
    )


def paid_payment_count() -> ColumnElement[int]:
    """SQL scalar: how many paid (not refunded) payment rows the order has. Correlated to Order."""
    return (
        select(func.count())
        .select_from(Payment)
        .where(Payment.order_id == Order.id, Payment.status == "paid")
        .correlate(Order)
        .scalar_subquery()
    )


def partial_refund_exists() -> ColumnElement[bool]:
    """SQL ``EXISTS``: a still-paid payment of the order has a partial refund recorded (WR-03)."""
    return (
        exists()
        .where(
            Payment.order_id == Order.id,
            Payment.status == "paid",
            Payment.raw_event.has_key("refunds"),
        )
        .correlate(Order)
    )


def needs_review_clause() -> ColumnElement[bool]:
    """Money the owner must look at (UI-36, D-09, BE-WR-02, BE-WR-03). Any of:

    * a cancelled order that holds a paid payment (money to refund or to explain);
    * a refunded order that still holds a paid payment (money arrived after the refund);
    * an order with two or more paid payments (collected twice);
    * a paid payment that was only partly refunded (the rest of the money is still held).
    """
    paid = paid_payment_exists()
    return or_(
        and_(Order.status == "cancelled", paid),
        and_(Order.payment_status == "refunded", paid),
        paid_payment_count() > 1,
        partial_refund_exists(),
    )


def current_payment(db: Session, order_id: UUID) -> Payment | None:
    """The payment row that tells the order's story: paid or refunded first, else the newest."""
    newest = (Payment.updated_at.desc(), Payment.created_at.desc(), Payment.id)
    settled = db.scalars(
        select(Payment)
        .where(Payment.order_id == order_id, Payment.status.in_(("paid", "refunded")))
        .order_by(*newest)
        .limit(1)
    ).first()
    if settled is not None:
        return settled
    return db.scalars(
        select(Payment).where(Payment.order_id == order_id).order_by(*newest).limit(1)
    ).first()


def _invoice_out(db: Session, order_id: UUID) -> dict[str, Any] | None:
    invoice = invoices.invoice_for_order(db, order_id)
    if invoice is None:
        return None
    snapshot = invoice.snapshot if isinstance(invoice.snapshot, dict) else {}
    printable = bool(snapshot.get("seller_complete"))
    if not printable:
        settings_row = db.scalars(select(BusinessSettings).limit(1)).first()
        printable = not invoices.seller_details_missing(settings_row)
    return {
        "number": invoice.invoice_no,
        "date": invoice.issued_at,
        "total": invoice.total,
        "printable": printable,
    }


def payment_fields(db: Session, order: Order, *, admin: bool) -> dict[str, Any]:
    """The payment part of an order response. ``admin`` adds the review reason and the payment row.

    Members never get the Razorpay ids, the attempts or the owner's note (T-04-31).
    """
    paid_count = int(
        db.scalar(select(paid_payment_count()).select_from(Order).where(Order.id == order.id)) or 0
    )
    has_paid = paid_count > 0
    current = current_payment(db, order.id)
    minutes = timeout_minutes(db)
    needs_review_now, has_partial = db.execute(
        select(needs_review_clause(), partial_refund_exists()).select_from(Order).where(
            Order.id == order.id
        )
    ).one()
    fields: dict[str, Any] = {
        "payment_state": payment_state(order, has_paid),
        "payment_due_at": payment_due_at(order, minutes),
        "can_pay": is_payable(order, now_utc(), minutes),
        "paid_at": current.paid_at if current is not None else None,
        "refunded_at": current.refunded_at if current is not None else None,
        "needs_review": needs_review_now,
        "invoice": _invoice_out(db, order.id),
    }
    if admin:
        reason = None
        if needs_review_now:
            paid_at = current.paid_at if current is not None else None
            late = (
                paid_at is not None
                and order.cancelled_at is not None
                and paid_at > order.cancelled_at
            )
            if paid_count > 1 or order.payment_status == "refunded":
                reason = "duplicate_payment"  # BE-WR-02: money collected on a settled order
            elif has_partial and order.status != "cancelled":
                reason = "partial_refund"  # BE-WR-03: only part of the money was refunded
            else:
                reason = "late_payment" if late else "cancelled_after_payment"
        fields["needs_review_reason"] = reason
        fields["payment"] = (
            None
            if current is None
            else {
                "id": current.id,
                "provider": current.provider,
                "status": current.status,
                "amount": current.amount,
                "currency": current.currency,
                "razorpay_payment_id": current.razorpay_payment_id,
                "failure_reason": current.failure_reason,
                "attempts": current.attempts,
                "note": current.note,
                "paid_at": current.paid_at,
                "refunded_at": current.refunded_at,
            }
        )
    return fields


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


def _lock_payable_order(
    db: Session, member_id: UUID, order_id: UUID
) -> tuple[Order, Payment | None, datetime, datetime]:
    """Lock the member's own order, check it can still be paid online and find its open Razorpay
    payment. Returns ``(order, payment_or_None, due, now)``. The order row lock serialises two
    taps on "pay now": once one has saved its Razorpay order, the other finds it."""
    _set_lock_timeout(db)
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
    return order, payment, due, now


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

    order, payment, due, now = _lock_payable_order(db, member_id, order_id)
    if payment is None:
        # The Razorpay call can take seconds. It runs with NO lock and no transaction open (the
        # first commit ends the read), so a slow gateway never blocks a cancel, a status change or
        # a "mark paid" on this order (BE-WR-05). Only plain values are read before the commit.
        amount_paise = to_paise(order.total)
        order_no = order.order_no
        db.commit()
        try:
            created = gateway.create_order(
                amount_paise=amount_paise,
                currency=CURRENCY,
                receipt=order_no,
                notes={"order_id": str(order_id)},
            )
            razorpay_order_id = created["id"]
        except (RazorpayError, KeyError, TypeError):
            # Nothing was written; no lock is held.
            raise ApiError(
                502, "The payment service did not answer, try again", "payment_gateway_error"
            ) from None

        # Lock again and re-check everything: the order may have been paid, cancelled or expired
        # meanwhile, and a second tap may have saved its own Razorpay order first (the first one
        # saved wins; ours is left unused at Razorpay, where an unpaid order costs nothing).
        order, payment, due, now = _lock_payable_order(db, member_id, order_id)
        if payment is None:
            if to_paise(order.total) != amount_paise:  # never: a placed order's total is fixed
                raise ApiError(409, "This order can no longer be paid online", "not_payable")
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
    source: Literal["checkout", "webhook", "sync"],
    now: datetime | None = None,
) -> MarkPaidResult:
    """Record a verified payment. Safe to call any number of times for the same payment.

    * ``paid``: the order is now paid and its invoice issued (one commit);
    * ``already_paid``: this payment was recorded before; nothing changes;
    * ``late``: the order was cancelled meanwhile; the payment is recorded and flagged, the order
      and its stock are left alone (D-09);
    * ``duplicate``: the order was already paid (offline or by another payment) or refunded; the
      payment is recorded and the order flagged for review, the order's state is not changed;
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

    if order.payment_status in ("paid", "refunded"):
        # The order's money is already settled by another payment (an offline "mark paid", or a
        # refund the owner recorded). Real money has now arrived a second time: record it on its
        # own row and flag the order for the owner, but never touch the order's state, issue a
        # second invoice or turn a refunded order back into a paid one (BE-WR-02, D-09).
        audit.record(
            db,
            None,
            "payment.duplicate",
            "payment",
            str(order.id),
            {**details, "order_payment_status": order.payment_status},
        )
        db.commit()
        return "duplicate"

    if order.status == "cancelled":
        audit.record(db, None, "payment.late", "payment", str(order.id), details)
        db.commit()
        return "late"

    order.payment_status = "paid"
    invoices.issue_for_order(db, order, None, now=paid_at, provider="razorpay")
    audit.record(db, None, "payment.paid", "payment", str(order.id), details)
    inbox.payment_received(db, order, offline=False)
    db.commit()
    return "paid"


# ---- the owner's records: paid at the shop, refunded (PAY-03, PAY-04, D-05, D-07) ----------------

RefundResult = Literal["refunded", "already_refunded", "partial", "ignored"]


def _payment_changed() -> ApiError:
    return ApiError(
        409,
        "This payment was changed by someone else. Reload to see the latest.",
        "payment_changed",
    )


def _not_allowed() -> ApiError:
    return ApiError(
        409, "That payment action is not available for this order", "payment_action_not_allowed"
    )


def _lock_order_payments(db: Session, order_id: UUID) -> tuple[Order, list[Payment]]:
    """The order's payment rows, then the order row, both ``FOR UPDATE``.

    The same order every proof path uses (payment row first, then the order), so a webhook and an
    admin click on the same order cannot deadlock. Fresh rows, whatever the session already held.
    """
    _set_lock_timeout(db)
    rows = list(
        db.scalars(
            select(Payment)
            .where(Payment.order_id == order_id)
            .order_by(Payment.id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
    )
    order = db.execute(
        select(Order)
        .where(Order.id == order_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    ).scalar_one_or_none()
    if order is None:
        raise ApiError(404, "Not found", "not_found")
    return order, rows


def mark_paid_offline(
    db: Session,
    actor_id: UUID,
    order_id: UUID,
    *,
    note: str | None,
    expected_state: PaymentState,
) -> Order:
    """Record that the member paid the owner outside Razorpay (cash, transfer, UPI).

    Allowed for a credit order that is unpaid, and for an online order that is unpaid but that the
    admin already moved past Placed. An online order still Placed stays payable by the member, so
    a hand-made "paid" there could end in a double payment (T-04-63). ``expected_state`` is what the
    admin saw: any other current state is a stale screen (409 ``payment_changed``, T-04-61).
    """
    try:
        return _mark_paid_offline(db, actor_id, order_id, note=note, expected_state=expected_state)
    except OperationalError as exc:
        if not _is_lock_timeout(exc):
            raise
        db.rollback()
        raise _busy() from None


def _mark_paid_offline(
    db: Session,
    actor_id: UUID,
    order_id: UUID,
    *,
    note: str | None,
    expected_state: PaymentState,
) -> Order:
    order, rows = _lock_order_payments(db, order_id)
    state = payment_state(order, any(row.status == "paid" for row in rows))
    # A refusal writes nothing; the request's session is closed (locks freed) by get_db.
    if state != expected_state:
        raise _payment_changed()
    settleable = state == "credit_unpaid" or (
        state in ("pending", "failed") and order.status != "placed"
    )
    if not settleable:
        raise _not_allowed()

    paid_at = now_utc()
    db.add(
        Payment(
            order_id=order.id,
            provider="offline",
            amount=order.total,
            currency=CURRENCY,
            status="paid",
            paid_at=paid_at,
            note=note,
        )
    )
    order.payment_status = "paid"
    invoices.issue_for_order(db, order, actor_id, now=paid_at, provider="offline")
    audit.record(
        db,
        actor_id,
        "payment.mark_paid",
        "payment",
        str(order.id),
        {"order_no": order.order_no, "amount": order.total, "note": note},
    )
    inbox.payment_received(db, order, offline=True)
    db.commit()
    db.refresh(order)
    return order


def mark_refunded(
    db: Session,
    actor_id: UUID,
    order_id: UUID,
    *,
    note: str | None,
    expected_state: PaymentState,
) -> Order:
    """Record a refund the owner already made. No refund API is ever called (D-05).

    Allowed only while the order's money is ``paid``, which includes a payment that arrived after
    the order was cancelled: this is how "Paid after the order ended" is cleared by hand.
    """
    try:
        return _mark_refunded(db, actor_id, order_id, note=note, expected_state=expected_state)
    except OperationalError as exc:
        if not _is_lock_timeout(exc):
            raise
        db.rollback()
        raise _busy() from None


def _mark_refunded(
    db: Session,
    actor_id: UUID,
    order_id: UUID,
    *,
    note: str | None,
    expected_state: PaymentState,
) -> Order:
    order, rows = _lock_order_payments(db, order_id)
    paid_rows = [row for row in rows if row.status == "paid"]
    state = payment_state(order, bool(paid_rows))
    if state != expected_state:
        raise _payment_changed()
    # A "refunded" order that still holds a paid row is money that arrived after the refund
    # (BE-WR-02): the owner clears it here once that extra payment is refunded too.
    if state not in ("paid", "refunded") or not paid_rows:
        raise _not_allowed()

    refunded_at = now_utc()
    for row in paid_rows:
        row.status = "refunded"
        row.refunded_at = refunded_at
        if note is not None:
            row.note = note
    order.payment_status = "refunded"
    audit.record(
        db,
        actor_id,
        "payment.mark_refunded",
        "payment",
        str(order.id),
        {"order_no": order.order_no, "amount": order.total, "note": note},
    )
    inbox.refund_recorded(db, order)
    db.commit()
    db.refresh(order)
    return order


def refund_from_webhook(
    db: Session, *, razorpay_payment_id: str, refund_id: str, amount_paise: int | None
) -> RefundResult:
    """Record a verified ``refund.processed`` event (D-05).

    * ``refunded``: the refunds of the paid payment with this Razorpay payment id now cover its
      whole amount, so the payment and (unless another payment still holds money) its order are
      refunded;
    * ``partial``: only part of the amount is refunded so far; the refund is recorded on the
      payment and audited, the payment and order stay paid and the order is flagged for review;
    * ``already_refunded``: it was refunded before (a repeat delivery); nothing changes;
    * ``ignored``: unknown payment id, or a payment that was never paid.
    """
    try:
        return _refund_from_webhook(
            db,
            razorpay_payment_id=razorpay_payment_id,
            refund_id=refund_id,
            amount_paise=amount_paise,
        )
    except OperationalError as exc:
        if not _is_lock_timeout(exc):
            raise
        db.rollback()
        raise _busy() from None


def _refund_from_webhook(
    db: Session, *, razorpay_payment_id: str, refund_id: str, amount_paise: int | None
) -> RefundResult:
    _set_lock_timeout(db)
    payment = db.execute(
        select(Payment)
        .where(Payment.razorpay_payment_id == razorpay_payment_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    ).scalar_one_or_none()
    if payment is None:
        return "ignored"
    if payment.status == "refunded":
        return "already_refunded"
    if payment.status != "paid":
        return "ignored"
    order = db.execute(
        select(Order)
        .where(Order.id == payment.order_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    ).scalar_one()

    # Each distinct refund id is counted once, so a repeat delivery never double counts. The
    # payment is "refunded" only when the refunds add up to the whole amount (BE-WR-03); a refund
    # without a readable amount can never prove that.
    refunds = dict((payment.raw_event or {}).get("refunds") or {})
    if refund_id in refunds:
        return "partial"  # the same partial refund again: already recorded and flagged
    refunds[refund_id] = amount_paise
    amounts = [value for value in refunds.values() if isinstance(value, int)]
    payment_paise = to_paise(payment.amount)
    total = sum(amounts)
    payment.raw_event = {**(payment.raw_event or {}), "refunds": refunds}

    if len(amounts) != len(refunds) or total < payment_paise:
        audit.record(
            db,
            None,
            "payment.refund_partial",
            "payment",
            str(order.id),
            {
                "order_no": order.order_no,
                "refund_id": refund_id,
                "amount": amount_paise,
                "refunded_total": total,
                "payment_amount": payment_paise,
            },
        )
        db.commit()
        return "partial"

    payment.status = "refunded"
    payment.refunded_at = now_utc()
    # An order settled by another payment too stays paid: only this payment's money went back.
    still_paid = db.scalar(
        select(func.count())
        .select_from(Payment)
        .where(Payment.order_id == order.id, Payment.status == "paid", Payment.id != payment.id)
    )
    if not still_paid:
        order.payment_status = "refunded"
        inbox.refund_recorded(db, order)
    audit.record(
        db,
        None,
        "payment.refunded",
        "payment",
        str(order.id),
        {"order_no": order.order_no, "refund_id": refund_id, "amount": amount_paise},
    )
    db.commit()
    return "refunded"


MarkFailedResult = Literal["failed", "already_failed", "ignored"]


def _failure_text(reason: str | None) -> str:
    """Razorpay's failure text as plain, one-line text of at most 300 characters (T-04-32)."""
    cleaned = _SPACES_RE.sub(" ", _CONTROL_RE.sub(" ", reason or "")).strip()
    return cleaned[:MAX_FAILURE_REASON].rstrip() or FAILURE_FALLBACK


def mark_failed(
    db: Session,
    *,
    razorpay_order_id: str,
    razorpay_payment_id: str,
    reason: str | None,
) -> MarkFailedResult:
    """Record one failed attempt from a verified ``payment.failed`` event (PAY-02, D-03).

    * ``failed``: the attempt was counted, the reason stored and the order marked failed;
    * ``already_failed``: this Razorpay payment id was counted before; nothing changes;
    * ``ignored``: unknown Razorpay order, or the payment is already paid or refunded (an
      out-of-order failure never downgrades a captured payment, T-04-30).

    The order stays payable until its deadline: only ``payment_status`` changes, not ``status``.
    """
    try:
        return _mark_failed(
            db,
            razorpay_order_id=razorpay_order_id,
            razorpay_payment_id=razorpay_payment_id,
            reason=reason,
        )
    except OperationalError as exc:
        if not _is_lock_timeout(exc):
            raise
        db.rollback()
        raise _busy() from None


def _mark_failed(
    db: Session, *, razorpay_order_id: str, razorpay_payment_id: str, reason: str | None
) -> MarkFailedResult:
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

    if payment.status in ("paid", "refunded"):
        return "ignored"
    seen = list((payment.raw_event or {}).get("failed_payment_ids") or [])
    if razorpay_payment_id in seen or (
        payment.status == "failed" and payment.razorpay_payment_id == razorpay_payment_id
    ):
        return "already_failed"

    payment.status = "failed"
    payment.razorpay_payment_id = razorpay_payment_id
    payment.failure_reason = _failure_text(reason)
    payment.attempts = payment.attempts + 1
    payment.raw_event = {
        **(payment.raw_event or {}),
        "failed_payment_ids": [*seen, razorpay_payment_id][-MAX_FAILED_IDS:],
    }
    if order.status != "cancelled" and order.payment_status == "pending":
        order.payment_status = "failed"
    audit.record(
        db,
        None,
        "payment.failed",
        "payment",
        str(order.id),
        {"order_no": order.order_no, "attempts": payment.attempts},
    )
    db.commit()
    return "failed"


# ---- asking Razorpay directly (a backstop for a webhook that never arrived) ----------------------

SyncResult = Literal[
    "paid",
    "already_paid",
    "late",
    "duplicate",
    "ignored",
    "failed",
    "already_failed",
    "none",
    "unavailable",
]


def sync_payment(
    db: Session, gateway: RazorpayGateway | None, *, member_id: UUID, order_id: UUID
) -> SyncResult:
    """Ask Razorpay what happened to the member's own online order (PAY-02).

    A backstop for a webhook that is late or missing: the app calls this while it checks a
    payment. The answer comes from Razorpay's own payment list for the order, never from the
    phone, and is applied through the same ``mark_paid`` / ``mark_failed`` as the webhook. Only
    a ``captured`` payment with its amount and currency pays the order; each new ``failed``
    attempt is counted once. Another member's order is a plain 404.
    """
    order = db.execute(
        select(Order).where(Order.id == order_id, Order.member_id == member_id)
    ).scalar_one_or_none()
    if order is None:
        raise ApiError(404, "Not found", "not_found")
    if order.payment_method != "online" or gateway is None:
        return "none"
    payment = db.execute(
        select(Payment)
        .where(
            Payment.order_id == order.id,
            Payment.provider == "razorpay",
            Payment.razorpay_order_id.is_not(None),
        )
        .order_by(Payment.created_at.desc(), Payment.id)
        .limit(1)
    ).scalar_one_or_none()
    raw_order_id = payment.razorpay_order_id if payment is not None else None
    razorpay_order_id = raw_order_id if isinstance(raw_order_id, str) and raw_order_id else None
    settled = payment is not None and payment.status in ("paid", "refunded")
    # The Razorpay call runs with no lock and no transaction open (BE-WR-05).
    db.commit()
    if razorpay_order_id is None:
        return "none"
    if settled:
        return "already_paid"
    try:
        attempts = gateway.order_payments(razorpay_order_id)
    except RazorpayError:
        return "unavailable"
    captured = next((item for item in attempts if item.get("status") == "captured"), None)
    if captured is not None:
        payment_id = _text(captured.get("id"))
        amount = _amount(captured.get("amount"))
        currency = _text(captured.get("currency"))
        if payment_id is None or amount is None or currency is None:
            return "ignored"
        return mark_paid(
            db,
            razorpay_order_id=razorpay_order_id,
            razorpay_payment_id=payment_id,
            amount_paise=amount,
            currency=currency,
            source="sync",
        )
    result: SyncResult = "none"
    for attempt in attempts:
        if attempt.get("status") != "failed":
            continue
        payment_id = _text(attempt.get("id"))
        if payment_id is None:
            continue
        outcome = mark_failed(
            db,
            razorpay_order_id=razorpay_order_id,
            razorpay_payment_id=payment_id,
            reason=_text(attempt.get("error_description")),
        )
        if outcome == "failed":
            result = "failed"
        elif outcome == "already_failed" and result == "none":
            result = "already_failed"
    return result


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
    if result == "duplicate":
        return "already_paid"  # the order is paid; the owner has been flagged about the extra money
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

    Handled: ``payment.captured`` and ``order.paid`` (both end in ``mark_paid``, so a duplicate
    delivery or the same payment arriving as both events changes nothing the second time) and
    ``payment.failed`` (``mark_failed``), and ``refund.processed`` (``refund_from_webhook``: a
    refund is recorded, never sent). Anything else, or a payload that is missing a field, is
    ``ignored``.
    """
    if not isinstance(event, dict):
        return "ignored"
    name = event.get("event")
    if name == "payment.failed":
        failed = _entity(event, "payment")
        failed_id = _text(failed.get("id"))
        failed_order_id = _text(failed.get("order_id"))
        if failed_id is None or failed_order_id is None:
            return "ignored"
        return mark_failed(
            db,
            razorpay_order_id=failed_order_id,
            razorpay_payment_id=failed_id,
            reason=_text(failed.get("error_description")),
        )
    if name == "refund.processed":
        refund = _entity(event, "refund")
        refunded_payment_id = _text(refund.get("payment_id"))
        refund_id = _text(refund.get("id"))
        if refunded_payment_id is None or refund_id is None:
            return "ignored"
        return refund_from_webhook(
            db,
            razorpay_payment_id=refunded_payment_id,
            refund_id=refund_id,
            amount_paise=_amount(refund.get("amount")),
        )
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
