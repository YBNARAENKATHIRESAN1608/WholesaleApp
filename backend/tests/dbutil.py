"""Helpers for the throwaway test_ schemas used by the database tests.

Every function that creates, drops or migrates a schema checks the name first, so a test can
never touch ``public`` (or any schema holding real data).
"""

from __future__ import annotations

import re
import secrets
import time
from pathlib import Path

from alembic.config import Config
from sqlalchemy import Connection, text

from alembic import command

BACKEND_DIR = Path(__file__).resolve().parents[1]
SCHEMA_RE = re.compile(r"^test_[0-9]{10}_[0-9a-f]{6}$")
_SWEEP_PATTERN = "^test_[0-9]{10}_[0-9a-f]{6}$"


def new_schema_name(now: float | None = None) -> str:
    stamp = int(time.time() if now is None else now)
    return f"test_{stamp:010d}_{secrets.token_hex(3)}"


def schema_created_at(name: str) -> int:
    assert_test_schema(name)
    return int(name.split("_")[1])


def assert_test_schema(name: str) -> None:
    if not SCHEMA_RE.match(name):
        raise ValueError("Refusing to touch a schema that is not a timestamped test_ schema")


def create_schema(conn: Connection, name: str) -> None:
    assert_test_schema(name)
    conn.execute(text(f'CREATE SCHEMA "{name}"'))
    conn.commit()


def drop_schema(conn: Connection, name: str) -> None:
    assert_test_schema(name)
    conn.rollback()
    conn.execute(text(f'DROP SCHEMA IF EXISTS "{name}" CASCADE'))
    conn.commit()


def sweep_stale_schemas(conn: Connection, max_age_seconds: int = 3600) -> list[str]:
    """Drop test_ schemas older than ``max_age_seconds`` (leftovers from crashed runs)."""
    conn.rollback()
    names = [
        row[0]
        for row in conn.execute(
            text("SELECT nspname FROM pg_namespace WHERE nspname ~ :pattern"),
            {"pattern": _SWEEP_PATTERN},
        )
    ]
    cutoff = time.time() - max_age_seconds
    dropped = []
    for name in names:
        if schema_created_at(name) < cutoff:
            drop_schema(conn, name)
            dropped.append(name)
    return dropped


def _config(conn: Connection, schema: str, allowed_prefix: str | None) -> Config:
    assert_test_schema(schema)
    config = Config(str(BACKEND_DIR / "alembic.ini"))
    config.attributes["connection"] = conn
    config.attributes["schema"] = schema
    if allowed_prefix is not None:
        config.attributes["downgrade_allowed_prefix"] = allowed_prefix
    return config


def migrate(
    conn: Connection, schema: str, revision: str = "head", allowed_prefix: str | None = None
) -> None:
    config = _config(conn, schema, allowed_prefix)
    conn.rollback()  # alembic manages its own transaction on a connection with none open
    command.upgrade(config, revision)
    conn.commit()


def downgrade(
    conn: Connection, schema: str, revision: str = "base", allowed_prefix: str | None = None
) -> None:
    config = _config(conn, schema, allowed_prefix)
    conn.rollback()
    try:
        command.downgrade(config, revision)
    finally:
        conn.rollback()
    conn.commit()
