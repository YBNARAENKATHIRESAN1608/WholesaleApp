"""Indian money formatting for invoices: lakh and crore grouping and the amount in words (D-12).

``format_inr(Decimal("123456.5"))`` is ``"₹1,23,456.50"``. ``rupees_in_words(Decimal("4914"))`` is
``"Rupees Four Thousand Nine Hundred Fourteen Only"``. Both take a ``Decimal`` and round to the
paisa half-up, so a float never decides a printed amount.
"""

from __future__ import annotations

from decimal import ROUND_HALF_UP, Decimal

from app.services.money import CENT

RUPEE = "₹"

_ONES = (
    "Zero", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten",
    "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen",
    "Nineteen",
)  # fmt: skip
_TENS = ("", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety")


def _to_paise(amount: Decimal) -> int:
    if not isinstance(amount, Decimal):
        raise TypeError("amount must be a Decimal")
    if not amount.is_finite():
        raise ValueError("amount must be a finite number")
    paise = int((amount.quantize(CENT, rounding=ROUND_HALF_UP) * 100).to_integral_value())
    if paise < 0:
        raise ValueError("amount must not be negative")
    return paise


def _below_hundred(number: int) -> str:
    if number < 20:
        return _ONES[number]
    tens, ones = divmod(number, 10)
    return _TENS[tens] if ones == 0 else f"{_TENS[tens]} {_ONES[ones]}"


def _below_thousand(number: int) -> str:
    hundreds, rest = divmod(number, 100)
    parts = []
    if hundreds:
        parts.append(f"{_ONES[hundreds]} Hundred")
    if rest:
        parts.append(_below_hundred(rest))
    return " ".join(parts)


def _number_in_words(number: int) -> str:
    """A whole number in the Indian system: ..., Thousand, Lakh, Crore (Crore repeats above 99)."""
    if number == 0:
        return _ONES[0]
    crores, rest = divmod(number, 10_000_000)
    lakhs, rest = divmod(rest, 100_000)
    thousands, rest = divmod(rest, 1000)
    parts = []
    if crores:
        parts.append(f"{_number_in_words(crores)} Crore")
    if lakhs:
        parts.append(f"{_below_hundred(lakhs)} Lakh")
    if thousands:
        parts.append(f"{_below_hundred(thousands)} Thousand")
    if rest:
        parts.append(_below_thousand(rest))
    return " ".join(parts)


def rupees_in_words(amount: Decimal) -> str:
    """``Rupees Four Thousand Nine Hundred Fourteen Only``, or ``... and Fifty Paise Only``."""
    paise_total = _to_paise(amount)
    rupees, paise = divmod(paise_total, 100)
    words = _number_in_words(rupees)
    if paise:
        return f"Rupees {words} and {_below_hundred(paise)} Paise Only"
    return f"Rupees {words} Only"


def _group_indian(digits: str) -> str:
    """``"123456"`` -> ``"1,23,456"``: the last three digits, then pairs."""
    if len(digits) <= 3:
        return digits
    head, tail = digits[:-3], digits[-3:]
    pairs = []
    while len(head) > 2:
        pairs.append(head[-2:])
        head = head[:-2]
    if head:
        pairs.append(head)
    return ",".join(reversed(pairs)) + "," + tail


def format_inr(amount: Decimal) -> str:
    """``₹1,23,456.50``: Indian grouping, always two decimals, a minus sign before the rupee."""
    if not isinstance(amount, Decimal):
        raise TypeError("amount must be a Decimal")
    if not amount.is_finite():
        raise ValueError("amount must be a finite number")
    value = amount.quantize(CENT, rounding=ROUND_HALF_UP)
    sign = "-" if value < 0 else ""
    whole, _, fraction = f"{abs(value):f}".partition(".")
    return f"{sign}{RUPEE}{_group_indian(whole)}.{fraction.ljust(2, '0')}"
