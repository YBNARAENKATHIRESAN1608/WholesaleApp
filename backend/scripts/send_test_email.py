"""Send one test e-mail to check the SMTP settings in backend/.env (owner tool, once).

Usage, from the repo root (PowerShell or Git Bash):
    backend/.venv/Scripts/python backend/scripts/send_test_email.py --to you@example.com

It prints one of three fixed messages and never a host, user name, password or address. Exit
code 0 means the message was handed to the mail server; 1 means it was not.
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path
from typing import Any

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.core.config import get_settings  # noqa: E402
from app.services.notifications import build_email_sender  # noqa: E402

SUBJECT = "Wholesale test e-mail"
BODY = "This is a test e-mail from the wholesale API. If you can read it, SMTP works.\n"


def main(argv: list[str] | None = None, settings: Any = None) -> int:
    """Send the test e-mail. ``settings`` is for tests; by default backend/.env is read."""
    parser = argparse.ArgumentParser(description="Send one test e-mail through the SMTP settings.")
    parser.add_argument("--to", required=True, help="the address that should receive the e-mail")
    args = parser.parse_args(argv)

    if settings is None:
        try:
            settings = get_settings()
        except Exception as exc:  # the message can hold input values, so print the type only
            print(f"Sending failed ({type(exc).__name__}).")
            return 1

    if not settings.smtp_configured:
        print("E-mail is not set up (SMTP settings are missing in backend/.env).")
        return 1
    try:
        build_email_sender(settings).send(args.to, SUBJECT, BODY)
    except Exception as exc:  # noqa: BLE001 - print the class only: messages can hold addresses
        print(f"Sending failed ({type(exc).__name__}).")
        return 1
    print("Test e-mail sent.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
