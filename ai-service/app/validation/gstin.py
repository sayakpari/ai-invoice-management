"""GSTIN structure, checksum and state codes.

GSTIN = 2-digit state code + 10-char PAN + entity number (1-9, A-Z) + 'Z' (default) + checksum.
The checksum is a base-36 Luhn-style mod check. Passing it proves the number is *well-formed*,
NOT that it is registered or active — that requires the official GST portal API.
"""
import re

CHARS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ"
GSTIN_RE = re.compile(r"^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z][A-Z0-9][0-9A-Z]$")
GSTIN_SEARCH_RE = re.compile(r"\b[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z][A-Z0-9][0-9A-Z]\b")

STATE_CODES = {
    "01": "Jammu and Kashmir", "02": "Himachal Pradesh", "03": "Punjab", "04": "Chandigarh",
    "05": "Uttarakhand", "06": "Haryana", "07": "Delhi", "08": "Rajasthan", "09": "Uttar Pradesh",
    "10": "Bihar", "11": "Sikkim", "12": "Arunachal Pradesh", "13": "Nagaland", "14": "Manipur",
    "15": "Mizoram", "16": "Tripura", "17": "Meghalaya", "18": "Assam", "19": "West Bengal",
    "20": "Jharkhand", "21": "Odisha", "22": "Chhattisgarh", "23": "Madhya Pradesh", "24": "Gujarat",
    "25": "Daman and Diu", "26": "Dadra and Nagar Haveli and Daman and Diu", "27": "Maharashtra",
    "28": "Andhra Pradesh (old)", "29": "Karnataka", "30": "Goa", "31": "Lakshadweep", "32": "Kerala",
    "33": "Tamil Nadu", "34": "Puducherry", "35": "Andaman and Nicobar Islands", "36": "Telangana",
    "37": "Andhra Pradesh", "38": "Ladakh", "97": "Other Territory", "99": "Centre Jurisdiction",
}
_NAME_TO_CODE = {name.lower(): code for code, name in STATE_CODES.items() if code not in ("28", "25")}
_NAME_TO_CODE.update({"j&k": "01", "orissa": "21", "pondicherry": "34", "new delhi": "07", "nct of delhi": "07"})


def normalize(gstin: str | None) -> str | None:
    if not gstin:
        return None
    return re.sub(r"\s", "", gstin).upper() or None


def checksum_char(first14: str) -> str:
    total = 0
    for i, ch in enumerate(first14):
        product = CHARS.index(ch) * (1 if i % 2 == 0 else 2)
        total += product // 36 + product % 36
    return CHARS[(36 - total % 36) % 36]


def check(gstin: str | None) -> tuple[bool, str | None]:
    """Returns (valid, reason_if_invalid)."""
    g = normalize(gstin)
    if not g:
        return False, "missing"
    if len(g) != 15:
        return False, f"must be 15 characters (found {len(g)})"
    if not GSTIN_RE.match(g):
        return False, "does not match the GSTIN structure (state code + PAN + entity + Z + checksum)"
    if g[:2] not in STATE_CODES:
        return False, f"unknown state code {g[:2]}"
    expected = checksum_char(g[:14])
    if g[14] != expected:
        return False, f"checksum digit should be {expected}, found {g[14]}"
    return True, None


def is_valid(gstin: str | None) -> bool:
    return check(gstin)[0]


def state_code_from_place(place: str | None) -> str | None:
    """'Maharashtra (27)' / '27-Maharashtra' / 'Karnataka' -> state code."""
    if not place:
        return None
    m = re.search(r"\b(\d{2})\b", place)
    if m and m.group(1) in STATE_CODES:
        return m.group(1)
    lowered = place.lower()
    for name, code in sorted(_NAME_TO_CODE.items(), key=lambda kv: -len(kv[0])):
        if name in lowered:
            return code
    return None
