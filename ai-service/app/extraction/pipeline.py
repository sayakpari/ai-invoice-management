"""Extraction pipeline: choose a strategy, extract, normalise, score.

Strategy order:
  1. Vision LLM (Gemini) on the original PDF/image            -> method "llm_vision"
  2. If no LLM is configured or the LLM call fails:
       PDF with a text layer -> heuristic parser               -> method "pdf_text"
       scanned PDF / image   -> Tesseract OCR + heuristic parser -> method "ocr" (if installed)
  3. Otherwise a clear ProcessingError explains what is needed.

Every result goes to human review; nothing here marks an invoice as verified.
"""
import time

from app.core.config import get_settings
from app.core.errors import ProcessingError, ProviderError
from app.extraction import document as D
from app.extraction import heuristic_parser, normalize, ocr
from app.extraction.prompts import EXTRACTION_SYSTEM, EXTRACTION_USER, PROMPT_VERSION
from app.schemas.api import ExtractionResponse
from app.schemas.llm_extraction import LLMInvoiceExtraction
from app.services.llm import get_llm

MAX_DOC_TEXT = 50_000


def _llm_extract(llm, doc: D.LoadedDocument):
    from google.genai import types

    if doc.mime == D.PDF:
        part = types.Part.from_bytes(data=doc.data, mime_type=D.PDF)
    else:
        part = types.Part.from_bytes(data=D.prepare_image_for_llm(doc.data), mime_type=D.JPEG)
    return llm.generate_json(contents=[part, EXTRACTION_USER], schema=LLMInvoiceExtraction, system=EXTRACTION_SYSTEM)


def _text_for_fallback(doc: D.LoadedDocument, max_pages: int) -> tuple[str, str]:
    if doc.has_text_layer:
        return doc.text, "pdf_text"
    if not ocr.available():
        raise ProcessingError(
            "NO_EXTRACTOR",
            "This document is a scanned PDF or image. Extracting it needs a vision AI provider (GEMINI_API_KEY) "
            "or Tesseract OCR installed on the AI service. You can also enter the details manually.",
            422,
        )
    images = D.pdf_to_images(doc.data, max_pages) if doc.mime == D.PDF else [D.open_image(doc.data)]
    text = ocr.image_to_text(images)
    if len(text.strip()) < 20:
        raise ProcessingError("UNREADABLE", "No readable text was found in the document (too blurry, blank or not a document)", 422)
    return text, "ocr"


def extract(data: bytes) -> ExtractionResponse:
    settings = get_settings()
    started = time.perf_counter()
    doc = D.load(data, settings.max_pdf_pages)
    warnings = list(doc.warnings)
    usage = None
    model = None
    llm_error: ProviderError | None = None
    doc_text = doc.text

    llm = get_llm()
    result = None
    if llm is not None:
        try:
            res = _llm_extract(llm, doc)
            usage, model = res.usage, f"{res.model} ({PROMPT_VERSION})"
            raw: LLMInvoiceExtraction = res.parsed
            if not raw.is_invoice:
                raise ProcessingError("NOT_AN_INVOICE", f"The document does not appear to be an invoice{f' ({raw.document_type})' if raw.document_type else ''}", 422)
            inv, conf, uncertain, w = normalize.from_llm(raw)
            warnings += w
            result = (inv, conf, uncertain, "llm_vision", normalize.DEFAULT_LLM_CONFIDENCE)
        except ProviderError as e:
            llm_error = e
            warnings.append(f"AI extraction failed ({e.message}); fell back to rule-based extraction")

    if result is None:
        try:
            text, method = _text_for_fallback(doc, settings.max_pdf_pages)
        except ProcessingError:
            if llm_error:
                raise llm_error from None  # the more useful error: the provider failed and there is no fallback
            raise
        doc_text = text
        inv, conf = heuristic_parser.parse(text)
        if not (inv.invoice_number or inv.grand_total is not None or inv.vendor.gstin):
            raise ProcessingError("NO_FIELDS_FOUND", "No invoice fields could be recognised in the document text", 422)
        warnings.append("Extracted with rule-based parsing (no vision AI); please review every field")
        result = (inv, conf, set(), method, 0.5)

    inv, conf, uncertain, method, default = result
    overall, field_conf, uncertain_fields = normalize.score(inv, conf, uncertain, default)
    missing = normalize.missing_key_fields(inv)
    if missing:
        warnings.append(f"Not found on the document: {', '.join(missing)}")

    return ExtractionResponse(
        invoice=inv, method=method, model=model, confidence=overall, field_confidence=field_conf,
        uncertain_fields=uncertain_fields, warnings=warnings, document_text=(doc_text or "")[:MAX_DOC_TEXT] or None,
        duration_ms=int((time.perf_counter() - started) * 1000), usage=usage,
    )
