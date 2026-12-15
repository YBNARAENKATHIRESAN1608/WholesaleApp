"""One-off live fix of the invoice prefix (Phase 4, owner decision 2026-12-11).

Usage, from the repo root (PowerShell or Git Bash):
    backend/.venv/Scripts/python backend/scripts/fix_invoice_prefix.py         # safe to repeat
    backend/.venv/Scripts/python backend/scripts/fix_invoice_prefix.py --check  # read only

Migration 0005 adds a database rule: the invoice prefix is 1 to 5 capital letters or digits. The
live Settings row held the test value "INVJIHJJIH" from Phase 2 testing, so the migration refused to
run. The owner chose "INV". The change is guarded: the row is touched only while the prefix is
still exactly the old value. A second run finds nothing and changes nothing. One audit row records
the change with the same action the Settings screen writes ("settings.update").

Only fixed lines are printed: never the database address, a password or any other row data.
"""

from __future__ import annotations

import sys
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from sqlalchemy import text  # noqa: E402
from sqlalchemy.orm import Session  # noqa: E402

from app.core.config import get_settings  # noqa: E402
from app.core.db import make_engine  # noqa: E402
from app.services import audit  # noqa: E402

OLD = "INVJIHJJIH"
NEW = "INV"


def fix(session: Session) -> bool:
    """Change the prefix from OLD to NEW. True when exactly one row changed."""
    row = session.execute(
        text(
            "UPDATE business_settings SET invoice_prefix = :new, updated_at = now() "
            "WHERE invoice_prefix = :old RETURNING id"
        ),
        {"new": NEW, "old": OLD},
    ).first()
    if row is None:
        session.rollback()
        return False
    audit.record(
        session,
        None,
        "settings.update",
        "business_settings",
        str(row[0]),
        {"invoice_prefix": [OLD, NEW], "reason": "owner chose INV before migration 0005"},
    )
    session.commit()
    return True


def old_value_count(session: Session) -> int:
    """How many rows still hold the old value. Read only."""
    count = session.execute(
        text("SELECT count(*) FROM business_settings WHERE invoice_prefix = :old"), {"old": OLD}
    ).scalar_one()
    session.rollback()
    return int(count)


def main(argv: list[str] | None = None) -> int:
    args = sys.argv[1:] if argv is None else argv
    check_only = "--check" in args
    settings = get_settings()
    if not settings.DATABASE_URL:
        print("DATABASE_URL is not set (see backend/.env.example)", file=sys.stderr)
        return 1
    engine = make_engine(settings.DATABASE_URL, settings.DB_SCHEMA)
    try:
        with Session(engine) as session:
            if check_only:
                if old_value_count(session) == 0:
                    print("Invoice prefix check: the old test value is gone.")
                    return 0
                print("Invoice prefix check: the old test value is still there.")
                return 1
            if fix(session):
                print("Changed the invoice prefix to INV (1 row).")
            else:
                print("Nothing to do: the invoice prefix is not the old test value.")
            return 0
    finally:
        engine.dispose()


if __name__ == "__main__":
    sys.exit(main())
