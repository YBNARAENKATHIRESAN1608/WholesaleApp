"""In-memory stand-ins so security tests run without a database."""

from __future__ import annotations

import uuid
from dataclasses import dataclass
from uuid import UUID

from app.services.profiles import Principal, get_profile_repository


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
