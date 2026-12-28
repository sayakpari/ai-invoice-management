"""The 5 made-up bills used to test AI reading (evaluation/bills). No AI is called here:
the known correct values are checked, and the GST engine must flag only the bill with the wrong tax."""
import json
from pathlib import Path

import pytest

from app.extraction import document as D
from app.schemas.invoice import InvoiceData
from app.validation import gstin as G
from app.validation.engine import validate_invoice

BILLS_DIR = Path(__file__).resolve().parents[1] / "evaluation" / "bills"
BILLS = json.loads((BILLS_DIR / "expected.json").read_text(encoding="utf-8"))


@pytest.mark.parametrize("bill", BILLS, ids=lambda b: b["id"])
def test_expected_values_and_gst_result(bill):
    inv = InvoiceData.model_validate(bill["expected"])
    assert G.is_valid(inv.vendor.gstin) and G.is_valid(inv.customer.gstin)
    res = validate_invoice(inv, business_gstin=inv.customer.gstin, today="2026-12-28")
    problems = {i.code for i in res.issues if i.severity != "info"}
    assert problems == ({"TAX_AMOUNT_MISMATCH"} if bill["id"] == "5-wrong-tax" else set())


@pytest.mark.parametrize("bill", BILLS, ids=lambda b: b["id"])
def test_files_are_pictures_that_only_vision_can_read(bill):
    doc = D.load((BILLS_DIR / bill["file"]).read_bytes(), 10)
    assert not doc.has_text_layer
