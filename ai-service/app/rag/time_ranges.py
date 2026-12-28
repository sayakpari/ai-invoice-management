"""Deterministic natural-language date ranges and amounts (Indian conventions)."""
import calendar
import re
from datetime import date, timedelta

from app.core.errors import ProcessingError

MONTHS = {name.lower(): i for i, name in enumerate(calendar.month_name) if name}
MONTHS.update({name.lower(): i for i, name in enumerate(calendar.month_abbr) if name})
MONTHS["sept"] = 9


def _iso(value: str) -> date:
    try:
        return date.fromisoformat(value)
    except ValueError as e:
        raise ProcessingError("INVALID_DATE", f"The date {value} does not exist", 400) from e


def _month_range(y: int, m: int) -> tuple[date, date]:
    return date(y, m, 1), date(y, m, calendar.monthrange(y, m)[1])


def _fy_start(d: date) -> int:
    """Indian financial year starts 1 April."""
    return d.year if d.month >= 4 else d.year - 1


def parse_range(text: str, today: date) -> tuple[date | None, date | None]:
    t = text.lower()
    m = re.search(r"(?:between|from)\s+(\d{4}-\d{2}-\d{2})\s+(?:and|to)\s+(\d{4}-\d{2}-\d{2})", t)
    if m:
        return _iso(m[1]), _iso(m[2])
    if "today" in t:
        return today, today
    if "yesterday" in t:
        y = today - timedelta(days=1)
        return y, y
    if "tomorrow" in t:
        tm = today + timedelta(days=1)
        return tm, tm
    m = re.search(r"(?:last|past|previous)\s+(\d{1,3})\s+days", t)
    if m:
        return today - timedelta(days=int(m[1])), today
    m = re.search(r"next\s+(\d{1,3})\s+days", t)
    if m:
        return today, today + timedelta(days=int(m[1]))
    week_start = today - timedelta(days=today.weekday())
    if "this week" in t:
        return week_start, week_start + timedelta(days=6)
    if "next week" in t:
        return week_start + timedelta(days=7), week_start + timedelta(days=13)
    if "last week" in t:
        return week_start - timedelta(days=7), week_start - timedelta(days=1)
    if "this month" in t:
        return _month_range(today.year, today.month)
    if "last month" in t or "previous month" in t:
        y, mo = (today.year - 1, 12) if today.month == 1 else (today.year, today.month - 1)
        return _month_range(y, mo)
    if "next month" in t:
        y, mo = (today.year + 1, 1) if today.month == 12 else (today.year, today.month + 1)
        return _month_range(y, mo)
    if "this quarter" in t or "last quarter" in t:
        q = (today.month - 1) // 3
        y = today.year
        if "last quarter" in t:
            q -= 1
            if q < 0:
                q, y = 3, y - 1
        start = date(y, q * 3 + 1, 1)
        return start, _month_range(y, q * 3 + 3)[1]
    if re.search(r"this (financial|fiscal) year|this fy|current fy", t):
        s = _fy_start(today)
        return date(s, 4, 1), date(s + 1, 3, 31)
    if re.search(r"last (financial|fiscal) year|last fy|previous fy", t):
        s = _fy_start(today) - 1
        return date(s, 4, 1), date(s + 1, 3, 31)
    if "this year" in t:
        return date(today.year, 1, 1), date(today.year, 12, 31)
    if "last year" in t:
        return date(today.year - 1, 1, 1), date(today.year - 1, 12, 31)
    m = re.search(r"\b(?:in|for|during|since|of)\s+(" + "|".join(sorted(MONTHS, key=len, reverse=True)) + r")\b(?:\s+(\d{4}))?", t)
    if m:
        mo = MONTHS[m[1]]
        y = int(m[2]) if m[2] else (today.year if mo <= today.month else today.year - 1)
        start, end = _month_range(y, mo)
        if t[m.start():].startswith("since"):
            end = today
        return start, end
    return None, None


_MULT = {"k": 1_000, "thousand": 1_000, "lakh": 100_000, "lakhs": 100_000, "lac": 100_000, "l": 100_000, "crore": 10_000_000, "crores": 10_000_000, "cr": 10_000_000}
AMOUNT_RE = re.compile(r"(?:₹|rs\.?|inr)?\s*(\d[\d,]*(?:\.\d+)?)\s*(k|thousand|lakhs?|lac|l|crores?|cr)?\b", re.IGNORECASE)


def parse_amount_bounds(text: str) -> tuple[int | None, int | None]:
    """'above ₹10,000' -> (1_000_000 paise, None); 'between 5k and 20k' -> (500_000, 2_000_000)."""
    t = text.lower()

    def to_paise(m) -> int:
        value = float(m.group(1).replace(",", ""))
        mult = _MULT.get((m.group(2) or "").lower(), 1)
        return int(round(value * mult * 100))

    def amount_after(keyword_rx: str) -> int | None:
        km = re.search(keyword_rx + r"\s*", t)
        if not km:
            return None
        am = AMOUNT_RE.match(t, km.end())
        return to_paise(am) if am else None

    bm = re.search(r"between\s*", t)
    if bm:
        a = AMOUNT_RE.match(t, bm.end())
        if a:
            rest = re.match(r"\s*(?:and|to|-)\s*", t[a.end():])
            b = AMOUNT_RE.match(t, a.end() + rest.end()) if rest else None
            if b:
                return to_paise(a), to_paise(b)
    lo = amount_after(r"(?:above|over|more than|greater than|exceeding|>)")
    hi = amount_after(r"(?:below|under|less than|lower than|<)")
    return lo, hi
