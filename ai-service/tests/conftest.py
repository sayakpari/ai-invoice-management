"""Shared fixtures. Tests never call a real LLM: `fake_llm` replaces the provider everywhere it is used."""
import io
import os

import pytest
from PIL import Image, ImageDraw
from pydantic import ValidationError

# Isolate tests from any developer .env (no real keys, known internal key).
os.environ.update({"GEMINI_API_KEY": "", "INTERNAL_API_KEY": "test-key", "ENVIRONMENT": "test", "TESSERACT_CMD": "definitely-not-installed-tesseract"})

from app.core.config import get_settings  # noqa: E402

get_settings.cache_clear()

from app.core.errors import ProviderError  # noqa: E402
from app.services.llm import LLMResult  # noqa: E402

KEY = {"X-Internal-Key": "test-key"}


class FakeLLM:
    """Records calls; returns queued JSON payloads / texts, or raises queued errors."""

    def __init__(self):
        self.json_payloads: list = []
        self.texts: list = []
        self.calls: list[dict] = []
        self.embed_fn = lambda texts: [[1.0, 0.0, 0.0] for _ in texts]

    def generate_json(self, *, contents, schema, system, model=None, timeout_seconds=None):
        self.calls.append({"kind": "json", "contents": contents, "schema": schema, "system": system, "timeout_seconds": timeout_seconds})
        item = self.json_payloads.pop(0)
        if isinstance(item, Exception):
            raise item
        try:  # mirror GeminiLLM: schema violations become ProviderError
            parsed = schema.model_validate(item)
        except ValidationError as e:
            raise ProviderError("Model output did not match the expected schema") from e
        return LLMResult(parsed, {"inputTokens": 1000, "outputTokens": 200, "latencyMs": 5}, "fake-model")

    def generate_text(self, *, contents, system, model=None):
        self.calls.append({"kind": "text", "contents": contents, "system": system})
        item = self.texts.pop(0)
        if isinstance(item, Exception):
            raise item
        return LLMResult(item, {}, "fake-model")

    def embed(self, texts, task_type):
        self.calls.append({"kind": "embed", "texts": texts, "task_type": task_type})
        return "fake-embedding", self.embed_fn(texts)


@pytest.fixture(autouse=True)
def no_real_gemini(monkeypatch):
    """A test that tries to create the real Gemini client fails, even if a developer's key is present."""
    def refuse(self, settings):
        raise AssertionError("tests must never call Gemini")

    monkeypatch.setattr("app.services.llm.GeminiLLM.__init__", refuse)


@pytest.fixture
def fake_llm(monkeypatch):
    llm = FakeLLM()
    import app.extraction.pipeline as pipeline
    import app.rag.answer as answer
    import app.rag.embeddings as embeddings
    import app.rag.planner as planner

    for mod in (pipeline, planner, answer):
        monkeypatch.setattr(mod, "get_llm", lambda: llm)
    monkeypatch.setattr(embeddings, "require_llm", lambda: llm)
    return llm


@pytest.fixture
def client():
    from fastapi.testclient import TestClient

    from main import app

    return TestClient(app)


def make_pdf(lines: list[str]) -> bytes:
    """Digital PDF with a real text layer."""
    from reportlab.pdfgen import canvas

    buf = io.BytesIO()
    c = canvas.Canvas(buf)
    y = 800
    for ln in lines:
        c.drawString(40, y, ln)
        y -= 16
    c.save()
    return buf.getvalue()


def make_image(lines: list[str] = ("TAX INVOICE", "Total 100.00"), fmt="PNG") -> bytes:
    img = Image.new("RGB", (900, 600), "white")
    d = ImageDraw.Draw(img)
    for i, ln in enumerate(lines):
        d.text((30, 30 + 24 * i), ln, fill="black")
    buf = io.BytesIO()
    img.save(buf, format=fmt)
    return buf.getvalue()


def make_scanned_pdf() -> bytes:
    """Image-only PDF (no text layer), like a scanner produces."""
    img = Image.open(io.BytesIO(make_image()))
    buf = io.BytesIO()
    img.save(buf, format="PDF")
    return buf.getvalue()


STANDARD_INVOICE_LINES = [
    "Sharma Traders",
    "GSTIN: 27AAPFU0939F1ZV",
    "TAX INVOICE",
    "Invoice No: ST/2026/001",
    "Invoice Date: 01/11/2026",
    "Due Date: 01/12/2026",
    "Bill To:",
    "Test Buyer Pvt Ltd",
    "GSTIN: 27AAACS1234A1Z2",
    "Place of Supply: Maharashtra (27)",
    "1 Steel rods 12mm 7214 100 kg 100.00 18% 10000.00 11800.00",
    "Taxable Value 10,000.00",
    "CGST @ 9% 900.00",
    "SGST @ 9% 900.00",
    "Grand Total 11,800.00",
]


def llm_payload(**overrides) -> dict:
    """A realistic LLM extraction payload (rupees as numbers, as the model returns them)."""
    base = {
        "is_invoice": True, "document_type": "tax invoice",
        "vendor": {"name": "Sharma Traders", "gstin": "27AAPFU0939F1ZV", "address": "Pune"},
        "customer": {"name": "Test Buyer Pvt Ltd", "gstin": "27AAACS1234A1Z2"},
        "invoice_number": "ST/2026/001", "invoice_date": "2026-11-01", "due_date": "2026-12-01",
        "place_of_supply": "Maharashtra (27)", "taxable_value": 10000.0, "cgst": 900.0, "sgst": 900.0,
        "grand_total": 11800.0,
        "items": [{"description": "Steel rods 12mm", "hsn_sac": "7214", "quantity": 100, "unit": "kg", "unit_price": 100.0,
                   "tax_rate_percent": 18, "taxable_value": 10000.0, "line_total": 11800.0}],
        "field_confidence": [{"field": "invoice_number", "confidence": 0.98}, {"field": "grand_total", "confidence": 0.97}],
        "uncertain_fields": [],
    }
    base.update(overrides)
    return base


@pytest.fixture
def ProviderErrorCls():
    return ProviderError
