"""GST validation engine: arithmetic vs compliance vs data-quality findings."""
from app.core.money import format_inr, to_paise
from app.schemas.invoice import InvoiceData, LineItem, Party
from app.validation import gstin as G
from app.validation.engine import validate_invoice

MH_VENDOR, MH_BUYER, KA_VENDOR = "27AAPFU0939F1ZV", "27AAACS1234A1Z2", "29ABCDE1234F1Z" + G.checksum_char("29ABCDE1234F1Z")


def inv(**kw) -> InvoiceData:
    base = dict(
        vendor=Party(name="Sharma Traders", gstin=MH_VENDOR), customer=Party(name="Buyer", gstin=MH_BUYER),
        invoice_number="INV-1", invoice_date="2026-11-01", due_date="2026-12-01", place_of_supply="Maharashtra (27)",
        taxable_value=1_000_000, cgst=90_000, sgst=90_000, grand_total=1_180_000,
    )
    base.update(kw)
    return InvoiceData(**base)


def codes(res):
    return {i.code for i in res.issues}


def test_gstin_checksum():
    assert G.is_valid("27AAPFU0939F1ZV")
    assert G.is_valid(" 27aapfu0939f1zv ")
    assert G.check("27AAPFU0939F1ZX") == (False, "checksum digit should be V, found X")
    assert not G.check("99AAPFU0939F1Z")[0]
    assert "unknown state code" in G.check("55AAPFU0939F1Z" + G.checksum_char("55AAPFU0939F1Z"))[1]
    assert G.state_code_from_place("Karnataka") == "29"
    assert G.state_code_from_place("27-Maharashtra") == "27"


def test_money_conversion_is_exact():
    assert to_paise(0.29) == 29 and to_paise("1,18,000.50") == 11_800_050 and to_paise("(200.00)") == -20_000
    assert to_paise("abc") is None and to_paise(float("nan")) is None
    assert format_inr(1_234_567_890) == "₹1,23,45,678.90"


def test_clean_intra_state_invoice_passes():
    res = validate_invoice(inv(), business_gstin=MH_BUYER, today="2026-12-10")
    assert res.status == "passed", res.issues
    assert res.transaction_type == "intra_state"


def test_spec_example_total_mismatch_of_200_rupees():
    """Taxable ₹10,000 + CGST ₹900 + SGST ₹900 = ₹11,800 expected, invoice says ₹12,000."""
    res = validate_invoice(inv(grand_total=1_200_000), today="2026-12-10")
    issue = next(i for i in res.issues if i.code == "TOTAL_MISMATCH")
    assert res.status == "errors"
    assert issue.category == "arithmetic" and issue.severity == "error"
    assert (issue.expected, issue.actual, issue.difference) == (1_180_000, 1_200_000, 20_000)
    assert "₹200.00" in issue.message


def test_rupee_rounding_is_tolerated_but_reported():
    res = validate_invoice(inv(grand_total=1_180_040), today="2026-12-10")
    assert "TOTAL_MISMATCH" not in codes(res)
    assert "ROUNDING_DIFFERENCE" in codes(res)
    assert res.status == "passed"


def test_explicit_round_off_line_is_used():
    res = validate_invoice(inv(cgst=89_980, sgst=89_980, round_off=40, grand_total=1_180_000), today="2026-12-10")
    assert "TOTAL_MISMATCH" not in codes(res)


def test_cgst_sgst_must_be_equal():
    res = validate_invoice(inv(sgst=95_000, grand_total=1_185_000), today="2026-12-10")
    assert "CGST_SGST_UNEQUAL" in codes(res)


def test_inter_state_with_igst_passes_and_cgst_on_inter_state_is_a_compliance_warning():
    ok = validate_invoice(inv(vendor=Party(name="V", gstin=KA_VENDOR), cgst=None, sgst=None, igst=180_000), business_gstin=MH_BUYER, today="2026-12-10")
    assert ok.transaction_type == "inter_state" and ok.status == "passed", ok.issues
    bad = validate_invoice(inv(vendor=Party(name="V", gstin=KA_VENDOR)), business_gstin=MH_BUYER, today="2026-12-10")
    issue = next(i for i in bad.issues if i.code == "CGST_SGST_ON_INTER_STATE")
    assert issue.category == "compliance" and issue.severity == "warning"  # indicator, not arithmetic error
    assert bad.status == "warnings"


def test_igst_on_intra_state_and_mixed_tax_types():
    w = validate_invoice(inv(cgst=None, sgst=None, igst=180_000), today="2026-12-10")
    assert "IGST_ON_INTRA_STATE" in codes(w)
    e = validate_invoice(inv(igst=10_000, grand_total=1_190_000), today="2026-12-10")
    assert "MIXED_TAX_TYPES" in codes(e) and e.status == "errors"


def test_line_item_arithmetic_and_item_sum():
    items = [LineItem(description="A", hsn_sac="7214", quantity=10, unit_price=50_000, tax_rate=18, taxable_value=500_000),
             LineItem(description="B", hsn_sac="7214", quantity=5, unit_price=100_000, tax_rate=18, taxable_value=600_000)]
    res = validate_invoice(inv(items=items), today="2026-12-10")
    line = next(i for i in res.issues if i.code == "LINE_AMOUNT_MISMATCH")
    assert line.field == "items.1.taxableValue" and line.difference == 100_000
    assert "ITEMS_TOTAL_MISMATCH" in codes(res)


def test_tax_amount_checked_against_mixed_line_rates():
    items = [LineItem(description="A", hsn_sac="1", quantity=1, unit_price=500_000, tax_rate=5, taxable_value=500_000),
             LineItem(description="B", hsn_sac="2", quantity=1, unit_price=500_000, tax_rate=18, taxable_value=500_000)]
    # correct tax: 25,000 + 90,000 = 115,000 -> 57,500 each
    good = validate_invoice(inv(items=items, cgst=57_500, sgst=57_500, grand_total=1_115_000), today="2026-12-10")
    assert "TAX_AMOUNT_MISMATCH" not in codes(good) and "NONSTANDARD_EFFECTIVE_RATE" not in codes(good)
    bad = validate_invoice(inv(items=items, cgst=90_000, sgst=90_000, grand_total=1_180_000), today="2026-12-10")
    assert "TAX_AMOUNT_MISMATCH" in codes(bad)


def test_nonstandard_effective_rate_is_a_warning_only():
    res = validate_invoice(inv(cgst=70_000, sgst=70_000, grand_total=1_140_000), today="2026-12-10")  # 14%
    issue = next(i for i in res.issues if i.code == "NONSTANDARD_EFFECTIVE_RATE")
    assert issue.severity == "warning" and issue.category == "compliance"


def test_invalid_gstin_and_customer_mismatch():
    res = validate_invoice(inv(vendor=Party(name="V", gstin="27AAPFU0939F1ZX")), business_gstin=MH_BUYER, today="2026-12-10")
    assert "INVALID_VENDOR_GSTIN" in codes(res)
    other = "07AAACR5055K1Z" + G.checksum_char("07AAACR5055K1Z")
    res2 = validate_invoice(inv(), business_gstin=other, today="2026-12-10")
    assert "CUSTOMER_GSTIN_MISMATCH" in codes(res2)


def test_missing_fields_and_dates():
    res = validate_invoice(InvoiceData(), today="2026-12-10")
    assert {"MISSING_INVOICE_NUMBER", "MISSING_INVOICE_DATE", "MISSING_GRAND_TOTAL", "MISSING_VENDOR_NAME"} <= codes(res)
    d = validate_invoice(inv(invoice_date="2027-01-05", due_date="2026-12-01"), today="2026-12-10")
    assert {"FUTURE_INVOICE_DATE", "DUE_BEFORE_INVOICE_DATE"} <= codes(d)


def test_no_tax_and_tax_without_gstin_are_flagged_with_explanations():
    nil = validate_invoice(inv(cgst=None, sgst=None, grand_total=1_000_000), today="2026-12-10")
    assert next(i for i in nil.issues if i.code == "NO_TAX_CHARGED").severity == "info"
    unreg = validate_invoice(inv(vendor=Party(name="Local shop")), today="2026-12-10")
    assert "TAX_WITHOUT_VENDOR_GSTIN" in codes(unreg)


def test_discount_after_tax_is_explained_not_flagged_as_error():
    res = validate_invoice(inv(discount=18_000, grand_total=1_162_000), today="2026-12-10")
    assert "DISCOUNT_AFTER_TAX" in codes(res) and "TOTAL_MISMATCH" not in codes(res)


def test_disclaimer_never_claims_official_verification():
    res = validate_invoice(inv(), today="2026-12-10")
    assert "not verified against the GST portal" in res.disclaimer


def test_hsn_sac_format_warns_without_blocking():
    def check(code):
        items = [LineItem(description="A", hsn_sac=code, quantity=1, unit_price=1_000_000, tax_rate=18, taxable_value=1_000_000)]
        return validate_invoice(inv(items=items), today="2026-12-10")

    for bad in ("ABC!", "721", "72141", "7214200", "721420901", "0014", "72A4", "७२१४"):
        res = check(bad)
        issue = next((i for i in res.issues if i.code == "INVALID_HSN_FORMAT"), None)
        assert issue, bad
        assert (issue.severity, issue.category, issue.field) == ("warning", "data_quality", "items.0.hsnSac")
        assert res.status == "warnings"
    for good in ("7214", "721420", "72142090", "996334", "0402", "8471.30", "8471 30 10"):
        assert "INVALID_HSN_FORMAT" not in codes(check(good)), good
    assert "INVALID_HSN_FORMAT" not in codes(check(None)) and "MISSING_HSN" in codes(check(None))


def test_every_official_state_code_is_accepted_and_others_are_not():
    def with_state(code):
        return f"{code}AAPFU0939F1Z" + G.checksum_char(f"{code}AAPFU0939F1Z")

    assert all(G.is_valid(with_state(code)) for code in G.STATE_CODES)
    for code in ("00", "39", "45", "98"):
        assert G.check(with_state(code)) == (False, f"unknown state code {code}")
    assert G.state_code_from_place("Daman and Diu") == "26"
    assert G.state_code_from_place("Andhra Pradesh") == "37"
