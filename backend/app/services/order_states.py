"""The order status table (D-09): the one place that says which status may follow which.

Members may only cancel, and only while the order is still ``placed``. The admin panel (Phase 3
admin plans) uses the full table and shows ``allowed_next`` instead of copying it.
"""

from __future__ import annotations

from app.core.errors import ApiError

TRANSITIONS: dict[str, tuple[str, ...]] = {
    "placed": ("confirmed", "cancelled"),
    "confirmed": ("packed", "cancelled"),
    "packed": ("dispatched",),
    "dispatched": ("delivered",),
    "delivered": (),
    "cancelled": (),
}

# The timeline column set when an order enters a status (each status is entered once).
TIMESTAMP_FIELD: dict[str, str] = {
    "confirmed": "confirmed_at",
    "packed": "packed_at",
    "dispatched": "dispatched_at",
    "delivered": "delivered_at",
    "cancelled": "cancelled_at",
}


def allowed_next(status: str, *, as_admin: bool) -> tuple[str, ...]:
    following = TRANSITIONS.get(status, ())
    if as_admin:
        return following
    # A member can only cancel, and only a placed order.
    return ("cancelled",) if status == "placed" else ()


def check_transition(current: str, target: str, *, as_admin: bool) -> None:
    if target not in allowed_next(current, as_admin=as_admin):
        raise ApiError(
            409, "This order cannot be changed that way now", "invalid_transition"
        )
