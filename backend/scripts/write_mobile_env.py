"""Write mobile/.env.local so the phone app can talk to Supabase and the API on this laptop.

Usage, from the repo root (PowerShell or Git Bash), once per network:
    backend/.venv/Scripts/python backend/scripts/write_mobile_env.py
    backend/.venv/Scripts/python backend/scripts/write_mobile_env.py --api-url http://192.168.1.20:8000

Exactly three public values are written: ``EXPO_PUBLIC_SUPABASE_URL``,
``EXPO_PUBLIC_SUPABASE_ANON_KEY`` and ``EXPO_PUBLIC_API_BASE_URL``. The API address is this
computer's private LAN address on port 8000 unless ``--api-url`` says otherwise; it must be
http(s) and point at a private or loopback address, never a public one. The key goes through the
same allow-list as the admin panel (``write_admin_env.is_public_key``): a publishable key or an
``anon`` JWT. A service key, a mistyped key, an http Supabase address or a value with a line
break is refused and nothing is written. No value is ever printed. mobile/.env.local is ignored
by git (the root .gitignore ignores ``.env.*``).
"""

from __future__ import annotations

import argparse
import ipaddress
import socket
import sys
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit

SCRIPTS_DIR = Path(__file__).resolve().parent
BACKEND_DIR = SCRIPTS_DIR.parent
if str(SCRIPTS_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPTS_DIR))
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from write_admin_env import is_public_key  # noqa: E402

from app.core.config import get_settings  # noqa: E402

TARGET = BACKEND_DIR.parent / "mobile" / ".env.local"
KEYS = ("EXPO_PUBLIC_SUPABASE_URL", "EXPO_PUBLIC_SUPABASE_ANON_KEY", "EXPO_PUBLIC_API_BASE_URL")
API_PORT = 8000


class Refused(Exception):
    """A fixed, value-free reason; nothing is written."""


def _private_or_loopback(host: str) -> bool:
    try:
        address = ipaddress.ip_address(host)
    except ValueError:
        return False
    return (
        (address.is_private or address.is_loopback)
        and not address.is_unspecified
        and not address.is_link_local
    )


def lan_ip() -> str:
    """This computer's private IPv4 address. No packet is sent (UDP connect only picks a route)."""
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as probe:
            probe.connect(("10.255.255.255", 1))
            host = str(probe.getsockname()[0])
    except OSError:
        raise Refused("no network address was found; pass --api-url.") from None
    try:
        address = ipaddress.IPv4Address(host)
    except ValueError:
        raise Refused("no private network address was found; pass --api-url.") from None
    if address.is_loopback or address.is_link_local or not _private_or_loopback(host):
        raise Refused("no private network address was found; pass --api-url.")
    return host


def _clean_api_url(value: str) -> str:
    if any(ch in value for ch in "\r\n\t ") or not value:
        raise Refused("--api-url is empty or has a space or line break.")
    try:
        parts = urlsplit(value)
        host = parts.hostname
        parts.port  # noqa: B018 - raises ValueError for a bad port
    except ValueError:
        raise Refused("--api-url is not a valid address.") from None
    if parts.scheme not in ("http", "https") or not host:
        raise Refused("--api-url must start with http:// or https://.")
    extras = (parts.username, parts.password, parts.query, parts.fragment)
    if any(extras) or parts.path not in ("", "/"):
        raise Refused("--api-url must be only a scheme, an address and an optional port.")
    if host != "localhost" and not _private_or_loopback(host):
        raise Refused("--api-url must point at a private network address, not a public one.")
    return value.rstrip("/")


def build_lines(settings: Any, api_url: str) -> list[str]:
    """The three ``KEY=value`` lines, or raise Refused. Never prints."""
    if settings.AUTH_MODE != "supabase":
        raise Refused("AUTH_MODE is not 'supabase'.")
    url = (settings.SUPABASE_URL or "").strip()
    if not url.startswith("https://"):
        raise Refused("SUPABASE_URL is missing or is not an https address.")
    anon_secret = settings.SUPABASE_ANON_KEY
    anon_key = anon_secret.get_secret_value().strip() if anon_secret is not None else ""
    if not anon_key:
        raise Refused("SUPABASE_ANON_KEY is empty.")
    service_key = (
        settings.SUPABASE_SERVICE_ROLE_KEY.get_secret_value().strip()
        if settings.SUPABASE_SERVICE_ROLE_KEY is not None
        else ""
    )
    if service_key and anon_key == service_key:
        raise Refused("SUPABASE_ANON_KEY is the service key, not the public one.")
    if not is_public_key(anon_key):
        raise Refused(
            "SUPABASE_ANON_KEY is not a publishable key (sb_publishable_...) or an anon JWT."
        )
    values = (url, anon_key, api_url)
    if any(ch in value for value in values for ch in "\r\n"):
        raise Refused("a value contains a line break.")
    return [f"{key}={value}" for key, value in zip(KEYS, values, strict=True)]


def main(argv: list[str] | None = None, settings: Any = None, target: Path = TARGET) -> int:
    """Write ``target``. ``settings`` and ``target`` are for tests."""
    parser = argparse.ArgumentParser(description="Write mobile/.env.local (public values only).")
    parser.add_argument("--api-url", default=None, help="API address, e.g. http://192.168.1.20:8000")
    args = parser.parse_args(sys.argv[1:] if argv is None else argv)
    try:
        if settings is None:
            try:
                settings = get_settings()
            except Exception as exc:  # the message can hold input values, so print the type only
                raise Refused(
                    f"the backend settings could not be loaded ({type(exc).__name__})."
                ) from None
        api_url = (
            f"http://{lan_ip()}:{API_PORT}"
            if args.api_url is None
            else _clean_api_url(args.api_url)
        )
        lines = build_lines(settings, api_url)
        if not target.parent.is_dir():
            raise Refused("the mobile folder does not exist yet.")
    except Refused as refusal:
        print(f"REFUSED: {refusal} Nothing was written.")
        return 1
    target.write_text("\n".join(lines) + "\n", encoding="utf-8")
    print("Wrote mobile/.env.local (3 values, not shown)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
