"""SEC-05 / SEC-08: quiet, throttled production surface. All offline."""

from __future__ import annotations

import io
import logging

import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError

from app.core.config import Settings
from app.core.logging import RedactingFormatter, configure_logging, redact
from app.main import create_app
from app.services.auth_admin import member_email
from tests.fakes import InMemoryProfileRepository, add_profile, use_fake_repo

PRODUCTION = {
    "ENV": "production",
    "AUTH_MODE": "supabase",
    "SUPABASE_URL": "https://example.supabase.co",
    "SUPABASE_SERVICE_ROLE_KEY": "dummy",
    "ADMIN_ORIGIN": "https://admin.example.com",
}
NEW_PASSWORD = "SuperSecret#2026"
CURRENT_PASSWORD = "Temp@12345"
PASSWORD_BODY = {"current_password": CURRENT_PASSWORD, "new_password": NEW_PASSWORD}
DOCS_PATHS = ("/docs", "/redoc", "/openapi.json")


def _bearer(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


@pytest.fixture
def repo():
    return InMemoryProfileRepository()


@pytest.fixture
def member_id(repo):
    return add_profile(repo, username="ramesh")


@pytest.fixture
def restore_logging():
    """Put the root logger and the uvicorn loggers back as they were."""
    root = logging.getLogger()
    names = ["uvicorn", "uvicorn.error", "uvicorn.access"]
    saved_root = (list(root.handlers), root.level)
    saved = {n: (list(logging.getLogger(n).handlers), logging.getLogger(n).level) for n in names}
    yield
    root.handlers[:] = saved_root[0]
    root.setLevel(saved_root[1])
    for name, (handlers, level) in saved.items():
        logging.getLogger(name).handlers[:] = handlers
        logging.getLogger(name).setLevel(level)


# ---- docs are off unless ENV is explicitly development or test --------------------------


def test_docs_are_404_in_production(make_app):
    client = TestClient(make_app(**PRODUCTION))
    for path in DOCS_PATHS:
        assert client.get(path).status_code == 404, path


def test_docs_are_404_when_env_is_not_set_at_all(monkeypatch, token_verifier, local_auth_admin):
    monkeypatch.delenv("ENV", raising=False)
    settings = Settings(
        _env_file=None,
        AUTH_MODE="supabase",
        SUPABASE_URL="https://example.supabase.co",
        SUPABASE_SERVICE_ROLE_KEY="dummy",
        ADMIN_ORIGIN="https://admin.example.com",
        DATABASE_URL=None,
    )
    assert settings.ENV == "production"
    app = create_app(settings, token_verifier=token_verifier, auth_admin=local_auth_admin)
    client = TestClient(app)
    for path in DOCS_PATHS:
        assert client.get(path).status_code == 404, path


def test_openapi_is_served_in_development(make_app):
    response = TestClient(make_app(ENV="development")).get("/openapi.json")
    assert response.status_code == 200


# ---- rate limits ------------------------------------------------------------------------


def test_default_rate_limit_returns_429(make_app):
    client = TestClient(make_app(RATE_LIMIT_DEFAULT="3/minute"))
    assert [client.get("/health").status_code for _ in range(3)] == [200, 200, 200]
    response = client.get("/health")
    assert response.status_code == 429
    assert response.json() == {"detail": "Too many requests", "code": "rate_limited"}


def test_default_rate_limit_also_covers_routes_under_included_routers(
    make_app, make_token, repo, member_id
):
    app = make_app(RATE_LIMIT_DEFAULT="3/minute")
    use_fake_repo(app, repo)
    client = TestClient(app)
    headers = _bearer(make_token(member_id))
    assert [client.get("/me", headers=headers).status_code for _ in range(3)] == [200] * 3
    assert client.get("/me", headers=headers).status_code == 429


def test_the_default_limit_is_per_client_not_per_path(make_app):
    client = TestClient(make_app(RATE_LIMIT_DEFAULT="3/minute"))
    for index in range(3):
        client.get(f"/nothing-{index}")
    assert client.get("/health").status_code == 429


def test_password_route_has_its_own_stricter_limit(make_app, make_token, repo, member_id):
    app = make_app(RATE_LIMIT_PASSWORD="2/minute")
    use_fake_repo(app, repo)
    client = TestClient(app)
    headers = _bearer(make_token(member_id))
    body = PASSWORD_BODY
    # No auth account behind the fake profile: 403 invalid_current_password, but counted.
    assert client.post("/me/password", json=body, headers=headers).status_code != 429
    assert client.post("/me/password", json=body, headers=headers).status_code != 429
    response = client.post("/me/password", json=body, headers=headers)
    assert response.status_code == 429
    assert response.json() == {"detail": "Too many requests", "code": "rate_limited"}


def test_password_limit_is_per_user(make_app, make_token, repo, member_id):
    other = add_profile(repo, username="suresh")
    app = make_app(RATE_LIMIT_PASSWORD="1/minute")
    use_fake_repo(app, repo)
    client = TestClient(app)
    body = PASSWORD_BODY
    first = client.post("/me/password", json=body, headers=_bearer(make_token(member_id)))
    assert first.status_code != 429
    again = client.post("/me/password", json=body, headers=_bearer(make_token(member_id)))
    assert again.status_code == 429
    second_user = client.post("/me/password", json=body, headers=_bearer(make_token(other)))
    assert second_user.status_code != 429


def test_password_attempts_without_a_token_do_not_consume_a_users_budget(make_app):
    client = TestClient(make_app(RATE_LIMIT_PASSWORD="1/minute"))
    for _ in range(3):
        assert client.post("/me/password", json=PASSWORD_BODY).status_code == 401


# ---- WR-03: bad rate settings fail at startup; storage failures fail closed ----------------


@pytest.mark.parametrize(
    "overrides",
    [
        {"RATE_LIMIT_DEFAULT": "lots"},
        {"RATE_LIMIT_DEFAULT": "120/fortnight"},
        {"RATE_LIMIT_PASSWORD": "five"},
        {"RATE_LIMIT_PASSWORD": "5/minute;10/hour"},  # the password limiter takes one rate
    ],
)
def test_invalid_rate_limit_settings_are_refused_at_startup(make_settings, overrides):
    with pytest.raises(ValidationError):
        make_settings(**overrides)


def test_valid_rate_limit_settings_are_accepted(make_settings):
    settings = make_settings(RATE_LIMIT_DEFAULT="10/second;1000/hour", RATE_LIMIT_PASSWORD="3/hour")
    assert settings.RATE_LIMIT_DEFAULT == "10/second;1000/hour"


class _BrokenStorageStrategy:
    def hit(self, *_args, **_kwargs):
        raise ConnectionError("rate-limit storage is down")


@pytest.fixture
def broken_limits_app(make_app, repo, member_id):
    app = make_app()
    use_fake_repo(app, repo)
    app.state.limiter._limiter = _BrokenStorageStrategy()
    return app


def test_storage_failure_fails_closed_with_503(broken_limits_app, make_token, member_id):
    client = TestClient(broken_limits_app, raise_server_exceptions=False)
    for method, path in (("GET", "/me"), ("POST", "/webhooks/razorpay"), ("GET", "/nope")):
        response = client.request(method, path, headers=_bearer(make_token(member_id)))
        assert response.status_code == 503, path
        assert response.json() == {
            "detail": "Rate limiting unavailable",
            "code": "rate_limit_unavailable",
        }


def test_storage_failure_keeps_the_liveness_probe_up(broken_limits_app):
    response = TestClient(broken_limits_app, raise_server_exceptions=False).get("/health")
    assert response.status_code == 200
    assert response.json() == {"status": "ok"}


def test_storage_failure_503_carries_cors_and_logs_only_the_class(
    broken_limits_app, restore_logging
):
    buffer = io.StringIO()
    configure_logging("INFO", stream=buffer)
    response = TestClient(broken_limits_app, raise_server_exceptions=False).get(
        "/me", headers={"Origin": "http://localhost:5173"}
    )
    assert response.status_code == 503
    assert response.headers["access-control-allow-origin"] == "http://localhost:5173"
    output = buffer.getvalue()
    assert "ConnectionError" in output
    assert "storage is down" not in output
    assert "Traceback" not in output


def test_password_limiter_storage_failure_is_503(make_app, make_token, repo, member_id):
    app = make_app()
    use_fake_repo(app, repo)
    app.state.password_limiter._strategy = _BrokenStorageStrategy()
    response = TestClient(app, raise_server_exceptions=False).post(
        "/me/password", json=PASSWORD_BODY, headers=_bearer(make_token(member_id))
    )
    assert response.status_code == 503
    assert response.json()["code"] == "rate_limit_unavailable"


# ---- generic errors ---------------------------------------------------------------------


def test_unhandled_error_is_generic(make_app):
    app = make_app()

    def boom():
        raise RuntimeError("db-password=hunter2 internal")

    app.add_api_route("/boom", boom, methods=["GET"])
    response = TestClient(app, raise_server_exceptions=False).get("/boom")
    assert response.status_code == 500
    assert response.json() == {"detail": "Internal server error", "code": "internal_error"}
    for leak in ("hunter2", "Traceback", "RuntimeError"):
        assert leak not in response.text


def test_validation_errors_never_echo_the_submitted_value(
    make_app, make_token, repo, member_id
):
    app = make_app()
    use_fake_repo(app, repo)
    response = TestClient(app).post(
        "/me/password", json={"new_password": "short-pw1"}, headers=_bearer(make_token(member_id))
    )
    assert response.status_code == 422
    body = response.json()
    assert body["code"] == "validation_error"
    assert "short-pw1" not in response.text
    for item in body["detail"]:
        assert set(item) == {"loc", "msg", "type"}


def test_malformed_json_is_a_clean_422(make_app, make_token, repo, member_id):
    app = make_app()
    use_fake_repo(app, repo)
    response = TestClient(app).post(
        "/me/password",
        content=b'{"new_password": "abc',
        headers={**_bearer(make_token(member_id)), "Content-Type": "application/json"},
    )
    assert response.status_code == 422
    assert response.json()["code"] == "validation_error"
    assert "abc" not in response.text


def test_not_found_and_method_not_allowed_are_uniform(make_app):
    client = TestClient(make_app())
    missing = client.get("/no-such-route")
    assert missing.status_code == 404
    assert missing.json() == {"detail": "Not Found", "code": "http_404"}
    wrong_method = client.post("/health")
    assert wrong_method.status_code == 405
    assert wrong_method.json()["code"] == "http_405"


# ---- log redaction ----------------------------------------------------------------------

FAKE_JWT = "eyJhbGciOiJSUzI1NiIsImtpZCI6ImsxIn0.eyJzdWIiOiIxMjMifQ.c2lnbmF0dXJlLWJ5dGVz"


@pytest.mark.parametrize(
    ("text", "secret"),
    [
        (f"token was {FAKE_JWT} here", FAKE_JWT),
        ("Authorization: Bearer abc.def.ghi", "abc.def.ghi"),
        ("authorization=abcdef0123456789", "abcdef0123456789"),
        ("got Bearer s3cr3t-tok3n-value", "s3cr3t-tok3n-value"),
        ('{"new_password": "SuperSecret#1"}', "SuperSecret#1"),
        ("password=hunter2hunter2", "hunter2hunter2"),
        ("SUPABASE_SERVICE_ROLE_KEY=abc123xyz456", "abc123xyz456"),
        ("apikey=sb_secret_xyz", "sb_secret_xyz"),
        ("key sb_publishable_AbC123 used", "sb_publishable_AbC123"),
        ("RAZORPAY_WEBHOOK_SECRET: whsec_12345", "whsec_12345"),
        ("postgresql+psycopg://user:pw123@host:5432/db", "pw123"),
        ("postgres://user:p@ss-word@host/db", "p@ss-word"),
        ("postgresql://user:pw123@host/db", "pw123"),
    ],
)
def test_redact_removes_secrets(text, secret):
    cleaned = redact(text)
    assert secret not in cleaned
    assert "[REDACTED" in cleaned


def test_redact_leaves_ordinary_text_alone():
    text = "Password changed for user 6f1c1f0e-2d1b-4c25-9f43-0a2b3c4d5e6f on GET /health"
    assert redact(text) == text


def test_configure_logging_redacts_inside_tracebacks(restore_logging):
    buffer = io.StringIO()
    configure_logging("INFO", stream=buffer)
    logger = logging.getLogger("app.test.redaction")
    try:
        raise RuntimeError(f"failed with password=hunter2 and Authorization: Bearer {FAKE_JWT}")
    except RuntimeError:
        logger.exception("boom with postgresql+psycopg://user:pw123@host:5432/db")
    output = buffer.getvalue()
    assert "Traceback" in output  # the traceback is still there, just scrubbed
    for secret in ("hunter2", FAKE_JWT, "pw123"):
        assert secret not in output


def test_configure_logging_twice_adds_no_duplicate_handler(restore_logging):
    root = logging.getLogger()
    configure_logging("INFO", stream=io.StringIO())
    configure_logging("INFO", stream=io.StringIO())
    managed = [h for h in root.handlers if isinstance(h.formatter, RedactingFormatter)]
    assert len(managed) == 1


def test_uvicorn_handlers_are_wrapped(restore_logging):
    logger = logging.getLogger("uvicorn.access")
    buffer = io.StringIO()
    handler = logging.StreamHandler(buffer)
    handler.setFormatter(logging.Formatter("%(message)s"))
    logger.addHandler(handler)
    configure_logging("INFO")
    configure_logging("INFO")  # idempotent: must not wrap twice
    logger.setLevel(logging.INFO)
    logger.info("GET /x?token=abc123secret&ok=1 Bearer longsecretvalue")
    assert "abc123secret" not in buffer.getvalue()
    assert "longsecretvalue" not in buffer.getvalue()
    assert isinstance(handler.formatter, RedactingFormatter)


def test_password_change_leaves_no_secret_in_the_log(
    make_app, make_token, repo, local_auth_admin, restore_logging
):
    user_id = local_auth_admin.create_user(member_email("ramesh"), CURRENT_PASSWORD)
    add_profile(repo, user_id=user_id, username="ramesh", must_change_password=True)
    app = make_app()
    use_fake_repo(app, repo)
    buffer = io.StringIO()
    configure_logging("DEBUG", stream=buffer)  # after create_app: points the handler at buffer

    token = make_token(user_id)
    response = TestClient(app).post(
        "/me/password", json=PASSWORD_BODY, headers=_bearer(token)
    )
    assert response.status_code == 204

    output = buffer.getvalue()
    assert str(user_id) in output  # the audit line is there ...
    assert token not in output  # ... but no credentials
    assert NEW_PASSWORD not in output
    assert CURRENT_PASSWORD not in output


# ---- CORS -------------------------------------------------------------------------------


def _preflight(client: TestClient, origin: str, path: str = "/me"):
    return client.options(
        path,
        headers={
            "Origin": origin,
            "Access-Control-Request-Method": "GET",
            "Access-Control-Request-Headers": "authorization",
        },
    )


def test_preflight_from_another_origin_gets_no_allow_origin(make_app):
    client = TestClient(make_app(ADMIN_ORIGIN="http://localhost:5173"))
    response = _preflight(client, "https://evil.example")
    assert "access-control-allow-origin" not in response.headers


def test_preflight_from_the_admin_origin_is_allowed_without_credentials(make_app):
    client = TestClient(make_app(ADMIN_ORIGIN="http://localhost:5173"))
    response = _preflight(client, "http://localhost:5173")
    assert response.status_code == 200
    assert response.headers["access-control-allow-origin"] == "http://localhost:5173"
    assert "access-control-allow-credentials" not in response.headers


def test_simple_request_from_another_origin_gets_no_allow_origin(make_app):
    client = TestClient(make_app())
    response = client.get("/health", headers={"Origin": "https://evil.example"})
    assert response.status_code == 200
    assert "access-control-allow-origin" not in response.headers


def test_unauthorised_responses_still_carry_cors_for_the_admin_origin(make_app):
    client = TestClient(make_app(ADMIN_ORIGIN="http://localhost:5173"))
    response = client.get("/me", headers={"Origin": "http://localhost:5173"})
    assert response.status_code == 401
    assert response.headers["access-control-allow-origin"] == "http://localhost:5173"


# ---- settings ---------------------------------------------------------------------------


def test_wildcard_admin_origin_is_rejected(make_settings):
    with pytest.raises(ValidationError):
        make_settings(ADMIN_ORIGIN="*")


def test_local_auth_without_env_is_rejected(monkeypatch):
    monkeypatch.delenv("ENV", raising=False)
    with pytest.raises(ValidationError):
        Settings(_env_file=None, AUTH_MODE="local", ADMIN_ORIGIN="https://admin.example.com")


# ---- WR-07: the JWKS URL and issuer cannot be pointed elsewhere --------------------------

_SUPABASE_PROD = {**PRODUCTION, "SUPABASE_URL": "https://abcdefgh.supabase.co"}


def _prod_settings(**overrides) -> Settings:
    return Settings(_env_file=None, **{**_SUPABASE_PROD, **overrides})


def test_production_accepts_the_projects_own_jwks_url_and_issuer():
    settings = _prod_settings(
        SUPABASE_PROJECT_REF="abcdefgh",
        SUPABASE_JWKS_URL="https://abcdefgh.supabase.co/auth/v1/.well-known/jwks.json",
        SUPABASE_JWT_ISSUER="https://abcdefgh.supabase.co/auth/v1",
    )
    assert settings.jwks_url.endswith("/auth/v1/.well-known/jwks.json")
    _prod_settings()  # the derived defaults are fine as well


@pytest.mark.parametrize(
    "overrides",
    [
        {"SUPABASE_JWKS_URL": "http://abcdefgh.supabase.co/auth/v1/.well-known/jwks.json"},
        {"SUPABASE_JWKS_URL": "https://other.supabase.co/auth/v1/.well-known/jwks.json"},
        {"SUPABASE_JWKS_URL": "https://abcdefgh.supabase.co.evil.example/auth/v1/jwks.json"},
        {"SUPABASE_JWKS_URL": "https://abcdefgh.supabase.co/auth/v1"},
        {"SUPABASE_JWT_ISSUER": "https://other.supabase.co/auth/v1"},
        {"SUPABASE_JWT_ISSUER": "http://abcdefgh.supabase.co/auth/v1"},
        {"SUPABASE_JWT_ISSUER": "https://abcdefgh.supabase.co/auth/v1/"},
        {"SUPABASE_PROJECT_REF": "someotherref"},
    ],
)
def test_production_refuses_foreign_or_plain_http_key_sources(overrides):
    with pytest.raises(ValidationError):
        _prod_settings(**overrides)


def test_plain_http_jwks_is_refused_in_every_environment(make_settings):
    with pytest.raises(ValidationError):
        make_settings(
            AUTH_MODE="supabase",
            SUPABASE_URL="https://abcdefgh.supabase.co",
            SUPABASE_JWKS_URL="http://abcdefgh.supabase.co/auth/v1/.well-known/jwks.json",
        )


# ---- WR-08: database TLS cannot be downgraded in production ------------------------------

_DB = "postgresql://postgres.ref:pw@aws-0-x.pooler.supabase.com:5432/postgres"


@pytest.mark.parametrize("mode", ["disable", "allow", "prefer", "DISABLE", " prefer"])
def test_production_refuses_a_weak_sslmode(mode):
    with pytest.raises(ValidationError):
        Settings(_env_file=None, **{**PRODUCTION, "DATABASE_URL": f"{_DB}?sslmode={mode}"})


def test_production_refuses_a_weak_sslmode_hidden_in_a_repeated_parameter():
    url = f"{_DB}?sslmode=require&sslmode=disable"
    with pytest.raises(ValidationError):
        Settings(_env_file=None, **{**PRODUCTION, "DATABASE_URL": url})


@pytest.mark.parametrize("query", ["", "?sslmode=require", "?sslmode=verify-ca",
                                   "?sslmode=verify-full&sslrootcert=C:/certs/supabase.crt"])
def test_production_accepts_encrypting_sslmodes(query):
    settings = Settings(_env_file=None, **{**PRODUCTION, "DATABASE_URL": _DB + query})
    assert settings.DATABASE_URL.startswith("postgresql+psycopg://")


def test_weak_sslmode_stays_possible_outside_production(make_settings):
    settings = make_settings(DATABASE_URL="postgresql://u:p@localhost:5432/db?sslmode=disable")
    assert settings.DATABASE_URL.endswith("sslmode=disable")


def test_engine_defaults_to_sslmode_require_and_honours_the_url(monkeypatch):
    from app.core import db

    captured: list[dict] = []

    class _FakeEngine:
        pass

    def fake_create_engine(url, **options):
        captured.append(options["connect_args"])
        return _FakeEngine()

    monkeypatch.setattr(db, "create_engine", fake_create_engine)
    monkeypatch.setattr(db.event, "listens_for", lambda *_a, **_k: (lambda fn: fn))
    db.make_engine("postgresql+psycopg://u:p@h:5432/db", "public")
    db.make_engine("postgresql+psycopg://u:p@h:5432/db?sslmode=verify-full", "public")
    assert captured[0]["sslmode"] == "require"
    assert "sslmode" not in captured[1]  # the URL's own mode is used as given


# ---- IN-01: a 500 carries CORS headers for the admin origin like any other error ----------


def _boom_app(make_app):
    app = make_app(ADMIN_ORIGIN="http://localhost:5173")

    def boom():
        raise RuntimeError("db-password=hunter2 internal")

    app.add_api_route("/boom", boom, methods=["GET"])
    return app


def test_unhandled_error_carries_cors_for_the_admin_origin(make_app):
    client = TestClient(_boom_app(make_app), raise_server_exceptions=False)
    response = client.get("/boom", headers={"Origin": "http://localhost:5173"})
    assert response.status_code == 500
    assert response.json() == {"detail": "Internal server error", "code": "internal_error"}
    assert response.headers["access-control-allow-origin"] == "http://localhost:5173"
    assert "hunter2" not in response.text


def test_unhandled_error_gives_no_cors_to_other_origins(make_app):
    client = TestClient(_boom_app(make_app), raise_server_exceptions=False)
    response = client.get("/boom", headers={"Origin": "https://evil.example"})
    assert response.status_code == 500
    assert "access-control-allow-origin" not in response.headers


def test_unhandled_error_is_logged_once_and_redacted(make_app, restore_logging):
    app = _boom_app(make_app)
    buffer = io.StringIO()
    configure_logging("INFO", stream=buffer)
    TestClient(app, raise_server_exceptions=False).get("/boom")
    output = buffer.getvalue()
    assert output.count("Unhandled error on GET /boom") == 1
    assert "hunter2" not in output
