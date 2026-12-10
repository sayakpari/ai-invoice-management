"""Rule-based invoice parser for TEXT (PDF text layer or OCR output).

This is the fallback when no vision LLM is available. It only reads values that are explicitly
labelled in the text; anything it cannot find stays None (it never computes a missing amount).
It is deliberately conservative and reports low confidence so every result goes to human review.
"""
import re
from datetime import date

from app.core.money import to_paise
from app.schemas.invoice import InvoiceData, LineItem, Party
from app.validation.gstin import GSTIN_SEARCH_RE, is_valid

MONTHS = {m: i for i, m in enumerate(["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"], start=1)}
AMOUNT = r"(\(?-?[\d,]+(?:\.\d{1,2})?\)?-?)"
NUM_RE = re.compile(r"\(?-?\d[\d,]*(?:\.\d{1,2})?\)?-?")
DATE_RE = re.compile(
    r"(\d{4}-\d{2}-\d{2}|\d{1,2}[/.\-]\d{1,2}[/.\-]\d{2,4}|\d{1,2}[\s\-]?(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*[\s\-,]*\d{2,4})",
    re.IGNORECASE,
)

# label regex -> field. Order matters: more specific labels first.
AMOUNT_LABELS = [
    (r"grand\s*total|total\s*amount\s*(?:payable|due)?|amount\s*payable|invoice\s*total|net\s*payable|total\s*payable", "grand_total"),
    (r"taxable\s*(?:value|amount)|total\s*taxable", "taxable_value"),
    (r"sub[\s\-]*total", "subtotal"),
    (r"\bcgst\b", "cgst"),
    (r"\bsgst\b|\butgst\b", "sgst"),
    (r"\bigst\b", "igst"),
    (r"\bcess\b", "cess"),
    (r"\bdiscount\b", "discount"),
    (r"round(?:ing)?[\s\-]*off", "round_off"),
    (r"freight|shipping|packing|other\s*charges", "other_charges"),
]


def parse_date(s: str | None) -> str | None:
    """Day-first parsing (Indian convention). Returns ISO date or None if not a real calendar date."""
    if not s:
        return None
    s = s.strip().lower().replace(",", " ")
    try:
        if re.fullmatch(r"\d{4}-\d{2}-\d{2}", s):
            return date.fromisoformat(s).isoformat()
        m = re.fullmatch(r"(\d{1,2})[/.\-](\d{1,2})[/.\-](\d{2,4})", s)
        if m:
            d, mo, y = int(m[1]), int(m[2]), int(m[3])
            y = y + 2000 if y < 100 else y
            return date(y, mo, d).isoformat()
        m = re.fullmatch(r"(\d{1,2})[\s\-]*([a-z]{3})[a-z]*[\s\-]*(\d{2,4})", s)
        if m and m[2] in MONTHS:
            y = int(m[3])
            y = y + 2000 if y < 100 else y
            return date(y, MONTHS[m[2]], int(m[1])).isoformat()
    except ValueError:
        return None
    return None


def _last_amount(line: str) -> int | None:
    """The amount on a label line is the right-most number (skips '@ 9%' rate tokens)."""
    cleaned = re.sub(r"@?\s*\d+(?:\.\d+)?\s*%", " ", line)
    nums = [n for n in NUM_RE.findall(cleaned) if re.search(r"\d", n)]
    return to_paise(nums[-1]) if nums else None


def _labelled_values(lines: list[str], label: str):
    """Yield the text following `label` on every line where it appears as a whole word."""
    rx = re.compile(rf"(?:^|(?<=[^A-Za-z]))(?:{label})(?![A-Za-z])\s*(?:no\.?|number|#)?\s*[:\-]?\s*(.+)", re.IGNORECASE)
    for ln in lines:
        m = rx.search(ln)
        if m and m.group(1).strip():
            yield m.group(1).strip()


def _find_labelled(lines: list[str], label: str) -> str | None:
    return next(_labelled_values(lines, label), None)


def _party_after(lines: list[str], header_rx: str) -> tuple[str | None, int | None]:
    """Name = first meaningful line after a header like 'Bill To:' (or on the same line)."""
    rx = re.compile(rf"^\s*(?:{header_rx})\s*[:\-]?\s*(.*)$", re.IGNORECASE)
    for i, ln in enumerate(lines):
        m = rx.match(ln)
        if m:
            same = m.group(1).strip()
            if same and not GSTIN_SEARCH_RE.search(same):
                return same, i
            for nxt in lines[i + 1:i + 3]:
                if nxt.strip() and not re.match(r"\s*(gstin|address|phone|email)", nxt, re.IGNORECASE):
                    return nxt.strip(), i
    return None, None


ITEM_RE = re.compile(
    r"^\s*(?:\d{1,3}[.)]?\s+)?(?P<desc>[A-Za-z][\w &/().,'\-]*?)\s+(?P<hsn>\d{4,8})\s+(?P<qty>\d+(?:\.\d+)?)\s*(?P<unit>[A-Za-z]{1,6})?\s+"
    r"(?P<rate>[\d,]+\.\d{2})\s+(?:(?P<tax>\d{1,2}(?:\.\d+)?)\s*%\s+)?(?P<amount>[\d,]+\.\d{2})(?:\s+(?P<total>[\d,]+\.\d{2}))?\s*$"
)


def parse_items(lines: list[str]) -> list[LineItem]:
    items = []
    for ln in lines:
        m = ITEM_RE.match(ln)
        if not m:
            continue
        items.append(LineItem(
            description=m["desc"].strip(), hsn_sac=m["hsn"], quantity=float(m["qty"]), unit=m["unit"],
            unit_price=to_paise(m["rate"]), tax_rate=float(m["tax"]) if m["tax"] else None,
            taxable_value=to_paise(m["amount"]), line_total=to_paise(m["total"]) if m["total"] else None,
        ))
    return items


def parse(text: str) -> tuple[InvoiceData, dict[str, float]]:
    """Returns (invoice data, per-field confidence). Confidence is capped low (0.6) for rule-based reads."""
    lines = [ln.rstrip() for ln in text.splitlines() if ln.strip()]
    conf: dict[str, float] = {}
    inv = InvoiceData()

    # GSTINs: seller block usually comes first; a GSTIN on/after a "Bill To"/"Buyer" header is the customer.
    gstins: list[tuple[int, str]] = [(i, g) for i, ln in enumerate(lines) for g in GSTIN_SEARCH_RE.findall(ln.upper())]
    cust_name, cust_idx = _party_after(lines, r"bill(?:ed)?\s*to|buyer|customer|consignee|ship\s*to")
    vend_name, _ = _party_after(lines, r"from|seller|supplier|sold\s*by|vendor")
    vendor_gstin = customer_gstin = None
    for i, g in gstins:
        if cust_idx is not None and i >= cust_idx and customer_gstin is None and (vendor_gstin is not None or i > cust_idx):
            customer_gstin = g
        elif vendor_gstin is None:
            vendor_gstin = g
    if vendor_gstin:
        inv.vendor.gstin = vendor_gstin
        conf["vendor.gstin"] = 0.6 if is_valid(vendor_gstin) else 0.3
    if customer_gstin:
        inv.customer.gstin = customer_gstin
        conf["customer.gstin"] = 0.6 if is_valid(customer_gstin) else 0.3

    # Vendor name: explicit "From/Seller" header, else the first line (letterhead) if it is not a title.
    if not vend_name and lines:
        first = next((ln.strip() for ln in lines[:4] if not re.search(r"tax\s*invoice|invoice|bill\s*of\s*supply|original|duplicate", ln, re.IGNORECASE)), None)
        vend_name = first
        if vend_name:
            conf["vendor.name"] = 0.4
    if vend_name:
        inv.vendor.name = vend_name[:200]
        conf.setdefault("vendor.name", 0.55)
    if cust_name:
        inv.customer = Party(name=cust_name[:200], gstin=inv.customer.gstin)
        conf["customer.name"] = 0.55

    # Invoice number: first "Invoice No"-style label whose value looks like an identifier (has a digit, not a date).
    for num in _labelled_values(lines, r"invoice|inv\.?|bill"):
        if re.match(r"(date|dated|to|from|of)\b", num, re.IGNORECASE):
            continue
        m = re.match(r"([A-Za-z0-9][A-Za-z0-9/\-_.]*[A-Za-z0-9])", num)
        if m and re.search(r"\d", m.group(1)) and not DATE_RE.fullmatch(m.group(1)):
            inv.invoice_number = m.group(1)
            conf["invoiceNumber"] = 0.55
            break

    for label, field, key in [(r"invoice\s*date|inv\.?\s*date|bill\s*date|dated|date\s*of\s*issue|^date", "invoice_date", "invoiceDate"),
                              (r"due\s*date|payment\s*due|due\s*on", "due_date", "dueDate")]:
        raw = _find_labelled(lines, label)
        m = DATE_RE.search(raw or "")
        iso = parse_date(m.group(1)) if m else None
        if iso:
            setattr(inv, field, iso)
            conf[key] = 0.6

    for label, key in [(r"place\s*of\s*supply", "place_of_supply"), (r"payment\s*terms|terms\s*of\s*payment", "payment_terms"), (r"p\.?\s*o\.?\s*(?:no|number|#)|purchase\s*order", "po_number")]:
        val = _find_labelled(lines, label)
        if val:
            setattr(inv, key, val[:100])

    for label, field in AMOUNT_LABELS:
        rx = re.compile(label, re.IGNORECASE)
        # Totals usually appear at the bottom: take the LAST matching line.
        for ln in reversed(lines):
            if rx.search(ln) and not (field != "grand_total" and re.search(r"grand\s*total", ln, re.IGNORECASE)):
                val = _last_amount(ln)
                if val is not None:
                    if field == "discount":
                        val = abs(val)
                    setattr(inv, field, val)
                    conf[_camel(field)] = 0.6
                break
    if inv.grand_total is None:
        for ln in reversed(lines):  # bare "Total" as a last resort
            if re.match(r"^\s*total\b", ln, re.IGNORECASE):
                inv.grand_total = _last_amount(ln)
                if inv.grand_total is not None:
                    conf["grandTotal"] = 0.4
                break

    inv.items = parse_items(lines)
    if inv.items:
        conf["items"] = 0.5
    return inv, conf


def _camel(snake: str) -> str:
    head, *rest = snake.split("_")
    return head + "".join(p.title() for p in rest)
