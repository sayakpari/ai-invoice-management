"""Optional Tesseract OCR fallback for images and scanned PDFs (used when no LLM is configured,
or when the LLM call fails). Requires the tesseract binary on the host."""
import shutil

from PIL import Image, ImageFilter, ImageOps

from app.core.config import get_settings


def available() -> bool:
    s = get_settings()
    try:
        import pytesseract  # noqa: F401
    except ImportError:
        return False
    if s.tesseract_cmd:
        return bool(shutil.which(s.tesseract_cmd))
    return bool(shutil.which("tesseract"))


def _preprocess(img: Image.Image) -> Image.Image:
    """Greyscale + upscale small images + light sharpen + autocontrast: cheap wins for phone photos."""
    g = ImageOps.grayscale(img)
    if max(g.size) < 1800:
        factor = 1800 / max(g.size)
        g = g.resize((int(g.width * factor), int(g.height * factor)), Image.LANCZOS)
    g = ImageOps.autocontrast(g)
    return g.filter(ImageFilter.SHARPEN)


def image_to_text(images: list[Image.Image]) -> str:
    import pytesseract

    s = get_settings()
    if s.tesseract_cmd:
        pytesseract.pytesseract.tesseract_cmd = s.tesseract_cmd
    parts = [pytesseract.image_to_string(_preprocess(im), lang=s.ocr_languages, config="--psm 6") for im in images]
    return "\n".join(parts)
