# Extraction evaluation

Compares what the extractor reads from an invoice with the correct answers, field by field.

- `samples/*.json` — 5 **fictional** invoices (made-up businesses; GSTINs are invented but have a valid
  checksum). Each holds the invoice text (rendered to a digital PDF at run time) and `expected`, the correct answers
  in the API wire format (amounts in paise, dates `YYYY-MM-DD`).
- `run_eval.py` — runs one engine over the samples and writes `results/<engine>.md` and `.json`.
- `bills/` — 5 **fictional** bills as pictures (clear photo, tilted photo, scan, 12 items, wrong tax) with the correct
  values in `expected.json`. Uploaded by hand or browser; automated tests never send them to Gemini.
- `results/` — the last real run of each engine.

```bash
cd ai-service
uv run python -m evaluation.run_eval --engine gemini   # needs GEMINI_API_KEY in ai-service/.env
uv run python -m evaluation.run_eval --engine rules    # offline rule-based fallback, no key
```

Running `--engine gemini` makes 5 Gemini calls (one per invoice), billed to the key's Google account
unless it is on the free tier.

## Current results

| Engine | Result |
|---|---|
| Gemini vision, the 5 pictures in `bills/`, through the browser | 246 / 246 printed values correct: [results/gemini-bills.md](results/gemini-bills.md) |
| Gemini vision, `run_eval.py` samples | **Not run**, to stay within the free limits. |
| Rule-based fallback | 85 / 85 fields correct on these 5 samples. Clean digital PDFs with standard labels suit this parser, so real scans and photos will score lower. |

Numbers only ever come from a real run. Five invoices is a smoke test, not a benchmark: one mistake moves a
field's accuracy by 20 points. To measure properly, add more samples (real layouts, scans, photos) with their
correct answers to `samples/`.

Matching rules: amounts must be exact to the paisa (0 and "not present" are the same for tax, discount and
round-off); names ignore case, spacing and punctuation; GSTIN and invoice number ignore case and spaces; dates
must be exact; line amounts are compared as a set.
