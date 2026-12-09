"""Paging, search escaping and sort allow-lists shared by every admin list route."""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass
from typing import Any, Generic, TypeVar

from fastapi import Query
from pydantic import BaseModel
from sqlalchemy import ColumnElement, Select, func, select
from sqlalchemy.orm import Session

from app.core.errors import ApiError

T = TypeVar("T")

MAX_PAGE = 10_000
MAX_PAGE_SIZE = 100


@dataclass(frozen=True)
class PageParams:
    page: int
    page_size: int

    @property
    def offset(self) -> int:
        return (self.page - 1) * self.page_size


def make_page_params(default_size: int) -> Callable[..., PageParams]:
    """A FastAPI dependency reading ``page`` and ``page_size`` with the given default size."""

    def dependency(
        page: int = Query(1, ge=1, le=MAX_PAGE),
        page_size: int = Query(default_size, ge=1, le=MAX_PAGE_SIZE),
    ) -> PageParams:
        return PageParams(page=page, page_size=page_size)

    return dependency


page_params = make_page_params(25)
small_page_params = make_page_params(10)
member_page_params = make_page_params(20)


class Page(BaseModel, Generic[T]):
    items: list[T]
    page: int
    page_size: int
    total: int


def paginate(
    session: Session, stmt: Select, params: PageParams, to_item: Callable[[Any], T]
) -> Page[T]:
    """Count the rows ``stmt`` selects, then fetch one page of them.

    ``stmt`` must already carry a deterministic ORDER BY. ``to_item`` receives each row (the
    ORM object for a single-entity select, a Row for a multi-column one).
    """
    total = session.scalar(select(func.count()).select_from(stmt.order_by(None).subquery())) or 0
    rows = session.execute(stmt.limit(params.page_size).offset(params.offset)).all()
    single = len(stmt.column_descriptions) == 1  # select(Profile): unwrap the one-column Row
    items = [to_item(row[0] if single else row) for row in rows]
    return Page(items=items, page=params.page, page_size=params.page_size, total=total)


def like_escape(text: str) -> str:
    """Escape ``\\``, ``%`` and ``_`` so user text is matched literally (use escape="\\\\")."""
    return text.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


def parse_sort(
    value: str | None,
    allowed: dict[str, ColumnElement],
    default: str,
    *,
    tiebreaker: ColumnElement | None = None,
) -> list[ColumnElement]:
    """Turn ``name`` or ``-name`` into ORDER BY clauses, from an allow-list only.

    The key is looked up in ``allowed`` and never interpolated. A unique ``id`` tiebreaker
    keeps paging stable; it is taken from the class of the first allowed column unless given.
    """
    raw = (value or default).strip()
    descending = raw.startswith("-")
    key = raw[1:] if descending else raw
    column = allowed.get(key)
    if column is None:
        raise ApiError(422, "Unknown sort", "validation_error")
    if tiebreaker is None:
        owner = getattr(next(iter(allowed.values())), "class_", None)
        tiebreaker = getattr(owner, "id", None)
    clauses = [column.desc() if descending else column.asc()]
    if tiebreaker is not None:
        clauses.append(tiebreaker.asc())
    return clauses
