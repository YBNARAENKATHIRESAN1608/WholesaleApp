"""Database engine and per-request session dependency."""

from __future__ import annotations

from collections.abc import Iterator
from typing import Any

from fastapi import Request
from sqlalchemy import Engine, create_engine, event
from sqlalchemy.engine import make_url
from sqlalchemy.orm import Session

from app.core.config import SCHEMA_NAME_RE


def make_engine(url: str, schema: str, **engine_kwargs: Any) -> Engine:
    """Create an engine whose every connection uses ``schema`` first on the search_path.

    Works with the Supabase session pooler (port 5432). The transaction pooler is not
    supported because the search_path is set per connection, and prepared statements are
    switched off (``prepare_threshold=None``) so pooled connections stay safe.
    """
    if not SCHEMA_NAME_RE.match(schema):
        raise ValueError("Invalid schema name")

    connect_args: dict[str, Any] = {"prepare_threshold": None}
    if "sslmode" not in make_url(url).query:
        connect_args["sslmode"] = "require"
    connect_args.update(engine_kwargs.pop("connect_args", {}))

    options: dict[str, Any] = {
        "pool_pre_ping": True,
        "pool_size": 5,
        "max_overflow": 2,
        "pool_recycle": 300,
        "connect_args": connect_args,
    }
    options.update(engine_kwargs)
    if "poolclass" in engine_kwargs:
        # NullPool and friends do not accept the queue-pool sizing arguments.
        for name in ("pool_size", "max_overflow"):
            if name not in engine_kwargs:
                options.pop(name, None)

    engine = create_engine(url, **options)

    @event.listens_for(engine, "connect")
    def _set_search_path(dbapi_connection: Any, _record: Any) -> None:
        cursor = dbapi_connection.cursor()
        try:
            cursor.execute(f'SET search_path TO "{schema}", extensions')
        finally:
            cursor.close()
        dbapi_connection.commit()

    return engine


def get_db(request: Request) -> Iterator[Session]:
    """Yield a session bound to this request; closed (and rolled back) afterwards."""
    factory = getattr(request.app.state, "sessionmaker", None)
    if factory is None:
        # Replaced by ApiError(503, "db_unavailable") once app.core.errors exists.
        raise RuntimeError("Database not configured")
    with factory() as session:
        yield session
