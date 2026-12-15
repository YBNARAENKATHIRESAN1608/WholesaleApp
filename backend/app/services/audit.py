"""Audit-log write helper. Every admin change from Phase 2 on records one row (D-02).

``record`` only adds the row to the session: the caller's single commit makes the change and its
audit row atomic. Never pass a password or temporary password in; any detail key that looks
secret is dropped as a second line of defence.
"""

from __future__ import annotations

from datetime import date, datetime
from decimal import Decimal
from typing import Any
from uuid import UUID

from sqlalchemy.orm import Session

from app.models.engagement import AuditLog
from app.services.audit_actions import AUDIT_ACTIONS

SECRET_KEY_PARTS = ("password", "token", "secret")


def _clean(value: Any) -> Any:
    """Drop secret-looking keys and make the value JSON-safe."""
    if isinstance(value, dict):
        return {
            str(key): _clean(item)
            for key, item in value.items()
            if not any(part in str(key).lower() for part in SECRET_KEY_PARTS)
        }
    if isinstance(value, (list, tuple, set, frozenset)):
        return [_clean(item) for item in value]
    if isinstance(value, Decimal):
        return str(value)
    if isinstance(value, UUID):
        return str(value)
    if isinstance(value, (datetime, date)):
        return value.isoformat()
    return value


def record(
    session: Session,
    actor_id: UUID | None,
    action: str,
    entity_type: str,
    entity_id: str | None,
    details: dict | None = None,
) -> AuditLog:
    if action not in AUDIT_ACTIONS:
        raise ValueError(f"unknown audit action {action!r}: add it to AUDIT_ACTIONS")
    entry = AuditLog(
        actor_id=actor_id,
        action=action,
        entity_type=entity_type,
        entity_id=entity_id,
        details=_clean(details) if details else {},
    )
    session.add(entry)
    return entry


def changed_fields(before: dict, after: dict) -> dict:
    """``{"changed": {field: [old, new]}}`` for every key whose value differs."""
    changed = {
        key: [_clean(before.get(key)), _clean(after.get(key))]
        for key in after
        if before.get(key) != after.get(key)
    }
    return {"changed": _clean(changed)}
