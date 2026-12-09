"""GST state codes. This is the single source for backend validation.

``admin/src/lib/gstStates.ts`` (Plan 02-11) transcribes this table. There is no code 25 or 28.
"""

from __future__ import annotations

import re

GST_STATES: dict[str, str] = {
    "01": "Jammu and Kashmir",
    "02": "Himachal Pradesh",
    "03": "Punjab",
    "04": "Chandigarh",
    "05": "Uttarakhand",
    "06": "Haryana",
    "07": "Delhi",
    "08": "Rajasthan",
    "09": "Uttar Pradesh",
    "10": "Bihar",
    "11": "Sikkim",
    "12": "Arunachal Pradesh",
    "13": "Nagaland",
    "14": "Manipur",
    "15": "Mizoram",
    "16": "Tripura",
    "17": "Meghalaya",
    "18": "Assam",
    "19": "West Bengal",
    "20": "Jharkhand",
    "21": "Odisha",
    "22": "Chhattisgarh",
    "23": "Madhya Pradesh",
    "24": "Gujarat",
    "26": "Dadra and Nagar Haveli and Daman and Diu",
    "27": "Maharashtra",
    "29": "Karnataka",
    "30": "Goa",
    "31": "Lakshadweep",
    "32": "Kerala",
    "33": "Tamil Nadu",
    "34": "Puducherry",
    "35": "Andaman and Nicobar Islands",
    "36": "Telangana",
    "37": "Andhra Pradesh",
    "38": "Ladakh",
    "97": "Other Territory",
    "99": "Centre Jurisdiction",
}

GSTIN_RE = re.compile(r"^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$")

# The GSTIN check digit (character 15) is a Luhn mod-36 code over characters 1-14.
# ``admin/src/lib/gstStates.ts`` (gstinChecksumOk) mirrors this; keep both in step.
_GSTIN_CHARSET = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ"


def gstin_check_char(first14: str) -> str | None:
    """The check character for the first 14 characters, or None if any is outside 0-9A-Z."""
    if len(first14) != 14:
        return None
    total = 0
    for index, char in enumerate(first14):
        value = _GSTIN_CHARSET.find(char)
        if value < 0:
            return None
        product = value * (1 if index % 2 == 0 else 2)
        total += product // 36 + product % 36
    return _GSTIN_CHARSET[(36 - total % 36) % 36]


def gstin_checksum_ok(gstin: str) -> bool:
    """True when a 15-character GSTIN's last character is the right check digit."""
    return len(gstin) == 15 and gstin_check_char(gstin[:14]) == gstin[14]


def state_name(code: str) -> str | None:
    return GST_STATES.get(code)
