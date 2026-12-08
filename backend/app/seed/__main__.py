"""Command line entry point of the seed (use ``backend/scripts/seed.py`` from the repo root).

Generated initial passwords are appended to ``SEED_PASSWORDS_FILE`` (outside the repository),
flushed and fsynced BEFORE the matching auth account is created, so a crash can never leave an
account whose password nobody knows. Nothing printed by this program contains a password, key
or database URL.

Lines in the password file: ``<UTC timestamp>  <KIND>  <email>[  <password>]``

* ``PENDING``  a password was generated and is about to be (or was just) set on the account.
               It is only valid once a later CREATED, LINKED or RESET line for that e-mail
               confirms it; after an interrupted run the newest PENDING password is the one the
               account was created with.
* ``CREATED``  the account and its profile were committed.
* ``LINKED``   the auth account already existed (an interrupted run); its profile was added.
* ``RESET``    ``--reset-password`` replaced the password with the newest PENDING one. The
               account is marked "must change password" (committed) before its password changes.
"""

from __future__ import annotations

import argparse
import os
import secrets
import sys
from collections.abc import Callable, Sequence
from datetime import UTC, datetime
from pathlib import Path

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import Settings, get_settings
from app.core.db import make_engine
from app.models import Profile
from app.seed import seed
from app.services.auth_admin import build_auth_admin, member_email

_RECOVERY_HINT = (
    "Re-run the seed: it links any account that was already created, and the newest PENDING "
    "password in the passwords file for that e-mail is the valid one. If a password is lost, "
    "run seed.py --reset-password USERNAME."
)


def _password_recorder(path: Path) -> Callable[..., None]:
    def record(kind: str, email: str, password: str | None = None) -> None:
        """Append one line and make sure it is on disk before returning."""
        path.parent.mkdir(parents=True, exist_ok=True)
        stamp = datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ")
        parts = [stamp, kind, email] + ([password] if password else [])
        fd = os.open(path, os.O_WRONLY | os.O_APPEND | os.O_CREAT, 0o600)
        with os.fdopen(fd, "a", encoding="utf-8", newline="\n") as handle:
            handle.write("  ".join(parts) + "\n")
            handle.flush()
            os.fsync(handle.fileno())

    return record


def _configured_password(settings: Settings, username: str) -> str | None:
    secret = {
        "ramesh": settings.SEED_MEMBER_TEMP_PASSWORD,
        "admin": settings.SEED_ADMIN_PASSWORD,
    }.get(username)
    value = secret.get_secret_value() if secret is not None else ""
    return value or None


def _short(exc: Exception) -> str:
    lines = str(exc).splitlines()
    return f"{type(exc).__name__}: {lines[0][:200]}" if lines else type(exc).__name__


def _run_seed(settings: Settings, record: Callable[..., None]) -> int:
    engine = make_engine(settings.DATABASE_URL, settings.DB_SCHEMA)
    generated = False

    def password_for(username: str) -> str:
        nonlocal generated
        configured = _configured_password(settings, username)
        if configured is not None:
            return configured  # the owner already knows it; nothing is written
        password = secrets.token_urlsafe(12)
        record("PENDING", member_email(username), password)
        generated = True
        return password

    try:
        auth_admin = build_auth_admin(settings)
        with Session(engine) as session:
            try:
                report = seed(session, auth_admin, password_for=password_for)
                session.commit()
            except Exception as exc:
                session.rollback()
                print(f"Seed failed ({_short(exc)}); nothing was committed.")
                print(_RECOVERY_HINT)
                return 1
    finally:
        engine.dispose()

    for username in report.created_users:
        record("CREATED", member_email(username))
    for username in report.linked_users:
        record("LINKED", member_email(username))

    for table, count in report.counts().items():
        print(f"{table}: {count} new")
    if report.created_users:
        print("Accounts created: " + ", ".join(report.created_users))
    if report.linked_users:
        print("Accounts linked: " + ", ".join(report.linked_users))
    if generated:
        print(f"Initial passwords appended to {settings.SEED_PASSWORDS_FILE}")
    else:
        print("No new passwords")
    return 0


def _run_reset(settings: Settings, record: Callable[..., None], username: str) -> int:
    engine = make_engine(settings.DATABASE_URL, settings.DB_SCHEMA)
    try:
        auth_admin = build_auth_admin(settings)
        with Session(engine) as session:
            profile = session.scalar(select(Profile).where(Profile.username == username))
            if profile is None:
                print(f"No profile named '{username}'; nothing changed.")
                return 1
            email = member_email(username)
            new_password = secrets.token_urlsafe(12)
            # The flag is committed BEFORE the password changes (WR-10). If the commit fails,
            # nothing changed. If the password change fails afterwards, the member keeps the
            # old password and just has to choose a new one at next sign-in (fail closed).
            # The reverse order could leave a new owner-known password that is never replaced.
            try:
                profile.must_change_password = True
                session.commit()
            except Exception as exc:
                session.rollback()
                print(f"Password reset failed ({_short(exc)}); nothing was changed.")
                return 1
            try:
                record("PENDING", email, new_password)  # on disk before the password changes
                auth_admin.update_password(profile.id, new_password)
            except Exception as exc:
                print(
                    f"Password reset failed ({_short(exc)}). The account is marked 'must "
                    "change password'; its old password was not replaced."
                )
                print(_RECOVERY_HINT)
                return 1
    finally:
        engine.dispose()
    record("RESET", email)
    print(f"Password for '{username}' reset; they must change it at next sign-in.")
    print(f"New password appended to {settings.SEED_PASSWORDS_FILE}")
    return 0


def main(settings: Settings | None = None, argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Load the demo catalogue and accounts.")
    parser.add_argument(
        "--reset-password",
        metavar="USERNAME",
        help="generate a new password for this account (recorded in the passwords file)",
    )
    args = parser.parse_args(argv)
    settings = settings or get_settings()

    if settings.ENV == "production":
        print("Refusing to run: the demo seed never runs when ENV=production.")
        return 2
    if not settings.DATABASE_URL:
        print("DATABASE_URL is not set (see backend/.env.example).")
        return 2

    record = _password_recorder(Path(settings.SEED_PASSWORDS_FILE))
    if args.reset_password:
        return _run_reset(settings, record, args.reset_password)
    return _run_seed(settings, record)


if __name__ == "__main__":
    sys.exit(main())
