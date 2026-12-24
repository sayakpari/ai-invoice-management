"""The evaluation harness (evaluation/run_eval.py): samples are consistent, scoring is strict, and
without a Gemini key the report says "Not run" with no numbers. No real LLM is ever called here."""
import json

import pytest

from app.validation.gstin import is_valid
from evaluation import run_eval as ev

SAMPLES = ev.load_samples()


def test_five_fictional_samples_with_internally_consistent_answers():
    assert len(SAMPLES) == 5
    for s in SAMPLES:
        e = s["expected"]
        assert "FICTIONAL SAMPLE" in " ".join(s["lines"]), s["id"]
        assert set(e) == set(ev.FIELDS), s["id"]
        for f in ("vendor.gstin", "customer.gstin"):
            assert e[f] is None or is_valid(e[f]), (s["id"], f)
        z = lambda k, e=e: e[k] or 0  # noqa: E731
        assert z("taxableValue") + z("cgst") + z("sgst") + z("igst") + z("cess") + z("roundOff") == e["grandTotal"], s["id"]
        assert sum(e["items.lineAmounts"]) - z("discount") == e["taxableValue"], s["id"]
        assert e["items.count"] == len(e["items.lineAmounts"]), s["id"]


def test_comparison_rules():
    assert ev.same("grandTotal", 1770000, 1770000)
    assert not ev.same("grandTotal", 1770000, 1770001)  # one paisa off is wrong
    assert not ev.same("grandTotal", 1770000, None)
    assert ev.same("igst", None, 0) and ev.same("cgst", None, None)
    assert not ev.same("taxableValue", 0, None)
    assert ev.same("vendor.name", "Not-Real Textiles", "NOT REAL  textiles")
    assert not ev.same("vendor.name", "Not-Real Textiles", "Real Textiles")
    assert ev.same("vendor.gstin", "27FICTA0001A1ZA", "27ficta0001a1za")
    assert not ev.same("invoiceDate", "2026-11-03", "2026-03-11")
    assert ev.same("customer.gstin", None, None) and not ev.same("customer.gstin", None, "27BUYRG0007G1ZK")
    assert ev.same("items.lineAmounts", [1, 2], [2, 1]) and not ev.same("items.lineAmounts", [1, 2], [1])


def _perfect_outputs():
    """Build the wire output each sample SHOULD produce, from its expected answers."""
    out = {}
    for s in SAMPLES:
        e = s["expected"]
        wire = {k: e[k] for k in e if "." not in k}
        wire["vendor"] = {"name": e["vendor.name"], "gstin": e["vendor.gstin"]}
        wire["customer"] = {"name": e["customer.name"], "gstin": e["customer.gstin"]}
        wire["items"] = [{"taxableValue": a, "lineTotal": None} for a in e["items.lineAmounts"]]
        out[s["id"]] = wire
    return out


def test_score_counts_every_field_and_lists_each_mistake():
    outputs = _perfect_outputs()
    perfect = ev.score(SAMPLES, outputs)
    assert perfect["overall"] == {"correct": 85, "total": 85, "accuracy": 1.0}
    assert perfect["samplesFullyCorrect"] == 5

    outputs["inv-01-intrastate"]["grandTotal"] += 100
    outputs["inv-05-cess"] = None  # e.g. extraction failed
    sc = ev.score(SAMPLES, outputs)
    assert sc["fields"]["grandTotal"] == {"correct": 3, "total": 5, "accuracy": 0.6}
    assert sc["fields"]["vendor.name"]["correct"] == 4
    assert sc["samplesFullyCorrect"] == 3
    assert {"sample": "inv-01-intrastate", "field": "grandTotal", "expected": 1770000, "got": 1770100} in sc["mismatches"]
    assert sum(1 for m in sc["mismatches"] if m["sample"] == "inv-05-cess") == 17


def test_gemini_without_a_key_is_reported_as_not_run_with_no_numbers(tmp_path, capsys):
    # conftest sets GEMINI_API_KEY="" for every test.
    assert ev.main(["--engine", "gemini", "--out", str(tmp_path)]) == 0
    md = (tmp_path / "gemini.md").read_text(encoding="utf-8")
    data = json.loads((tmp_path / "gemini.json").read_text(encoding="utf-8"))
    assert "Not run" in md and "%" not in md
    assert data["status"] == "not_run" and "score" not in data
    assert "Not run" in capsys.readouterr().out


def test_gemini_fallback_is_an_error_not_a_gemini_score(monkeypatch):
    """If the pipeline silently falls back to rules, that result must not be counted as Gemini's."""
    from app.extraction import pipeline
    from app.schemas.api import ExtractionResponse
    from app.schemas.invoice import InvoiceData

    monkeypatch.setattr(ev, "gemini_configured", lambda: True)
    monkeypatch.setattr(pipeline, "extract", lambda pdf: ExtractionResponse(invoice=InvoiceData(), method="pdf_text", confidence=0.5, duration_ms=1, warnings=["AI extraction failed"]))
    report = ev.evaluate("gemini", SAMPLES)
    assert len(report["errors"]) == 5
    assert all("Gemini did not produce this result (method pdf_text)" in e["error"] for e in report["errors"])
    assert report["score"]["overall"]["correct"] == 0


def test_rules_engine_runs_offline_end_to_end(tmp_path):
    pytest.importorskip("reportlab")
    assert ev.main(["--engine", "rules", "--out", str(tmp_path), "--save-pdfs", str(tmp_path / "pdf")]) == 0
    data = json.loads((tmp_path / "rules.json").read_text(encoding="utf-8"))
    assert data["status"] == "ran" and data["sampleCount"] == 5
    assert data["score"]["overall"]["total"] == 85
    assert len(list((tmp_path / "pdf").glob("*.pdf"))) == 5
    assert "Read this before trusting the number" in (tmp_path / "rules.md").read_text(encoding="utf-8")
