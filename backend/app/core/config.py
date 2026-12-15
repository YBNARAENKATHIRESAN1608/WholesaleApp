"""Application settings, loaded from backend/.env through pydantic-settings.

The settings are fail-closed: ENV defaults to "production", and production refuses the local
test auth mode, so a missing or partial configuration can never weaken authentication.
"""

from __future__ import annotations

import os
import re
from functools import lru_cache
from pathlib import Path
from typing import Literal
from urllib.parse import quote, urlsplit

from limits import parse_many
from pydantic import Field, SecretStr, ValidationInfo, field_validator, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict
from sqlalchemy.engine import make_url
from sqlalchemy.exc import ArgumentError

BACKEND_DIR = Path(__file__).resolve().parents[2]
REPO_ROOT = BACKEND_DIR.parent

SCHEMA_NAME_RE = re.compile(r"^[a-z_][a-z0-9_]{0,62}$")

_EMAIL_RE = re.compile(r"^[^@\s<>]+@[^@\s<>]+\.[^@\s<>]+$")
_RAZORPAY_KEY_ID_RE = re.compile(r"^rzp_(test|live)_[A-Za-z0-9]{6,40}$")
_PASSWORD_PLACEHOLDERS = {"<password>", "[your-password]", "[password]", "<your-password>"}
_URL_RE = re.compile(
    r"^(?P<scheme>[A-Za-z][A-Za-z0-9+.-]*://)(?P<user>[^:/@]*)"
    r"(?::(?P<password>.*))?@(?P<tail>[^@]*)$"
)


# libpq modes that may fall back to (or start with) an unencrypted connection (WR-08).
WEAK_SSLMODES = frozenset({"disable", "allow", "prefer"})


def url_sslmodes(url: str) -> list[str]:
    """Every ``sslmode`` given in a database URL's query string (lower case)."""
    value = make_url(url).query.get("sslmode")
    if value is None:
        return []
    values = [value] if isinstance(value, str) else list(value)
    return [v.strip().lower() for v in values]


def _normalise_db_url(url: str) -> str:
    """Make a plain postgres URL use the psycopg 3 driver."""
    for prefix in ("postgresql://", "postgres://"):
        if url.startswith(prefix):
            return "postgresql+psycopg://" + url[len(prefix) :]
    return url


def _inject_password(url: str, password: str) -> str:
    """Replace an empty or placeholder password in a database URL with the real one."""
    match = _URL_RE.match(url)
    if match is None:
        return url
    current = match.group("password")
    if current is not None and current.strip().lower() not in _PASSWORD_PLACEHOLDERS | {""}:
        return url
    return (
        f"{match.group('scheme')}{match.group('user')}:{quote(password, safe='')}"
        f"@{match.group('tail')}"
    )


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=BACKEND_DIR / ".env",
        env_file_encoding="utf-8",
        extra="ignore",
        env_ignore_empty=True,
        hide_input_in_errors=True,
    )

    ENV: Literal["development", "test", "production"] = "production"
    AUTH_MODE: Literal["local", "supabase"] = "supabase"

    SUPABASE_URL: str | None = None
    SUPABASE_PROJECT_REF: str | None = None
    SUPABASE_ANON_KEY: SecretStr | None = None
    SUPABASE_SERVICE_ROLE_KEY: SecretStr | None = None
    SUPABASE_JWKS_URL: str | None = None
    SUPABASE_JWT_ISSUER: str | None = None
    SUPABASE_JWT_AUDIENCE: str = "authenticated"
    SUPABASE_DB_PASSWORD: SecretStr | None = None
    SUPABASE_JWT_SECRET: SecretStr | None = None

    # repr=False: these URLs carry the database password.
    DATABASE_URL: str | None = Field(default=None, repr=False)
    TEST_DATABASE_URL: str | None = Field(default=None, repr=False)
    DB_SCHEMA: str = "public"

    ADMIN_ORIGIN: str = "http://localhost:5173"

    LOCAL_JWT_ISSUER: str = "wholesale-local-auth"
    LOCAL_JWKS_PATH: Path = Path(".local_keys/jwks.json")
    LOCAL_PRIVATE_KEY_PATH: Path = Path(".local_keys/private.pem")
    LOCAL_AUTH_STORE_PATH: Path = Path(".local_auth/users.json")

    JWKS_CACHE_TTL_SECONDS: int = 600
    JWKS_UNKNOWN_KID_COOLDOWN_SECONDS: int = 60

    RATE_LIMIT_DEFAULT: str = "120/minute"
    RATE_LIMIT_PASSWORD: str = "5/minute"  # noqa: S105 (a rate, not a password)
    RATE_LIMIT_MEDIA: str = "1200/minute"
    # Public account-request routes (D-13): submit and status poll, one bucket per client address.
    RATE_LIMIT_ACCOUNT_REQUEST: str = "5/hour"
    RATE_LIMIT_REQUEST_STATUS: str = "30/minute"
    ACCOUNT_REQUEST_MAX_PENDING: int = 100
    RATE_LIMIT_STORAGE_URI: str = "memory://"

    # Product photos live here (relative: under backend/). Production: /data/media.
    MEDIA_ROOT: Path = Path("media")
    MEDIA_MAX_IMAGE_BYTES: int = 8 * 1024 * 1024

    # Product CSV import limits (CAT-07).
    CSV_MAX_BYTES: int = 2 * 1024 * 1024
    CSV_MAX_ROWS: int = 5000
    CSV_MAX_ERRORS: int = 200

    # Razorpay (PAY-01, PAY-02). With the key id or secret unset, "pay now" answers 503
    # payments_not_configured (D-04) and nothing is written.
    RAZORPAY_KEY_ID: str | None = None
    RAZORPAY_KEY_SECRET: SecretStr | None = None
    RAZORPAY_WEBHOOK_SECRET: SecretStr | None = None
    # How long a payment-page link stays valid (never past the order's payment deadline).
    PAYMENT_SESSION_MINUTES: int = 15
    RATE_LIMIT_PAYMENT_PAGE: str = "30/minute"
    # Seconds between sweeps that cancel unpaid online orders past their deadline (0 = off).
    EXPIRY_SWEEP_SECONDS: int = 60
    # Invoice PDFs live here (relative: under backend/). Never inside MEDIA_ROOT: media is served.
    INVOICE_ROOT: Path = Path("private/invoices")
    LOG_LEVEL: str = "INFO"

    # E-mail to the owner for each new order (NTF-02). With these unset the sender is a no-op.
    SMTP_HOST: str | None = None
    SMTP_PORT: int = 587
    SMTP_SECURITY: Literal["starttls", "ssl"] = "starttls"
    SMTP_USERNAME: str | None = None
    SMTP_PASSWORD: SecretStr | None = None
    SMTP_FROM: str | None = None

    # Expo push service (NTF-01). Always https: tokens and order numbers travel in the body.
    EXPO_PUSH_URL: str = "https://exp.host/--/api/v2/push/send"

    SEED_ADMIN_PASSWORD: SecretStr | None = None
    SEED_MEMBER_TEMP_PASSWORD: SecretStr | None = None
    SEED_PASSWORDS_FILE: Path = Path.home() / ".wholesale-app" / "initial-passwords.txt"

    # ---- field validators -------------------------------------------------------------

    @field_validator("DATABASE_URL", "TEST_DATABASE_URL")
    @classmethod
    def _normalise_url(cls, value: str | None) -> str | None:
        return _normalise_db_url(value.strip()) if value else value

    @field_validator("SUPABASE_URL")
    @classmethod
    def _strip_supabase_url(cls, value: str | None) -> str | None:
        return value.strip().rstrip("/") if value else value

    @field_validator("DB_SCHEMA")
    @classmethod
    def _check_schema(cls, value: str) -> str:
        if not SCHEMA_NAME_RE.match(value):
            raise ValueError("DB_SCHEMA must match ^[a-z_][a-z0-9_]{0,62}$")
        return value

    @field_validator("ADMIN_ORIGIN")
    @classmethod
    def _check_admin_origin(cls, value: str) -> str:
        value = value.strip().rstrip("/")
        if not value or "*" in value:
            raise ValueError("ADMIN_ORIGIN must be one explicit origin, never a wildcard")
        return value

    @field_validator("SMTP_PORT")
    @classmethod
    def _check_smtp_port(cls, value: int) -> int:
        if not 1 <= value <= 65535:
            raise ValueError("SMTP_PORT must be between 1 and 65535")
        return value

    @field_validator("SMTP_FROM")
    @classmethod
    def _check_smtp_from(cls, value: str | None) -> str | None:
        if value is None:
            return value
        value = value.strip()
        if not _EMAIL_RE.match(value):
            raise ValueError("SMTP_FROM must be an e-mail address")
        return value

    @field_validator("EXPO_PUSH_URL")
    @classmethod
    def _check_expo_push_url(cls, value: str) -> str:
        value = value.strip()
        if not value.startswith("https://"):
            raise ValueError("EXPO_PUSH_URL must be an https URL")
        return value

    @field_validator("RATE_LIMIT_DEFAULT")
    @classmethod
    def _check_default_rate(cls, value: str) -> str:
        # slowapi parses application limits lazily (on the first request); parse them here so
        # a typo stops the service at startup instead of turning every request into a 500.
        try:
            parse_many(value)
        except ValueError:
            raise ValueError("RATE_LIMIT_DEFAULT must be a rate such as 120/minute") from None
        return value

    @field_validator("RATE_LIMIT_PASSWORD")
    @classmethod
    def _check_password_rate(cls, value: str) -> str:
        try:
            single = len(parse_many(value)) == 1  # limits.parse would drop all but the first
        except ValueError:
            single = False
        if not single:
            raise ValueError("RATE_LIMIT_PASSWORD must be one rate such as 5/minute")
        return value

    @field_validator("RATE_LIMIT_MEDIA")
    @classmethod
    def _check_media_rate(cls, value: str) -> str:
        try:
            single = len(parse_many(value)) == 1
        except ValueError:
            single = False
        if not single:
            raise ValueError("RATE_LIMIT_MEDIA must be one rate such as 1200/minute")
        return value

    @field_validator("RATE_LIMIT_ACCOUNT_REQUEST", "RATE_LIMIT_REQUEST_STATUS")
    @classmethod
    def _check_request_rates(cls, value: str, info: ValidationInfo) -> str:
        try:
            single = len(parse_many(value)) == 1
        except ValueError:
            single = False
        if not single:
            raise ValueError(f"{info.field_name} must be one rate such as 5/hour")
        return value

    @field_validator("RAZORPAY_KEY_ID")
    @classmethod
    def _check_razorpay_key_id(cls, value: str | None) -> str | None:
        if value is None:
            return value
        value = value.strip()
        if not _RAZORPAY_KEY_ID_RE.match(value):
            raise ValueError("RAZORPAY_KEY_ID must look like rzp_test_xxxxxx or rzp_live_xxxxxx")
        return value

    @field_validator("RATE_LIMIT_PAYMENT_PAGE")
    @classmethod
    def _check_payment_page_rate(cls, value: str) -> str:
        try:
            single = len(parse_many(value)) == 1
        except ValueError:
            single = False
        if not single:
            raise ValueError("RATE_LIMIT_PAYMENT_PAGE must be one rate such as 30/minute")
        return value

    @field_validator("PAYMENT_SESSION_MINUTES")
    @classmethod
    def _check_payment_session_minutes(cls, value: int) -> int:
        if not 5 <= value <= 60:
            raise ValueError("PAYMENT_SESSION_MINUTES must be between 5 and 60")
        return value

    @field_validator("EXPIRY_SWEEP_SECONDS")
    @classmethod
    def _check_expiry_sweep_seconds(cls, value: int) -> int:
        if value != 0 and not 10 <= value <= 3600:
            raise ValueError("EXPIRY_SWEEP_SECONDS must be 0 (off) or between 10 and 3600")
        return value

    @field_validator("ACCOUNT_REQUEST_MAX_PENDING")
    @classmethod
    def _check_max_pending(cls, value: int) -> int:
        if not 1 <= value <= 10000:
            raise ValueError("ACCOUNT_REQUEST_MAX_PENDING must be between 1 and 10000")
        return value

    @field_validator("JWKS_CACHE_TTL_SECONDS")
    @classmethod
    def _check_ttl(cls, value: int) -> int:
        if not 1 <= value <= 600:
            raise ValueError("JWKS_CACHE_TTL_SECONDS must be between 1 and 600")
        return value

    @field_validator("JWKS_UNKNOWN_KID_COOLDOWN_SECONDS")
    @classmethod
    def _check_cooldown(cls, value: int) -> int:
        if value < 30:
            raise ValueError("JWKS_UNKNOWN_KID_COOLDOWN_SECONDS must be at least 30")
        return value

    # ---- cross-field validation -------------------------------------------------------

    @model_validator(mode="after")
    def _finalise(self) -> Settings:
        # Inject the separate DB password into a URL that has none (or a placeholder).
        if self.SUPABASE_DB_PASSWORD is not None:
            password = self.SUPABASE_DB_PASSWORD.get_secret_value()
            if password:
                if self.DATABASE_URL:
                    self.DATABASE_URL = _inject_password(self.DATABASE_URL, password)
                if self.TEST_DATABASE_URL:
                    self.TEST_DATABASE_URL = _inject_password(self.TEST_DATABASE_URL, password)

        # Relative local-auth paths are resolved against backend/ so any cwd works.
        for name in ("LOCAL_JWKS_PATH", "LOCAL_PRIVATE_KEY_PATH", "LOCAL_AUTH_STORE_PATH"):
            path = Path(getattr(self, name))
            setattr(self, name, path if path.is_absolute() else (BACKEND_DIR / path).resolve())
        media_root = Path(self.MEDIA_ROOT)
        self.MEDIA_ROOT = (
            media_root if media_root.is_absolute() else (BACKEND_DIR / media_root).resolve()
        )

        invoice_root = Path(self.INVOICE_ROOT)
        self.INVOICE_ROOT = (
            invoice_root if invoice_root.is_absolute() else (BACKEND_DIR / invoice_root).resolve()
        )
        if self.INVOICE_ROOT == self.MEDIA_ROOT or self.MEDIA_ROOT in self.INVOICE_ROOT.parents:
            raise ValueError("INVOICE_ROOT must be outside MEDIA_ROOT")

        # The seed passwords file must live outside the repository.
        seed_file = Path(os.path.expanduser(str(self.SEED_PASSWORDS_FILE))).resolve()
        repo = REPO_ROOT.resolve()
        if seed_file == repo or repo in seed_file.parents:
            raise ValueError("SEED_PASSWORDS_FILE must be outside the repository")
        self.SEED_PASSWORDS_FILE = seed_file

        if self.AUTH_MODE == "supabase":
            self._check_supabase_auth_urls()

        if self.ENV == "production":
            if self.AUTH_MODE != "supabase":
                raise ValueError("AUTH_MODE=local is not allowed when ENV is production")
            key = self.SUPABASE_SERVICE_ROLE_KEY
            if key is None or not key.get_secret_value():
                raise ValueError("SUPABASE_SERVICE_ROLE_KEY is required when ENV is production")
            if not self.ADMIN_ORIGIN.startswith("https://"):
                raise ValueError("ADMIN_ORIGIN must be https when ENV is production")
            if self.DATABASE_URL:
                try:
                    modes = url_sslmodes(self.DATABASE_URL)
                except ArgumentError:
                    raise ValueError("DATABASE_URL is not a valid database URL") from None
                if any(mode in WEAK_SSLMODES for mode in modes):
                    raise ValueError(
                        "DATABASE_URL must not set sslmode=disable, allow or prefer when ENV "
                        "is production"
                    )
        return self

    def _check_supabase_auth_urls(self) -> None:
        """JWKS integrity is the root of all authentication (WR-07)."""
        if not (self.SUPABASE_URL or "").startswith("https://"):
            raise ValueError("AUTH_MODE=supabase requires an https SUPABASE_URL")
        if not self.jwks_url.startswith("https://"):
            raise ValueError("SUPABASE_JWKS_URL must be an https URL")
        if self.ENV != "production":
            return
        # In production the keys and the issuer must belong to the SUPABASE_URL project. The
        # trailing "/" stops https://<ref>.supabase.co.evil.example from matching.
        project_auth = f"{self.SUPABASE_URL}/auth/v1"
        if not self.jwks_url.startswith(project_auth + "/"):
            raise ValueError(
                "SUPABASE_JWKS_URL must be under <SUPABASE_URL>/auth/v1/ when ENV is production"
            )
        if self.jwt_issuer != project_auth:
            raise ValueError(
                "SUPABASE_JWT_ISSUER must be <SUPABASE_URL>/auth/v1 when ENV is production"
            )
        host = (urlsplit(self.SUPABASE_URL or "").hostname or "").lower()
        ref = (self.SUPABASE_PROJECT_REF or "").strip().lower()
        if ref and host.endswith(".supabase.co") and host != f"{ref}.supabase.co":
            raise ValueError("SUPABASE_URL does not belong to SUPABASE_PROJECT_REF")

    # ---- derived values ---------------------------------------------------------------

    @property
    def is_production(self) -> bool:
        return self.ENV == "production"

    @property
    def smtp_configured(self) -> bool:
        password = self.SMTP_PASSWORD
        return bool(
            self.SMTP_HOST
            and self.SMTP_USERNAME
            and password is not None
            and password.get_secret_value()
            and self.SMTP_FROM
        )

    @property
    def payments_configured(self) -> bool:
        secret = self.RAZORPAY_KEY_SECRET
        return bool(self.RAZORPAY_KEY_ID and secret is not None and secret.get_secret_value())

    @property
    def jwt_issuer(self) -> str:
        if self.AUTH_MODE == "local":
            return self.LOCAL_JWT_ISSUER
        return self.SUPABASE_JWT_ISSUER or f"{self.SUPABASE_URL}/auth/v1"

    @property
    def jwt_audience(self) -> str:
        return self.SUPABASE_JWT_AUDIENCE

    @property
    def jwks_url(self) -> str:
        return self.SUPABASE_JWKS_URL or f"{self.SUPABASE_URL}/auth/v1/.well-known/jwks.json"


@lru_cache
def get_settings() -> Settings:
    return Settings()
