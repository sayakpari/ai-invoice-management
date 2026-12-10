"""Turn raw model output into the canonical InvoiceData, and score confidence.

Money: rupee numbers -> integer paise via Decimal (core.money.to_paise). Nothing is computed here:
a value the model did not return stays None.

Confidence per field = min(model's self-reported confidence, deterministic cross-checks):
  * GSTIN failing checksum              -> 0.3
  * date that is not a real date        -> value dropped, flagged
  * arithmetic errors from the GST engine on a field -> <= 0.5
Overall confidence = mean over KEY_FIELDS, where a missing key field counts as 0.
"""
import re

from app.core.money import to_paise
from app.extraction.heuristic_parser import parse_date
from app.schemas.invoice import ALL_FIELDS, KEY_FIELDS, InvoiceData, LineItem, Party
from app.schemas.llm_extraction import LLMInvoiceExtraction
from app.validation import gstin as G
from app.validation.engine import validate_invoice

UNCERTAIN_BELOW = 0.7
DEFAULT_LLM_CONFIDENCE = 0.85


def _s(v, max_len: int = 500) -> str | None:
    if v is None:
        return None
    v = re.sub(r"\s+", " ", str(v)).strip()
    return v[:max_len] or None


def _snake_to_camel_path(path: str) -> str:
    parts = []
    for seg in path.strip().split("."):
        head, *rest = seg.split("_")
        parts.append(head + "".join(p.title() for p in rest))
    out = ".".join(parts)
    return {"taxRatePercent": "taxRate"}.get(out, out)


def _party(p) -> Party:
    return Party(name=_s(p.name, 200), gstin=G.normalize(p.gstin), address=_s(p.address), email=_s(p.email, 200), phone=_s(p.phone, 40))


def from_llm(raw: LLMInvoiceExtraction) -> tuple[InvoiceData, dict[str, float], set[str], list[str]]:
    warnings: list[str] = []
    uncertain = {_snake_to_camel_path(f) for f in raw.uncertain_fields}
    conf = {_snake_to_camel_path(fc.field): float(fc.confidence) for fc in raw.field_confidence}

    dates = {}
    for field, key in [("invoice_date", "invoiceDate"), ("due_date", "dueDate")]:
        value = getattr(raw, field)
        iso = parse_date(value) if value else None
        if value and not iso:
            warnings.append(f"{key} '{value}' is not a valid date and was left empty")
            uncertain.add(key)
        dates[field] = iso

    items = []
    for it in raw.items[:200]:
        rate = it.tax_rate_percent if it.tax_rate_percent is not None and 0 <= it.tax_rate_percent <= 100 else None
        items.append(LineItem(
            description=_s(it.description), hsn_sac=_s(it.hsn_sac, 12), quantity=it.quantity, unit=_s(it.unit, 20),
            unit_price=to_paise(it.unit_price), tax_rate=rate,
            taxable_value=to_paise(it.taxable_value), line_total=to_paise(it.line_total),
        ))

    inv = InvoiceData(
        vendor=_party(raw.vendor), customer=_party(raw.customer),
        invoice_number=_s(raw.invoice_number, 60), invoice_date=dates["invoice_date"], due_date=dates["due_date"],
        payment_terms=_s(raw.payment_terms, 200), po_number=_s(raw.po_number, 60), place_of_supply=_s(raw.place_of_supply, 60),
        subtotal=to_paise(raw.subtotal), discount=to_paise(abs(raw.discount)) if raw.discount is not None else None,
        taxable_value=to_paise(raw.taxable_value), cgst=to_paise(raw.cgst), sgst=to_paise(raw.sgst), igst=to_paise(raw.igst),
        cess=to_paise(raw.cess), other_charges=to_paise(raw.other_charges), round_off=to_paise(raw.round_off),
        grand_total=to_paise(raw.grand_total), items=items,
    )
    if raw.notes:
        warnings.append(f"Model note: {_s(raw.notes, 300)}")
    return inv, conf, uncertain, warnings


def _present(inv: InvoiceData, path: str) -> bool:
    obj = inv
    for seg in path.split("."):
        attr = re.sub(r"([A-Z])", lambda m: "_" + m.group(1).lower(), seg)
        obj = getattr(obj, attr, None)
        if obj is None:
            return False
    return obj not in ("", []) and obj is not None


def score(inv: InvoiceData, conf: dict[str, float], uncertain: set[str], default: float) -> tuple[float, dict[str, float], list[str]]:
    """Apply deterministic cross-checks, return (overall, field_confidence, uncertain_fields)."""
    field_conf: dict[str, float] = {}
    for path in ALL_FIELDS:
        if _present(inv, path):
            field_conf[path] = max(0.0, min(1.0, conf.get(path, default)))

    for party in ("vendor", "customer"):
        g = getattr(inv, party).gstin
        if g and not G.is_valid(g):
            field_conf[f"{party}.gstin"] = min(field_conf.get(f"{party}.gstin", 1.0), 0.3)

    # Arithmetic inconsistencies lower confidence in the fields involved (likely mis-reads).
    report = validate_invoice(inv)
    for issue in report.issues:
        if issue.category == "arithmetic" and issue.severity == "error" and issue.field:
            key = issue.field.split(".")[0] if issue.field.startswith("items") else issue.field
            targets = {"grandTotal": ["grandTotal", "taxableValue"], "taxableValue": ["taxableValue", "items"], "items": ["items"]}.get(key, [key])
            for t in targets:
                if t in field_conf:
                    field_conf[t] = min(field_conf[t], 0.5)

    for path in uncertain:
        if path in field_conf:
            field_conf[path] = min(field_conf[path], 0.6)

    uncertain_out = sorted({p for p, c in field_conf.items() if c < UNCERTAIN_BELOW} | (uncertain & set(field_conf)))
    overall = sum(field_conf.get(k, 0.0) for k in KEY_FIELDS) / len(KEY_FIELDS)
    return round(overall, 3), {k: round(v, 3) for k, v in field_conf.items()}, uncertain_out


def missing_key_fields(inv: InvoiceData) -> list[str]:
    return [k for k in KEY_FIELDS if not _present(inv, k)]
