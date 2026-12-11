"""One-off live fix of the demo member's GSTIN (Phase 3, D-23).

Usage, from the repo root (PowerShell or Git Bash):
    backend/.venv/Scripts/python backend/scripts/fix_demo_gstin.py          # fix, safe to repeat
    backend/.venv/Scripts/python backend/scripts/fix_demo_gstin.py --check  # read only

The first seed gave the demo member ``ramesh`` a GSTIN whose check letter is wrong. The member
form now refuses such numbers, so the live row is corrected once. The change is guarded: the row
is touched only while the username is ``ramesh`` AND the GSTIN is still the exact old seed
value. A second run finds nothing and changes nothing. One audit row records the change.

Only fixed lines are printed: never the database address, a password or any row.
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
from app.services.gst_states import gstin_checksum_ok  # noqa: E402

OLD = "33ABCDE1234F1Z5"
NEW = "33ABCDE1234F1Z7"
USERNAME = "ramesh"


def fix(session: Session) -> bool:
    """Change the demo member's GSTIN from OLD to NEW. True when exactly one row changed."""
    assert gstin_checksum_ok(NEW)  # noqa: S101 - the new number must itself be valid
    row = session.execute(
        text(
            "UPDATE profiles SET gstin = :new, updated_at = now() "
            "WHERE username = :username AND gstin = :old RETURNING id"
        ),
        {"new": NEW, "old": OLD, "username": USERNAME},
    ).first()
    if row is None:
        session.rollback()
        return False
    audit.record(
        session,
        None,
        "member.gstin_fix",
        "profile",
        str(row[0]),
        {"username": USERNAME, "gstin": [OLD, NEW]},
    )
    session.commit()
    return True


def old_value_count(session: Session) -> int:
    """How many demo rows still hold the old value. Read only."""
    count = session.execute(
        text("SELECT count(*) FROM profiles WHERE username = :username AND gstin = :old"),
        {"old": OLD, "username": USERNAME},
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
                    print("Demo member GSTIN check: no old seed value left.")
                    return 0
                print("Demo member GSTIN check: the old seed value is still there.")
                return 1
            if fix(session):
                print("Fixed the demo member's GSTIN (1 row).")
            else:
                print("Nothing to do: the demo member's GSTIN is not the old seed value.")
            return 0
    finally:
        engine.dispose()


if __name__ == "__main__":
    sys.exit(main())
