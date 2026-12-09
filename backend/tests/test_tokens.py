"""SEC-02: forged, expired and unacceptable tokens are refused; a valid one is accepted.

Everything runs offline against GET /me with an in-memory profile repository.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import time
import uuid

import httpx
import jwt
import pytest
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import ec, rsa
from fastapi.testclient import TestClient

from app.core.tokens import (
    AuthUnavailableError,
    InvalidTokenError,
    RemoteJWKSProvider,
    StaticJWKSProvider,
    TokenVerifier,
)
from tests.conftest import TEST_AUDIENCE, TEST_ISSUER, TEST_KID
from tests.fakes import InMemoryProfileRepository, add_profile, use_fake_repo

EC_KID = "test-ec-1"


def _b64(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode()


def _claims(sub, **over) -> dict:
    now = int(time.time())
    claims = {
        "sub": str(sub),
        "aud": TEST_AUDIENCE,
        "iss": TEST_ISSUER,
        "iat": now,
        "exp": now + 3600,
        "role": "authenticated",
    }
    claims.update(over)
    return claims


@pytest.fixture
def member_id():
    return uuid.uuid4()


@pytest.fixture
def client(make_app, member_id):
    repo = InMemoryProfileRepository()
    add_profile(repo, user_id=member_id, username="ramesh")
    app = make_app()
    use_fake_repo(app, repo)
    return TestClient(app)


def _get_me(client: TestClient, token: str | None = None, scheme: str = "Bearer"):
    headers = {"Authorization": f"{scheme} {token}"} if token is not None else {}
    return client.get("/me", headers=headers)


def _assert_401(response) -> None:
    assert response.status_code == 401, response.text
    assert response.json()["code"] in {"invalid_token", "not_authenticated"}


# ---- accepted ---------------------------------------------------------------------------


def test_valid_rs256_token_is_accepted(client, make_token, member_id):
    response = _get_me(client, make_token(member_id))
    assert response.status_code == 200
    assert response.json()["username"] == "ramesh"


# ---- refused ----------------------------------------------------------------------------


def test_expired_token_is_401(client, make_token, member_id):
    _assert_401(_get_me(client, make_token(member_id, exp_offset=-3600)))


def test_wrong_issuer_is_401(client, make_token, member_id):
    _assert_401(_get_me(client, make_token(member_id, iss="https://evil.example/auth/v1")))


def test_wrong_audience_is_401(client, make_token, member_id):
    _assert_401(_get_me(client, make_token(member_id, aud="someone-else")))


def test_same_kid_different_key_is_401(client, make_token, member_id):
    other = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    _assert_401(_get_me(client, make_token(member_id, key=other)))


def test_unknown_kid_is_401(client, make_token, member_id):
    _assert_401(_get_me(client, make_token(member_id, kid="no-such-key")))


def test_token_without_kid_is_401(client, rsa_private_key, member_id):
    token = jwt.encode(_claims(member_id), rsa_private_key, algorithm="RS256")
    _assert_401(_get_me(client, token))


def test_alg_none_is_401(client, member_id):
    header = _b64(json.dumps({"alg": "none", "typ": "JWT", "kid": TEST_KID}).encode())
    payload = _b64(json.dumps(_claims(member_id)).encode())
    _assert_401(_get_me(client, f"{header}.{payload}."))


def test_hs256_signed_with_the_public_key_is_401(client, rsa_private_key, member_id):
    """Key-confusion attack: the RSA public PEM used as an HMAC secret."""
    pem = rsa_private_key.public_key().public_bytes(
        serialization.Encoding.PEM, serialization.PublicFormat.SubjectPublicKeyInfo
    )
    header = _b64(json.dumps({"alg": "HS256", "typ": "JWT", "kid": TEST_KID}).encode())
    payload = _b64(json.dumps(_claims(member_id)).encode())
    signing_input = f"{header}.{payload}".encode()
    signature = _b64(hmac.new(pem, signing_input, hashlib.sha256).digest())
    _assert_401(_get_me(client, f"{header}.{payload}.{signature}"))


@pytest.mark.parametrize("claim", ["sub", "exp", "iat"])
def test_missing_required_claim_is_401(client, make_token, member_id, claim):
    _assert_401(_get_me(client, make_token(member_id, drop=(claim,))))


def test_non_uuid_sub_is_401(client, make_token):
    _assert_401(_get_me(client, make_token("not-a-uuid")))


def test_anon_role_is_401(client, make_token, member_id):
    _assert_401(_get_me(client, make_token(member_id, extra={"role": "anon"})))


@pytest.mark.parametrize("role", ["service_role", "", None, "Authenticated"])
def test_other_role_values_are_401(client, make_token, member_id, role):
    _assert_401(_get_me(client, make_token(member_id, extra={"role": role})))


def test_token_without_a_role_claim_is_401(client, make_token, member_id):
    _assert_401(_get_me(client, make_token(member_id, drop=("role",))))


def test_token_without_a_role_claim_is_refused_by_the_verifier(token_verifier, make_token):
    with pytest.raises(InvalidTokenError):
        token_verifier.verify(make_token(drop=("role",)))
    assert token_verifier.verify(make_token()).sub  # the same token with the role passes


def test_anonymous_user_is_401(client, make_token, member_id):
    _assert_401(_get_me(client, make_token(member_id, extra={"is_anonymous": True})))


def test_garbage_token_is_401(client):
    _assert_401(_get_me(client, "this-is-not-a-jwt"))


def test_basic_scheme_is_401(client, make_token, member_id):
    _assert_401(_get_me(client, make_token(member_id), scheme="Basic"))


def test_no_authorization_header_is_401(client):
    _assert_401(_get_me(client))


def test_valid_token_without_a_profile_is_401(client, make_token):
    _assert_401(_get_me(client, make_token(uuid.uuid4())))


# ---- ES256 ------------------------------------------------------------------------------


@pytest.fixture
def es256_setup(make_app, local_jwks, member_id):
    ec_key = ec.generate_private_key(ec.SECP256R1())
    jwk = jwt.algorithms.ECAlgorithm.to_jwk(ec_key.public_key(), as_dict=True)
    jwk.update({"kid": EC_KID, "alg": "ES256", "use": "sig"})
    jwks = {"keys": [*local_jwks["keys"], jwk]}
    repo = InMemoryProfileRepository()
    add_profile(repo, user_id=member_id, username="ramesh")
    verifier = TokenVerifier(TEST_ISSUER, TEST_AUDIENCE, StaticJWKSProvider(jwks))
    app = make_app(token_verifier=verifier)
    use_fake_repo(app, repo)
    return TestClient(app), ec_key


def test_valid_es256_token_is_accepted(es256_setup, make_token, member_id):
    client, ec_key = es256_setup
    token = make_token(member_id, key=ec_key, kid=EC_KID, algorithm="ES256")
    assert _get_me(client, token).status_code == 200


def test_es256_header_pointing_at_the_rsa_kid_is_401(es256_setup, make_token, member_id):
    client, ec_key = es256_setup
    token = make_token(member_id, key=ec_key, kid=TEST_KID, algorithm="ES256")
    _assert_401(_get_me(client, token))


def test_rs256_header_pointing_at_the_ec_kid_is_401(es256_setup, make_token, member_id):
    client, _ = es256_setup
    _assert_401(_get_me(client, make_token(member_id, kid=EC_KID)))


# ---- TokenVerifier units ----------------------------------------------------------------


def _hs256(secret: str, sub=None) -> str:
    return jwt.encode(_claims(sub or uuid.uuid4()), secret, algorithm="HS256")


def test_hs256_is_accepted_only_with_the_configured_legacy_secret(local_jwks):
    provider = StaticJWKSProvider(local_jwks)
    secret = "legacy-secret-legacy-secret-legacy-secret"
    verifier = TokenVerifier(TEST_ISSUER, TEST_AUDIENCE, provider, hs256_secret=secret)
    assert verifier.verify(_hs256(secret)).sub
    with pytest.raises(InvalidTokenError):
        verifier.verify(_hs256("some-other-secret-some-other-secret-0000"))


def test_hs256_is_refused_when_no_secret_is_configured(local_jwks):
    verifier = TokenVerifier(TEST_ISSUER, TEST_AUDIENCE, StaticJWKSProvider(local_jwks))
    with pytest.raises(InvalidTokenError):
        verifier.verify(_hs256("legacy-secret-legacy-secret-legacy-secret"))


def _unreachable() -> dict:
    raise httpx.ConnectError("connection refused")


def test_unreachable_jwks_is_auth_unavailable(make_app, make_token, member_id):
    provider = RemoteJWKSProvider("https://example.invalid/jwks", fetcher=_unreachable)
    with pytest.raises(AuthUnavailableError):
        provider.get_signing_key("any-kid")

    repo = InMemoryProfileRepository()
    add_profile(repo, user_id=member_id, username="ramesh")
    verifier = TokenVerifier(
        TEST_ISSUER,
        TEST_AUDIENCE,
        RemoteJWKSProvider("https://example.invalid/jwks", fetcher=_unreachable),
    )
    app = make_app(token_verifier=verifier)
    use_fake_repo(app, repo)
    response = _get_me(TestClient(app), make_token(member_id))
    assert response.status_code == 503
    assert response.json() == {
        "detail": "Authentication unavailable",
        "code": "auth_unavailable",
    }
