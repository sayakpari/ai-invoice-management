"""Rule-based GST validation engine.

Three kinds of findings are kept deliberately separate:
  * arithmetic   — numbers on the invoice do not add up (objective, checkable)
  * compliance   — GST treatment looks inconsistent with the rules (e.g. IGST on an intra-state
                   supply). These are *indicators* for a human/accountant, not legal conclusions:
                   exemptions, composition schemes, SEZ supplies, reverse charge etc. can explain them.
  * data_quality — required information missing or implausible.

All amounts are integer paise. Tolerances absorb legitimate rounding (GST is commonly rounded
per line or to the rupee), so only real discrepancies are flagged.
"""
import re
from datetime import date

from app.core.money import format_inr
from app.schemas.api import ValidateResponse, ValidationIssue
from app.schemas.invoice import InvoiceData
from app.validation import gstin as G

DISCLAIMER = (
    "Automated rule-based checks only. GSTINs are checked for structure and checksum, not verified "
    "against the GST portal. Compliance findings are indicators for review, not a legal determination."
)

# GST rate slabs, incl. the 2025 rationalisation (5/18/40) and legacy 12/28 still seen on older invoices.
STANDARD_RATES = [0.0, 0.1, 0.25, 1.0, 1.5, 3.0, 5.0, 6.0, 7.5, 12.0, 18.0, 28.0, 40.0]

# Goods (HSN) and services (SAC, chapter 99): 4, 6 or 8 digits. Printed spaces/dots ("8471.30") are ignored.
HSN_SAC_RE = re.compile(r"(?!00)[0-9]{4}(?:[0-9]{2}){0,2}")

ROUND_TOLERANCE = 100  # ₹1.00 — invoices are routinely rounded to the nearest rupee


def _tol(amount: int | None, pct: float = 0.002, floor: int = ROUND_TOLERANCE) -> int:
    """Tolerance: max(₹1, 0.2% of amount) to absorb per-line rounding on large invoices."""
    return max(floor, int(abs(amount or 0) * pct))


def _sum(*vals: int | None) -> int:
    return sum(v for v in vals if v is not None)


class _Collector:
    def __init__(self):
        self.issues: list[ValidationIssue] = []

    def add(self, code, severity, category, message, field=None, expected=None, actual=None, difference=None):
        self.issues.append(ValidationIssue(
            code=code, severity=severity, category=category, field=field, message=message,
            expected=expected, actual=actual, difference=difference,
        ))


def _parse_date(s: str | None) -> date | None:
    try:
        return date.fromisoformat(s) if s else None
    except ValueError:
        return None


def validate_invoice(inv: InvoiceData, business_gstin: str | None = None, today: str | None = None) -> ValidateResponse:
    c = _Collector()
    today_d = _parse_date(today) or date.today()

    # ------------------------------------------------------------------ required data
    for field, label in [("invoice_number", "Invoice number"), ("invoice_date", "Invoice date"), ("grand_total", "Grand total")]:
        if getattr(inv, field) in (None, ""):
            c.add(f"MISSING_{field.upper()}", "warning", "data_quality", f"{label} is missing.", field=_camel(field))
    if not inv.vendor.name:
        c.add("MISSING_VENDOR_NAME", "warning", "data_quality", "Vendor (supplier) name is missing.", field="vendor.name")

    inv_date = _parse_date(inv.invoice_date)
    due_date = _parse_date(inv.due_date)
    if inv.invoice_date and not inv_date:
        c.add("INVALID_INVOICE_DATE", "error", "data_quality", f"Invoice date '{inv.invoice_date}' is not a valid date.", field="invoiceDate")
    if inv_date and inv_date > today_d:
        c.add("FUTURE_INVOICE_DATE", "warning", "data_quality", f"Invoice date {inv_date} is in the future.", field="invoiceDate")
    if inv_date and due_date and due_date < inv_date:
        c.add("DUE_BEFORE_INVOICE_DATE", "warning", "data_quality", f"Due date {due_date} is before the invoice date {inv_date}.", field="dueDate")

    # ------------------------------------------------------------------ GSTINs
    vendor_ok, vendor_reason = G.check(inv.vendor.gstin)
    total_tax = _sum(inv.cgst, inv.sgst, inv.igst)
    if inv.vendor.gstin and not vendor_ok:
        c.add("INVALID_VENDOR_GSTIN", "error", "compliance",
              f"Vendor GSTIN {inv.vendor.gstin} is invalid: {vendor_reason}. It may have been misread — check the document.",
              field="vendor.gstin")
    elif not inv.vendor.gstin:
        if total_tax > 0:
            c.add("TAX_WITHOUT_VENDOR_GSTIN", "warning", "compliance",
                  "GST is charged but no supplier GSTIN is shown. Only registered suppliers may collect GST, "
                  "and input tax credit generally needs the supplier's GSTIN on the invoice.", field="vendor.gstin")
        else:
            c.add("MISSING_VENDOR_GSTIN", "info", "data_quality",
                  "No supplier GSTIN found (normal for unregistered or composition suppliers).", field="vendor.gstin")

    customer_ok, customer_reason = G.check(inv.customer.gstin)
    if inv.customer.gstin and not customer_ok:
        c.add("INVALID_CUSTOMER_GSTIN", "error", "compliance", f"Customer GSTIN {inv.customer.gstin} is invalid: {customer_reason}.", field="customer.gstin")
    biz = G.normalize(business_gstin)
    if biz and inv.customer.gstin and customer_ok and G.normalize(inv.customer.gstin) != biz:
        c.add("CUSTOMER_GSTIN_MISMATCH", "warning", "compliance",
              f"The invoice is billed to GSTIN {inv.customer.gstin}, not your business GSTIN {biz}. "
              "Input tax credit can only be claimed on invoices issued to your GSTIN.", field="customer.gstin")
    if biz and not inv.customer.gstin and total_tax > 0:
        c.add("CUSTOMER_GSTIN_ABSENT", "info", "compliance", "Your GSTIN is not printed on this invoice; check before claiming input tax credit.", field="customer.gstin")

    # ------------------------------------------------------------------ GST treatment (intra vs inter state)
    supplier_state = G.normalize(inv.vendor.gstin)[:2] if vendor_ok else None
    pos_state = (
        G.state_code_from_place(inv.place_of_supply)
        or (G.normalize(inv.customer.gstin)[:2] if customer_ok else None)
        or (biz[:2] if biz and G.is_valid(biz) else None)
    )
    if supplier_state and pos_state:
        txn = "intra_state" if supplier_state == pos_state else "inter_state"
    else:
        txn = "unknown"

    cgst_sgst = _sum(inv.cgst, inv.sgst)
    igst = inv.igst or 0
    if cgst_sgst > 0 and igst > 0:
        c.add("MIXED_TAX_TYPES", "error", "compliance",
              "Both IGST and CGST/SGST are charged. A single supply is either intra-state (CGST+SGST) or inter-state (IGST), not both.",
              field="igst")
    elif txn == "intra_state" and igst > 0:
        c.add("IGST_ON_INTRA_STATE", "warning", "compliance",
              f"Supplier and place of supply are both in {G.STATE_CODES.get(supplier_state, supplier_state)} (intra-state), "
              "which normally attracts CGST+SGST, but IGST is charged. Exceptions exist (e.g. SEZ supplies).", field="igst")
    elif txn == "inter_state" and cgst_sgst > 0:
        c.add("CGST_SGST_ON_INTER_STATE", "warning", "compliance",
              f"Supplier state ({G.STATE_CODES.get(supplier_state, supplier_state)}) differs from place of supply "
              f"({G.STATE_CODES.get(pos_state, pos_state)}), which normally attracts IGST, but CGST/SGST is charged.", field="cgst")

    if (inv.cgst or 0) and (inv.sgst or 0) and abs(inv.cgst - inv.sgst) > ROUND_TOLERANCE:
        c.add("CGST_SGST_UNEQUAL", "error", "arithmetic",
              f"CGST ({format_inr(inv.cgst)}) and SGST ({format_inr(inv.sgst)}) should be equal; they differ by {format_inr(abs(inv.cgst - inv.sgst))}.",
              field="sgst", expected=inv.cgst, actual=inv.sgst, difference=inv.sgst - inv.cgst)
    elif bool(inv.cgst) != bool(inv.sgst):
        c.add("CGST_SGST_INCOMPLETE", "error", "arithmetic", "Only one of CGST/SGST is present; intra-state tax is always split equally between them.", field="cgst")

    # ------------------------------------------------------------------ line items
    items_taxable = 0
    items_tax_expected = 0
    items_complete = bool(inv.items)
    for i, it in enumerate(inv.items, start=1):
        if it.quantity is not None and it.unit_price is not None and it.taxable_value is not None:
            expected = round(it.quantity * it.unit_price)
            if abs(expected - it.taxable_value) > _tol(it.taxable_value, 0.001):
                c.add("LINE_AMOUNT_MISMATCH", "error", "arithmetic",
                      f"Line {i}: quantity × rate = {format_inr(expected)}, but the line amount is {format_inr(it.taxable_value)} "
                      f"(difference {format_inr(it.taxable_value - expected)}).",
                      field=f"items.{i - 1}.taxableValue", expected=expected, actual=it.taxable_value, difference=it.taxable_value - expected)
        if it.taxable_value is None:
            items_complete = False
        else:
            items_taxable += it.taxable_value
            if it.tax_rate is not None:
                items_tax_expected += round(it.taxable_value * it.tax_rate / 100)
            else:
                items_complete = False
        if it.tax_rate is not None and not any(abs(it.tax_rate - r) < 0.01 for r in STANDARD_RATES):
            c.add("NONSTANDARD_LINE_RATE", "warning", "compliance", f"Line {i}: tax rate {it.tax_rate}% is not a standard GST rate.", field=f"items.{i - 1}.taxRate")
        if (total_tax > 0) and not it.hsn_sac:
            c.add("MISSING_HSN", "info", "data_quality", f"Line {i}: HSN/SAC code missing (mandatory above certain turnover thresholds).", field=f"items.{i - 1}.hsnSac")
        elif it.hsn_sac and not HSN_SAC_RE.fullmatch(re.sub(r"[\s.]", "", it.hsn_sac)):
            c.add("INVALID_HSN_FORMAT", "warning", "data_quality",
                  f"Line {i}: HSN/SAC code '{it.hsn_sac}' is not in a valid format (it should be 4, 6 or 8 digits). Check the document.",
                  field=f"items.{i - 1}.hsnSac")

    taxable = inv.taxable_value
    if inv.items and taxable is not None and all(it.taxable_value is not None for it in inv.items):
        if abs(items_taxable - taxable) > _tol(taxable):
            c.add("ITEMS_TOTAL_MISMATCH", "error", "arithmetic",
                  f"Line items add up to {format_inr(items_taxable)}, but the taxable value is {format_inr(taxable)} "
                  f"(difference {format_inr(taxable - items_taxable)}).",
                  field="taxableValue", expected=items_taxable, actual=taxable, difference=taxable - items_taxable)

    if inv.subtotal is not None and taxable is not None and inv.subtotal != taxable:
        expected_taxable = inv.subtotal - (inv.discount or 0)
        if abs(expected_taxable - taxable) > ROUND_TOLERANCE:
            c.add("SUBTOTAL_DISCOUNT_MISMATCH", "warning", "arithmetic",
                  f"Subtotal {format_inr(inv.subtotal)} minus discount {format_inr(inv.discount or 0)} = {format_inr(expected_taxable)}, "
                  f"but the taxable value is {format_inr(taxable)}.",
                  field="taxableValue", expected=expected_taxable, actual=taxable, difference=taxable - expected_taxable)

    # ------------------------------------------------------------------ tax amount vs rates
    if taxable and total_tax:
        if items_complete and items_tax_expected:
            if abs(items_tax_expected - total_tax) > _tol(total_tax, 0.005):
                c.add("TAX_AMOUNT_MISMATCH", "error", "arithmetic",
                      f"Tax computed from line rates is {format_inr(items_tax_expected)}, but the invoice charges {format_inr(total_tax)} "
                      f"(difference {format_inr(total_tax - items_tax_expected)}).",
                      field="cgst" if cgst_sgst else "igst", expected=items_tax_expected, actual=total_tax, difference=total_tax - items_tax_expected)
        else:
            rate = total_tax * 100 / taxable
            nearest = min(STANDARD_RATES, key=lambda r: abs(r - rate))
            if abs(nearest - rate) > 0.2:
                c.add("NONSTANDARD_EFFECTIVE_RATE", "warning", "compliance",
                      f"Effective GST rate is {rate:.2f}%, which is not a standard slab (nearest {nearest:g}%). "
                      "This can be legitimate for mixed-rate invoices; otherwise check the tax amounts.",
                      field="cgst" if cgst_sgst else "igst", expected=nearest, actual=round(rate, 2))
    elif taxable and not total_tax and not inv.cess:
        c.add("NO_TAX_CHARGED", "info", "compliance",
              "No GST is charged. This is expected for exempt/nil-rated goods, composition or unregistered suppliers; confirm it applies.",
              field="cgst")

    # ------------------------------------------------------------------ grand total
    if inv.grand_total is not None and taxable is not None:
        expected_total = taxable + _sum(inv.cgst, inv.sgst, inv.igst, inv.cess, inv.other_charges, inv.round_off)
        diff = inv.grand_total - expected_total
        tolerance = 1 if inv.round_off is not None else ROUND_TOLERANCE
        if abs(diff) > tolerance:
            if inv.discount and abs((expected_total - inv.discount) - inv.grand_total) <= tolerance:
                c.add("DISCOUNT_AFTER_TAX", "info", "arithmetic",
                      f"The grand total matches only if the discount of {format_inr(inv.discount)} is applied after tax. Check how the discount was applied.",
                      field="discount")
            else:
                c.add("TOTAL_MISMATCH", "error", "arithmetic",
                      f"Taxable value + taxes + charges = {format_inr(expected_total)}, but the invoice total is {format_inr(inv.grand_total)} "
                      f"(difference {format_inr(diff)}).",
                      field="grandTotal", expected=expected_total, actual=inv.grand_total, difference=diff)
        elif diff != 0 and inv.round_off is None:
            c.add("ROUNDING_DIFFERENCE", "info", "arithmetic", f"Grand total differs from the computed total by {format_inr(diff)} (rounding).",
                  field="grandTotal", expected=expected_total, actual=inv.grand_total, difference=diff)
    if inv.grand_total is not None and inv.grand_total <= 0:
        c.add("NON_POSITIVE_TOTAL", "error", "data_quality", "Grand total must be greater than zero.", field="grandTotal")

    severities = {i.severity for i in c.issues}
    status = "errors" if "error" in severities else "warnings" if "warning" in severities else "passed"
    return ValidateResponse(status=status, issues=c.issues, transaction_type=txn, disclaimer=DISCLAIMER)


def _camel(snake: str) -> str:
    head, *rest = snake.split("_")
    return head + "".join(p.title() for p in rest)
