"""Order and invoice numbers: one gap-free counter per kind and Indian financial year (D-07, D-21).

The counter row is bumped with one upsert inside the caller's transaction. The row lock is held
until that transaction ends, so concurrent placements queue on it, and a rollback rolls the
counter back too, so a refused placement leaves no gap. A Postgres SEQUENCE is the wrong tool for
this: ``nextval`` is not transactional.
"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta, timezone

from sqlalchemy import func
from sqlalchemy.dialects import postgresql
from sqlalchemy.orm import Session

from app.models.commerce import NumberCounter

IST = timezone(timedelta(hours=5, minutes=30))  # India has no daylight saving; no zoneinfo needed


def financial_year(at: datetime) -> tuple[int, str]:
    """The Indian financial year (April to March, in IST) of ``at``: ``(2026, "2026-27")``."""
    moment = at.replace(tzinfo=UTC) if at.tzinfo is None else at
    local = moment.astimezone(IST)
    start = local.year if local.month >= 4 else local.year - 1
    return start, f"{start}-{(start + 1) % 100:02d}"


def next_number(db: Session, kind: str, at: datetime) -> int:
    """The next number of ``kind`` in the financial year of ``at``. The caller commits."""
    _, label = financial_year(at)
    stmt = postgresql.insert(NumberCounter).values(kind=kind, financial_year=label, last_seq=1)
    stmt = stmt.on_conflict_do_update(
        index_elements=["kind", "financial_year"],
        set_={"last_seq": NumberCounter.last_seq + 1, "updated_at": func.now()},
    ).returning(NumberCounter.last_seq)
    return db.execute(stmt).scalar_one()


def format_order_no(start_year: int, seq: int) -> str:
    """``ORD/26-27/00001``."""
    return f"ORD/{start_year % 100:02d}-{(start_year + 1) % 100:02d}/{seq:05d}"
