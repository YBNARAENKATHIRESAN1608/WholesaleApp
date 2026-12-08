"""Alembic environment.

Runs against Settings (backend/.env) or, in tests, against a connection and schema supplied
through ``config.attributes``. It never configures Python logging, so the redacting log
formatter installed by the application survives. Downgrades are refused for every schema whose
name does not start with ``test_``.
"""

import sys
from pathlib import Path

from sqlalchemy.pool import NullPool

from alembic import command, context

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

import app.models  # noqa: E402, F401  (registers every table on Base.metadata)
from app.core.config import get_settings  # noqa: E402
from app.core.db import make_engine  # noqa: E402
from app.core.dbsecurity import TEST_SCHEMA_PREFIX, assert_downgrade_allowed  # noqa: E402
from app.models import Base  # noqa: E402

config = context.config

schema = config.attributes.get("schema") or get_settings().DB_SCHEMA
allowed_prefix = config.attributes.get("downgrade_allowed_prefix", TEST_SCHEMA_PREFIX)


def _on_version_apply(*, step, **_kwargs) -> None:
    """Called after every applied step; a refused downgrade raises and rolls everything back."""
    if not step.is_upgrade:
        assert_downgrade_allowed(schema, allowed_prefix=allowed_prefix)


def _configure_and_run(connection) -> None:
    context.configure(
        connection=connection,
        target_metadata=Base.metadata,
        version_table_schema=schema,
        on_version_apply=_on_version_apply,
    )
    with context.begin_transaction():
        context.run_migrations()


def run_migrations_online() -> None:
    cmd_opts = getattr(config, "cmd_opts", None)
    cmd = getattr(cmd_opts, "cmd", None)
    if cmd and cmd[0] is command.downgrade:
        # Fail before connecting when the CLI is asked to downgrade a protected schema.
        assert_downgrade_allowed(schema, allowed_prefix=allowed_prefix)

    supplied = config.attributes.get("connection")
    if supplied is not None:
        _configure_and_run(supplied)
        return

    url = get_settings().DATABASE_URL
    if not url:
        raise RuntimeError("DATABASE_URL is not set (see backend/.env.example)")
    engine = make_engine(url, schema, poolclass=NullPool)
    try:
        with engine.connect() as connection:
            _configure_and_run(connection)
    finally:
        engine.dispose()


if context.is_offline_mode():
    raise RuntimeError("Offline migrations are not supported; run against a database.")
run_migrations_online()
