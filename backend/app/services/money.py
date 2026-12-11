"""Money arithmetic shared by the cart and orders. ``Decimal`` only: no float anywhere (D-05).

GST is rounded half-up to the paisa on every line, so a cart and the order placed from it agree to
the paisa and the totals are plain sums of line values.
"""

from __future__ import annotations

from decimal import ROUND_HALF_UP, Decimal

CENT = Decimal("0.01")


def line_amounts(
    price: Decimal, quantity: int, gst_rate: Decimal
) -> tuple[Decimal, Decimal, Decimal]:
    """Return ``(subtotal, gst, total)`` for one line: price excludes GST, rate is a percentage."""
    subtotal = (price * quantity).quantize(CENT)
    gst = (subtotal * gst_rate / Decimal(100)).quantize(CENT, rounding=ROUND_HALF_UP)
    return subtotal, gst, subtotal + gst
