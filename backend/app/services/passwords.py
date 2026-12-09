"""One-time temporary passwords for new and reset accounts (D-13).

The result is shown to the admin once and never logged, stored in the audit log, or returned by
any later read. Do not log, print or ``repr`` it.
"""

from __future__ import annotations

import secrets

# No 0/O, 1/l/I: the owner reads these out over the phone.
ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789"
GROUPS = 3
GROUP_SIZE = 4


def generate_temporary_password() -> str:
    """Three groups of four characters joined by "-" (12 symbols from 57, about 70 bits)."""
    while True:
        groups = [
            "".join(secrets.choice(ALPHABET) for _ in range(GROUP_SIZE)) for _ in range(GROUPS)
        ]
        candidate = "-".join(groups)
        if (
            any(c.isupper() for c in candidate)
            and any(c.islower() for c in candidate)
            and any(c.isdigit() for c in candidate)
        ):
            return candidate
