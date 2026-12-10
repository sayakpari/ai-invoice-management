"""OCR fallback verification.

Tesseract is NOT installed on the development machine, so the OCR *engine* is replaced by a stub here.
Everything around it runs for real: availability detection, PDF rasterisation (pypdfium2), image
preprocessing, pipeline routing (scanned PDF / image -> OCR), and parsing of OCR text.
Real OCR accuracy is therefore untested — see docs/TESTING.md.
"""
import io
import shutil

import pytest
from PIL import Image

from app.core.config import get_settings
from app.core.errors import ProcessingError
from app.extraction import document as D
from app.extraction import ocr
from app.extraction.pipeline import extract
from tests.conftest import STANDARD_INVOICE_LINES, make_image, make_pdf, make_scanned_pdf


def test_availability_detection_matches_the_machine(monkeypatch):
    # Must reflect reality on any machine (on the dev machine Tesseract is absent -> False).
    monkeypatch.setattr(get_settings(), "tesseract_cmd", None)
    assert ocr.available() is (shutil.which("tesseract") is not None)


def test_availability_honours_configured_binary_path(monkeypatch, tmp_path):
    fake_bin = tmp_path / ("tesseract.exe" if shutil.os.name == "nt" else "tesseract")
    fake_bin.write_text("")
    fake_bin.chmod(0o755)
    monkeypatch.setattr(get_settings(), "tesseract_cmd", str(fake_bin))
    assert ocr.available() is True
    monkeypatch.setattr(get_settings(), "tesseract_cmd", str(tmp_path / "missing.exe"))
    assert ocr.available() is False


def test_scanned_pdf_is_really_rasterised_for_ocr():
    pages = D.pdf_to_images(make_scanned_pdf(), max_pages=10)
    assert len(pages) == 1
    assert isinstance(pages[0], Image.Image) and pages[0].width > 500


def test_preprocessing_greyscales_and_upscales_small_images():
    small = Image.new("RGB", (600, 400), "white")
    out = ocr._preprocess(small)
    assert out.mode == "L"
    assert max(out.size) == 1800


def test_image_to_text_calls_tesseract_with_expected_settings(monkeypatch):
    import pytesseract

    seen = {}

    def fake_image_to_string(img, lang=None, config=""):
        seen.update(mode=img.mode, lang=lang, config=config)
        return "TEXT"

    monkeypatch.setattr(pytesseract, "image_to_string", fake_image_to_string)
    monkeypatch.setattr(get_settings(), "tesseract_cmd", None)
    assert ocr.image_to_text([Image.new("RGB", (100, 100))]) == "TEXT"
    assert seen == {"mode": "L", "lang": "eng", "config": "--psm 6"}


@pytest.fixture
def stub_ocr(monkeypatch):
    """Pretend Tesseract is installed and returns the standard invoice text."""
    calls = []

    def fake_image_to_text(images):
        calls.append(images)
        return "\n".join(STANDARD_INVOICE_LINES)

    monkeypatch.setattr(ocr, "available", lambda: True)
    monkeypatch.setattr(ocr, "image_to_text", fake_image_to_text)
    return calls


def test_scanned_pdf_routes_to_ocr_and_is_parsed(stub_ocr):
    r = extract(make_scanned_pdf())
    assert r.method == "ocr"
    assert len(stub_ocr) == 1 and isinstance(stub_ocr[0][0], Image.Image)  # real rasterised page went to OCR
    assert (r.invoice.invoice_number, r.invoice.grand_total, r.invoice.vendor.gstin) == ("ST/2026/001", 1_180_000, "27AAPFU0939F1ZV")
    assert r.confidence <= 0.6  # OCR results are never presented as high confidence
    assert "Steel rods" in r.document_text


@pytest.mark.parametrize("fmt", ["PNG", "JPEG"])
def test_photos_route_to_ocr(stub_ocr, fmt):
    r = extract(make_image(fmt=fmt))
    assert r.method == "ocr" and r.invoice.grand_total == 1_180_000


def test_digital_pdf_prefers_text_layer_over_ocr(stub_ocr):
    r = extract(make_pdf(STANDARD_INVOICE_LINES))
    assert r.method == "pdf_text"
    assert stub_ocr == []  # OCR not used when a text layer exists


def test_blank_or_unreadable_scan_gives_clear_error(monkeypatch):
    monkeypatch.setattr(ocr, "available", lambda: True)
    monkeypatch.setattr(ocr, "image_to_text", lambda images: "  \n ~ ")
    with pytest.raises(ProcessingError) as e:
        extract(make_image())
    assert e.value.code == "UNREADABLE"


def test_ocr_text_without_invoice_fields_is_rejected(monkeypatch):
    monkeypatch.setattr(ocr, "available", lambda: True)
    monkeypatch.setattr(ocr, "image_to_text", lambda images: "Happy birthday! Wishing you a wonderful year ahead.")
    with pytest.raises(ProcessingError) as e:
        extract(make_image())
    assert e.value.code == "NO_FIELDS_FOUND"


def test_exif_rotation_is_applied_before_ocr():
    img = Image.new("RGB", (300, 100), "white")
    exif = img.getexif()
    exif[0x0112] = 6  # "rotate 90° clockwise" as set by phone cameras
    buf = io.BytesIO()
    img.save(buf, format="JPEG", exif=exif.tobytes())
    assert D.open_image(buf.getvalue()).size == (100, 300)
