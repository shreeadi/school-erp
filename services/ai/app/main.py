"""School ERP AI service.

Independent FastAPI application, called only by the NestJS API with a service
token and a signed tenant context. It provides:

* document ingestion: text from study materials, split into chunks with
  embeddings in pgvector (ai_documents, ai_chunks);
* the study assistant: hybrid search over the materials a user may read, then
  an answer from Claude that cites them (or the passages alone, without a key);
* summaries of class insights and school analytics for teachers and leaders.

Every database query runs in a transaction bound to the verified school, so
PostgreSQL Row-Level Security confines it exactly as it does for the API.
"""

from __future__ import annotations

import base64
import binascii
import logging
import re
from contextlib import asynccontextmanager
from functools import lru_cache
from typing import Literal

from fastapi import Depends, FastAPI, HTTPException, status
from pydantic import BaseModel, Field

from . import db
from .config import get_settings
from .embeddings import Embedder, get_embedder
from .llm import ASSISTANT_SYSTEM, Llm, LlmUnavailable, assistant_messages, summary_messages
from .store import IndexFile, IndexRequest, index_material, mark_failed, search
from .tenant import TenantContext, tenant_context

log = logging.getLogger("school_erp.ai")


@asynccontextmanager
async def lifespan(_: FastAPI):
    yield
    db.close_pool()


app = FastAPI(title="School ERP AI Service", version="0.5.0", lifespan=lifespan)


@lru_cache
def embedder() -> Embedder:
    return get_embedder(get_settings())


@lru_cache
def llm() -> Llm:
    return Llm(get_settings())


@app.get("/health")
def health() -> dict:
    s = get_settings()
    return {"status": "ok", "llmProvider": s.llm_provider, "llmConfigured": bool(s.llm_api_key)}


@app.get("/v1/context")
def context(ctx: TenantContext = Depends(tenant_context)) -> dict:
    """Confirms the verified tenant and that database reads are confined to it."""
    with db.tenant_transaction(ctx.school_id) as conn:
        row = conn.execute(
            "SELECT count(*) AS students, count(DISTINCT school_id) AS schools FROM students"
        ).fetchone()
    return {
        "schoolId": ctx.school_id,
        "userId": ctx.user_id,
        "roles": list(ctx.roles),
        "visibleStudents": row[0],
        "visibleSchools": row[1],
    }


@app.get("/v1/status")
def ai_status(_: TenantContext = Depends(tenant_context)) -> dict:
    s = get_settings()
    return {"llmConfigured": llm().configured, "model": s.llm_model if llm().configured else None, "embeddingModel": embedder().name}


# ───────────────────────────── Ingestion ─────────────────────────────

class FileIn(BaseModel):
    name: str = Field(max_length=255)
    contentType: str = Field(max_length=200)
    dataBase64: str


class IndexIn(BaseModel):
    materialId: str = Field(pattern=r"^[0-9a-fA-F-]{36}$")
    title: str = Field(max_length=500)
    chapter: str = Field(max_length=500)
    subject: str = Field(max_length=200)
    grade: str = Field(max_length=200)
    description: str | None = Field(default=None, max_length=20000)
    linkUrl: str | None = Field(default=None, max_length=2000)
    sourceHash: str = Field(max_length=128)
    files: list[FileIn] = Field(default_factory=list, max_length=20)


@app.post("/v1/documents/index")
def index_document(body: IndexIn, ctx: TenantContext = Depends(tenant_context)) -> dict:
    s = get_settings()
    files: list[IndexFile] = []
    total = 0
    for f in body.files:
        try:
            data = base64.b64decode(f.dataBase64, validate=True)
        except (binascii.Error, ValueError) as exc:
            raise HTTPException(status.HTTP_400_BAD_REQUEST, f"File {f.name} is not valid base64") from exc
        total += len(data)
        if total > s.max_document_bytes:
            raise HTTPException(status.HTTP_413_REQUEST_ENTITY_TOO_LARGE, "The material's files are too large to index")
        files.append(IndexFile(f.name, f.contentType, data))
    req = IndexRequest(body.materialId, body.title, body.chapter, body.subject, body.grade, body.description, body.linkUrl, body.sourceHash, files)
    try:
        with db.tenant_transaction(ctx.school_id) as conn:
            result = index_material(conn, ctx.school_id, req, embedder(), s.max_pages, s.max_chunks_per_document)
    except Exception as exc:  # record the failure so the office can see and retry it
        log.exception("indexing failed for material %s", body.materialId)
        try:
            with db.tenant_transaction(ctx.school_id) as conn:
                mark_failed(conn, ctx.school_id, body.materialId, body.sourceHash, f"Indexing failed: {type(exc).__name__}")
        except Exception:
            log.exception("could not record the failure")
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "The material could not be indexed") from exc
    return {
        "status": result.status, "chunkCount": result.chunk_count, "embeddingModel": result.embedding_model,
        "skippedFiles": result.skipped, "error": result.error,
    }


# ───────────────────────────── Study assistant ─────────────────────────────

class Turn(BaseModel):
    role: Literal["user", "assistant"]
    content: str = Field(max_length=8000)


class MaterialRef(BaseModel):
    id: str = Field(pattern=r"^[0-9a-fA-F-]{36}$")
    title: str = Field(max_length=500)


class AnswerIn(BaseModel):
    question: str = Field(min_length=1, max_length=2000)
    history: list[Turn] = Field(default_factory=list, max_length=20)
    materials: list[MaterialRef] = Field(default_factory=list, max_length=5000)
    schoolName: str = Field(default="the school", max_length=200)
    audience: str = Field(default="students", max_length=200)


NO_MATCH_TEXT = (
    "I couldn't find this in the study materials your teachers have shared. "
    "Try asking with different words, or ask your subject teacher."
)
REFUSED_TEXT = "I can't help with that one. I'm here for questions about your school subjects."


def _excerpt(content: str, limit: int = 420) -> str:
    body = content.split("\n", 1)[1] if "\n" in content else content
    body = re.sub(r"\s+", " ", body).strip()
    return body if len(body) <= limit else body[:limit].rsplit(" ", 1)[0] + " …"


@app.post("/v1/assistant/answer")
def answer(body: AnswerIn, ctx: TenantContext = Depends(tenant_context)) -> dict:
    titles = {m.id.lower(): m.title for m in body.materials}
    with db.tenant_transaction(ctx.school_id) as conn:
        found = search(conn, body.question, list(titles), embedder())
    passages = [
        {"n": i + 1, "materialId": p.material_id, "title": titles.get(p.material_id.lower(), ""), "source": p.source, "content": p.content}
        for i, p in enumerate(found)
    ]
    sources = [{"n": p["n"], "materialId": p["materialId"], "title": p["title"], "source": p["source"], "excerpt": _excerpt(p["content"])} for p in passages]
    model = llm()
    if not model.configured:
        if not passages:
            return {"mode": "NO_MATCH", "answer": NO_MATCH_TEXT, "sources": [], "usage": None}
        lines = "\n\n".join(f"[{s['n']}] {s['title']} ({s['source']}): {s['excerpt']}" for s in sources[:3])
        text = f"AI answers are not switched on for this school yet, so here are the closest matches in your study materials:\n\n{lines}"
        return {"mode": "EXTRACTIVE", "answer": text, "sources": sources[:3], "usage": None}

    system = ASSISTANT_SYSTEM.format(school=body.schoolName, audience=body.audience)
    history = [t.model_dump() for t in body.history]
    try:
        reply = model.complete(system, assistant_messages(body.question, history, passages))
    except LlmUnavailable as exc:
        log.warning("assistant fell back to passages: %s", exc)
        if not passages:
            return {"mode": "NO_MATCH", "answer": NO_MATCH_TEXT, "sources": [], "usage": None}
        lines = "\n\n".join(f"[{s['n']}] {s['title']} ({s['source']}): {s['excerpt']}" for s in sources[:3])
        return {"mode": "EXTRACTIVE", "answer": f"The AI assistant is not available right now. These parts of your study materials look relevant:\n\n{lines}", "sources": sources[:3], "usage": None}
    usage = {"inputTokens": reply.input_tokens, "outputTokens": reply.output_tokens, "model": reply.model}
    if reply.refused or not reply.text:
        return {"mode": "REFUSED", "answer": REFUSED_TEXT, "sources": [], "usage": usage}
    cited = {int(n) for n in re.findall(r"\[(\d{1,2})\]", reply.text)}
    used = [s for s in sources if s["n"] in cited]
    return {"mode": "ANSWERED" if passages else "NO_MATCH", "answer": reply.text, "sources": used, "usage": usage}


# ───────────────────────────── Summaries ─────────────────────────────

class SummaryIn(BaseModel):
    kind: Literal["class", "school"]
    facts: dict


@app.post("/v1/summaries")
def summarise(body: SummaryIn, _: TenantContext = Depends(tenant_context)) -> dict:
    model = llm()
    if not model.configured:
        return {"available": False, "summary": None, "reason": "No language model is configured"}
    if len(str(body.facts)) > 60_000:
        raise HTTPException(status.HTTP_413_REQUEST_ENTITY_TOO_LARGE, "Too many facts to summarise")
    system, messages = summary_messages(body.kind, body.facts)
    try:
        reply = model.complete(system, messages)
    except LlmUnavailable as exc:
        return {"available": False, "summary": None, "reason": str(exc)}
    if reply.refused or not reply.text:
        return {"available": False, "summary": None, "reason": "The model declined to summarise these figures"}
    return {"available": True, "summary": reply.text, "usage": {"inputTokens": reply.input_tokens, "outputTokens": reply.output_tokens, "model": reply.model}}
