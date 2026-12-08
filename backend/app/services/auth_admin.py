"""Account administration behind one interface, in two modes.

* ``SupabaseAuthAdmin`` talks to the Supabase Auth Admin API with the service key (server side
  only).
* ``LocalAuthAdmin`` keeps users in a scrypt-hashed JSON file for offline tests.

Errors carry only the HTTP method, a path template and the status code: never the key and
never the response body.
"""

from __future__ import annotations

import hashlib
import hmac
import json
import os
import secrets
import tempfile
import threading
from pathlib import Path
from typing import Protocol
from uuid import UUID, uuid4

import httpx

from app.core.config import Settings

MEMBER_EMAIL_DOMAIN = "members.invalid"


def member_email(username: str) -> str:
    """Members log in with a username; Supabase needs an e-mail, so we derive a fake one."""
    return f"{username}@{MEMBER_EMAIL_DOMAIN}"


class AuthAdminError(Exception):
    """The auth backend refused or failed a request. The message never holds secrets."""


class AuthAdminUserExists(AuthAdminError):
    """An account with this e-mail already exists."""


class AuthAdmin(Protocol):
    def create_user(self, email: str, password: str) -> UUID: ...

    def update_password(self, user_id: UUID, password: str) -> None: ...

    def find_user_id(self, email: str) -> UUID | None: ...


# ---- local (offline) -----------------------------------------------------------------------

_SCRYPT = {"n": 2**14, "r": 8, "p": 1, "dklen": 32}


def _hash_password(password: str, salt: bytes) -> bytes:
    return hashlib.scrypt(password.encode("utf-8"), salt=salt, **_SCRYPT)


class LocalAuthAdmin:
    """JSON-file user store: ``{"users": {"<uuid>": {"email", "salt", "hash"}}}``."""

    def __init__(self, store_path: Path | str) -> None:
        self._path = Path(store_path)
        self._lock = threading.Lock()

    def _read(self) -> dict:
        if not self._path.is_file():
            return {"users": {}}
        return json.loads(self._path.read_text(encoding="utf-8"))

    def _write(self, data: dict) -> None:
        self._path.parent.mkdir(parents=True, exist_ok=True)
        fd, tmp = tempfile.mkstemp(dir=self._path.parent, prefix=".users-", suffix=".tmp")
        try:
            with os.fdopen(fd, "w", encoding="utf-8") as handle:
                json.dump(data, handle)
                handle.flush()
                os.fsync(handle.fileno())
            os.replace(tmp, self._path)
        except BaseException:
            Path(tmp).unlink(missing_ok=True)
            raise

    @staticmethod
    def _find(data: dict, email: str) -> str | None:
        wanted = email.casefold()
        for user_id, user in data["users"].items():
            if user["email"].casefold() == wanted:
                return user_id
        return None

    def create_user(self, email: str, password: str) -> UUID:
        with self._lock:
            data = self._read()
            if self._find(data, email) is not None:
                raise AuthAdminUserExists("User already exists")
            user_id = uuid4()
            salt = secrets.token_bytes(16)
            data["users"][str(user_id)] = {
                "email": email,
                "salt": salt.hex(),
                "hash": _hash_password(password, salt).hex(),
            }
            self._write(data)
            return user_id

    def update_password(self, user_id: UUID, password: str) -> None:
        with self._lock:
            data = self._read()
            user = data["users"].get(str(user_id))
            if user is None:
                raise AuthAdminError("User not found")
            salt = secrets.token_bytes(16)
            user["salt"] = salt.hex()
            user["hash"] = _hash_password(password, salt).hex()
            self._write(data)

    def find_user_id(self, email: str) -> UUID | None:
        with self._lock:
            found = self._find(self._read(), email)
        return UUID(found) if found else None

    def verify_password(self, email: str, password: str) -> UUID | None:
        with self._lock:
            data = self._read()
        user_id = self._find(data, email)
        if user_id is None:
            return None
        user = data["users"][user_id]
        candidate = _hash_password(password, bytes.fromhex(user["salt"]))
        if hmac.compare_digest(candidate, bytes.fromhex(user["hash"])):
            return UUID(user_id)
        return None


# ---- Supabase ------------------------------------------------------------------------------

_PAGE_SIZE = 200
_MAX_PAGES = 1000


class SupabaseAuthAdmin:
    def __init__(
        self, base_url: str, service_key: str, client: httpx.Client | None = None
    ) -> None:
        self._base = base_url.rstrip("/")
        self._client = client or httpx.Client(timeout=10)
        # Legacy JWT-format keys (eyJ...) go in both headers; new sb_secret_ keys only in apikey.
        self._headers = {"apikey": service_key}
        if service_key.startswith("eyJ"):
            self._headers["Authorization"] = f"Bearer {service_key}"

    def _request(
        self, method: str, path: str, template: str, **kwargs
    ) -> httpx.Response:
        try:
            return self._client.request(
                method, f"{self._base}{path}", headers=self._headers, **kwargs
            )
        except httpx.HTTPError as exc:
            raise AuthAdminError(f"{method} {template} failed: {type(exc).__name__}") from None

    @staticmethod
    def _fail(method: str, template: str, status: int) -> AuthAdminError:
        return AuthAdminError(f"{method} {template} failed with HTTP {status}")

    def create_user(self, email: str, password: str) -> UUID:
        template = "/auth/v1/admin/users"
        response = self._request(
            "POST",
            template,
            template,
            json={"email": email, "password": password, "email_confirm": True},
        )
        if response.status_code == 422 or (
            response.status_code == 400 and "already" in _safe_message(response)
        ):
            raise AuthAdminUserExists("User already exists")
        if not response.is_success:
            raise self._fail("POST", template, response.status_code)
        try:
            return UUID(response.json()["id"])
        except (KeyError, ValueError, TypeError):
            raise AuthAdminError("POST /auth/v1/admin/users returned an unexpected body") from None

    def update_password(self, user_id: UUID, password: str) -> None:
        template = "/auth/v1/admin/users/{id}"
        response = self._request(
            "PUT", f"/auth/v1/admin/users/{user_id}", template, json={"password": password}
        )
        if not response.is_success:
            raise self._fail("PUT", template, response.status_code)

    def find_user_id(self, email: str) -> UUID | None:
        template = "/auth/v1/admin/users"
        wanted = email.casefold()
        for page in range(1, _MAX_PAGES + 1):
            response = self._request(
                "GET", template, template, params={"page": page, "per_page": _PAGE_SIZE}
            )
            if not response.is_success:
                raise self._fail("GET", template, response.status_code)
            try:
                users = response.json().get("users", [])
            except (ValueError, AttributeError):
                raise AuthAdminError(
                    "GET /auth/v1/admin/users returned an unexpected body"
                ) from None
            if not users:
                return None
            for user in users:
                if str(user.get("email", "")).casefold() == wanted:
                    return UUID(user["id"])
        return None


def _safe_message(response: httpx.Response) -> str:
    """Lower-cased error text used only for matching; never stored or logged."""
    try:
        body = response.json()
    except ValueError:
        return ""
    if not isinstance(body, dict):
        return ""
    return " ".join(str(body.get(k, "")) for k in ("msg", "message", "error_code")).lower()


def build_auth_admin(settings: Settings) -> AuthAdmin:
    if settings.AUTH_MODE == "local":
        return LocalAuthAdmin(settings.LOCAL_AUTH_STORE_PATH)
    key = settings.SUPABASE_SERVICE_ROLE_KEY
    if key is None or not key.get_secret_value():
        raise RuntimeError(
            "SUPABASE_SERVICE_ROLE_KEY is required when AUTH_MODE=supabase "
            "(see backend/.env.example)"
        )
    return SupabaseAuthAdmin(settings.SUPABASE_URL or "", key.get_secret_value())
