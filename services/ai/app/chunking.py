"""Split extracted text into overlapping chunks of roughly equal size."""

from __future__ import annotations

import re

TARGET_CHARS = 900
OVERLAP_CHARS = 150

_SENTENCE = re.compile(r"(?<=[.!?])\s+")


def normalise(text: str) -> str:
    text = text.replace("\r\n", "\n").replace("\r", "\n").replace("\x00", "")
    text = re.sub(r"[ \t\f\v]+", " ", text)
    text = re.sub(r" *\n *", "\n", text)
    return re.sub(r"\n{3,}", "\n\n", text).strip()


def _pieces(text: str, target: int) -> list[str]:
    """Paragraphs, with over-long ones broken at sentence ends (or hard-cut as a last resort)."""
    out: list[str] = []
    for para in re.split(r"\n\s*\n|\n(?=\s*(?:[-*•]|\d+[.)])\s)", text):
        para = para.strip()
        if not para:
            continue
        if len(para) <= target:
            out.append(para)
            continue
        for sentence in _SENTENCE.split(para):
            while len(sentence) > target:
                out.append(sentence[:target])
                sentence = sentence[target:]
            if sentence.strip():
                out.append(sentence.strip())
    return out


def chunk(text: str, target: int = TARGET_CHARS, overlap: int = OVERLAP_CHARS) -> list[str]:
    text = normalise(text)
    if not text:
        return []
    chunks: list[str] = []
    current = ""
    for piece in _pieces(text, target):
        if current and len(current) + 1 + len(piece) > target:
            chunks.append(current)
            # Carry the tail of the previous chunk so an idea split across the
            # boundary can still be found from either side.
            tail = current[-overlap:]
            cut = tail.find(" ")
            current = (tail[cut + 1:] if cut >= 0 else tail) + "\n" + piece
        else:
            current = f"{current}\n{piece}" if current else piece
    if current:
        chunks.append(current)
    return chunks
