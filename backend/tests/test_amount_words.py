"""Indian money formatting and the amount in words (D-12). No database."""

from __future__ import annotations

from decimal import Decimal

import pytest

from app.services.amount_words import format_inr, rupees_in_words


@pytest.mark.parametrize(
    ("amount", "words"),
    [
        ("4914", "Rupees Four Thousand Nine Hundred Fourteen Only"),
        ("4914.00", "Rupees Four Thousand Nine Hundred Fourteen Only"),
        ("100.50", "Rupees One Hundred and Fifty Paise Only"),
        ("0.50", "Rupees Zero and Fifty Paise Only"),
        ("0.01", "Rupees Zero and One Paise Only"),
        ("0", "Rupees Zero Only"),
        ("1", "Rupees One Only"),
        ("19", "Rupees Nineteen Only"),
        ("20", "Rupees Twenty Only"),
        ("100", "Rupees One Hundred Only"),
        ("1011", "Rupees One Thousand Eleven Only"),
        ("100000", "Rupees One Lakh Only"),
        ("2500000", "Rupees Twenty Five Lakh Only"),
        ("10000000", "Rupees One Crore Only"),
        (
            "12345678",
            "Rupees One Crore Twenty Three Lakh Forty Five Thousand Six Hundred Seventy Eight Only",
        ),
        (
            "9999999999.99",
            "Rupees Nine Hundred Ninety Nine Crore Ninety Nine Lakh Ninety Nine Thousand "
            "Nine Hundred Ninety Nine and Ninety Nine Paise Only",
        ),
    ],
)
def test_rupees_in_words(amount, words):
    assert rupees_in_words(Decimal(amount)) == words


def test_the_largest_supported_amount_ends_in_paise():
    assert rupees_in_words(Decimal("9999999999.99")).endswith("and Ninety Nine Paise Only")


def test_the_amount_is_rounded_to_the_paisa_half_up():
    assert rupees_in_words(Decimal("0.005")) == "Rupees Zero and One Paise Only"
    assert rupees_in_words(Decimal("0.004")) == "Rupees Zero Only"


@pytest.mark.parametrize("bad", [Decimal("-1"), Decimal("NaN"), Decimal("Infinity")])
def test_words_refuse_negative_and_non_finite_amounts(bad):
    with pytest.raises(ValueError, match="amount"):
        rupees_in_words(bad)


def test_words_refuse_a_float():
    with pytest.raises(TypeError):
        rupees_in_words(4914.0)  # type: ignore[arg-type]


@pytest.mark.parametrize(
    ("amount", "text"),
    [
        ("123456.5", "₹1,23,456.50"),
        ("4914", "₹4,914.00"),
        ("999", "₹999.00"),
        ("0.05", "₹0.05"),
        ("0", "₹0.00"),
        ("1000", "₹1,000.00"),
        ("10000", "₹10,000.00"),
        ("100000", "₹1,00,000.00"),
        ("10000000", "₹1,00,00,000.00"),
        ("9999999999.99", "₹9,99,99,99,999.99"),
        ("-1234.5", "-₹1,234.50"),
    ],
)
def test_format_inr(amount, text):
    assert format_inr(Decimal(amount)) == text


def test_format_inr_rounds_half_up_and_refuses_a_float():
    assert format_inr(Decimal("1.005")) == "₹1.01"
    with pytest.raises(TypeError):
        format_inr(1.5)  # type: ignore[arg-type]
