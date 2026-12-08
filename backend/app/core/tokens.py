"""JWT verification against a JWKS key set.

``RemoteJWKSProvider`` is a deliberately small custom provider (PyJWKClient's cache is not
used) so its behaviour under revocation, key rotation and outages is exactly specified:

* A fetched key set lives at most ``ttl_seconds`` (never more than 600): a key removed from
  the JWKS stops verifying within ten minutes, and an expired set is never served.
* A token with an unknown ``kid`` triggers at most one fetch per ``unknown_kid_cooldown_seconds``.
* Refreshes are single-flight: one caller fetches (outside the lock), everyone else answers
  immediately from the cache or fails fast.
* After a failed fetch no new fetch starts until the cooldown passes, so an outage cannot pile
  up requests behind a slow upstream: callers get ``AuthUnavailableError`` (HTTP 503) at once.
"""

from __future__ import annotations

import json
import threading
import time
from collections.abc import Callable
from dataclasses import dataclass, field
from typing import Any, Protocol
from uuid import UUID

import httpx
import jwt

from app.core.config import Settings

SUPPORTED_ALGORITHMS = ("RS256", "ES256")
MAX_TTL_SECONDS = 600
MIN_UNKNOWN_KID_COOLDOWN_SECONDS = 30
_REQUIRED_CLAIMS = ["exp", "iat", "sub", "aud", "iss"]


class InvalidTokenError(Exception):
    """The token is missing, malformed, expired, forged or otherwise unacceptable."""


class AuthUnavailableError(Exception):
    """Keys needed to verify tokens cannot be obtained right now (fail closed, HTTP 503)."""


@dataclass(frozen=True)
class TokenClaims:
    sub: UUID
    claims: dict[str, Any] = field(default_factory=dict)


class JWKSProvider(Protocol):
    def get_signing_key(self, kid: str) -> jwt.PyJWK: ...


def _parse_keys(data: Any) -> dict[str, jwt.PyJWK]:
    """Parse a JWKS document into ``{kid: key}``, keeping only RS256/ES256 keys with a kid."""
    if not isinstance(data, dict) or not isinstance(data.get("keys"), list):
        raise ValueError("Malformed JWKS document")
    keys: dict[str, jwt.PyJWK] = {}
    for raw in data["keys"]:
        if not isinstance(raw, dict):
            continue
        kid = raw.get("kid")
        if not isinstance(kid, str) or not kid:
            continue
        try:
            key = jwt.PyJWK(raw)
        except jwt.PyJWTError:
            continue
        if key.algorithm_name in SUPPORTED_ALGORITHMS:
            keys[kid] = key
    return keys


class StaticJWKSProvider:
    """A fixed key set (local test mode and unit tests)."""

    def __init__(self, jwks: dict) -> None:
        jwk_set = jwt.PyJWKSet.from_dict(jwks)
        self._keys = {
            key.key_id: key
            for key in jwk_set.keys
            if key.key_id and key.algorithm_name in SUPPORTED_ALGORITHMS
        }

    def get_signing_key(self, kid: str) -> jwt.PyJWK:
        try:
            return self._keys[kid]
        except KeyError:
            raise InvalidTokenError("Unknown signing key") from None


class RemoteJWKSProvider:
    """JWKS fetched over HTTPS with a bounded cache, cooldowns and single-flight refresh."""

    def __init__(
        self,
        url: str,
        *,
        headers: dict[str, str] | None = None,
        ttl_seconds: int = MAX_TTL_SECONDS,
        unknown_kid_cooldown_seconds: int = 60,
        fetcher: Callable[[], dict] | None = None,
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        if not 1 <= ttl_seconds <= MAX_TTL_SECONDS:
            raise ValueError(f"ttl_seconds must be between 1 and {MAX_TTL_SECONDS}")
        if unknown_kid_cooldown_seconds < MIN_UNKNOWN_KID_COOLDOWN_SECONDS:
            raise ValueError(
                f"unknown_kid_cooldown_seconds must be at least {MIN_UNKNOWN_KID_COOLDOWN_SECONDS}"
            )
        self.url = url
        self.headers = headers
        self.ttl_seconds = ttl_seconds
        self.unknown_kid_cooldown_seconds = unknown_kid_cooldown_seconds
        self._fetcher = fetcher
        self._clock = clock

        # State, guarded by state_lock (which is never held during the network call).
        self.state_lock = threading.Lock()
        self.keys: dict[str, jwt.PyJWK] = {}
        self.expires_at: float | None = None  # None: nothing cached
        self.last_fetch: float | None = None
        self.last_failure: float | None = None
        self.refreshing = False

    # ---- network ---------------------------------------------------------------------

    def _fetch(self) -> dict[str, jwt.PyJWK]:
        if self._fetcher is not None:
            data = self._fetcher()
        else:
            response = httpx.get(self.url, headers=self.headers, timeout=5)
            response.raise_for_status()
            data = response.json()
        return _parse_keys(data)

    # ---- lookup ----------------------------------------------------------------------

    def get_signing_key(self, kid: str) -> jwt.PyJWK:
        cooldown = self.unknown_kid_cooldown_seconds
        with self.state_lock:
            now = self._clock()
            cache_valid = self.expires_at is not None and now < self.expires_at
            if cache_valid and kid in self.keys:
                return self.keys[kid]
            if not cache_valid:
                # Expired or empty: never serve what is left over.
                self.keys = {}
                self.expires_at = None
            in_failure_cooldown = (
                self.last_failure is not None and now - self.last_failure < cooldown
            )
            if self.refreshing or in_failure_cooldown:
                should_fetch = False
            elif not cache_valid:
                should_fetch = True
            else:  # valid cache, unknown kid
                should_fetch = self.last_fetch is None or now - self.last_fetch >= cooldown
            if should_fetch:
                self.refreshing = True

        if not should_fetch:
            self._answer_without_fetch(cache_valid)

        try:
            new_keys = self._fetch()
        except Exception:  # noqa: BLE001 - any failure (network, HTTP, JSON, shape) fails closed
            with self.state_lock:
                self.last_failure = self._clock()
                if not cache_valid:
                    self.keys = {}
                    self.expires_at = None
            if cache_valid:
                raise InvalidTokenError("Unknown signing key") from None
            raise AuthUnavailableError("Signing keys unavailable") from None
        else:
            with self.state_lock:
                fetched_at = self._clock()
                self.keys = new_keys
                self.expires_at = fetched_at + self.ttl_seconds
                self.last_fetch = fetched_at
                self.last_failure = None
            try:
                return new_keys[kid]
            except KeyError:
                raise InvalidTokenError("Unknown signing key") from None
        finally:
            with self.state_lock:
                self.refreshing = False

    @staticmethod
    def _answer_without_fetch(cache_valid: bool) -> None:
        if cache_valid:
            raise InvalidTokenError("Unknown signing key")
        raise AuthUnavailableError("Signing keys unavailable")


class TokenVerifier:
    """Verifies a bearer token's signature and claims; never raises anything else."""

    def __init__(
        self,
        issuer: str,
        audience: str,
        jwks: JWKSProvider,
        hs256_secret: str | None = None,
    ) -> None:
        self._issuer = issuer
        self._audience = audience
        self._jwks = jwks
        self._hs256_secret = hs256_secret or None

    def verify(self, token: str) -> TokenClaims:
        try:
            header = jwt.get_unverified_header(token)
        except jwt.PyJWTError:
            raise InvalidTokenError("Malformed token") from None

        alg = header.get("alg")
        key: Any
        if alg in SUPPORTED_ALGORITHMS:
            kid = header.get("kid")
            if not isinstance(kid, str) or not kid:
                raise InvalidTokenError("Token has no key id")
            jwk = self._jwks.get_signing_key(kid)
            if jwk.algorithm_name != alg:
                raise InvalidTokenError("Token algorithm does not match its key")
            key = jwk.key
        elif alg == "HS256" and self._hs256_secret:
            key = self._hs256_secret
        else:
            raise InvalidTokenError("Unsupported token algorithm")

        try:
            payload = jwt.decode(
                token,
                key,
                algorithms=[alg],
                audience=self._audience,
                issuer=self._issuer,
                leeway=10,
                options={"require": _REQUIRED_CLAIMS},
            )
        except jwt.PyJWTError:
            raise InvalidTokenError("Invalid token") from None

        try:
            sub = UUID(str(payload["sub"]))
        except (ValueError, TypeError):
            raise InvalidTokenError("Invalid subject") from None
        if "role" in payload and payload["role"] != "authenticated":
            raise InvalidTokenError("Unexpected role")
        if payload.get("is_anonymous"):
            raise InvalidTokenError("Anonymous users are not members")
        return TokenClaims(sub=sub, claims=payload)


def build_token_verifier(settings: Settings) -> TokenVerifier:
    if settings.AUTH_MODE == "local":
        path = settings.LOCAL_JWKS_PATH
        if not path.is_file():
            raise RuntimeError(
                f"Local auth mode needs a key set at {path}; create it with "
                "backend/scripts/local_auth.py gen-keys"
            )
        provider: JWKSProvider = StaticJWKSProvider(json.loads(path.read_text(encoding="utf-8")))
        secret = None
    else:
        headers = None
        if settings.SUPABASE_ANON_KEY is not None:
            headers = {"apikey": settings.SUPABASE_ANON_KEY.get_secret_value()}
        provider = RemoteJWKSProvider(
            settings.jwks_url,
            headers=headers,
            ttl_seconds=settings.JWKS_CACHE_TTL_SECONDS,
            unknown_kid_cooldown_seconds=settings.JWKS_UNKNOWN_KID_COOLDOWN_SECONDS,
        )
        secret = (
            settings.SUPABASE_JWT_SECRET.get_secret_value()
            if settings.SUPABASE_JWT_SECRET is not None
            else None
        )
    return TokenVerifier(settings.jwt_issuer, settings.jwt_audience, provider, hs256_secret=secret)


def mint_local_token(
    private_key: Any,
    kid: str,
    sub: str,
    issuer: str,
    audience: str,
    ttl_seconds: int = 3600,
    extra_claims: dict | None = None,
    algorithm: str = "RS256",
) -> str:
    """Sign a token the way Supabase would (tests and the offline local auth mode only)."""
    now = int(time.time())
    payload: dict[str, Any] = {
        "sub": str(sub),
        "aud": audience,
        "iss": issuer,
        "iat": now,
        "exp": now + ttl_seconds,
        "role": "authenticated",
    }
    payload.update(extra_claims or {})
    return jwt.encode(payload, private_key, algorithm=algorithm, headers={"kid": kid})
