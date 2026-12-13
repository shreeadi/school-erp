"""Text embeddings for retrieval.

Two providers share one 512-dimension column (ai_chunks.embedding):

* ``local`` (default): feature hashing of words, word pairs and character
  trigrams. Deterministic, free and offline, so a school can run the assistant
  without an embeddings account. It matches on vocabulary rather than meaning,
  which suits short, focused class notes.
* ``voyage``: Voyage AI embeddings (Anthropic's recommended provider), asked
  for 512 dimensions. Better at paraphrases; needs VOYAGE_API_KEY.

Each chunk records the model that embedded it; search only compares vectors
from the same model, and changing the model means re-indexing.
"""

from __future__ import annotations

import hashlib
import math
import re
from typing import Protocol

import httpx

from .config import Settings

DIMENSIONS = 512

STOPWORDS = frozenset(
    """a an and are as at be been but by can could did do does for from had has have how i if in into is it its
    me my of on or our so than that the their them then there these they this to was we were what when where which
    who why will with would you your about also any all each just more most not only other some such very""".split()
)

_WORD = re.compile(r"[a-z0-9]+")


def _stem(word: str) -> str:
    """A light suffix-stripper: enough to match 'reactions' with 'reaction' and 'moving' with 'mov(e)'."""
    if word.endswith(("ss", "eed", "us", "is")):
        return word
    for suffix, keep, min_left in (("ies", "y", 3), ("ing", "", 3), ("ed", "", 4), ("es", "", 4), ("s", "", 3), ("ly", "", 4)):
        if word.endswith(suffix) and len(word) - len(suffix) >= min_left:
            return word[: -len(suffix)] + keep
    return word


def words(text: str) -> list[str]:
    """Lower-case words without stopwords or single letters."""
    return [w for w in _WORD.findall(text.lower()) if w not in STOPWORDS and (len(w) > 1 or w.isdigit())]


def terms(text: str) -> list[str]:
    return [_stem(w) for w in words(text)]


class Embedder(Protocol):
    name: str
    # Below this cosine similarity a passage is not considered relevant.
    min_similarity: float

    def embed(self, texts: list[str], kind: str) -> list[list[float]]: ...


def _bucket(feature: str) -> tuple[int, float]:
    h = hashlib.blake2b(feature.encode(), digest_size=8).digest()
    return int.from_bytes(h[:4], "little") % DIMENSIONS, (1.0 if h[4] & 1 else -1.0)


class LocalHashEmbedder:
    name = "local-hash-v1"
    min_similarity = 0.12

    def embed(self, texts: list[str], kind: str = "document") -> list[list[float]]:
        return [self._one(t) for t in texts]

    def _one(self, text: str) -> list[float]:
        vec = [0.0] * DIMENSIONS
        words = terms(text)

        def add(feature: str, weight: float) -> None:
            i, sign = _bucket(feature)
            vec[i] += sign * weight

        for w in words:
            add(f"w:{w}", 1.0)
            padded = f"^{w}$"
            for j in range(len(padded) - 2):
                add(f"c:{padded[j:j + 3]}", 0.25)
        for a, b in zip(words, words[1:]):
            add(f"b:{a} {b}", 0.5)
        norm = math.sqrt(sum(x * x for x in vec))
        return [x / norm for x in vec] if norm else vec


class VoyageEmbedder:
    min_similarity = 0.3

    def __init__(self, settings: Settings, client: httpx.Client | None = None):
        if not settings.voyage_api_key:
            raise ValueError("EMBEDDING_PROVIDER=voyage needs VOYAGE_API_KEY")
        self._settings = settings
        self._client = client or httpx.Client(timeout=60)
        self.name = f"voyage:{settings.voyage_model}:{DIMENSIONS}"

    def embed(self, texts: list[str], kind: str = "document") -> list[list[float]]:
        out: list[list[float]] = []
        for i in range(0, len(texts), 64):
            res = self._client.post(
                self._settings.voyage_api_url,
                headers={"Authorization": f"Bearer {self._settings.voyage_api_key}"},
                json={
                    "input": texts[i:i + 64],
                    "model": self._settings.voyage_model,
                    "input_type": "query" if kind == "query" else "document",
                    "output_dimension": DIMENSIONS,
                },
            )
            res.raise_for_status()
            data = sorted(res.json()["data"], key=lambda d: d["index"])
            out.extend(d["embedding"] for d in data)
        return out


def get_embedder(settings: Settings) -> Embedder:
    if settings.embedding_provider == "voyage":
        return VoyageEmbedder(settings)
    return LocalHashEmbedder()


def to_pgvector(vec: list[float]) -> str:
    return "[" + ",".join(f"{x:.6f}" for x in vec) + "]"
