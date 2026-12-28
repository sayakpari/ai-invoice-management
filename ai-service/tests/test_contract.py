"""Contract tests: the Python service and the Node backend must agree on field names and enums.

These read the backend's JavaScript source directly, so renaming a field on either side without
updating the other fails the build instead of silently dropping data.
"""
import re
from pathlib import Path
from typing import get_args

from app.schemas.api import Intent, QueryPlan, ValidationIssue
from app.schemas.invoice import InvoiceData, LineItem, Party

BACKEND = Path(__file__).resolve().parents[2] / "backend" / "src"


def js_array(file: str, const: str) -> list[str]:
    src = (BACKEND / file).read_text(encoding="utf-8")
    m = re.search(rf"const {const} = \[([^\]]*)\]", src, re.S)
    assert m, f"{const} not found in {file}"
    return re.findall(r"'([^']+)'", m.group(1))


def aliases(model) -> set[str]:
    return {f.alias or name for name, f in model.model_fields.items()}


def test_invoice_fields_match_backend_invoiceData_js():
    amount = set(js_array("utils/invoiceData.js", "AMOUNT_FIELDS"))
    text = set(js_array("utils/invoiceData.js", "TEXT_FIELDS"))
    party = set(js_array("utils/invoiceData.js", "PARTY_FIELDS"))
    item = set(js_array("utils/invoiceData.js", "ITEM_FIELDS"))
    python_invoice = aliases(InvoiceData)
    assert amount <= python_invoice, amount - python_invoice
    assert text <= python_invoice, text - python_invoice
    assert {"vendor", "customer", "invoiceDate", "dueDate", "items"} <= python_invoice
    assert party == aliases(Party)
    assert item == aliases(LineItem)
    # every Python invoice field is consumed by the backend (nothing silently ignored)
    assert python_invoice - amount - text - {"vendor", "customer", "invoiceDate", "dueDate", "items", "currency"} == set()


def test_chat_intents_match_backend_whitelist():
    assert set(js_array("services/chatService.js", "INTENTS")) == set(get_args(Intent))


def test_plan_fields_match_backend_zod_schema():
    src = (BACKEND / "services/chatService.js").read_text(encoding="utf-8")
    block = re.search(r"const planSchema = z\.object\(\{(.*?)\}\);", src, re.S).group(1)
    node_keys = set(re.findall(r"^\s*(\w+):", block, re.M))
    assert node_keys == aliases(QueryPlan)


def test_validation_issue_shape_matches_invoice_model():
    src = (BACKEND / "models/Invoice.js").read_text(encoding="utf-8")
    block = re.search(r"const validationIssueSchema = new Schema\(\s*\{(.*?)\n  \},", src, re.S).group(1)
    node_keys = set(re.findall(r"^\s{4}(\w+):", block, re.M))
    assert node_keys == aliases(ValidationIssue)
    assert set(re.findall(r"enum: \[([^\]]*)\]", block)[0].replace("'", "").replace(" ", "").split(",")) == set(get_args(ValidationIssue.model_fields["severity"].annotation))
    assert set(re.findall(r"enum: \[([^\]]*)\]", block)[1].replace("'", "").replace(" ", "").split(",")) == set(get_args(ValidationIssue.model_fields["category"].annotation))


def test_validation_status_values_are_accepted_by_backend():
    src = (BACKEND / "models/Invoice.js").read_text(encoding="utf-8")
    m = re.search(r"status: \{ type: String, enum: \['pending', 'passed', 'warnings', 'errors', 'unavailable'\]", src)
    assert m, "backend validation.status enum changed"


def test_extraction_methods_are_accepted_by_backend():
    src = (BACKEND / "models/Invoice.js").read_text(encoding="utf-8")
    enum = re.search(r"method: \{ type: String, enum: \[([^\]]*)\]", src).group(1)
    for method in ("llm_vision", "pdf_text", "ocr"):
        assert f"'{method}'" in enum


def test_backend_client_calls_the_endpoints_this_service_exposes(client):
    src = (BACKEND / "services/aiClient.js").read_text(encoding="utf-8")
    called = set(re.findall(r"call\('(/[\w/]+)'", src))
    exposed = set(client.app.openapi()["paths"])
    assert called == {"/health", "/v1/extract", "/v1/validate", "/v1/embed", "/v1/chat/plan", "/v1/chat/answer"}
    assert called <= exposed


def test_gst_state_codes_are_identical_in_all_three_parts():
    root = BACKEND.parents[1]
    copies = [
        (root / p / "gst-state-codes.json").read_text(encoding="utf-8")
        for p in ("ai-service/app/validation", "backend/src/data", "frontend/src/data")
    ]
    assert copies[0] == copies[1] == copies[2]
