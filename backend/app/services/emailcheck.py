"""E-mail address check shared by the business settings and the public account request.

An address must have a sensible shape, and a domain that is one or two typed letters away from a
common provider ("gmial.com", "gmail.comhhh") is refused with a "Did you mean ...?" suggestion.
The same rules are mirrored in admin/src/pages/settings/SettingsPage.tsx.
"""

from __future__ import annotations

import re

# Domain labels are letters, digits and inner hyphens; the top-level domain is 2-24 letters.
# Empty labels are impossible, so this also refuses consecutive dots in the domain.
_EMAIL_DOMAIN_RE = re.compile(r"^(?:[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?\.)+[A-Za-z]{2,24}$")
# The local part: RFC 5322 "atext" and dots, minus "?", "&" and "=" (IN-03). Those three would
# turn a mailto: link into one that adds a CC, a subject or a body ("a?cc=x@evil.com"); a colon,
# angle brackets, quotes and spaces are not atext, so "mailto:"-style values are refused too.
_EMAIL_LOCAL_RE = re.compile(r"^[A-Za-z0-9!#$%'*+/^_`{|}~.-]+$")
EMAIL_MESSAGE = "Enter an e-mail address like name@example.com."
# A domain within this edit distance of a common provider (or the provider plus trailing
# letters, like "gmail.comhhh") is treated as a typo.
COMMON_EMAIL_PROVIDERS = (
    "gmail.com",
    "googlemail.com",
    "yahoo.com",
    "yahoo.co.in",
    "outlook.com",
    "hotmail.com",
    "live.com",
    "rediffmail.com",
    "icloud.com",
)
# Real mail domains that sit within the edit distance of a provider above; never "correct" them.
_EMAIL_NEAR_MISSES_OK = frozenset(
    {
        "ymail.com",
        "mail.com",
        "email.com",
        "yahoo.co.uk",
        "yahoo.co.jp",
        "yahoo.co.id",
        "yahoo.ca",
        "live.ca",
        "live.cn",
        "hotmail.ca",
    }
)
_EMAIL_TYPO_DISTANCE = 2
_TRAILING_LETTERS_RE = re.compile(r"^[a-z]+$")


def check_email(value: str) -> str:
    """The address (surrounding spaces removed) when it looks right, else ``ValueError``."""
    value = value.strip()
    if len(value) > 254 or value.count("@") != 1:
        raise ValueError(EMAIL_MESSAGE)
    local, domain = value.split("@")
    if (
        not local
        or not _EMAIL_LOCAL_RE.fullmatch(local)
        or ".." in local
        or local.startswith(".")
        or local.endswith(".")
    ):
        raise ValueError(EMAIL_MESSAGE)
    provider = _likely_provider_typo(domain)
    if provider is not None:
        raise ValueError(f"Did you mean {local}@{provider}?")
    if not _EMAIL_DOMAIN_RE.fullmatch(domain):
        raise ValueError(EMAIL_MESSAGE)
    return value


def _edit_distance(a: str, b: str) -> int:
    previous = list(range(len(b) + 1))
    for i, char_a in enumerate(a, 1):
        current = [i]
        for j, char_b in enumerate(b, 1):
            current.append(
                min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + (char_a != char_b))
            )
        previous = current
    return previous[-1]


def _likely_provider_typo(domain: str) -> str | None:
    """The common provider this domain looks like a typo of, or None."""
    domain = domain.lower()
    if domain in COMMON_EMAIL_PROVIDERS or domain in _EMAIL_NEAR_MISSES_OK:
        return None
    for provider in COMMON_EMAIL_PROVIDERS:
        if domain.startswith(provider) and _TRAILING_LETTERS_RE.fullmatch(domain[len(provider) :]):
            return provider
    best: str | None = None
    best_distance = _EMAIL_TYPO_DISTANCE + 1
    for provider in COMMON_EMAIL_PROVIDERS:
        distance = _edit_distance(domain, provider)
        if distance < best_distance:
            best, best_distance = provider, distance
    return best
