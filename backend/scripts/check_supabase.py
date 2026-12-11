"""Live checks of the Supabase project this backend is configured for.

Usage, from the repo root (PowerShell or Git Bash):
    backend/.venv/Scripts/python backend/scripts/check_supabase.py
    backend/.venv/Scripts/python backend/scripts/check_supabase.py --allow-pending-upgrade

Prints one line per check, ``PASS <name>`` or ``FAIL <name>: <reason>``, then
``ALL CHECKS PASSED`` (exit 0) or exits 1. Reasons hold only status codes, counts and table
names, never a key, token, password or a URL carrying credentials.

A live schema behind the code's alembic head FAILS (WR-05): the API needs every applied
revision. ``--allow-pending-upgrade`` is only for the documented step just BEFORE a live
``alembic upgrade``: it turns "behind head" into an INFO line, and tables that the pending
revisions create may be missing. The run after the upgrade uses no flag, so a skipped or
half-done upgrade fails.
"""

from __future__ import annotations

import argparse
import re
import secrets
import sys
from collections.abc import Callable
from pathlib import Path
from uuid import UUID

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

import httpx  # noqa: E402
from alembic.config import Config  # noqa: E402
from alembic.script import ScriptDirectory  # noqa: E402
from sqlalchemy import text  # noqa: E402
from sqlalchemy.pool import NullPool  # noqa: E402

from app.core.config import Settings, get_settings  # noqa: E402
from app.core.db import make_engine  # noqa: E402
from app.core.dbsecurity import lockdown_violations  # noqa: E402
from app.core.tokens import InvalidTokenError, build_token_verifier  # noqa: E402
from app.models import Base  # noqa: E402
from app.services.auth_admin import AuthAdminError, build_auth_admin  # noqa: E402

TIMEOUT = 10
LOCKED_TABLES = ("profiles", "products", "orders")
# Temporary sign-in users made by real_token. A user is only ever deleted by the sweep when its
# e-mail matches this exact pattern AND it carries the SMOKE_MARKER in app_metadata (which only
# the service key can set), so a real member can never be swept.
SMOKE_EMAIL_RE = re.compile(r"^smoke-[0-9a-f]{8}@members\.invalid$")
SMOKE_MARKER = "wholesale_smoke_test"
_MAX_USER_PAGES = 50
# Supabase's internal superuser keeps default privileges in `public` that grant new objects to
# anon/authenticated/service_role. The backend's role (postgres) is not a member of it, so they
# cannot be revoked from here; lockdown_violations still reports them if that ever changes, and
# every object such a role creates in `public` is caught by the object-level checks.
PLATFORM_DEFAULT_ACL_GRANTORS = ("supabase_admin",)


class CheckFailed(Exception):
    """A check failed; the message is safe to print."""


def pending_tables(script_dir: ScriptDirectory, live_rev: str | None, head: str) -> tuple[str, ...]:
    """Tables declared (``NEW_TABLES``) by revisions newer than the live one, up to ``head``.

    Empty when the live schema is at head. A live revision this code does not know (or none at
    all) is a failure: the check cannot say which tables should exist.
    """
    known = {revision.revision for revision in script_dir.walk_revisions()}
    if live_rev is None or live_rev not in known:
        raise CheckFailed(f"live revision {live_rev} is not in this code's history")
    if live_rev == head:
        return ()
    pending: list[str] = []
    for revision in reversed(list(script_dir.iterate_revisions(head, live_rev))):
        if revision.revision == live_rev:
            continue
        pending.extend(getattr(revision.module, "NEW_TABLES", ()))
    return tuple(pending)


def compare_tables(
    model_tables: set[str],
    present: set[str],
    live_rev: str | None,
    head: str,
    pending: tuple[str, ...],
    allow_pending: bool = False,
) -> tuple[str | None, str | None]:
    """Judge the live tables against the live revision: ``(fail reason, info line)``.

    A live schema behind head is a failure (WR-05), unless ``allow_pending`` is set for the
    pre-upgrade run: then it is an INFO line. Either way, only tables that a not-yet-applied
    revision declares may be missing. At head nothing is exempt.
    """
    missing = sorted(set(model_tables) - set(present))
    unexpected = [name for name in missing if live_rev == head or name not in pending]
    reasons: list[str] = []
    info = None
    if live_rev != head:
        waiting = f"(tables waiting: {', '.join(pending) or 'none'})"
        if allow_pending:
            info = f"live schema at {live_rev}, code head {head}: upgrade pending {waiting}"
        else:
            reasons.append(
                f"live schema at {live_rev}, code head {head}: run the upgrade {waiting}; "
                "only the documented pre-upgrade check may pass --allow-pending-upgrade"
            )
    if unexpected:
        reasons.append("missing tables: " + ", ".join(unexpected))
    return ("; ".join(reasons) or None), info


def seed_problems(
    products: int, profiles: dict[str, tuple[str, bool]]
) -> tuple[str | None, str | None]:
    """Judge the seed data: ``(fail reason, info line)``.

    ``profiles`` maps username to ``(role, must_change_password)``. ramesh may have set their own
    password (the phone test does that), so that is an INFO line, not a failure.
    """
    if products < 16:
        return f"only {products} products (expected at least 16)", None
    ramesh = profiles.get("ramesh")
    if ramesh is None or ramesh[0] != "member":
        return "member ramesh is missing or is not a member", None
    admin = profiles.get("admin")
    if admin is None or admin[0] != "admin":
        return "admin profile is missing", None
    info = "ramesh has set their own password" if ramesh[1] is False else None
    return None, info


def _key_headers(key: str) -> dict[str, str]:
    # Legacy JWT-format keys (eyJ...) go in both headers; new sb_ keys only in apikey.
    headers = {"apikey": key}
    if key.startswith("eyJ"):
        headers["Authorization"] = f"Bearer {key}"
    return headers


class Checker:
    def __init__(self, settings: Settings, *, allow_pending_upgrade: bool = False) -> None:
        self.settings = settings
        self.allow_pending_upgrade = allow_pending_upgrade
        self.base = (settings.SUPABASE_URL or "").rstrip("/")
        self.client = httpx.Client(timeout=TIMEOUT)
        self.failed = False

    # ---- plumbing --------------------------------------------------------------------

    def run(self, name: str, check: Callable[[], None]) -> None:
        try:
            check()
        except CheckFailed as exc:
            self._report(name, str(exc))
        except httpx.HTTPError as exc:
            self._report(name, f"request failed ({type(exc).__name__})")
        except Exception as exc:  # noqa: BLE001 - report the class only, never the message
            self._report(name, f"unexpected {type(exc).__name__}")
        else:
            print(f"PASS {name}")

    def info(self, name: str, message: str) -> None:
        """A note that does not fail the check."""
        print(f"INFO {name}: {message}")

    def _report(self, name: str, reason: str) -> None:
        self.failed = True
        print(f"FAIL {name}: {reason}")

    def _anon(self) -> dict[str, str]:
        key = self.settings.SUPABASE_ANON_KEY
        if key is None or not key.get_secret_value():
            raise CheckFailed("SUPABASE_ANON_KEY is not configured")
        return _key_headers(key.get_secret_value())

    def _service(self) -> dict[str, str]:
        key = self.settings.SUPABASE_SERVICE_ROLE_KEY
        if key is None or not key.get_secret_value():
            raise CheckFailed("SUPABASE_SERVICE_ROLE_KEY is not configured")
        return _key_headers(key.get_secret_value())

    def _auth_settings(self) -> dict:
        response = self.client.get(f"{self.base}/auth/v1/settings", headers=self._anon())
        if response.status_code != 200:
            raise CheckFailed(f"auth settings returned HTTP {response.status_code}")
        body = response.json()
        if not isinstance(body, dict):
            raise CheckFailed("auth settings had an unexpected shape")
        return body

    # ---- checks ----------------------------------------------------------------------

    def config(self) -> None:
        if self.settings.AUTH_MODE != "supabase":
            raise CheckFailed("AUTH_MODE is not supabase")
        if not self.base.startswith("https://"):
            raise CheckFailed("SUPABASE_URL is not an https URL")

    def jwks(self) -> None:
        headers = {}
        anon = self.settings.SUPABASE_ANON_KEY
        if anon is not None:
            headers = {"apikey": anon.get_secret_value()}
        response = self.client.get(self.settings.jwks_url, headers=headers)
        if response.status_code != 200:
            raise CheckFailed(f"JWKS endpoint returned HTTP {response.status_code}")
        keys = response.json().get("keys", [])
        usable = [k for k in keys if k.get("alg") in ("ES256", "RS256")]
        if usable:
            return
        secret = self.settings.SUPABASE_JWT_SECRET
        if not keys and secret is not None and secret.get_secret_value():
            return
        raise CheckFailed(f"no ES256/RS256 key in the JWKS ({len(keys)} keys listed)")

    def signup_disabled(self) -> None:
        if self._auth_settings().get("disable_signup") is not True:
            raise CheckFailed("public sign-up is enabled (turn it off in the Supabase dashboard)")

    def anonymous_signin_disabled(self) -> None:
        external = self._auth_settings().get("external")
        flag = external.get("anonymous_users") if isinstance(external, dict) else None
        if flag is None:
            raise CheckFailed("flag not reported")
        if flag is not False:
            raise CheckFailed("anonymous sign-ins are enabled (turn them off in the dashboard)")

    def admin_api(self) -> None:
        response = self.client.get(
            f"{self.base}/auth/v1/admin/users",
            params={"page": 1, "per_page": 1},
            headers=self._service(),
        )
        if response.status_code != 200:
            raise CheckFailed(f"Admin API returned HTTP {response.status_code}")

    # ---- temporary users ---------------------------------------------------------------

    def _smoke_user_ids(self, service: dict[str, str]) -> list[str]:
        """Ids of leftover temporary users (pattern AND marker), across all user pages."""
        found: list[str] = []
        for page in range(1, _MAX_USER_PAGES + 1):
            response = self.client.get(
                f"{self.base}/auth/v1/admin/users",
                params={"page": page, "per_page": 200},
                headers=service,
            )
            if response.status_code != 200:
                raise CheckFailed(f"listing users returned HTTP {response.status_code}")
            users = response.json().get("users", [])
            if not users:
                break
            for user in users:
                marked = (user.get("app_metadata") or {}).get(SMOKE_MARKER) is True
                if marked and SMOKE_EMAIL_RE.match(str(user.get("email", ""))):
                    found.append(str(user["id"]))
        return found

    def _delete_user(self, user_id: str, service: dict[str, str]) -> None:
        response = self.client.delete(
            f"{self.base}/auth/v1/admin/users/{user_id}", headers=service
        )
        if not response.is_success and response.status_code != 404:
            raise CheckFailed(f"deleting a temporary user returned HTTP {response.status_code}")

    def _sweep_smoke_users(self, service: dict[str, str]) -> int:
        ids = self._smoke_user_ids(service)
        for user_id in ids:
            self._delete_user(user_id, service)
        return len(ids)

    # ---- checks (continued) ------------------------------------------------------------

    def real_token(self) -> None:
        service = self._service()
        self._sweep_smoke_users(service)  # leftovers of an earlier, interrupted run
        email = f"smoke-{secrets.token_hex(4)}@members.invalid"
        password = secrets.token_urlsafe(18)
        try:
            created = self.client.post(
                f"{self.base}/auth/v1/admin/users",
                headers=service,
                json={
                    "email": email,
                    "password": password,
                    "email_confirm": True,
                    "app_metadata": {SMOKE_MARKER: True},
                },
            )
            if not created.is_success:
                raise CheckFailed(
                    f"creating the temporary user returned HTTP {created.status_code}"
                )
            try:
                user_id = str(created.json()["id"])
            except (ValueError, KeyError, TypeError):
                raise CheckFailed("the temporary user came back with an unexpected body") from None

            login = self.client.post(
                f"{self.base}/auth/v1/token",
                params={"grant_type": "password"},
                headers=self._anon(),
                json={"email": email, "password": password},
            )
            if login.status_code != 200:
                raise CheckFailed(f"password sign-in returned HTTP {login.status_code}")
            token = login.json()["access_token"]

            verifier = build_token_verifier(self.settings)
            if str(verifier.verify(token).sub) != user_id:
                raise CheckFailed("verified token subject differs from the user id")

            # Change the first character of the signature part (the last one only holds padding
            # bits, so changing it might not alter the decoded signature).
            head, payload, signature = token.split(".")
            swapped = ("A" if signature[0] != "A" else "B") + signature[1:]
            try:
                verifier.verify(".".join((head, payload, swapped)))
            except InvalidTokenError:
                pass
            else:
                raise CheckFailed("a token with a damaged signature was accepted")
        finally:
            # Always clean up, also when the id could not be read: the sweep finds the user by
            # its pattern and marker. A failure here is reported by smoke_users_cleaned.
            try:
                self._sweep_smoke_users(service)
            except (CheckFailed, httpx.HTTPError):
                pass

    def _password_grant(self, email: str, password: str) -> httpx.Response:
        return self.client.post(
            f"{self.base}/auth/v1/token",
            params={"grant_type": "password"},
            headers=self._anon(),
            json={"email": email, "password": password},
        )

    def ban_and_global_signout(self) -> None:
        """Assumptions A1 and A2 of Phase 2, proven on the live project with a temporary user:

        a banned user cannot sign in, lifting the ban lets them in again, and after a global
        sign-out the refresh token from that earlier session is refused.
        """
        service = self._service()
        self._sweep_smoke_users(service)  # leftovers of an earlier, interrupted run
        email = f"smoke-{secrets.token_hex(4)}@members.invalid"
        password = secrets.token_urlsafe(18)
        try:
            created = self.client.post(
                f"{self.base}/auth/v1/admin/users",
                headers=service,
                json={
                    "email": email,
                    "password": password,
                    "email_confirm": True,
                    "app_metadata": {SMOKE_MARKER: True},
                },
            )
            if not created.is_success:
                raise CheckFailed(
                    f"creating the temporary user returned HTTP {created.status_code}"
                )
            try:
                user_id = UUID(str(created.json()["id"]))
            except (ValueError, KeyError, TypeError):
                raise CheckFailed("the temporary user came back with an unexpected body") from None

            admin = build_auth_admin(self.settings, self.client)
            try:
                admin.set_banned(user_id, True)
                banned = self._password_grant(email, password)
                if banned.is_success:
                    raise CheckFailed("a banned user could still sign in")

                admin.set_banned(user_id, False)
                allowed = self._password_grant(email, password)
                if allowed.status_code != 200:
                    raise CheckFailed(
                        f"sign-in after lifting the ban returned HTTP {allowed.status_code}"
                    )
                try:
                    refresh_token = allowed.json()["refresh_token"]
                except (ValueError, KeyError, TypeError):
                    raise CheckFailed("sign-in came back without a refresh token") from None

                admin.revoke_all_sessions(user_id, email, password)
            except AuthAdminError as exc:
                raise CheckFailed(f"auth admin call failed: {exc}") from None

            refreshed = self.client.post(
                f"{self.base}/auth/v1/token",
                params={"grant_type": "refresh_token"},
                headers=self._anon(),
                json={"refresh_token": refresh_token},
            )
            if refreshed.is_success:
                raise CheckFailed("a refresh token survived the global sign-out")
        finally:
            try:
                self._sweep_smoke_users(service)
            except (CheckFailed, httpx.HTTPError):
                pass

    def smoke_users_cleaned(self) -> None:
        """No temporary user may survive real_token (a second sweep, then a recount)."""
        service = self._service()
        self._sweep_smoke_users(service)
        left = len(self._smoke_user_ids(service))
        if left:
            raise CheckFailed(f"{left} temporary smoke user(s) could not be deleted")

    def postgrest_locked(self) -> None:
        for who, headers in (("anon", self._anon()), ("service_role", self._service())):
            for table in LOCKED_TABLES:
                response = self.client.get(
                    f"{self.base}/rest/v1/{table}",
                    params={"select": "*", "limit": 1},
                    headers=headers,
                )
                if response.status_code in (401, 403, 404):
                    continue
                if response.status_code == 200 and response.json() == []:
                    continue
                raise CheckFailed(
                    f"REST API gave HTTP {response.status_code} for {table} with the {who} key"
                )

    def db_lockdown(self) -> None:
        if not self.settings.DATABASE_URL:
            raise CheckFailed("DATABASE_URL is not configured")
        engine = make_engine(self.settings.DATABASE_URL, "public", poolclass=NullPool)
        try:
            with engine.connect() as conn:
                problems = lockdown_violations(
                    conn, "public", ignored_default_acl_grantors=PLATFORM_DEFAULT_ACL_GRANTORS
                )
                present = {
                    row[0]
                    for row in conn.execute(
                        text("SELECT tablename FROM pg_tables WHERE schemaname = 'public'")
                    )
                }
                live_rev = conn.execute(text("SELECT version_num FROM alembic_version")).scalar()
                conn.rollback()
        finally:
            engine.dispose()
        if problems:
            raise CheckFailed(f"{len(problems)} lock-down problems: " + "; ".join(problems[:5]))
        script_dir = ScriptDirectory.from_config(Config(str(BACKEND_DIR / "alembic.ini")))
        head = script_dir.get_current_head()
        fail, info = compare_tables(
            set(Base.metadata.tables),
            present,
            live_rev,
            head,
            pending_tables(script_dir, live_rev, head),
            allow_pending=self.allow_pending_upgrade,
        )
        if info:
            self.info("db_lockdown", info)
        if fail:
            raise CheckFailed(fail)

    def seed_present(self) -> None:
        if not self.settings.DATABASE_URL:
            raise CheckFailed("DATABASE_URL is not configured")
        engine = make_engine(self.settings.DATABASE_URL, "public", poolclass=NullPool)
        try:
            with engine.connect() as conn:
                products = conn.execute(text("SELECT count(*) FROM products")).scalar_one()
                profiles = {
                    row[0]: row[1:]
                    for row in conn.execute(
                        text("SELECT username, role, must_change_password FROM profiles")
                    )
                }
                conn.rollback()
        finally:
            engine.dispose()
        fail, info = seed_problems(products, profiles)
        if info:
            self.info("seed_present", info)
        if fail:
            raise CheckFailed(fail)


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    # No abbreviations: the gate flag must be typed in full, never switched on by a prefix.
    parser = argparse.ArgumentParser(
        description="Live checks of the Supabase project.", allow_abbrev=False
    )
    parser.add_argument(
        "--allow-pending-upgrade",
        action="store_true",
        help=(
            "only for the check just before a live alembic upgrade: a live schema behind the "
            "code head is reported as INFO instead of FAIL"
        ),
    )
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)
    checker = Checker(get_settings(), allow_pending_upgrade=args.allow_pending_upgrade)
    checker.run("config", checker.config)
    checker.run("jwks", checker.jwks)
    checker.run("signup_disabled", checker.signup_disabled)
    checker.run("anonymous_signin_disabled", checker.anonymous_signin_disabled)
    checker.run("admin_api", checker.admin_api)
    checker.run("real_token", checker.real_token)
    checker.run("ban_and_global_signout", checker.ban_and_global_signout)
    checker.run("smoke_users_cleaned", checker.smoke_users_cleaned)
    checker.run("postgrest_locked", checker.postgrest_locked)
    checker.run("db_lockdown", checker.db_lockdown)
    checker.run("seed_present", checker.seed_present)
    checker.client.close()
    if checker.failed:
        return 1
    print("ALL CHECKS PASSED")
    return 0


if __name__ == "__main__":
    sys.exit(main())
