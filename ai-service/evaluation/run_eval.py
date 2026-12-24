"""Invoice extraction evaluation: compares AI output with known correct answers, field by field.

The 5 sample invoices in evaluation/samples/*.json are FICTIONAL (made-up businesses and GSTINs with a
valid checksum). Each file holds the invoice text, which is rendered to a digital PDF, and the correct
answers ("expected"). Accuracy is only ever computed from a real run; nothing is estimated.

Engines:
  gemini  the production path (app.extraction.pipeline.extract with Gemini vision). Needs GEMINI_API_KEY.
          Without a key the report says "Not run" and contains no numbers.
  rules   the offline rule-based fallback (PDF text layer + heuristic parser). No key, no network.

Usage (from ai-service/):
  uv run python -m evaluation.run_eval --engine gemini
  uv run python -m evaluation.run_eval --engine rules
  options: --out DIR (default evaluation/results), --save-pdfs DIR (write the rendered PDFs)

Writes <out>/<engine>.md and <out>/<engine>.json and prints the summary.
"""
from __future__ import annotations

import argparse
import io
import json
import re
import sys
import time
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path

HERE = Path(__file__).resolve().parent
SAMPLES_DIR = HERE / "samples"

# Fields scored, in report order. "items.count" / "items.lineAmounts" are derived from the line items.
FIELDS = [
    "vendor.name", "vendor.gstin", "customer.name", "customer.gstin", "invoiceNumber", "invoiceDate", "dueDate",
    "taxableValue", "cgst", "sgst", "igst", "cess", "discount", "roundOff", "grandTotal", "items.count", "items.lineAmounts",
]
AMOUNT_FIELDS = {"taxableValue", "cgst", "sgst", "igst", "cess", "discount", "roundOff", "grandTotal"}
NAME_FIELDS = {"vendor.name", "customer.name"}


# ---------------------------------------------------------------- samples and rendering
def load_samples(directory: Path = SAMPLES_DIR) -> list[dict]:
    samples = [json.loads(p.read_text(encoding="utf-8")) for p in sorted(directory.glob("*.json"))]
    if not samples:
        raise SystemExit(f"No samples found in {directory}")
    return samples


def render_pdf(lines: list[str]) -> bytes:
    """Digital PDF with a text layer. invariant=1 makes the bytes identical on every run."""
    from reportlab.pdfgen import canvas

    buf = io.BytesIO()
    c = canvas.Canvas(buf, invariant=1)
    c.setFont("Courier", 10)
    y = 800
    for ln in lines:
        c.drawString(40, y, ln)
        y -= 16
    c.save()
    return buf.getvalue()


# ---------------------------------------------------------------- comparison
def _get(wire: dict, path: str):
    if path == "items.count":
        return len(wire.get("items") or [])
    if path == "items.lineAmounts":
        # Line amount = taxable value of the line (before tax), falling back to the printed line total.
        return [it.get("taxableValue") if it.get("taxableValue") is not None else it.get("lineTotal") for it in wire.get("items") or []]
    cur = wire
    for part in path.split("."):
        cur = cur.get(part) if isinstance(cur, dict) else None
    return cur


def _norm_text(v) -> str:
    return re.sub(r"[^a-z0-9]+", " ", str(v).lower()).strip()


def same(field: str, expected, got) -> bool:
    """Exact match after light normalisation. Rules (documented in the report):
    - amounts: exact paise; for tax/discount/round-off fields 0 and "not present" (null) count as the same
    - names: case, spacing and punctuation ignored; GSTIN / invoice number: case and spaces ignored
    - dates: exact YYYY-MM-DD; line amounts: same multiset of paise values
    """
    if field in AMOUNT_FIELDS:
        if field != "grandTotal" and field != "taxableValue":
            expected, got = expected or None, got or None
        return expected == got
    if field == "items.lineAmounts":
        return Counter(expected or []) == Counter(got or [])
    if expected is None or got is None:
        return expected is None and (got is None or got == "")
    if field in NAME_FIELDS:
        return _norm_text(expected) == _norm_text(got)
    if field in {"vendor.gstin", "customer.gstin", "invoiceNumber"}:
        return re.sub(r"\s+", "", str(expected)).upper() == re.sub(r"\s+", "", str(got)).upper()
    return expected == got


def score(samples: list[dict], outputs: dict[str, dict | None]) -> dict:
    """outputs: sample id -> wire-format invoice dict, or None when that sample produced no result."""
    per_field = {f: {"correct": 0, "total": 0} for f in FIELDS}
    mismatches = []
    for s in samples:
        wire = outputs.get(s["id"])
        for f in FIELDS:
            if f not in s["expected"]:
                continue
            per_field[f]["total"] += 1
            got = _get(wire, f) if wire is not None else None
            if wire is not None and same(f, s["expected"][f], got):
                per_field[f]["correct"] += 1
            else:
                mismatches.append({"sample": s["id"], "field": f, "expected": s["expected"][f], "got": got if wire is not None else "(no result)"})
    for v in per_field.values():
        v["accuracy"] = v["correct"] / v["total"] if v["total"] else None
    correct = sum(v["correct"] for v in per_field.values())
    total = sum(v["total"] for v in per_field.values())
    perfect = sum(1 for s in samples if outputs.get(s["id"]) is not None and not any(m["sample"] == s["id"] for m in mismatches))
    return {
        "fields": per_field,
        "overall": {"correct": correct, "total": total, "accuracy": correct / total if total else None},
        "samplesFullyCorrect": perfect,
        "mismatches": mismatches,
    }


# ---------------------------------------------------------------- engines
def run_rules(pdf: bytes) -> tuple[dict, dict]:
    from app.extraction import document as D
    from app.extraction import heuristic_parser

    doc = D.load(pdf, 10)
    inv, _conf = heuristic_parser.parse(doc.text)
    return inv.wire(), {"method": "pdf_text"}


def run_gemini(pdf: bytes) -> tuple[dict, dict]:
    from app.extraction import pipeline

    res = pipeline.extract(pdf)
    if res.method != "llm_vision":
        # The pipeline fell back to rules (Gemini failed). That is NOT a Gemini result: do not score it as one.
        raise RuntimeError(f"Gemini did not produce this result (method {res.method}); warnings: {'; '.join(res.warnings)}")
    return res.invoice.wire(), {"method": res.method, "model": res.model, "durationMs": res.duration_ms}


def gemini_configured() -> bool:
    from app.core.config import get_settings

    return get_settings().llm_configured


# ---------------------------------------------------------------- report
def pct(x) -> str:
    return "—" if x is None else f"{x * 100:.0f}%"


def to_markdown(report: dict) -> str:
    eng = report["engine"]
    title = "Gemini vision (production path)" if eng == "gemini" else "Rule-based fallback (no AI)"
    out = [f"# Extraction evaluation — {title}", "", f"Run at (UTC): {report['ranAt']}", ""]
    if report["status"] == "not_run":
        out += ["**Not run.** " + report["reason"], "", "No accuracy numbers exist for this engine until it is run with a key.", ""]
        return "\n".join(out)
    sc = report["score"]
    out += [
        f"Samples: {report['sampleCount']} fictional invoices (`evaluation/samples/`). Errors: {len(report['errors'])}.",
        f"Fields correct overall: **{sc['overall']['correct']} / {sc['overall']['total']} ({pct(sc['overall']['accuracy'])})**. "
        f"Invoices with every field correct: {sc['samplesFullyCorrect']} / {report['sampleCount']}.",
        "",
        "Five invoices is a smoke test, not a benchmark: one mistake moves a field by 20 points.",
        "",
    ]
    if eng == "rules":
        out += [
            "**Read this before trusting the number:** the samples are clean digital PDFs with standard labels"
            " (\"Invoice No:\", \"Grand Total:\"), which is exactly what the rule-based parser looks for. Real invoices"
            " (scans, photos, unusual layouts) will score lower. This says nothing about Gemini's accuracy.",
            "",
        ]
    out += [
        "| Field | Correct | Accuracy |",
        "|---|---|---|",
    ]
    out += [f"| {f} | {v['correct']} / {v['total']} | {pct(v['accuracy'])} |" for f, v in sc["fields"].items() if v["total"]]
    if report["errors"]:
        out += ["", "## Errors", ""] + [f"- {e['sample']}: {e['error']}" for e in report["errors"]]
    if sc["mismatches"]:
        out += ["", "## Mismatches", "", "| Sample | Field | Expected | Got |", "|---|---|---|---|"]
        out += [f"| {m['sample']} | {m['field']} | {json.dumps(m['expected'], ensure_ascii=False)} | {json.dumps(m['got'], ensure_ascii=False)} |" for m in sc["mismatches"]]
    out += [
        "", "## Matching rules", "",
        "- Amounts are exact paise. For CGST/SGST/IGST/cess/discount/round-off, 0 and \"not present\" are the same.",
        "- Names ignore case, spacing and punctuation. GSTIN and invoice number ignore case and spaces. Dates must be exact.",
        "- Line amounts: the set of line taxable values (or line totals) must match.", "",
    ]
    return "\n".join(out)


def evaluate(engine: str, samples: list[dict], save_pdfs: Path | None = None) -> dict:
    report = {"engine": engine, "ranAt": datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M"), "sampleCount": len(samples)}
    if engine == "gemini" and not gemini_configured():
        return {**report, "status": "not_run", "reason": "GEMINI_API_KEY is not set, so Gemini was not called."}
    runner = run_gemini if engine == "gemini" else run_rules
    outputs, details, errors = {}, {}, []
    for s in samples:
        pdf = render_pdf(s["lines"])
        if save_pdfs:
            save_pdfs.mkdir(parents=True, exist_ok=True)
            (save_pdfs / f"{s['id']}.pdf").write_bytes(pdf)
        started = time.perf_counter()
        try:
            wire, meta = runner(pdf)
            outputs[s["id"]] = wire
            details[s["id"]] = {**meta, "seconds": round(time.perf_counter() - started, 2), "output": wire}
        except Exception as e:  # noqa: BLE001 — every failure is reported, none is hidden
            outputs[s["id"]] = None
            errors.append({"sample": s["id"], "error": f"{type(e).__name__}: {getattr(e, 'message', None) or e}"})
    return {**report, "status": "ran", "score": score(samples, outputs), "errors": errors, "details": details}


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--engine", choices=["gemini", "rules"], default="gemini")
    ap.add_argument("--out", type=Path, default=HERE / "results")
    ap.add_argument("--save-pdfs", type=Path, default=None)
    args = ap.parse_args(argv)

    report = evaluate(args.engine, load_samples(), args.save_pdfs)
    args.out.mkdir(parents=True, exist_ok=True)
    (args.out / f"{args.engine}.json").write_text(json.dumps(report, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    md = to_markdown(report)
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")  # Windows consoles default to a legacy code page
    (args.out / f"{args.engine}.md").write_text(md, encoding="utf-8")
    sys.stdout.write(md + "\n")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
