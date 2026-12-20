"""In-memory stand-ins so security tests run without a database."""

from __future__ import annotations

import uuid
from collections.abc import Callable
from dataclasses import dataclass
from typing import Any
from uuid import UUID

from app.services.notifications import AccountApprovedEvent, NewOrderEvent, StatusEvent
from app.services.profiles import Principal, get_profile_repository
from app.services.razorpay import RazorpayError


@dataclass
class FakeProfile:
    id: UUID
    username: str
    role: str = "member"
    business_name: str | None = None
    contact_name: str | None = None
    phone: str | None = None
    gstin: str | None = None
    address: str | None = None
    state: str | None = None
    state_code: str | None = None
    credit_allowed: bool = False
    is_active: bool = True
    must_change_password: bool = False


class InMemoryProfileRepository:
    """Implements ``ProfileRepository`` over a dict."""

    def __init__(self) -> None:
        self.profiles: dict[UUID, FakeProfile] = {}
        self.password_changed: list[UUID] = []

    def get_profile(self, user_id: UUID) -> FakeProfile | None:
        return self.profiles.get(user_id)

    def get_principal(self, user_id: UUID) -> Principal | None:
        profile = self.profiles.get(user_id)
        if profile is None:
            return None
        return Principal(
            user_id=profile.id,
            username=profile.username,
            role=profile.role,
            is_active=profile.is_active,
            must_change_password=profile.must_change_password,
        )

    def mark_password_changed(self, user_id: UUID) -> None:
        self.profiles[user_id].must_change_password = False
        self.password_changed.append(user_id)


def add_profile(
    repo: InMemoryProfileRepository,
    *,
    user_id: UUID | None = None,
    username: str,
    role: str = "member",
    is_active: bool = True,
    must_change_password: bool = False,
) -> UUID:
    user_id = user_id or uuid.uuid4()
    repo.profiles[user_id] = FakeProfile(
        id=user_id,
        username=username,
        role=role,
        is_active=is_active,
        must_change_password=must_change_password,
    )
    return user_id


def use_fake_repo(app, repo: InMemoryProfileRepository) -> None:
    app.dependency_overrides[get_profile_repository] = lambda: repo


class SpyAuthAdmin:
    """Wraps a real (local) ``AuthAdmin``: records calls and fails chosen methods on demand.

    ``calls`` holds ``"<method>:<user id or e-mail>"`` and never a password or a token.
    ``fail`` maps a method name to an exception instance that is raised INSTEAD of forwarding
    the call, for example ``{"update_password": AuthAdminError("boom")}``. Every Protocol method
    is forwarded generically, so a method added to the Protocol is covered without edits here.
    """

    def __init__(self, inner: Any, fail: dict[str, Exception] | None = None) -> None:
        self._inner = inner
        self.calls: list[str] = []
        self.fail: dict[str, Exception] = dict(fail or {})

    def __getattr__(self, name: str) -> Callable[..., Any]:
        target = getattr(self._inner, name)
        if not callable(target):
            return target

        def spy(*args: Any, **kwargs: Any) -> Any:
            # The first argument is a user id or an e-mail, except for revoke_other_sessions,
            # whose first argument is an access token and is therefore never recorded.
            label = "-" if name == "revoke_other_sessions" or not args else str(args[0])
            self.calls.append(f"{name}:{label}")
            if name in self.fail:
                raise self.fail[name]
            return target(*args, **kwargs)

        return spy

    def called(self, method: str) -> list[str]:
        return [call for call in self.calls if call.startswith(f"{method}:")]


class RecordingNotifier:
    """Stands in for ``Notifier``: records every event and never touches the network.

    ``fail=True`` makes every method raise, to prove a broken notification service is harmless
    (the real ``Notifier`` catches everything; the routers must not depend on that alone).
    """

    def __init__(self, *, fail: bool = False, email_configured: bool = False) -> None:
        self.fail = fail
        self.email_configured = email_configured
        self.new_orders: list[NewOrderEvent] = []
        self.status_changes: list[StatusEvent] = []
        self.approvals: list[AccountApprovedEvent] = []

    def _maybe_fail(self) -> None:
        if self.fail:
            raise RuntimeError("notification service is down")

    def order_placed(self, event: NewOrderEvent) -> None:
        self._maybe_fail()
        self.new_orders.append(event)

    def order_status_changed(self, event: StatusEvent) -> None:
        self._maybe_fail()
        self.status_changes.append(event)

    def account_approved(self, event: AccountApprovedEvent) -> None:
        self._maybe_fail()
        self.approvals.append(event)


class FakeRazorpay:
    """Stands in for the Razorpay gateway: records every order it is asked to create and never
    touches the network. ``fail=True`` makes ``create_order`` raise ``RazorpayError``;
    ``fail_reads=True`` makes ``order_payments`` raise it. ``attempts`` is what
    ``order_payments`` answers with."""

    def __init__(
        self, key_id: str = "rzp_test_fake", fail: bool = False, fail_reads: bool = False
    ) -> None:
        self.key_id = key_id
        self.fail = fail
        self.fail_reads = fail_reads
        self.orders_created: list[dict[str, Any]] = []
        self.attempts: list[dict[str, Any]] = []
        self.payments_asked: list[str] = []

    def create_order(
        self, *, amount_paise: int, currency: str, receipt: str, notes: dict[str, str]
    ) -> dict[str, Any]:
        if self.fail:
            raise RazorpayError("POST /v1/orders failed with HTTP 500")
        call = {
            "amount_paise": amount_paise,
            "currency": currency,
            "receipt": receipt,
            "notes": dict(notes),
        }
        self.orders_created.append(call)
        return {
            "id": f"order_FAKE{len(self.orders_created):04d}",
            "amount": amount_paise,
            "currency": currency,
            "receipt": receipt,
            "status": "created",
        }

    def order_payments(self, razorpay_order_id: str) -> list[dict[str, Any]]:
        self.payments_asked.append(razorpay_order_id)
        if self.fail_reads:
            raise RazorpayError("GET /v1/orders/{order_id}/payments failed with HTTP 500")
        return [dict(attempt) for attempt in self.attempts]


__all__ = [
    "FakeProfile",
    "FakeRazorpay",
    "InMemoryProfileRepository",
    "RecordingNotifier",
    "SpyAuthAdmin",
    "add_profile",
    "use_fake_repo",
]
