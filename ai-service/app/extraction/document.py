"""Document loading: type detection, PDF text layer, PDF rasterisation and image normalisation."""
import io
from dataclasses import dataclass, field

from PIL import Image, ImageOps, UnidentifiedImageError

from app.core.errors import ProcessingError

PDF, JPEG, PNG = "application/pdf", "image/jpeg", "image/png"
Image.MAX_IMAGE_PIXELS = 60_000_000  # decompression-bomb guard


def sniff(data: bytes) -> str | None:
    if data[:5] == b"%PDF-":
        return PDF
    if data[:3] == b"\xff\xd8\xff":
        return JPEG
    if data[:8] == b"\x89PNG\r\n\x1a\n":
        return PNG
    return None


@dataclass
class LoadedDocument:
    mime: str
    data: bytes
    page_count: int = 1
    text: str = ""  # PDF text layer (empty for images / scanned PDFs)
    warnings: list[str] = field(default_factory=list)

    @property
    def has_text_layer(self) -> bool:
        return len(self.text.strip()) >= 40


def load(data: bytes, max_pages: int) -> LoadedDocument:
    mime = sniff(data)
    if mime is None:
        raise ProcessingError("UNSUPPORTED_FILE", "File is not a valid PDF, JPEG or PNG", 415)
    if mime == PDF:
        return _load_pdf(data, max_pages)
    try:
        with Image.open(io.BytesIO(data)) as img:
            img.verify()
    except (UnidentifiedImageError, OSError, Image.DecompressionBombError) as e:
        raise ProcessingError("CORRUPT_IMAGE", "The image could not be read (corrupt or unsupported)", 422) from e
    return LoadedDocument(mime=mime, data=data)


def _load_pdf(data: bytes, max_pages: int) -> LoadedDocument:
    from pypdf import PdfReader
    from pypdf.errors import PdfReadError

    try:
        reader = PdfReader(io.BytesIO(data))
        if reader.is_encrypted:
            raise ProcessingError("ENCRYPTED_PDF", "Password-protected PDFs are not supported", 422)
        pages = reader.pages
        count = len(pages)
    except ProcessingError:
        raise
    except (PdfReadError, Exception) as e:  # pypdf raises a variety of errors on malformed files
        raise ProcessingError("CORRUPT_PDF", "The PDF could not be read (corrupt or malformed)", 422) from e
    if count == 0:
        raise ProcessingError("EMPTY_PDF", "The PDF has no pages", 422)
    doc = LoadedDocument(mime=PDF, data=data, page_count=count)
    if count > max_pages:
        doc.warnings.append(f"Only the first {max_pages} of {count} pages were processed")
    texts = []
    for page in list(pages)[:max_pages]:
        try:
            texts.append(page.extract_text() or "")
        except Exception:  # a single bad page should not fail the document
            texts.append("")
    doc.text = "\n".join(texts)
    return doc


def pdf_to_images(data: bytes, max_pages: int, scale: float = 2.0) -> list[Image.Image]:
    """Rasterise PDF pages (for OCR of scanned PDFs)."""
    import pypdfium2 as pdfium

    pdf = pdfium.PdfDocument(data)
    try:
        return [pdf[i].render(scale=scale).to_pil() for i in range(min(len(pdf), max_pages))]
    finally:
        pdf.close()


def open_image(data: bytes) -> Image.Image:
    img = Image.open(io.BytesIO(data))
    img = ImageOps.exif_transpose(img)  # phone photos carry their rotation in EXIF
    return img.convert("RGB")


def prepare_image_for_llm(data: bytes, max_side: int = 2048) -> bytes:
    """Fix EXIF rotation and cap resolution (smaller payload, same legibility). Returns JPEG bytes."""
    img = open_image(data)
    img.thumbnail((max_side, max_side))
    out = io.BytesIO()
    img.save(out, format="JPEG", quality=90)
    return out.getvalue()
