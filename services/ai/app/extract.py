"""Text extraction from the file types teachers share: PDF, Word, PowerPoint and plain text.

Each extractor returns a list of (location, text) segments, so citations can say
"page 2" or "slide 4". Unsupported types (images, spreadsheets) are skipped.
"""

from __future__ import annotations

import io
import re
import zipfile
from dataclasses import dataclass
from xml.etree import ElementTree

from pypdf import PdfReader


@dataclass(frozen=True)
class Segment:
    location: str  # "page 2", "slide 3", "" for whole-file text
    text: str


class ExtractionError(ValueError):
    pass


_W = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
_A = "{http://schemas.openxmlformats.org/drawingml/2006/main}"
# Upper bound on the XML we are willing to inflate from one Office part (zip bombs).
_MAX_PART_BYTES = 20 * 1024 * 1024


def kind_of(name: str, content_type: str) -> str | None:
    ext = name.rsplit(".", 1)[-1].lower() if "." in name else ""
    if ext == "pdf" or content_type.startswith("application/pdf"):
        return "pdf"
    if ext == "docx":
        return "docx"
    if ext == "pptx":
        return "pptx"
    if ext in ("txt", "md") or content_type.startswith("text/plain"):
        return "txt"
    return None


def extract(name: str, content_type: str, data: bytes, max_pages: int = 300) -> list[Segment] | None:
    """Segments of text, or None when the type is not one we read."""
    kind = kind_of(name, content_type)
    if kind is None:
        return None
    try:
        if kind == "pdf":
            return _pdf(data, max_pages)
        if kind == "docx":
            return _docx(data)
        if kind == "pptx":
            return _pptx(data, max_pages)
        return [Segment("", data.decode("utf-8", errors="replace"))]
    except ExtractionError:
        raise
    except Exception as exc:  # malformed files must not take the service down
        raise ExtractionError(f"Could not read {name}: {type(exc).__name__}") from exc


def _pdf(data: bytes, max_pages: int) -> list[Segment]:
    reader = PdfReader(io.BytesIO(data))
    if reader.is_encrypted:
        raise ExtractionError("The PDF is password-protected")
    out = []
    for i, page in enumerate(reader.pages[:max_pages]):
        text = page.extract_text() or ""
        if text.strip():
            out.append(Segment(f"page {i + 1}", text))
    return out


def _read_part(z: zipfile.ZipFile, name: str) -> bytes:
    info = z.getinfo(name)
    if info.file_size > _MAX_PART_BYTES:
        raise ExtractionError("The document is too large to read")
    return z.read(name)


def _docx(data: bytes) -> list[Segment]:
    with zipfile.ZipFile(io.BytesIO(data)) as z:
        root = ElementTree.fromstring(_read_part(z, "word/document.xml"))
    paras = ["".join(t.text or "" for t in p.iter(f"{_W}t")) for p in root.iter(f"{_W}p")]
    return [Segment("", "\n".join(p for p in paras if p.strip()))]


def _pptx(data: bytes, max_slides: int) -> list[Segment]:
    out = []
    with zipfile.ZipFile(io.BytesIO(data)) as z:
        slides = [n for n in z.namelist() if re.fullmatch(r"ppt/slides/slide\d+\.xml", n)]
        slides.sort(key=lambda n: int(re.search(r"(\d+)", n.rsplit("/", 1)[1]).group(1)))
        for n in slides[:max_slides]:
            root = ElementTree.fromstring(_read_part(z, n))
            lines = ["".join(t.text or "" for t in p.iter(f"{_A}t")) for p in root.iter(f"{_A}p")]
            text = "\n".join(line for line in lines if line.strip())
            if text:
                out.append(Segment(f"slide {int(re.search(r'(\d+)', n.rsplit('/', 1)[1]).group(1))}", text))
    return out
