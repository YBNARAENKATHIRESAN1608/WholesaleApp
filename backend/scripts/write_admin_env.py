"""Write admin/.env.local so the admin panel can talk to Supabase and the API on this computer.

Usage, from the repo root (PowerShell or Git Bash), once:
    backend/.venv/Scripts/python backend/scripts/write_admin_env.py

Only PUBLIC values are copied from the backend settings: the Supabase project URL and the
anon/publishable key, plus the local API address. The key is checked against an allow-list: it
must be a publishable key (``sb_publishable_...``) or a JWT whose ``role`` claim is ``anon``.
Anything else (a service key, a JWT secret, a password, a mistyped or unknown key) is refused and
nothing is written. No value is ever printed. admin/.env.local is ignored by git
(the root .gitignore ignores ``.env.*``).
"""

from __future__ import annotations

import base64
import json
import re
import sys
from pathlib import Path
from typing import Any

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.core.config import get_settings  # noqa: E402

TARGET = BACKEND_DIR.parent / "admin" / ".env.local"
API_BASE_URL = "http://localhost:8000"
PANEL_ORIGIN = "http://localhost:5173"
PUBLISHABLE_KEY_RE = re.compile(r"^sb_publishable_[A-Za-z0-9_-]+$")


def _jwt_role(token: str) -> str | None:
    """The ``role`` claim of a JWT-shaped key, or None when it is not a JWT.

    The newer ``sb_`` keys are not JWTs.
    """
    parts = token.split(".")
    if len(parts) != 3:
        return None
    try:
        payload = parts[1] + "=" * (-len(parts[1]) % 4)
        claims = json.loads(base64.urlsafe_b64decode(payload))
    except (ValueError, UnicodeDecodeError):
        return None
    role = claims.get("role") if isinstance(claims, dict) else None
    return role if isinstance(role, str) else None


def is_public_key(key: str) -> bool:
    """Allow-list: only a publishable key or an ``anon`` JWT may go into the browser bundle."""
    return bool(PUBLISHABLE_KEY_RE.match(key)) or _jwt_role(key) == "anon"


def _refuse(reason: str) -> int:
    print(f"REFUSED: {reason} Nothing was written.")
    return 1


def main(settings: Any = None, target: Path = TARGET) -> int:
    """Write ``target``. ``settings`` is for tests; by default the backend settings are read."""
    if settings is None:
        try:
            settings = get_settings()
        except Exception as exc:  # the message can hold input values, so print the type only
            return _refuse(f"the backend settings could not be loaded ({type(exc).__name__}).")

    if settings.AUTH_MODE != "supabase":
        return _refuse("AUTH_MODE is not 'supabase'.")
    url = (settings.SUPABASE_URL or "").strip()
    if not url.startswith("https://"):
        return _refuse("SUPABASE_URL is missing or is not an https address.")
    anon_secret = settings.SUPABASE_ANON_KEY
    anon_key = anon_secret.get_secret_value().strip() if anon_secret is not None else ""
    if not anon_key:
        return _refuse("SUPABASE_ANON_KEY is empty.")

    service_key = (
        settings.SUPABASE_SERVICE_ROLE_KEY.get_secret_value().strip()
        if settings.SUPABASE_SERVICE_ROLE_KEY is not None
        else ""
    )
    if service_key and anon_key == service_key:
        return _refuse("SUPABASE_ANON_KEY is the service key, not the public one.")
    if not is_public_key(anon_key):
        return _refuse(
            "SUPABASE_ANON_KEY is not a publishable key (sb_publishable_...) or an anon JWT."
        )
    if any(ch in value for value in (url, anon_key) for ch in "\r\n"):
        return _refuse("a value contains a line break.")

    target.write_text(
        "# Written by backend/scripts/write_admin_env.py.\n"
        "# Public values only. Never commit this file.\n"
        f"VITE_SUPABASE_URL={url}\n"
        f"VITE_SUPABASE_ANON_KEY={anon_key}\n"
        f"VITE_API_BASE_URL={API_BASE_URL}\n",
        encoding="utf-8",
    )
    print("Wrote admin/.env.local (3 values, not shown)")
    origin_ok = settings.ADMIN_ORIGIN.rstrip("/") == PANEL_ORIGIN
    print(f"ADMIN_ORIGIN is {PANEL_ORIGIN}: {'yes' if origin_ok else 'no'}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
