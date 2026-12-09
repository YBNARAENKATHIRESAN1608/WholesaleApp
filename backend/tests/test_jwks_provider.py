"""RemoteJWKSProvider: bounded cache, cooldowns, outage behaviour, single-flight (no database)."""

from __future__ import annotations

import json
import threading
import time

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
        self.on_call = None

    def __call__(self) -> dict:
        self.calls += 1
        if self.on_call is not None:
            self.on_call()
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


class Deferred:
    """A spawn() stand-in that keeps background refreshes until the test runs them."""

    def __init__(self) -> None:
        self.pending: list = []

    def __call__(self, target) -> None:
        self.pending.append(target)

    def run_all(self) -> None:
        while self.pending:
            self.pending.pop(0)()


def inline(target) -> None:
    target()


def make_provider(fetcher, clock, **kwargs):
    kwargs.setdefault("spawn", inline)  # background refreshes run synchronously by default
    return RemoteJWKSProvider(
        "https://example.invalid/jwks", fetcher=fetcher, clock=clock, **kwargs
    )


def test_removed_key_stops_verifying_within_600_seconds(rsa_jwk, ec_jwk, clock):
    fetcher = Fetcher({"keys": [rsa_jwk, ec_jwk]})
    provider = make_provider(fetcher, clock)
    assert provider.get_signing_key("test-rsa-1")
    fetcher.jwks = {"keys": [ec_jwk]}  # the RSA key is revoked upstream

    clock.now = 599
    assert provider.get_signing_key("test-rsa-1")  # answered from the still-valid cache ...
    assert fetcher.calls == 2  # ... while a refresh ahead fetched the new set

    clock.now = 601
    with pytest.raises(InvalidTokenError):
        provider.get_signing_key("test-rsa-1")
    assert provider.get_signing_key("ec-1")  # the surviving key still works


def test_removed_key_without_traffic_stops_at_expiry(rsa_jwk, ec_jwk, clock):
    fetcher = Fetcher({"keys": [rsa_jwk, ec_jwk]})
    provider = make_provider(fetcher, clock)
    assert provider.get_signing_key("test-rsa-1")
    fetcher.jwks = {"keys": [ec_jwk]}

    clock.now = 479  # before the refresh-ahead point: no fetch
    assert provider.get_signing_key("test-rsa-1")
    assert fetcher.calls == 1

    clock.now = 601  # expired: a synchronous fetch decides
    with pytest.raises(InvalidTokenError):
        provider.get_signing_key("test-rsa-1")
    assert fetcher.calls == 2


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
    with pytest.raises(ValueError):
        make_provider(fetcher, clock, failure_retry_seconds=0)
    with pytest.raises(ValueError):
        make_provider(fetcher, clock, wait_timeout_seconds=-1)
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


def test_outage_burst_fails_fast_with_one_fetch_per_retry_interval(rsa_jwk, clock):
    fetcher = Fetcher({"keys": [rsa_jwk]})
    fetcher.error = ConnectionError("down")
    provider = make_provider(fetcher, clock)

    for _ in range(100):
        with pytest.raises(AuthUnavailableError):
            provider.get_signing_key("test-rsa-1")
    assert fetcher.calls == 1

    clock.now = 4.9  # still inside the empty-cache retry interval (5 s)
    for _ in range(100):
        with pytest.raises(AuthUnavailableError):
            provider.get_signing_key("test-rsa-1")
    assert fetcher.calls == 1

    clock.now = 5  # one more attempt, still down
    for _ in range(100):
        with pytest.raises(AuthUnavailableError):
            provider.get_signing_key("test-rsa-1")
    assert fetcher.calls == 2

    clock.now = 10  # retry interval over and the upstream is back
    fetcher.error = None
    assert provider.get_signing_key("test-rsa-1")
    assert fetcher.calls == 3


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


def test_single_flight_with_empty_cache_waits_only_a_bounded_time(rsa_jwk, clock):
    fetcher = Fetcher({"keys": [rsa_jwk]})
    fetcher.block_call = 1
    provider = make_provider(fetcher, clock, wait_timeout_seconds=0.05)
    thread = threading.Thread(target=lambda: provider.get_signing_key("test-rsa-1"))
    thread.start()
    try:
        assert fetcher.entered.wait(timeout=10)
        started = time.monotonic()
        with pytest.raises(AuthUnavailableError):
            provider.get_signing_key("test-rsa-1")
        assert time.monotonic() - started < 2  # bounded, not stuck behind the upstream
        assert fetcher.calls == 1
    finally:
        fetcher.release.set()
        thread.join(timeout=10)
    assert provider.get_signing_key("test-rsa-1")  # the in-flight fetch populated the cache


def _wait_until(predicate, timeout: float = 10.0) -> None:
    deadline = time.monotonic() + timeout
    while not predicate():
        assert time.monotonic() < deadline, "condition not reached"
        time.sleep(0.005)


def test_caller_waits_for_the_in_flight_fetch_instead_of_failing(rsa_jwk, clock):
    fetcher = Fetcher({"keys": [rsa_jwk]})
    fetcher.block_call = 1
    provider = make_provider(fetcher, clock, wait_timeout_seconds=10)
    first = threading.Thread(target=lambda: provider.get_signing_key("test-rsa-1"))
    first.start()
    results: list = []

    def waiter() -> None:
        try:
            results.append(provider.get_signing_key("test-rsa-1"))
        except Exception as exc:  # noqa: BLE001 - recorded for the assertion
            results.append(exc)

    second = threading.Thread(target=waiter)
    try:
        assert fetcher.entered.wait(timeout=10)
        second.start()
        _wait_until(lambda: len(provider._fetch_done._waiters) == 1)  # really waiting
    finally:
        fetcher.release.set()
        first.join(timeout=10)
        second.join(timeout=10)
    assert len(results) == 1
    assert results[0] is not None and not isinstance(results[0], Exception)
    assert fetcher.calls == 1  # the waiter reused the in-flight fetch


# ---- WR-02: refresh ahead, no 503 at the TTL boundary -----------------------------------


def test_refresh_ahead_starts_at_80_percent_and_keeps_answering_from_cache(rsa_jwk, clock):
    fetcher = Fetcher({"keys": [rsa_jwk]})
    spawn = Deferred()
    provider = make_provider(fetcher, clock, spawn=spawn)
    provider.get_signing_key("test-rsa-1")

    clock.now = 479.9
    assert provider.get_signing_key("test-rsa-1")
    assert spawn.pending == []

    clock.now = 480
    for _ in range(100):  # a burst of parallel app calls right at the refresh point
        assert provider.get_signing_key("test-rsa-1")
    assert len(spawn.pending) == 1  # single flight: exactly one refresh started
    assert provider.refreshing is True
    assert fetcher.calls == 1

    clock.now = 599  # the refresh is slow, but the cache is still inside its TTL
    assert provider.get_signing_key("test-rsa-1")

    spawn.run_all()
    assert fetcher.calls == 2
    assert provider.refreshing is False
    assert provider.expires_at == 599 + 600  # counted from when the refresh fetch started


def test_concurrent_lookups_around_the_ttl_boundary_never_503(rsa_jwk, clock):
    """Reproduction of WR-02: a slow refresh at expiry used to 503 every other caller."""
    fetcher = Fetcher({"keys": [rsa_jwk]})
    fetcher.block_call = 2
    provider = make_provider(fetcher, clock, spawn=_real_thread)
    provider.get_signing_key("test-rsa-1")

    clock.now = 590  # near expiry: refresh ahead starts in the background and blocks
    assert provider.get_signing_key("test-rsa-1")
    try:
        assert fetcher.entered.wait(timeout=10)
        for _ in range(50):
            assert provider.get_signing_key("test-rsa-1")  # no AuthUnavailableError
    finally:
        fetcher.release.set()
    _wait_until(lambda: provider.refreshing is False)
    assert provider.expires_at == 590 + 600


def _real_thread(target) -> None:
    threading.Thread(target=target, daemon=True).start()


def test_one_failed_refresh_ahead_does_not_black_out_auth(rsa_jwk, clock):
    fetcher = Fetcher({"keys": [rsa_jwk]})
    provider = make_provider(fetcher, clock)
    provider.get_signing_key("test-rsa-1")

    fetcher.error = ConnectionError("blip")
    clock.now = 480
    assert provider.get_signing_key("test-rsa-1")  # refresh failed, cache still served
    assert fetcher.calls == 2
    assert provider.refreshing is False

    clock.now = 484  # inside the retry interval: no new fetch, still served
    assert provider.get_signing_key("test-rsa-1")
    assert fetcher.calls == 2

    fetcher.error = None
    clock.now = 485  # retried and recovered
    assert provider.get_signing_key("test-rsa-1")
    assert fetcher.calls == 3
    assert provider.last_failure is None
    assert provider.expires_at == 485 + 600

    clock.now = 700  # well past the first set's expiry, no 503
    assert provider.get_signing_key("test-rsa-1")


def test_failing_refreshes_never_serve_keys_past_the_ttl(rsa_jwk, clock):
    fetcher = Fetcher({"keys": [rsa_jwk]})
    provider = make_provider(fetcher, clock)
    provider.get_signing_key("test-rsa-1")
    fetcher.error = ConnectionError("down")

    for second in range(480, 600):
        clock.now = second
        assert provider.get_signing_key("test-rsa-1")
    assert fetcher.calls == 1 + len(range(480, 600, 5))  # one retry every 5 s

    clock.now = 600  # the cap: an expired key is never served
    with pytest.raises(AuthUnavailableError):
        provider.get_signing_key("test-rsa-1")
    assert provider.keys == {}


def test_key_age_counts_from_the_start_of_the_fetch(rsa_jwk, clock):
    fetcher = Fetcher({"keys": [rsa_jwk]})

    def slow_fetch() -> None:
        clock.now += 3  # the fetch itself takes 3 s

    fetcher.on_call = slow_fetch
    provider = make_provider(fetcher, clock)
    provider.get_signing_key("test-rsa-1")
    assert provider.expires_at == 600  # started at 0, finished at 3
    fetcher.on_call = None
    fetcher.error = ConnectionError("down")

    clock.now = 599.9
    assert provider.get_signing_key("test-rsa-1")
    clock.now = 600
    with pytest.raises(AuthUnavailableError):
        provider.get_signing_key("test-rsa-1")


def test_spawn_failure_resets_the_flag_and_retries_later(rsa_jwk, clock):
    fetcher = Fetcher({"keys": [rsa_jwk]})

    def broken_spawn(_target) -> None:
        raise RuntimeError("can't start new thread")

    provider = make_provider(fetcher, clock, spawn=broken_spawn)
    provider.get_signing_key("test-rsa-1")
    clock.now = 480
    assert provider.get_signing_key("test-rsa-1")
    assert provider.refreshing is False
    assert provider.refresh_at == 485
