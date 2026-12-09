"""write_admin_env.py copies only public values into the browser bundle (WR-07).

The script is never run for real here: every test passes fake settings and a temporary target,
so admin/.env.local and backend/.env are never read or written.
"""

from __future__ import annotations

import base64
import importlib.util
import json
from pathlib import Path
from types import SimpleNamespace

import pytest
from pydantic import SecretStr

SCRIPT = Path(__file__).resolve().parents[1] / "scripts" / "write_admin_env.py"
_spec = importlib.util.spec_from_file_location("write_admin_env", SCRIPT)
assert _spec is not None and _spec.loader is not None
write_admin_env = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(write_admin_env)

URL = "https://example-project.supabase.co"


def _jwt(claims: dict) -> str:
    def part(value: dict) -> str:
        raw = json.dumps(value).encode()
        return base64.urlsafe_b64encode(raw).rstrip(b"=").decode()

    return f"{part({'alg': 'HS256', 'typ': 'JWT'})}.{part(claims)}.c2lnbmF0dXJl"


def _settings(anon: str | None, service: str | None = None, **overrides) -> SimpleNamespace:
    values = {
        "AUTH_MODE": "supabase",
        "SUPABASE_URL": URL,
        "SUPABASE_ANON_KEY": None if anon is None else SecretStr(anon),
        "SUPABASE_SERVICE_ROLE_KEY": None if service is None else SecretStr(service),
        "ADMIN_ORIGIN": "http://localhost:5173",
    }
    values.update(overrides)
    return SimpleNamespace(**values)


@pytest.mark.parametrize(
    "key",
    ["sb_publishable_AbC123-xyz_9", _jwt({"role": "anon", "iss": "supabase"})],
    ids=["publishable", "anon-jwt"],
)
def test_a_public_key_is_written_and_never_printed(tmp_path, capsys, key):
    target = tmp_path / ".env.local"
    assert write_admin_env.main(_settings(key), target) == 0
    written = target.read_text(encoding="utf-8")
    assert f"VITE_SUPABASE_ANON_KEY={key}\n" in written
    assert f"VITE_SUPABASE_URL={URL}\n" in written
    out = capsys.readouterr().out
    assert key not in out
    assert URL not in out


@pytest.mark.parametrize(
    "key",
    [
        "sb_secret_AbC123",
        _jwt({"role": "service_role"}),
        _jwt({"role": "authenticated"}),
        _jwt({"sub": "no-role"}),
        "super-secret-jwt-signing-secret-value",
        "postgres-db-password",
        "sb_publishable_",
        "sb_publishable_has space",
        "sb_unknown_future_secret_format",
        "eyJhbGciOiJIUzI1NiJ9.not-json.sig",
    ],
    ids=[
        "sb-secret", "service-jwt", "authenticated-jwt", "jwt-without-role", "jwt-secret",
        "db-password", "empty-publishable", "publishable-with-space", "unknown-format",
        "broken-jwt",
    ],
)
def test_anything_that_is_not_on_the_allow_list_is_refused(tmp_path, capsys, key):
    target = tmp_path / ".env.local"
    assert write_admin_env.main(_settings(key), target) == 1
    assert not target.exists()
    out = capsys.readouterr().out
    assert out.startswith("REFUSED:")
    assert len(out.splitlines()) == 1
    if key != "sb_publishable_":  # that bare prefix is part of the refusal's own help text
        assert key not in out


def test_the_service_key_itself_is_refused_even_if_it_looked_public(tmp_path):
    key = "sb_publishable_same"
    target = tmp_path / ".env.local"
    assert write_admin_env.main(_settings(key, service=key), target) == 1
    assert not target.exists()


@pytest.mark.parametrize(
    "overrides",
    [
        {"AUTH_MODE": "local"},
        {"SUPABASE_URL": "http://insecure.example"},
        {"SUPABASE_ANON_KEY": None},
    ],
)
def test_missing_or_unsafe_settings_write_nothing(tmp_path, overrides):
    target = tmp_path / ".env.local"
    assert write_admin_env.main(_settings("sb_publishable_ok", **overrides), target) == 1
    assert not target.exists()
