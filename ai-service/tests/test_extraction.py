"""Extraction pipeline: LLM path (faked), fallbacks, failures, normalisation and confidence."""
import pytest

from app.core.errors import ProcessingError, ProviderError
from app.extraction import heuristic_parser
from app.extraction.pipeline import extract
from app.extraction.prompts import EXTRACTION_SYSTEM
from tests.conftest import STANDARD_INVOICE_LINES, llm_payload, make_image, make_pdf, make_scanned_pdf


# ---------------------------------------------------------------- vision LLM path

def test_llm_extraction_converts_rupees_to_exact_paise(fake_llm):
    fake_llm.json_payloads.append(llm_payload(grand_total=11800.29, cgst=900.145, sgst=900.145, taxable_value=9999.99))
    r = extract(make_pdf(STANDARD_INVOICE_LINES))
    assert r.method == "llm_vision"
    assert r.invoice.grand_total == 1_180_029  # 11800.29 * 100 without float error
    assert r.invoice.cgst == 90_015  # half-up rounding of 900.145
    assert r.invoice.items[0].unit_price == 10_000
    assert r.usage["inputTokens"] == 1000
    # The PDF itself (not extracted text) is sent to the model, with the security rules in the system prompt.
    call = fake_llm.calls[0]
    assert call["system"] == EXTRACTION_SYSTEM
    assert getattr(call["contents"][0], "inline_data").mime_type == "application/pdf"


def test_images_are_sent_as_jpeg_with_exif_fix(fake_llm):
    fake_llm.json_payloads.append(llm_payload())
    r = extract(make_image(fmt="PNG"))
    assert r.method == "llm_vision"
    assert fake_llm.calls[0]["contents"][0].inline_data.mime_type == "image/jpeg"


def test_missing_fields_stay_null_and_are_reported(fake_llm):
    fake_llm.json_payloads.append(llm_payload(invoice_number=None, due_date=None, grand_total=None, vendor={"name": "Sharma Traders"}))
    r = extract(make_pdf(STANDARD_INVOICE_LINES))
    assert r.invoice.invoice_number is None and r.invoice.grand_total is None and r.invoice.due_date is None
    assert any("invoiceNumber" in w and "grandTotal" in w for w in r.warnings)
    # missing key fields drag overall confidence down (they count as 0)
    assert r.confidence < 0.6


def test_model_self_reported_uncertainty_and_checksum_failures_are_flagged(fake_llm):
    fake_llm.json_payloads.append(llm_payload(
        vendor={"name": "Sharma Traders", "gstin": "27AAPFU0939F1ZX"},  # bad checksum (likely misread)
        uncertain_fields=["invoice_date"],
        field_confidence=[{"field": "invoice_date", "confidence": 0.55}],
    ))
    r = extract(make_pdf(STANDARD_INVOICE_LINES))
    assert r.field_confidence["vendor.gstin"] == 0.3
    assert {"vendor.gstin", "invoiceDate"} <= set(r.uncertain_fields)


def test_arithmetic_inconsistency_lowers_amount_confidence(fake_llm):
    fake_llm.json_payloads.append(llm_payload(grand_total=12000.0))  # should be 11,800
    r = extract(make_pdf(STANDARD_INVOICE_LINES))
    assert r.invoice.grand_total == 1_200_000  # value kept as printed — never "corrected" by the system
    assert r.field_confidence["grandTotal"] <= 0.5
    assert "grandTotal" in r.uncertain_fields


def test_invalid_dates_from_model_are_dropped_not_guessed(fake_llm):
    fake_llm.json_payloads.append(llm_payload(invoice_date="2026-02-30", due_date="05/03/2026"))
    r = extract(make_pdf(STANDARD_INVOICE_LINES))
    assert r.invoice.invoice_date is None
    assert r.invoice.due_date == "2026-03-05"  # day-first Indian format normalised
    assert "invoiceDate" in r.uncertain_fields or any("invoiceDate" in w for w in r.warnings)


def test_blurry_image_low_confidence_goes_to_review(fake_llm):
    fake_llm.json_payloads.append(llm_payload(
        field_confidence=[{"field": f, "confidence": 0.4} for f in ("vendor.name", "vendor.gstin", "invoice_number", "invoice_date", "taxable_value", "grand_total")],
        notes="Image is blurry; several digits are hard to read",
    ))
    r = extract(make_image(fmt="JPEG"))
    assert r.confidence <= 0.4
    assert len(r.uncertain_fields) >= 6
    assert any("blurry" in w for w in r.warnings)


def test_non_invoice_document_is_rejected(fake_llm):
    fake_llm.json_payloads.append({"is_invoice": False, "document_type": "photo of a cat"})
    with pytest.raises(ProcessingError) as e:
        extract(make_image())
    assert e.value.code == "NOT_AN_INVOICE"


def test_llm_failure_on_digital_pdf_falls_back_to_text_parsing(fake_llm):
    fake_llm.json_payloads.append(ProviderError("Gemini API error 503"))
    r = extract(make_pdf(STANDARD_INVOICE_LINES))
    assert r.method == "pdf_text"
    assert r.invoice.grand_total == 1_180_000
    assert any("AI extraction failed" in w for w in r.warnings)


def test_llm_failure_on_image_without_ocr_returns_provider_error(fake_llm):
    fake_llm.json_payloads.append(ProviderError("Gemini API error 500"))
    with pytest.raises(ProviderError):
        extract(make_image())


def test_malformed_model_output_is_rejected_by_schema(fake_llm):
    # Schema violation on an image (no fallback available) -> clear provider error, nothing stored.
    fake_llm.json_payloads.append({"is_invoice": True, "grand_total": "a lot", "items": "not-a-list"})
    with pytest.raises(ProviderError, match="schema"):
        extract(make_image())
    # Same on a digital PDF -> falls back to rule-based parsing of the text layer.
    fake_llm.json_payloads.append({"is_invoice": True, "grand_total": "a lot"})
    r = extract(make_pdf(STANDARD_INVOICE_LINES))
    assert r.method == "pdf_text" and r.invoice.grand_total == 1_180_000


def test_prompt_contains_injection_defence():
    assert "untrusted DATA" in EXTRACTION_SYSTEM
    assert "Never guess" in EXTRACTION_SYSTEM


# ---------------------------------------------------------------- no-LLM fallbacks

def test_digital_pdf_without_llm_uses_rule_based_parser():
    r = extract(make_pdf(STANDARD_INVOICE_LINES))
    inv = r.invoice
    assert r.method == "pdf_text" and r.model is None
    assert (inv.vendor.name, inv.vendor.gstin, inv.invoice_number) == ("Sharma Traders", "27AAPFU0939F1ZV", "ST/2026/001")
    assert (inv.customer.name, inv.customer.gstin) == ("Test Buyer Pvt Ltd", "27AAACS1234A1Z2")
    assert (inv.invoice_date, inv.due_date) == ("2026-11-01", "2026-12-01")
    assert (inv.taxable_value, inv.cgst, inv.sgst, inv.grand_total) == (1_000_000, 90_000, 90_000, 1_180_000)
    assert inv.items[0].hsn_sac == "7214" and inv.items[0].quantity == 100
    assert r.confidence <= 0.6  # rule-based results are never presented as high confidence
    assert "documentText" in r.model_dump(by_alias=True) and "Steel rods" in r.document_text


def test_scanned_pdf_without_llm_or_ocr_gives_actionable_error():
    with pytest.raises(ProcessingError) as e:
        extract(make_scanned_pdf())
    assert e.value.code == "NO_EXTRACTOR" and "GEMINI_API_KEY" in e.value.message


def test_pdf_text_without_invoice_fields_is_not_accepted():
    with pytest.raises(ProcessingError) as e:
        extract(make_pdf(["Dear customer,", "Thank you for your business this year.", "Regards, the team"]))
    assert e.value.code == "NO_FIELDS_FOUND"


@pytest.mark.parametrize("data,code", [
    (b"just some text, not a document", "UNSUPPORTED_FILE"),
    (b"%PDF-1.4 this is not really a pdf", "CORRUPT_PDF"),
    (b"\x89PNG\r\n\x1a\n" + b"garbage" * 10, "CORRUPT_IMAGE"),
])
def test_invalid_documents(data, code):
    with pytest.raises(ProcessingError) as e:
        extract(data)
    assert e.value.code == code


# ---------------------------------------------------------------- heuristic parser details

def test_parser_handles_alternative_labels_and_formats():
    text = "\n".join([
        "M/s Gupta Electricals", "GSTIN 29ABCDE1234F1Z5", "Bill No. GE/77/26 Dated 5-Mar-2026",
        "Buyer: Test Buyer", "Sub Total 20,500.00", "Discount 500.00", "Taxable Amount 20,000.00",
        "IGST @18% 3,600.00", "Round Off -0.40", "Amount Payable Rs. 23,599.60",
    ])
    inv, _ = heuristic_parser.parse(text)
    assert inv.invoice_number == "GE/77/26"
    assert inv.invoice_date == "2026-03-05"
    assert (inv.subtotal, inv.discount, inv.taxable_value, inv.igst, inv.round_off, inv.grand_total) == (
        2_050_000, 50_000, 2_000_000, 360_000, -40, 2_359_960)


def test_parser_never_invents_missing_amounts():
    inv, conf = heuristic_parser.parse("Invoice No: A-1\nTaxable Value 1,000.00\nCGST 90.00\nSGST 90.00")
    assert inv.grand_total is None  # not printed => not computed
    assert "grandTotal" not in conf


def test_day_first_date_parsing():
    p = heuristic_parser.parse_date
    assert p("05/03/2026") == "2026-03-05" and p("5.3.26") == "2026-03-05" and p("05 March 2026") == "2026-03-05"
    assert p("31/02/2026") is None and p("hello") is None
