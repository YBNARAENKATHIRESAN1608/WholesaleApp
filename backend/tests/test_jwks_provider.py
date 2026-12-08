"""RemoteJWKSProvider: bounded cache, cooldowns, outage behaviour, single-flight (no database)."""

from __future__ import annotations

import json
import threading

import jwt
import pytest
from cryptography.hazmat.primitives.asymmetric import ec

from app.core.tokens import (
    AuthUnavailableError,
    InvalidTokenError,
    RemoteJWKSProvider,
    TokenVerifier,
)


class Clock:
    def __init__(self, now: float = 0.0) -> None:
        self.now = now

    def __call__(self) -> float:
        return self.now


class Fetcher:
    """Counts calls and serves a mutable JWKS; can fail or block on a chosen call."""

    def __init__(self, jwks: dict) -> None:
        self.jwks = jwks
        self.calls = 0
        self.error: Exception | None = None
        self.block_call: int | None = None
        self.entered = threading.Event()
        self.release = threading.Event()

    def __call__(self) -> dict:
        self.calls += 1
        if self.block_call == self.calls:
            self.entered.set()
            assert self.release.wait(timeout=10)
        if self.error is not None:
            raise self.error
        return self.jwks


@pytest.fixture(scope="module")
def ec_key():
    return ec.generate_private_key(ec.SECP256R1())


@pytest.fixture(scope="module")
def ec_jwk(ec_key):
    jwk = jwt.algorithms.ECAlgorithm.to_jwk(ec_key.public_key(), as_dict=True)
    jwk.update({"kid": "ec-1", "alg": "ES256", "use": "sig"})
    return jwk


@pytest.fixture
def rsa_jwk(local_jwks):
    return local_jwks["keys"][0]


@pytest.fixture
def clock():
    return Clock()


def make_provider(fetcher, clock, **kwargs):
    return RemoteJWKSProvider(
        "https://example.invalid/jwks", fetcher=fetcher, clock=clock, **kwargs
    )


def test_removed_key_stops_verifying_within_600_seconds(rsa_jwk, ec_jwk, clock):
    fetcher = Fetcher({"keys": [rsa_jwk, ec_jwk]})
    provider = make_provider(fetcher, clock)
    assert provider.get_signing_key("test-rsa-1")
    fetcher.jwks = {"keys": [ec_jwk]}  # the RSA key is revoked upstream

    clock.now = 599
    assert provider.get_signing_key("test-rsa-1")  # still cached
    assert fetcher.calls == 1

    clock.now = 601
    with pytest.raises(InvalidTokenError):
        provider.get_signing_key("test-rsa-1")
    assert fetcher.calls == 2
    assert provider.get_signing_key("ec-1")  # the surviving key still works


def test_unknown_kid_burst_causes_at_most_one_fetch_per_cooldown(rsa_jwk, clock):
    fetcher = Fetcher({"keys": [rsa_jwk]})
    provider = make_provider(fetcher, clock)
    provider.get_signing_key("test-rsa-1")
    assert fetcher.calls == 1

    for i in range(100):
        with pytest.raises(InvalidTokenError):
            provider.get_signing_key(f"random-{i}")
    assert fetcher.calls == 1  # all inside the cooldown after the first fetch

    clock.now = 60
    for i in range(100):
        with pytest.raises(InvalidTokenError):
            provider.get_signing_key(f"other-{i}")
    assert fetcher.calls == 2  # exactly one more fetch after the cooldown


def test_newly_published_kid_is_accepted_once_cooldown_has_passed(rsa_jwk, ec_jwk, clock):
    fetcher = Fetcher({"keys": [rsa_jwk]})
    provider = make_provider(fetcher, clock)
    provider.get_signing_key("test-rsa-1")
    fetcher.jwks = {"keys": [rsa_jwk, ec_jwk]}

    clock.now = 10
    with pytest.raises(InvalidTokenError):
        provider.get_signing_key("ec-1")
    assert fetcher.calls == 1

    clock.now = 61
    assert provider.get_signing_key("ec-1")
    assert fetcher.calls == 2


def test_expired_cache_and_failing_fetch_fails_closed(rsa_jwk, clock):
    fetcher = Fetcher({"keys": [rsa_jwk]})
    provider = make_provider(fetcher, clock)
    provider.get_signing_key("test-rsa-1")
    fetcher.error = ConnectionError("down")

    clock.now = 601
    with pytest.raises(AuthUnavailableError):
        provider.get_signing_key("test-rsa-1")
    assert provider.keys == {}  # the expired key is not kept
    with pytest.raises(AuthUnavailableError):
        provider.get_signing_key("test-rsa-1")


def test_constructor_limits(clock):
    fetcher = Fetcher({"keys": []})
    with pytest.raises(ValueError):
        make_provider(fetcher, clock, ttl_seconds=601)
    with pytest.raises(ValueError):
        make_provider(fetcher, clock, ttl_seconds=0)
    with pytest.raises(ValueError):
        make_provider(fetcher, clock, unknown_kid_cooldown_seconds=29)
    make_provider(fetcher, clock, ttl_seconds=600, unknown_kid_cooldown_seconds=30)


def test_token_verifier_over_remote_provider(rsa_jwk, make_token, clock):
    fetcher = Fetcher({"keys": [rsa_jwk]})
    verifier = TokenVerifier(
        "wholesale-local-auth", "authenticated", make_provider(fetcher, clock)
    )
    token = make_token("5b0c8d2e-7a53-4c58-9d3e-111111111111")
    claims = verifier.verify(token)
    assert str(claims.sub) == "5b0c8d2e-7a53-4c58-9d3e-111111111111"
    with pytest.raises(InvalidTokenError):
        verifier.verify(make_token(kid="unknown-kid"))


def test_outage_burst_fails_fast_with_one_fetch(rsa_jwk, clock):
    fetcher = Fetcher({"keys": [rsa_jwk]})
    fetcher.error = ConnectionError("down")
    provider = make_provider(fetcher, clock)

    for _ in range(100):
        with pytest.raises(AuthUnavailableError):
            provider.get_signing_key("test-rsa-1")
    assert fetcher.calls == 1

    clock.now = 59  # still inside the failure cooldown
    for _ in range(100):
        with pytest.raises(AuthUnavailableError):
            provider.get_signing_key("test-rsa-1")
    assert fetcher.calls == 1

    clock.now = 61  # cooldown over and the upstream is back
    fetcher.error = None
    assert provider.get_signing_key("test-rsa-1")
    assert fetcher.calls == 2


@pytest.mark.parametrize(
    "failure",
    [
        ConnectionError("down"),
        json.JSONDecodeError("bad", "doc", 0),
        ValueError("bad"),
        KeyError("keys"),
        RuntimeError("anything"),
    ],
)
def test_any_fetch_exception_resets_the_refreshing_flag(rsa_jwk, clock, failure):
    fetcher = Fetcher({"keys": [rsa_jwk]})
    fetcher.error = failure
    provider = make_provider(fetcher, clock)
    with pytest.raises(AuthUnavailableError):
        provider.get_signing_key("test-rsa-1")
    assert provider.refreshing is False

    fetcher.error = None
    clock.now = 61
    assert provider.get_signing_key("test-rsa-1")  # not wedged in permanent 503


def test_malformed_document_is_a_failed_fetch(clock):
    fetcher = Fetcher({"nope": 1})
    provider = make_provider(fetcher, clock)
    with pytest.raises(AuthUnavailableError):
        provider.get_signing_key("any")
    assert provider.refreshing is False


def test_failed_refresh_with_valid_cache_keeps_the_cache(rsa_jwk, clock):
    fetcher = Fetcher({"keys": [rsa_jwk]})
    provider = make_provider(fetcher, clock)
    provider.get_signing_key("test-rsa-1")
    fetcher.error = ConnectionError("down")

    clock.now = 61
    with pytest.raises(InvalidTokenError):
        provider.get_signing_key("new-kid")  # refresh attempted and failed
    assert fetcher.calls == 2
    assert provider.get_signing_key("test-rsa-1")  # cached key still served
    with pytest.raises(InvalidTokenError):
        provider.get_signing_key("another-kid")  # failure cooldown: no new fetch
    assert fetcher.calls == 2


def test_single_flight_other_callers_do_not_wait(rsa_jwk, clock):
    fetcher = Fetcher({"keys": [rsa_jwk]})
    fetcher.block_call = 2
    provider = make_provider(fetcher, clock)
    provider.get_signing_key("test-rsa-1")  # call 1 completes immediately

    clock.now = 61
    results: list[BaseException | None] = []

    def refresher() -> None:
        try:
            provider.get_signing_key("new-kid")
            results.append(None)
        except InvalidTokenError as exc:
            results.append(exc)

    thread = threading.Thread(target=refresher)
    thread.start()
    try:
        assert fetcher.entered.wait(timeout=10)
        assert provider.refreshing is True
        # While the refresh is blocked, other lookups answer at once.
        assert provider.get_signing_key("test-rsa-1")  # cached and still valid
        with pytest.raises(InvalidTokenError):
            provider.get_signing_key("yet-another-kid")
        assert fetcher.calls == 2
    finally:
        fetcher.release.set()
        thread.join(timeout=10)
    assert provider.refreshing is False
    assert len(results) == 1


def test_single_flight_with_empty_cache_is_unavailable_not_blocked(rsa_jwk, clock):
    fetcher = Fetcher({"keys": [rsa_jwk]})
    fetcher.block_call = 1
    provider = make_provider(fetcher, clock)
    thread = threading.Thread(target=lambda: provider.get_signing_key("test-rsa-1"))
    thread.start()
    try:
        assert fetcher.entered.wait(timeout=10)
        with pytest.raises(AuthUnavailableError):
            provider.get_signing_key("test-rsa-1")
        assert fetcher.calls == 1
    finally:
        fetcher.release.set()
        thread.join(timeout=10)
    assert provider.get_signing_key("test-rsa-1")  # the in-flight fetch populated the cache
