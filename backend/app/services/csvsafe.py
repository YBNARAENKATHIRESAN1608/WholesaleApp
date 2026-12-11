"""CSV formula-injection guard, shared by every CSV the app writes (D-15, OWASP).

A cell that starts with one of ``DANGEROUS_PREFIXES`` can be run as a formula by a spreadsheet
program. ``safe`` writes such text with one extra leading apostrophe so it shows as plain text.
The product import strips exactly that one apostrophe again (``csv_products._unsafe``).
"""

from __future__ import annotations

# OWASP: a cell starting with one of these can be run as a formula by a spreadsheet. The
# full-width forms are included because some spreadsheet programs fold them to the ASCII ones.
DANGEROUS_PREFIXES = ("=", "+", "-", "@", "\t", "\r", "\n", "＝", "＋", "－", "＠")


def safe(text: str) -> str:
    """Write a text cell so a spreadsheet shows it as text: one extra leading apostrophe."""
    if text.startswith(DANGEROUS_PREFIXES) or text.startswith("'"):
        return "'" + text
    return text
