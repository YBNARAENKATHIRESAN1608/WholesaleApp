"""Print the migration status of the configured database schema.

Usage (from the repo root, PowerShell or Git Bash):
    backend/.venv/Scripts/python backend/scripts/db_status.py [--expect-head]

Prints one line: schema=<s> current=<rev|none> head=<rev> profiles_oid=<oid|none>
Never prints the database URL. With --expect-head the exit code is 1 unless the database is
at the head revision.
"""

import argparse
import sys
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from alembic.config import Config  # noqa: E402
from alembic.script import ScriptDirectory  # noqa: E402
from sqlalchemy import text  # noqa: E402
from sqlalchemy.pool import NullPool  # noqa: E402

from app.core.config import get_settings  # noqa: E402
from app.core.db import make_engine  # noqa: E402


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--expect-head", action="store_true", help="exit 1 unless at head")
    args = parser.parse_args()

    settings = get_settings()
    if not settings.DATABASE_URL:
        print("DATABASE_URL is not set (see backend/.env.example)", file=sys.stderr)
        return 2
    schema = settings.DB_SCHEMA

    head = ScriptDirectory.from_config(Config(str(BACKEND_DIR / "alembic.ini"))).get_current_head()

    engine = make_engine(settings.DATABASE_URL, schema, poolclass=NullPool)
    try:
        with engine.connect() as conn:
            table = conn.execute(
                text("SELECT to_regclass(:name)::oid"), {"name": f'"{schema}".alembic_version'}
            ).scalar_one()
            current = None
            if table is not None:
                current = conn.execute(
                    text(f'SELECT version_num FROM "{schema}".alembic_version')  # noqa: S608
                ).scalar_one_or_none()
            profiles_oid = conn.execute(
                text("SELECT to_regclass(:name)::oid"), {"name": f'"{schema}".profiles'}
            ).scalar_one()
    finally:
        engine.dispose()

    print(
        f"schema={schema} current={current or 'none'} head={head} "
        f"profiles_oid={profiles_oid if profiles_oid is not None else 'none'}"
    )
    if args.expect_head and current != head:
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
