"""Member notification inbox (NTF-01): one short plain-English row per member-facing event.

The writers only add a row to the session, exactly like ``audit.record``: the caller's single
commit makes the event and its inbox row atomic, so the row exists whether or not push or e-mail
is set up, and a refused or rolled-back event leaves no row. Titles and bodies come from the fixed
wording below plus the server-generated order number, never from user input (T-261219-cur-07).

Named ``inbox`` (not ``notifications``) so it cannot be confused with the e-mail and push service
in ``app.services.notifications``.
"""

from __future__ import annotations

from typing import Any
from uuid import UUID

from sqlalchemy import func, select, tuple_, update
from sqlalchemy.orm import Session

from app.core.errors import ApiError
from app.models import MemberNotification, Order
from app.services.notifications import one_line

KINDS = ("order_status", "payment", "account")
TITLE_MAX = 120
BODY_MAX = 300

# status -> (title suffix, body). The title reads "Order {order_no} {suffix}".
_ORDER_WORDING: dict[str, tuple[str, str]] = {
    "confirmed": ("confirmed", "The shop has confirmed your order."),
    "packed": ("packed", "Your order has been packed."),
    "dispatched": ("on its way", "Your order has left the shop."),
    "delivered": ("delivered", "Your order has been delivered."),
}
_CANCELLED_BY_SHOP = "The shop cancelled this order."
_CANCELLED_EXPIRED = "The payment did not arrive in time, so this order was cancelled."

_PAYMENT_BODY = "Thank you. Your invoice is ready in the order."
_PAYMENT_BODY_OFFLINE = "The shop recorded your payment. Your invoice is ready in the order."
_REFUND_BODY = "The shop has recorded a refund for this order."

_CREDIT_ON = ("Pay later on credit is on", "You can now choose Pay later on credit at checkout.")
_CREDIT_OFF = (
    "Pay later on credit is off",
    "Pay later on credit is no longer available for new orders.",
)


def _not_found() -> ApiError:
    return ApiError(404, "Not found", "not_found")


# ---- writers (never commit) ---------------------------------------------------------------------


def add(
    db: Session,
    *,
    member_id: UUID,
    kind: str,
    title: str,
    body: str,
    order_id: UUID | None = None,
) -> MemberNotification:
    """Add one inbox row to the session. The caller commits."""
    if kind not in KINDS:
        raise ValueError(f"unknown notification kind {kind!r}")
    row = MemberNotification(
        member_id=member_id,
        kind=kind,
        title=one_line(title)[:TITLE_MAX] or "Update",
        body=one_line(body)[:BODY_MAX],
        order_id=order_id,
    )
    db.add(row)
    return row


def order_status_changed(db: Session, order: Order) -> MemberNotification | None:
    """A row for the order's current status. Nothing for ``placed`` or a member's own cancel."""
    if order.status == "cancelled":
        if order.cancel_reason == "admin":
            body = _CANCELLED_BY_SHOP
        elif order.cancel_reason == "expired":
            body = _CANCELLED_EXPIRED
        else:
            return None  # the member cancelled it themselves: they already know
        suffix = "cancelled"
    else:
        wording = _ORDER_WORDING.get(order.status)
        if wording is None:
            return None
        suffix, body = wording
    return add(
        db,
        member_id=order.member_id,
        kind="order_status",
        title=f"Order {order.order_no} {suffix}",
        body=body,
        order_id=order.id,
    )


def payment_received(db: Session, order: Order, *, offline: bool) -> MemberNotification:
    return add(
        db,
        member_id=order.member_id,
        kind="payment",
        title=f"Payment received for {order.order_no}",
        body=_PAYMENT_BODY_OFFLINE if offline else _PAYMENT_BODY,
        order_id=order.id,
    )


def refund_recorded(db: Session, order: Order) -> MemberNotification:
    return add(
        db,
        member_id=order.member_id,
        kind="payment",
        title=f"Refund recorded for {order.order_no}",
        body=_REFUND_BODY,
        order_id=order.id,
    )


def credit_changed(db: Session, member_id: UUID, allowed: bool) -> MemberNotification:
    title, body = _CREDIT_ON if allowed else _CREDIT_OFF
    return add(db, member_id=member_id, kind="account", title=title, body=body)


# ---- readers ------------------------------------------------------------------------------------


def unread_count(db: Session, member_id: UUID) -> int:
    return db.scalar(
        select(func.count())
        .select_from(MemberNotification)
        .where(MemberNotification.member_id == member_id, MemberNotification.read_at.is_(None))
    ) or 0


def list_page(
    db: Session, member_id: UUID, *, limit: int, before: UUID | None
) -> dict[str, Any]:
    """The caller's rows newest first. ``before`` is the id of the last row already shown.

    Keyset paging on ``(created_at, id)``, so rows sharing a timestamp (two orders expired in one
    sweep) are neither repeated nor skipped. A cursor that is not the caller's gives 404.
    """
    stmt = select(MemberNotification).where(MemberNotification.member_id == member_id)
    if before is not None:
        cursor = db.scalar(
            select(MemberNotification).where(
                MemberNotification.id == before, MemberNotification.member_id == member_id
            )
        )
        if cursor is None:
            raise _not_found()
        stmt = stmt.where(
            tuple_(MemberNotification.created_at, MemberNotification.id)
            < tuple_(cursor.created_at, cursor.id)
        )
    rows = list(
        db.scalars(
            stmt.order_by(MemberNotification.created_at.desc(), MemberNotification.id.desc()).limit(
                limit + 1
            )
        )
    )
    more = len(rows) > limit
    items = rows[:limit]
    return {
        "items": items,
        "unread_count": unread_count(db, member_id),
        "next_before": items[-1].id if more and items else None,
    }


def mark_read(db: Session, member_id: UUID, ids: list[UUID] | None) -> int:
    """Mark the caller's rows read (all of them when ``ids`` is None). Returns the unread count.

    Any id that is not the caller's, or does not exist, gives 404 before anything is changed.
    """
    stmt = update(MemberNotification).where(
        MemberNotification.member_id == member_id, MemberNotification.read_at.is_(None)
    )
    if ids is not None:
        wanted = set(ids)
        owned = db.scalar(
            select(func.count())
            .select_from(MemberNotification)
            .where(MemberNotification.member_id == member_id, MemberNotification.id.in_(wanted))
        )
        if owned != len(wanted):
            raise _not_found()
        stmt = stmt.where(MemberNotification.id.in_(wanted))
    db.execute(
        stmt.values(read_at=func.now(), updated_at=func.now()).execution_options(
            synchronize_session=False
        )
    )
    db.commit()
    return unread_count(db, member_id)
