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


class AuthAdminRateLimited(AuthAdminError):
    """The auth backend throttled the request (HTTP 429)."""


class AuthAdminWeakPassword(AuthAdminError):
    """The auth backend's password policy refused the password."""


class AuthAdmin(Protocol):
    def create_user(self, email: str, password: str, *, banned: bool = False) -> UUID:
        """Create the account; ``banned=True`` creates it already blocked from signing in (D-13),
        in the same call, so there is no window in which it could sign in."""
        ...

    def update_password(self, user_id: UUID, password: str) -> None: ...

    def find_user_id(self, email: str) -> UUID | None: ...

    def verify_password(self, email: str, password: str) -> UUID | None:
        """The account id when ``password`` is the account's current password, else None."""
        ...

    def revoke_other_sessions(self, access_token: str) -> None:
        """Sign out every session of the token's user except the token's own session."""
        ...

    def delete_user(self, user_id: UUID) -> None:
        """Remove the account (used to undo a half-finished create). A missing user is an error
        locally and a no-op on Supabase, where a 404 means "already gone"."""
        ...

    def revoke_all_sessions(self, user_id: UUID, email: str, password: str) -> None:
        """Sign every session of ``user_id`` out. Supabase has no admin "sign out user by id", so
        this signs in with the account's current (new temporary) password and signs out globally."""
        ...

    def set_banned(self, user_id: UUID, banned: bool) -> None:
        """Block (or allow again) sign-in and token refresh for the account at the auth backend."""
        ...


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

    def create_user(self, email: str, password: str, *, banned: bool = False) -> UUID:
        with self._lock:
            data = self._read()
            if self._find(data, email) is not None:
                raise AuthAdminUserExists("User already exists")
            user_id = uuid4()
            salt = secrets.token_bytes(16)
            record = {
                "email": email,
                "salt": salt.hex(),
                "hash": _hash_password(password, salt).hex(),
            }
            if banned:
                record["banned"] = True
            data["users"][str(user_id)] = record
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
        if user.get("banned"):
            return None  # Supabase refuses a banned user's sign-in; so does the local store
        candidate = _hash_password(password, bytes.fromhex(user["salt"]))
        if hmac.compare_digest(candidate, bytes.fromhex(user["hash"])):
            return UUID(user_id)
        return None

    def revoke_other_sessions(self, access_token: str) -> None:
        """Nothing to revoke: local-mode tokens are stateless and there are no refresh tokens."""

    def delete_user(self, user_id: UUID) -> None:
        with self._lock:
            data = self._read()
            if data["users"].pop(str(user_id), None) is None:
                raise AuthAdminError("User not found")
            self._write(data)

    def set_banned(self, user_id: UUID, banned: bool) -> None:
        with self._lock:
            data = self._read()
            user = data["users"].get(str(user_id))
            if user is None:
                raise AuthAdminError("User not found")
            user["banned"] = banned
            self._write(data)

    def revoke_all_sessions(self, user_id: UUID, email: str, password: str) -> None:
        """Local tokens are stateless, so there is nothing to revoke once the sign-in checks out."""
        if self.verify_password(email, password) != user_id:
            raise AuthAdminError("Sign-in for session revoke failed")


# ---- Supabase ------------------------------------------------------------------------------

_PAGE_SIZE = 200
_MAX_PAGES = 1000
BAN_FOREVER = "876000h"  # about 100 years; Supabase has no "permanent" ban


def _key_headers(key: str) -> dict[str, str]:
    # Legacy JWT-format keys (eyJ...) go in both headers; new sb_ keys only in apikey.
    headers = {"apikey": key}
    if key.startswith("eyJ"):
        headers["Authorization"] = f"Bearer {key}"
    return headers


class SupabaseAuthAdmin:
    def __init__(
        self,
        base_url: str,
        service_key: str,
        client: httpx.Client | None = None,
        *,
        anon_key: str | None = None,
    ) -> None:
        self._base = base_url.rstrip("/")
        self._client = client or httpx.Client(timeout=10)
        self._headers = _key_headers(service_key)
        # The anon (publishable) key is what a member's own app would use: password sign-in
        # and sign-out run with it, never with the service key.
        self._anon_key = anon_key or None

    def _request(
        self,
        method: str,
        path: str,
        template: str,
        *,
        headers: dict[str, str] | None = None,
        **kwargs,
    ) -> httpx.Response:
        try:
            return self._client.request(
                method, f"{self._base}{path}", headers=headers or self._headers, **kwargs
            )
        except httpx.HTTPError as exc:
            raise AuthAdminError(f"{method} {template} failed: {type(exc).__name__}") from None

    def _anon_headers(self, template: str, bearer: str | None = None) -> dict[str, str]:
        """Anon-key headers; ``bearer`` (a user's access token) replaces any key bearer."""
        if self._anon_key is None:
            raise AuthAdminError(f"{template} needs SUPABASE_ANON_KEY")
        headers = _key_headers(self._anon_key)
        if bearer is not None:
            headers["Authorization"] = f"Bearer {bearer}"
        return headers

    @staticmethod
    def _fail(method: str, template: str, status: int) -> AuthAdminError:
        return AuthAdminError(f"{method} {template} failed with HTTP {status}")

    def create_user(self, email: str, password: str, *, banned: bool = False) -> UUID:
        template = "/auth/v1/admin/users"
        payload: dict[str, object] = {"email": email, "password": password, "email_confirm": True}
        if banned:
            payload["ban_duration"] = BAN_FOREVER  # one call: never a moment of being active
        response = self._request("POST", template, template, json=payload)
        if not response.is_success:
            # GoTrue uses 422 for several unrelated failures: branch on its error_code.
            code = _error_code(response)
            if _is_weak_password(response, code):
                raise AuthAdminWeakPassword("Password does not meet the policy")
            if code in _USER_EXISTS_CODES or (
                response.status_code in (400, 422) and "already" in _safe_message(response)
            ):
                raise AuthAdminUserExists("User already exists")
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
            if _is_weak_password(response, _error_code(response)):
                raise AuthAdminWeakPassword("Password does not meet the policy")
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

    def verify_password(self, email: str, password: str) -> UUID | None:
        """Check a password with a real password sign-in (anon key), as the member's app would.

        The throwaway session this creates is signed out again straight away (best effort).
        HTTP 400 is Supabase's answer to wrong credentials; it returns None.
        """
        template = "/auth/v1/token?grant_type=password"
        response = self._request(
            "POST",
            "/auth/v1/token",
            template,
            headers=self._anon_headers(template),
            params={"grant_type": "password"},
            json={"email": email, "password": password},
        )
        if response.status_code == 400:
            return None
        if response.status_code == 429:
            raise AuthAdminRateLimited(f"POST {template} was rate limited")
        if not response.is_success:
            raise self._fail("POST", template, response.status_code)
        try:
            body = response.json()
            user_id = UUID(body["user"]["id"])
            access_token = body["access_token"]
        except (KeyError, ValueError, TypeError):
            raise AuthAdminError(f"POST {template} returned an unexpected body") from None
        if isinstance(access_token, str) and access_token:
            try:
                self._logout(access_token, "local")
            except AuthAdminError:
                pass  # the session only lives until its refresh token is used or expires
        return user_id

    def revoke_other_sessions(self, access_token: str) -> None:
        """``POST /auth/v1/logout?scope=others`` with the caller's own access token.

        Revokes the refresh tokens of every other session of that user. Access tokens already
        issued stay valid until they expire (they are stateless JWTs).
        """
        self._logout(access_token, "others")

    def delete_user(self, user_id: UUID) -> None:
        """``DELETE /auth/v1/admin/users/{id}``; a 404 means the user is already gone."""
        template = "/auth/v1/admin/users/{id}"
        response = self._request("DELETE", f"/auth/v1/admin/users/{user_id}", template)
        if response.status_code == 404:
            return
        if not response.is_success:
            raise self._fail("DELETE", template, response.status_code)

    def set_banned(self, user_id: UUID, banned: bool) -> None:
        """``PUT /auth/v1/admin/users/{id}`` with a ban duration (about 100 years) or ``none``."""
        template = "/auth/v1/admin/users/{id}"
        response = self._request(
            "PUT",
            f"/auth/v1/admin/users/{user_id}",
            template,
            json={"ban_duration": BAN_FOREVER if banned else "none"},
        )
        if not response.is_success:
            raise self._fail("PUT", template, response.status_code)

    def revoke_all_sessions(self, user_id: UUID, email: str, password: str) -> None:
        """Sign in as the account (anon key), then ``POST /auth/v1/logout?scope=global``.

        Supabase offers no admin "sign out user by id", and sign-out always acts on the session of
        the token it is called with; scope ``global`` revokes the refresh tokens of every session
        of that user. Access tokens already issued stay valid until they expire.
        """
        template = "/auth/v1/token?grant_type=password"
        response = self._request(
            "POST",
            "/auth/v1/token",
            template,
            headers=self._anon_headers(template),
            params={"grant_type": "password"},
            json={"email": email, "password": password},
        )
        if response.status_code == 400:
            raise AuthAdminError(f"POST {template} refused the credentials")
        if response.status_code == 429:
            raise AuthAdminRateLimited(f"POST {template} was rate limited")
        if not response.is_success:
            raise self._fail("POST", template, response.status_code)
        try:
            body = response.json()
            signed_in = UUID(body["user"]["id"])
            access_token = body["access_token"]
        except (KeyError, ValueError, TypeError):
            raise AuthAdminError(f"POST {template} returned an unexpected body") from None
        if signed_in != user_id:
            raise AuthAdminError("Signed-in account does not match")
        if not isinstance(access_token, str) or not access_token:
            raise AuthAdminError(f"POST {template} returned an unexpected body")
        self._logout(access_token, "global")

    def _logout(self, access_token: str, scope: str) -> None:
        template = f"/auth/v1/logout?scope={scope}"
        response = self._request(
            "POST",
            "/auth/v1/logout",
            template,
            headers=self._anon_headers(template, bearer=access_token),
            params={"scope": scope},
        )
        if not response.is_success:
            raise self._fail("POST", template, response.status_code)


_USER_EXISTS_CODES = frozenset({"email_exists", "user_already_exists"})


def _error_code(response: httpx.Response) -> str:
    """GoTrue's machine-readable ``error_code`` (lower case), or "" when there is none."""
    try:
        body = response.json()
    except ValueError:
        return ""
    if not isinstance(body, dict):
        return ""
    code = body.get("error_code")
    return code.lower() if isinstance(code, str) else ""


def _is_weak_password(response: httpx.Response, code: str) -> bool:
    if code == "weak_password":
        return True
    # Older GoTrue versions send a bare 422 {"msg": "Password should be ..."} with no code.
    return response.status_code == 422 and not code and "password" in _safe_message(response)


def _safe_message(response: httpx.Response) -> str:
    """Lower-cased error text used only for matching; never stored or logged."""
    try:
        body = response.json()
    except ValueError:
        return ""
    if not isinstance(body, dict):
        return ""
    return " ".join(str(body.get(k, "")) for k in ("msg", "message", "error_code")).lower()


def build_auth_admin(settings: Settings, client: httpx.Client | None = None) -> AuthAdmin:
    """The adapter for ``settings.AUTH_MODE``. ``client`` lets a script or test share its own
    HTTP client (for example one on a mock transport) with the Supabase adapter."""
    if settings.AUTH_MODE == "local":
        return LocalAuthAdmin(settings.LOCAL_AUTH_STORE_PATH)
    key = settings.SUPABASE_SERVICE_ROLE_KEY
    if key is None or not key.get_secret_value():
        raise RuntimeError(
            "SUPABASE_SERVICE_ROLE_KEY is required when AUTH_MODE=supabase "
            "(see backend/.env.example)"
        )
    anon = settings.SUPABASE_ANON_KEY
    if anon is None or not anon.get_secret_value():
        raise RuntimeError(
            "SUPABASE_ANON_KEY is required when AUTH_MODE=supabase: POST /me/password checks "
            "the current password with a real sign-in (see backend/.env.example)"
        )
    return SupabaseAuthAdmin(
        settings.SUPABASE_URL or "",
        key.get_secret_value(),
        client,
        anon_key=anon.get_secret_value(),
    )
