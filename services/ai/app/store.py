"""The study-material index: writing chunks and hybrid search, under the school's RLS."""

from __future__ import annotations

import hashlib
from dataclasses import dataclass

import psycopg

from .chunking import chunk, normalise
from .embeddings import Embedder, to_pgvector, words
from .extract import ExtractionError, Segment, extract


@dataclass
class IndexFile:
    name: str
    content_type: str
    data: bytes


@dataclass
class IndexRequest:
    material_id: str
    title: str
    chapter: str
    subject: str
    grade: str
    description: str | None
    link_url: str | None
    source_hash: str
    files: list[IndexFile]


@dataclass
class IndexResult:
    status: str
    chunk_count: int
    embedding_model: str
    skipped: list[str]
    error: str | None


def build_chunks(req: IndexRequest, max_pages: int, max_chunks: int) -> tuple[list[tuple[str, str]], list[str], list[str]]:
    """(source, content) chunks for a material, plus files skipped and file errors."""
    header = f"{req.subject} · {req.grade} · {req.chapter}: {req.title}"
    out: list[tuple[str, str]] = []
    skipped: list[str] = []
    errors: list[str] = []
    intro = "\n".join(x for x in [req.description or "", f"Link: {req.link_url}" if req.link_url else ""] if x)
    out.append((req.title, normalise(f"{header}\n{intro}")))
    for f in req.files:
        try:
            segments = extract(f.name, f.content_type, f.data, max_pages)
        except ExtractionError as exc:
            errors.append(str(exc))
            continue
        if segments is None:
            skipped.append(f.name)
            continue
        for seg in segments:
            source = f"{f.name}, {seg.location}" if seg.location else f.name
            for piece in chunk(seg.text):
                out.append((source, f"{header}\n{piece}"))
    return out[:max_chunks], skipped, errors


def index_material(conn: psycopg.Connection, school_id: str, req: IndexRequest, embedder: Embedder, max_pages: int, max_chunks: int) -> IndexResult:
    chunks, skipped, errors = build_chunks(req, max_pages, max_chunks)
    vectors = embedder.embed([c for _, c in chunks], "document")
    doc_id = conn.execute(
        """
        INSERT INTO ai_documents (school_id, material_id, status, source_hash, embedding_model, chunk_count, error, indexed_at, updated_at)
        VALUES (%s, %s, 'INDEXED', %s, %s, %s, %s, now(), now())
        ON CONFLICT (material_id, school_id) DO UPDATE SET
          status = 'INDEXED', source_hash = EXCLUDED.source_hash, embedding_model = EXCLUDED.embedding_model,
          chunk_count = EXCLUDED.chunk_count, error = EXCLUDED.error, indexed_at = now(), updated_at = now()
        RETURNING id
        """,
        (school_id, req.material_id, req.source_hash, embedder.name, len(chunks), "; ".join(errors) or None),
    ).fetchone()[0]
    conn.execute("DELETE FROM ai_chunks WHERE document_id = %s", (doc_id,))
    with conn.cursor() as cur:
        cur.executemany(
            """INSERT INTO ai_chunks (school_id, document_id, material_id, ordinal, source, content, embedding)
               VALUES (%s, %s, %s, %s, %s, %s, %s::vector)""",
            [(school_id, doc_id, req.material_id, i, src, text, to_pgvector(vec)) for i, ((src, text), vec) in enumerate(zip(chunks, vectors))],
        )
    return IndexResult("INDEXED", len(chunks), embedder.name, skipped, "; ".join(errors) or None)


def mark_failed(conn: psycopg.Connection, school_id: str, material_id: str, source_hash: str, error: str) -> None:
    conn.execute(
        """
        INSERT INTO ai_documents (school_id, material_id, status, source_hash, chunk_count, error, updated_at)
        VALUES (%s, %s, 'FAILED', %s, 0, %s, now())
        ON CONFLICT (material_id, school_id) DO UPDATE SET status = 'FAILED', source_hash = EXCLUDED.source_hash, error = EXCLUDED.error, updated_at = now()
        """,
        (school_id, material_id, source_hash, error[:500]),
    )


@dataclass
class Passage:
    chunk_id: str
    material_id: str
    source: str
    content: str
    similarity: float
    keyword_hit: bool
    score: float
    # 0 is the material's title and description; 1+ are its files' text.
    ordinal: int = 1


def keyword_query(text: str) -> str:
    """An OR query of the question's words (alphanumeric only, so it is always valid tsquery syntax).

    Postgres stems them with its English dictionary, the same way it stems the chunks.
    """
    return " | ".join(sorted(set(words(text)))[:32])


def search(conn: psycopg.Connection, question: str, material_ids: list[str], embedder: Embedder, limit: int = 6) -> list[Passage]:
    """Hybrid search: vector similarity and full-text rank, fused by reciprocal rank.

    Only chunks of the given materials are considered (the API decides which
    materials the user may read), and RLS keeps everything inside the school.
    """
    if not material_ids:
        return []
    qvec = to_pgvector(embedder.embed([question], "query")[0])
    kw = keyword_query(question)
    rows = conn.execute(
        """
        WITH scoped AS (
          SELECT c.id, c.material_id, c.source, c.content, c.embedding, c.ordinal
          FROM ai_chunks c JOIN ai_documents d ON d.id = c.document_id
          WHERE c.material_id = ANY(%(m)s::uuid[]) AND d.embedding_model = %(model)s
        ), v AS (
          SELECT id, 1 - (embedding <=> %(q)s::vector) AS sim,
                 row_number() OVER (ORDER BY embedding <=> %(q)s::vector) AS r
          FROM scoped ORDER BY embedding <=> %(q)s::vector LIMIT 40
        ), k AS (
          SELECT s.id, row_number() OVER (ORDER BY ts_rank_cd(to_tsvector('english', s.content), q) DESC) AS r
          FROM scoped s, to_tsquery('english', %(kw)s) q
          WHERE %(kw)s <> '' AND to_tsvector('english', s.content) @@ q
          ORDER BY ts_rank_cd(to_tsvector('english', s.content), q) DESC LIMIT 40
        )
        SELECT s.id, s.material_id, s.source, s.content,
               coalesce(v.sim, 1 - (s.embedding <=> %(q)s::vector)) AS sim,
               k.id IS NOT NULL AS kw_hit,
               coalesce(1.0 / (60 + v.r), 0) + coalesce(1.0 / (60 + k.r), 0) AS score,
               s.ordinal
        FROM scoped s LEFT JOIN v ON v.id = s.id LEFT JOIN k ON k.id = s.id
        WHERE v.id IS NOT NULL OR k.id IS NOT NULL
        ORDER BY score DESC LIMIT %(limit)s
        """,
        {"m": material_ids, "model": embedder.name, "q": qvec, "kw": kw, "limit": limit * 2},
    ).fetchall()
    passages = [Passage(str(r[0]), str(r[1]), r[2], r[3], float(r[4]), bool(r[5]), float(r[6]), int(r[7])) for r in rows]
    return select_passages(passages, embedder.min_similarity, limit)


def select_passages(passages: list[Passage], min_similarity: float, limit: int) -> list[Passage]:
    """Keeps clearly relevant passages, most relevant first.

    A passage must be similar enough to the question in absolute terms and
    relative to the best match (a keyword hit lowers the bar), the bare title
    chunk of a material is dropped when its text matched too, and repeated
    text is dropped.
    """
    if not passages:
        return []
    best = max(p.similarity for p in passages)
    floor = max(min_similarity, 0.5 * best)
    relevant = [p for p in passages if p.similarity >= floor or (p.keyword_hit and p.similarity >= 0.6 * floor)]
    with_text = {p.material_id for p in relevant if p.ordinal > 0}
    seen: set[str] = set()
    out = []
    for p in relevant:
        key = hashlib.sha1(p.content.split("\n", 1)[-1].encode()).hexdigest()
        if key in seen or (p.ordinal == 0 and p.material_id in with_text):
            continue
        seen.add(key)
        out.append(p)
    return out[:limit]
