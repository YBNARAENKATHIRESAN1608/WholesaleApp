"""write_mobile_env.py copies only public values into the phone app's env file (D-03).

The script is never run for real here: every test passes fake settings and a temporary target,
so mobile/.env.local and backend/.env are never read or written.
"""

from __future__ import annotations

import base64
import importlib.util
import json
from pathlib import Path
from types import SimpleNamespace

import pytest
from pydantic import SecretStr

SCRIPT = Path(__file__).resolve().parents[1] / "scripts" / "write_mobile_env.py"
_spec = importlib.util.spec_from_file_location("write_mobile_env", SCRIPT)
assert _spec is not None and _spec.loader is not None
write_mobile_env = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(write_mobile_env)

URL = "https://example-project.supabase.co"
KEY = "sb_publishable_AbC123-xyz_9"
API = "http://192.168.1.20:8000"


def _jwt(claims: dict) -> str:
    def part(value: dict) -> str:
        raw = json.dumps(value).encode()
        return base64.urlsafe_b64encode(raw).rstrip(b"=").decode()

    return f"{part({'alg': 'HS256', 'typ': 'JWT'})}.{part(claims)}.c2lnbmF0dXJl"


def _settings(anon: str | None = KEY, service: str | None = None, **overrides) -> SimpleNamespace:
    values = {
        "AUTH_MODE": "supabase",
        "SUPABASE_URL": URL,
        "SUPABASE_ANON_KEY": None if anon is None else SecretStr(anon),
        "SUPABASE_SERVICE_ROLE_KEY": None if service is None else SecretStr(service),
    }
    values.update(overrides)
    return SimpleNamespace(**values)


def _run(tmp_path, settings=None, *args):
    target = tmp_path / ".env.local"
    code = write_mobile_env.main(
        ["--api-url", API, *args] if not args else list(args),
        settings=settings or _settings(),
        target=target,
    )
    return code, target


def test_the_keys_are_the_three_public_names_in_order():
    assert write_mobile_env.KEYS == (
        "EXPO_PUBLIC_SUPABASE_URL",
        "EXPO_PUBLIC_SUPABASE_ANON_KEY",
        "EXPO_PUBLIC_API_BASE_URL",
    )
    assert write_mobile_env.TARGET.parts[-2:] == ("mobile", ".env.local")


@pytest.mark.parametrize(
    "key",
    [KEY, _jwt({"role": "anon", "iss": "supabase"})],
    ids=["publishable", "anon-jwt"],
)
def test_a_public_key_is_written_as_exactly_three_lines_and_never_printed(
    tmp_path, capsys, key
):
    code, target = _run(tmp_path, _settings(key))
    assert code == 0
    assert target.read_text(encoding="utf-8").splitlines() == [
        f"EXPO_PUBLIC_SUPABASE_URL={URL}",
        f"EXPO_PUBLIC_SUPABASE_ANON_KEY={key}",
        f"EXPO_PUBLIC_API_BASE_URL={API}",
    ]
    out = capsys.readouterr().out
    assert out == "Wrote mobile/.env.local (3 values, not shown)\n"
    assert key not in out
    assert URL not in out


@pytest.mark.parametrize(
    "key",
    [
        "sb_secret_AbC123",
        _jwt({"role": "service_role"}),
        _jwt({"role": "authenticated"}),
        "super-secret-jwt-signing-secret-value",
        "sb_publishable_has space",
        "sb_unknown_future_secret_format",
    ],
    ids=["sb-secret", "service-jwt", "authenticated-jwt", "jwt-secret", "space", "unknown"],
)
def test_anything_that_is_not_on_the_allow_list_is_refused(tmp_path, capsys, key):
    code, target = _run(tmp_path, _settings(key))
    assert code == 1
    assert not target.exists()
    out = capsys.readouterr().out
    assert out.startswith("REFUSED:")
    assert len(out.splitlines()) == 1
    assert key not in out


def test_the_service_key_is_refused_even_if_it_looked_public(tmp_path):
    code, target = _run(tmp_path, _settings(KEY, service=KEY))
    assert code == 1
    assert not target.exists()


@pytest.mark.parametrize(
    "overrides",
    [
        {"AUTH_MODE": "local"},
        {"SUPABASE_URL": "http://insecure.example"},
        {"SUPABASE_URL": None},
        {"SUPABASE_ANON_KEY": None},
        {"SUPABASE_URL": URL + "\nEXTRA=1"},
    ],
    ids=["local-auth", "http-url", "no-url", "no-key", "line-break-url"],
)
def test_missing_or_unsafe_settings_write_nothing(tmp_path, overrides):
    code, target = _run(tmp_path, _settings(**overrides))
    assert code == 1
    assert not target.exists()


def test_a_line_break_in_the_key_is_refused(tmp_path):
    code, target = _run(tmp_path, _settings("sb_publishable_ok\nEXTRA=1"))
    assert code == 1
    assert not target.exists()


@pytest.mark.parametrize(
    "api",
    [
        "http://8.8.8.8:8000",
        "https://example.com",
        "http://localhost.evil.example:8000",
        "ftp://192.168.1.20:8000",
        "192.168.1.20:8000",
        "http://192.168.1.20:8000\nEXTRA=1",
        "http://user:pass@192.168.1.20:8000",
        "http://0.0.0.0:8000",
        "",
    ],
    ids=[
        "public-ip", "public-name", "lookalike-name", "bad-scheme", "no-scheme",
        "line-break", "credentials", "unspecified", "empty",
    ],
)
def test_an_api_url_that_is_not_private_http_is_refused(tmp_path, capsys, api):
    code, target = _run(tmp_path, _settings(), "--api-url", api)
    assert code == 1
    assert not target.exists()
    out = capsys.readouterr().out
    assert out.startswith("REFUSED:")
    assert api not in out or api == ""


@pytest.mark.parametrize(
    ("api", "written"),
    [
        ("http://10.0.2.2:8000", "http://10.0.2.2:8000"),
        ("https://172.16.4.9", "https://172.16.4.9"),
        ("http://localhost:8000/", "http://localhost:8000"),
        ("http://127.0.0.1:8000", "http://127.0.0.1:8000"),
    ],
)
def test_a_private_or_loopback_api_url_is_accepted(tmp_path, api, written):
    code, target = _run(tmp_path, _settings(), "--api-url", api)
    assert code == 0
    assert f"EXPO_PUBLIC_API_BASE_URL={written}\n" in target.read_text(encoding="utf-8")


class _FakeSocket:
    def __init__(self, address: str):
        self._address = address

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False

    def connect(self, destination):
        assert destination == ("10.255.255.255", 1)

    def getsockname(self):
        return (self._address, 51234)


def _patch_socket(monkeypatch, address: str):
    monkeypatch.setattr(
        write_mobile_env.socket, "socket", lambda *_args, **_kwargs: _FakeSocket(address)
    )


def test_lan_ip_returns_a_private_ipv4_address(monkeypatch):
    _patch_socket(monkeypatch, "192.168.1.20")
    assert write_mobile_env.lan_ip() == "192.168.1.20"


@pytest.mark.parametrize(
    "address",
    ["8.8.8.8", "127.0.0.1", "169.254.3.4", "0.0.0.0", "not-an-ip"],  # noqa: S104
)
def test_main_refuses_with_a_fixed_line_when_there_is_no_private_address(
    tmp_path, capsys, monkeypatch, address
):
    _patch_socket(monkeypatch, address)
    target = tmp_path / ".env.local"
    code = write_mobile_env.main([], settings=_settings(), target=target)
    assert code == 1
    assert not target.exists()
    out = capsys.readouterr().out
    assert out.startswith("REFUSED:")
    assert address not in out


def test_without_api_url_the_lan_address_is_used(tmp_path, monkeypatch):
    _patch_socket(monkeypatch, "192.168.1.20")
    target = tmp_path / ".env.local"
    assert write_mobile_env.main([], settings=_settings(), target=target) == 0
    assert target.read_text(encoding="utf-8").splitlines()[-1] == (
        "EXPO_PUBLIC_API_BASE_URL=http://192.168.1.20:8000"
    )


def test_a_missing_target_folder_is_refused_not_created(tmp_path, capsys):
    target = tmp_path / "no-such-folder" / ".env.local"
    code = write_mobile_env.main(["--api-url", API], settings=_settings(), target=target)
    assert code == 1
    assert not target.parent.exists()
    assert capsys.readouterr().out.startswith("REFUSED:")
