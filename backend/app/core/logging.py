"""Log redaction: tokens, passwords, API keys and database passwords never reach a log.

``RedactingFormatter`` scrubs the fully formatted record (message and traceback), so it does
not matter which code path logged the secret. ``configure_logging`` puts it on the root
logger and on every handler of the uvicorn loggers.
"""

from __future__ import annotations

import logging
import re
import sys
from typing import IO

_KEY_NAMES = (
    "new_password|password|secret|token|apikey|api_key|service_role_key|"
    "authorization|jwt_secret"
)

_JWT = re.compile(r"\beyJ[A-Za-z0-9_-]*\.[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]*)?")
_AUTH_HEADER = re.compile(
    r"""(?ix)
    (\bauthorization["']?\s*[:=]\s*["']?)      # the header name and separator
    (?:(?:bearer|basic)\s+)?                   # optional scheme
    [^\s"',;}]+                                # the credential
    """
)
_BEARER = re.compile(r"(?i)\b(bearer)\s+(?!\[REDACTED)[A-Za-z0-9._~+/=-]+")
_KEYED_VALUE = re.compile(
    rf"""(?ix)
    (["']?[\w.-]*(?:{_KEY_NAMES})["']?\s*[:=]\s*)       # key and separator
    ("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|[^\s,;&}}\]]+)   # quoted or bare value
    """
)
# The payment page's session token is the path segment after /pay/ (access lines, error traces).
_PAY_TOKEN = re.compile(r"(/pay/)[A-Za-z0-9_-]{8,}")
_SB_KEY = re.compile(r"\bsb_(?:secret|publishable)_[A-Za-z0-9_-]+")
_DB_URL = re.compile(r"(?i)\b(postgres(?:ql)?(?:\+\w+)?://[^:/@\s]*:)(\S*)@")


def redact(text: str) -> str:
    text = _JWT.sub("[REDACTED_JWT]", text)
    text = _AUTH_HEADER.sub(r"\1[REDACTED]", text)
    text = _BEARER.sub(r"\1 [REDACTED]", text)
    text = _KEYED_VALUE.sub(r"\1[REDACTED]", text)
    text = _SB_KEY.sub("[REDACTED]", text)
    text = _DB_URL.sub(r"\1[REDACTED]@", text)
    return _PAY_TOKEN.sub(r"\1[REDACTED]", text)


class RedactingFormatter(logging.Formatter):
    """Formats like ``logging.Formatter`` (or like ``inner``) and redacts the whole result."""

    def __init__(
        self,
        fmt: str | None = None,
        datefmt: str | None = None,
        inner: logging.Formatter | None = None,
    ) -> None:
        super().__init__(fmt, datefmt)
        self._inner = inner

    def format(self, record: logging.LogRecord) -> str:
        formatted = (self._inner or super()).format(record)
        return redact(formatted)


class _ManagedHandler(logging.StreamHandler):
    """Root handler that follows ``sys.stderr`` (pytest and uvicorn may swap it)."""

    def __init__(self) -> None:
        self._target: IO[str] | None = None
        super().__init__()

    @property
    def stream(self) -> IO[str]:  # type: ignore[override]
        return self._target if self._target is not None else sys.stderr

    @stream.setter
    def stream(self, _value: IO[str]) -> None:
        return None  # the target is only ever set through set_target

    def set_target(self, stream: IO[str] | None) -> None:
        self._target = stream


_FORMAT = "%(asctime)s %(levelname)s %(name)s: %(message)s"
_UVICORN_LOGGERS = ("uvicorn", "uvicorn.error", "uvicorn.access")


def configure_logging(level: str = "INFO", stream: IO[str] | None = None) -> None:
    """Idempotent: one redacting root handler, redacting formatters on the uvicorn handlers."""
    root = logging.getLogger()
    handler = next((h for h in root.handlers if isinstance(h, _ManagedHandler)), None)
    if handler is None:
        handler = _ManagedHandler()
        handler.setFormatter(RedactingFormatter(_FORMAT))
        root.addHandler(handler)
    handler.set_target(stream)
    root.setLevel(level.upper())

    for name in _UVICORN_LOGGERS:
        for existing in logging.getLogger(name).handlers:
            if not isinstance(existing.formatter, RedactingFormatter):
                existing.setFormatter(RedactingFormatter(inner=existing.formatter))
