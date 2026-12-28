"""GSTIN structure, checksum and state codes.

GSTIN = 2-digit state code + 10-char PAN + entity number (1-9, A-Z) + 'Z' (default) + checksum.
The checksum is a base-36 Luhn-style mod check. Passing it proves the number is *well-formed*,
NOT that it is registered or active — that requires the official GST portal API.
"""
import json
import re
from pathlib import Path

CHARS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ"
GSTIN_RE = re.compile(r"^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z][A-Z0-9][0-9A-Z]$")
GSTIN_SEARCH_RE = re.compile(r"\b[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z][A-Z0-9][0-9A-Z]\b")

# Official list (e-invoice portal master codes); identical copies are used by the backend and the frontend.
STATE_CODES: dict[str, str] = {
    s["code"]: s["name"] for s in json.loads(Path(__file__).with_name("gst-state-codes.json").read_text(encoding="utf-8"))["states"]
}
# Place names -> code for new supplies: 25 merged into 26; "Other Countries" is listed twice (96 and 99).
_NAME_TO_CODE = {name.lower(): code for code, name in STATE_CODES.items() if code not in ("25", "99")}
_NAME_TO_CODE.update({
    "daman and diu": "26", "j&k": "01", "orissa": "21", "pondicherry": "34", "new delhi": "07", "nct of delhi": "07",
})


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
