"""Exact money handling. Amounts cross service boundaries as integer paise; parsing uses Decimal."""
import re
from decimal import ROUND_HALF_UP, Decimal, InvalidOperation

_NUM_RE = re.compile(r"[₹,\s]|^INR|^Rs\.?", re.IGNORECASE)


def to_paise(value) -> int | None:
    """Rupees (float/str/Decimal) -> integer paise, half-up. Floats go through repr() to avoid binary noise."""
    if value is None or value == "":
        return None
    try:
        if isinstance(value, float):
            d = Decimal(repr(value))
        else:
            s = _NUM_RE.sub("", str(value)).strip()
            negative = s.startswith("(") and s.endswith(")")  # accounting negative: (200.00)
            s = s.strip("()")
            if s.endswith("-"):
                s, negative = s[:-1], True
            d = Decimal(s)
            if negative:
                d = -d
    except (InvalidOperation, ValueError):
        return None
    if not d.is_finite():
        return None
    return int((d * 100).quantize(Decimal("1"), rounding=ROUND_HALF_UP))


def format_inr(paise: int | None) -> str:
    """1234567 -> '₹12,345.67' (Indian digit grouping)."""
    if paise is None:
        return "—"
    sign = "-" if paise < 0 else ""
    paise = abs(paise)
    rupees, p = divmod(paise, 100)
    s = str(rupees)
    if len(s) > 3:
        head, tail = s[:-3], s[-3:]
        groups = []
        while len(head) > 2:
            groups.insert(0, head[-2:])
            head = head[:-2]
        if head:
            groups.insert(0, head)
        s = ",".join(groups + [tail])
    return f"{sign}₹{s}.{p:02d}"
