"""Razorpay behind one interface: order creation and the two signature checks (D-02).

Plain ``httpx``, no Razorpay SDK. The key secret is read with ``get_secret_value()`` only where the
basic-auth header and the HMACs are built. Errors carry only the HTTP method, a path template and
the status code: never a key, a request or response body, or payment data.
"""

from __future__ import annotations

import hashlib
import hmac
import re
from decimal import Decimal
from typing import Protocol

import httpx
from pydantic import SecretStr

from app.core.config import Settings

ORDERS_URL = "https://api.razorpay.com/v1/orders"
ORDERS_TEMPLATE = "/v1/orders"
PAYMENTS_TEMPLATE = "/v1/orders/{order_id}/payments"
ORDER_ID_RE = re.compile(r"^order_[A-Za-z0-9]{6,40}$")
TIMEOUT_SECONDS = 10


class RazorpayError(Exception):
    """Razorpay refused or failed a request. The message never holds keys or payment data."""


class RazorpayGateway(Protocol):
    key_id: str

    def create_order(
        self, *, amount_paise: int, currency: str, receipt: str, notes: dict[str, str]
    ) -> dict:
        """Create a Razorpay order. The result holds at least ``id``, ``amount``, ``currency``
        and ``status``."""
        ...

    def order_payments(self, razorpay_order_id: str) -> list[dict]:
        """Every payment attempt Razorpay holds for the order, newest first. Each item is a dict
        with at least ``id``, ``status``, ``amount`` and ``currency``."""
        ...


class HttpRazorpay:
    """The real gateway: ``POST https://api.razorpay.com/v1/orders`` with HTTP basic auth."""

    def __init__(
        self, key_id: str, key_secret: str, client: httpx.Client | None = None
    ) -> None:
        self.key_id = key_id
        self._key_secret = key_secret
        self._client = client or httpx.Client(timeout=TIMEOUT_SECONDS)

    def create_order(
        self, *, amount_paise: int, currency: str, receipt: str, notes: dict[str, str]
    ) -> dict:
        payload = {
            "amount": amount_paise,
            "currency": currency,
            "receipt": receipt,
            "notes": notes,
        }
        try:
            response = self._client.post(
                ORDERS_URL,
                json=payload,
                auth=(self.key_id, self._key_secret),
                timeout=TIMEOUT_SECONDS,
            )
        except httpx.HTTPError as exc:
            raise RazorpayError(f"POST {ORDERS_TEMPLATE} failed: {type(exc).__name__}") from None
        if not response.is_success:
            raise RazorpayError(f"POST {ORDERS_TEMPLATE} failed with HTTP {response.status_code}")
        try:
            body = response.json()
            if not isinstance(body, dict) or not isinstance(body.get("id"), str):
                raise ValueError
        except ValueError:
            raise RazorpayError(f"POST {ORDERS_TEMPLATE} returned an unexpected body") from None
        return body

    def order_payments(self, razorpay_order_id: str) -> list[dict]:
        """``GET https://api.razorpay.com/v1/orders/{id}/payments`` with HTTP basic auth."""
        if not isinstance(razorpay_order_id, str) or not ORDER_ID_RE.fullmatch(
            razorpay_order_id
        ):
            raise RazorpayError(f"GET {PAYMENTS_TEMPLATE} refused a malformed order id")
        try:
            response = self._client.get(
                f"{ORDERS_URL}/{razorpay_order_id}/payments",
                auth=(self.key_id, self._key_secret),
                timeout=TIMEOUT_SECONDS,
            )
        except httpx.HTTPError as exc:
            raise RazorpayError(
                f"GET {PAYMENTS_TEMPLATE} failed: {type(exc).__name__}"
            ) from None
        if not response.is_success:
            raise RazorpayError(
                f"GET {PAYMENTS_TEMPLATE} failed with HTTP {response.status_code}"
            )
        try:
            body = response.json()
            items = body.get("items") if isinstance(body, dict) else None
            if not isinstance(items, list) or not all(isinstance(item, dict) for item in items):
                raise ValueError
        except ValueError:
            raise RazorpayError(f"GET {PAYMENTS_TEMPLATE} returned an unexpected body") from None
        return items


def build_razorpay(
    settings: Settings, client: httpx.Client | None = None
) -> RazorpayGateway | None:
    """The real gateway, or None while the key id or secret is not configured (D-04)."""
    if not settings.payments_configured:
        return None
    secret = settings.RAZORPAY_KEY_SECRET
    assert secret is not None and settings.RAZORPAY_KEY_ID is not None  # noqa: S101 - checked above
    return HttpRazorpay(settings.RAZORPAY_KEY_ID, secret.get_secret_value(), client)


def to_paise(amount: Decimal) -> int:
    """An exact rupee amount in paise. A value with sub-paisa digits is refused."""
    paise = amount * 100
    if paise != paise.to_integral_value():
        raise ValueError("amount has fractions of a paisa")
    return int(paise)


def _hmac_ok(message: bytes, signature: str | None, secret: SecretStr | None) -> bool:
    secret_value = secret.get_secret_value() if secret is not None else ""
    # Starlette decodes header values as latin-1; a non-ASCII value can never be a hex digest,
    # and compare_digest raises TypeError on non-ASCII str, so refuse it first (WR-04).
    if not secret_value or not signature or not signature.isascii():
        return False
    expected = hmac.new(secret_value.encode("utf-8"), message, hashlib.sha256).hexdigest()
    return hmac.compare_digest(expected.encode("ascii"), signature.encode("ascii"))


def checkout_signature_ok(
    order_id: str, payment_id: str, signature: str | None, key_secret: SecretStr | None
) -> bool:
    """The checkout page's proof: HMAC-SHA256 hex of ``"<order_id>|<payment_id>"`` (key secret)."""
    return _hmac_ok(f"{order_id}|{payment_id}".encode(), signature, key_secret)


def webhook_signature_ok(body: bytes, signature: str | None, secret: SecretStr | None) -> bool:
    """The webhook's proof: HMAC-SHA256 hex of the raw request body (webhook secret)."""
    return _hmac_ok(body, signature, secret)
