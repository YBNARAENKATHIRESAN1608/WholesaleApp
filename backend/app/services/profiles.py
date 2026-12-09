"""Profile access. ``Principal`` is what the rest of the API knows about the caller."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Protocol
from uuid import UUID

from fastapi import Depends
from sqlalchemy import func, update
from sqlalchemy.orm import Session

from app.core.db import get_db
from app.models import Profile


@dataclass(frozen=True)
class Principal:
    user_id: UUID
    username: str
    role: str
    is_active: bool
    must_change_password: bool


class ProfileRepository(Protocol):
    def get_principal(self, user_id: UUID) -> Principal | None: ...

    def get_profile(self, user_id: UUID) -> Profile | None: ...

    def mark_password_changed(self, user_id: UUID) -> None: ...


class DbProfileRepository:
    def __init__(self, session: Session) -> None:
        self._session = session

    def get_profile(self, user_id: UUID) -> Profile | None:
        return self._session.get(Profile, user_id)

    def get_principal(self, user_id: UUID) -> Principal | None:
        profile = self.get_profile(user_id)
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
        now = func.now()
        self._session.execute(
            update(Profile)
            .where(Profile.id == user_id)
            .values(must_change_password=False, password_changed_at=now, updated_at=now)
        )
        self._session.commit()


def get_profile_repository(db: Session = Depends(get_db)) -> ProfileRepository:
    return DbProfileRepository(db)
