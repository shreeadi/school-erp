"""Ingestion, retrieval and the study assistant against the seeded database,
with the language model replaced by a local stub (httpx MockTransport)."""
import json
import os
import time
import uuid

import httpx2
import pytest
from fastapi.testclient import TestClient

from app import main
from app.config import Settings, get_settings
from app.llm import Llm, assistant_messages
from app.tenant import sign_context
from tests.test_ingestion import make_pdf

client = TestClient(main.app)
SECRET = get_settings().ai_service_token
needs_db = pytest.mark.skipif(not os.environ.get("DATABASE_URL"), reason="needs the seeded database")


def headers(school_id: str) -> dict:
    ctx = sign_context({"schoolId": school_id, "userId": str(uuid.uuid4()), "roles": ["STUDENT"], "exp": time.time() + 30}, SECRET)
    return {"Authorization": f"Bearer {SECRET}", "X-Tenant-Context": ctx}


class StubModel:
    """Records requests and answers like the Messages API."""

    def __init__(self, text="Speed is distance over time [1].", stop_reason="end_turn", status=200):
        self.requests: list[httpx2.Request] = []
        self.text, self.stop_reason, self.status = text, stop_reason, status

    def __call__(self, request: httpx2.Request) -> httpx2.Response:
        self.requests.append(request)
        if self.status != 200:
            return httpx2.Response(self.status, json={"type": "error", "error": {"type": "api_error", "message": "boom"}})
        return httpx2.Response(200, json={
            "id": "msg_test", "type": "message", "role": "assistant", "model": "claude-opus-5-5",
            "content": [{"type": "text", "text": self.text}] if self.text else [],
            "stop_reason": self.stop_reason, "stop_sequence": None,
            "usage": {"input_tokens": 321, "output_tokens": 45},
        })

    def body(self, i=-1) -> dict:
        return json.loads(self.requests[i].content)


@pytest.fixture
def model(monkeypatch):
    stub = StubModel()
    llm = Llm(Settings(llm_api_key="sk-test", llm_api_url="http://llm.test"), http_client=httpx2.Client(transport=httpx2.MockTransport(stub)))
    llm.client().max_retries = 0
    monkeypatch.setattr(main, "llm", lambda: llm)
    return stub


@pytest.fixture
def no_model(monkeypatch):
    monkeypatch.setattr(main, "llm", lambda: Llm(Settings(llm_api_key="")))


def owner_query(school_code: str, sql: str, params=()):
    import psycopg

    with psycopg.connect(os.environ["MIGRATION_DATABASE_URL"]) as conn:
        sid = conn.execute("SELECT id FROM schools WHERE code = %s", (school_code,)).fetchone()[0]
        with conn.transaction():
            conn.execute("SELECT set_config('app.current_school_id', %s, true)", (str(sid),))
            return str(sid), conn.execute(sql, params).fetchall()


@pytest.fixture(scope="module")
def material():
    """A fresh study material in GREENWOOD (cleaned up afterwards), indexed through the endpoint."""
    if not os.environ.get("DATABASE_URL"):
        pytest.skip("needs the seeded database")
    sid, rows = owner_query("GREENWOOD", "SELECT academic_year_id, grade_id, subject_id, created_by_id FROM study_materials LIMIT 1")
    y, g, s, by = rows[0]
    _, made = owner_query("GREENWOOD", """INSERT INTO study_materials (school_id, academic_year_id, grade_id, subject_id, chapter, title, created_by_id, updated_at)
                                          VALUES (%s, %s, %s, %s, 'Photosynthesis zzqx', 'Photosynthesis zzqx: notes', %s, now()) RETURNING id""", (sid, y, g, s, by))
    mid = str(made[0][0])
    pdf = make_pdf(["Photosynthesis happens in chloroplasts zzqx.", "Plants use sunlight, water and carbon dioxide.", "Oxygen is released as a by-product."])
    import base64
    r = client.post("/v1/documents/index", headers=headers(sid), json={
        "materialId": mid, "title": "Photosynthesis zzqx: notes", "chapter": "Photosynthesis zzqx", "subject": "Science", "grade": "Class 7",
        "description": "Teacher's notes", "sourceHash": "hash-1",
        "files": [{"name": "photo.pdf", "contentType": "application/pdf", "dataBase64": base64.b64encode(pdf).decode()},
                  {"name": "diagram.png", "contentType": "image/png", "dataBase64": base64.b64encode(b"\x89PNG").decode()}],
    })
    assert r.status_code == 200, r.text
    yield {"school": sid, "id": mid, "index": r.json()}
    owner_query("GREENWOOD", "DELETE FROM study_materials WHERE id = %s RETURNING id", (mid,))


@needs_db
def test_indexing_writes_the_document_and_its_chunks(material):
    assert material["index"]["status"] == "INDEXED" and material["index"]["skippedFiles"] == ["diagram.png"]
    _, docs = owner_query("GREENWOOD", "SELECT status, chunk_count, source_hash, embedding_model FROM ai_documents WHERE material_id = %s", (material["id"],))
    assert docs == [("INDEXED", material["index"]["chunkCount"], "hash-1", "local-hash-v1")]
    _, chunks = owner_query("GREENWOOD", "SELECT ordinal, source FROM ai_chunks WHERE material_id = %s ORDER BY ordinal", (material["id"],))
    assert [c[1] for c in chunks] == ["Photosynthesis zzqx: notes", "photo.pdf, page 1"]


@needs_db
def test_reindexing_replaces_chunks_and_a_material_from_another_school_is_refused(material):
    import base64
    r = client.post("/v1/documents/index", headers=headers(material["school"]), json={
        "materialId": material["id"], "title": "Photosynthesis zzqx: notes", "chapter": "Photosynthesis zzqx", "subject": "Science", "grade": "Class 7",
        "sourceHash": "hash-2", "files": [{"name": "a.txt", "contentType": "text/plain", "dataBase64": base64.b64encode(b"Photosynthesis zzqx in short.").decode()}],
    })
    assert r.status_code == 200 and r.json()["chunkCount"] == 2
    _, chunks = owner_query("GREENWOOD", "SELECT source FROM ai_chunks WHERE material_id = %s ORDER BY ordinal", (material["id"],))
    assert [c[0] for c in chunks] == ["Photosynthesis zzqx: notes", "a.txt"]
    # Under another school's tenant the material does not exist (RLS + composite FK).
    other, _ = owner_query("STMARYS", "SELECT 1")
    bad = client.post("/v1/documents/index", headers=headers(other), json={
        "materialId": material["id"], "title": "x", "chapter": "x", "subject": "x", "grade": "x", "sourceHash": "h", "files": []})
    assert bad.status_code == 422
    _, mine = owner_query("STMARYS", "SELECT count(*) FROM ai_documents WHERE material_id = %s", (material["id"],))
    assert mine[0][0] == 0
    # Put the original content back for the other tests.
    test_material_reindex = client.post("/v1/documents/index", headers=headers(material["school"]), json={
        "materialId": material["id"], "title": "Photosynthesis zzqx: notes", "chapter": "Photosynthesis zzqx", "subject": "Science", "grade": "Class 7",
        "sourceHash": "hash-1", "files": [{"name": "photo.pdf", "contentType": "application/pdf", "dataBase64": base64.b64encode(make_pdf(["Photosynthesis happens in chloroplasts zzqx."])).decode()}],
    })
    assert test_material_reindex.status_code == 200


@needs_db
def test_without_a_model_the_assistant_returns_the_best_passages(material, no_model):
    r = client.post("/v1/assistant/answer", headers=headers(material["school"]), json={
        "question": "Where does photosynthesis zzqx happen?", "materials": [{"id": material["id"], "title": "Science · Photosynthesis"}]})
    body = r.json()
    assert r.status_code == 200 and body["mode"] == "EXTRACTIVE"
    assert body["sources"][0]["materialId"] == material["id"] and "chloroplasts" in body["sources"][0]["excerpt"]
    assert "chloroplasts" in body["answer"] and body["usage"] is None


@needs_db
def test_search_is_limited_to_the_materials_given_and_to_the_school(material, no_model):
    q = {"question": "Where does photosynthesis zzqx happen?"}
    assert client.post("/v1/assistant/answer", headers=headers(material["school"]), json={**q, "materials": []}).json()["mode"] == "NO_MATCH"
    other_material = str(uuid.uuid4())
    assert client.post("/v1/assistant/answer", headers=headers(material["school"]), json={**q, "materials": [{"id": other_material, "title": "x"}]}).json()["mode"] == "NO_MATCH"
    # Another school asking for this material id finds nothing: RLS hides the chunks.
    other, _ = owner_query("STMARYS", "SELECT 1")
    assert client.post("/v1/assistant/answer", headers=headers(other), json={**q, "materials": [{"id": material["id"], "title": "x"}]}).json()["mode"] == "NO_MATCH"


@needs_db
def test_with_a_model_the_answer_cites_the_passages_it_was_given(material, model):
    model.text = "Photosynthesis happens in the chloroplasts [1]. Plants also need water [7]."
    r = client.post("/v1/assistant/answer", headers=headers(material["school"]), json={
        "question": "Where does photosynthesis zzqx happen?", "schoolName": "Greenwood High", "audience": "a student in Class 7",
        "history": [{"role": "user", "content": "hi"}, {"role": "assistant", "content": "Hello! Ask me about your subjects."}],
        "materials": [{"id": material["id"], "title": "Science · Photosynthesis"}]})
    body = r.json()
    assert body["mode"] == "ANSWERED" and body["answer"].startswith("Photosynthesis happens")
    assert [s["n"] for s in body["sources"]] == [1], "only passages that exist and were cited"
    assert body["usage"] == {"inputTokens": 321, "outputTokens": 45, "model": "claude-opus-5-5"}

    req = model.requests[-1]
    sent = model.body()
    assert req.url.path == "/v1/messages" and "sk-test" in (req.headers.get("x-api-key", "") + req.headers.get("authorization", ""))
    assert "server-side-fallback-2026-07-01" in req.headers["anthropic-beta"]
    assert sent["model"] == "claude-opus-5-5" and sent["fallbacks"] == "default" and sent["output_config"] == {"effort": "low"}
    assert "Greenwood High" in sent["system"] and "a student in Class 7" in sent["system"]
    assert [m["role"] for m in sent["messages"]] == ["user", "assistant", "user"]
    last = sent["messages"][-1]["content"]
    assert '<passage n="1" title="Science · Photosynthesis"' in last and "chloroplasts zzqx" in last and last.endswith("Question: Where does photosynthesis zzqx happen?")


@needs_db
def test_refusals_and_model_errors_degrade_gracefully(material, model):
    payload = {"question": "Where does photosynthesis zzqx happen?", "materials": [{"id": material["id"], "title": "Science"}]}
    model.stop_reason, model.text = "refusal", ""
    assert client.post("/v1/assistant/answer", headers=headers(material["school"]), json=payload).json()["mode"] == "REFUSED"
    model.status = 500
    body = client.post("/v1/assistant/answer", headers=headers(material["school"]), json=payload).json()
    assert body["mode"] == "EXTRACTIVE" and "not available right now" in body["answer"]


def test_assistant_endpoints_need_the_service_token_and_validate_input(no_model):
    sid = str(uuid.uuid4())
    assert client.post("/v1/assistant/answer", json={"question": "hi"}).status_code == 401
    assert client.post("/v1/documents/index", json={}).status_code == 401
    assert client.post("/v1/assistant/answer", headers=headers(sid), json={"question": ""}).status_code == 422
    assert client.post("/v1/assistant/answer", headers=headers(sid), json={"question": "x" * 2001}).status_code == 422
    bad = client.post("/v1/documents/index", headers=headers(sid), json={
        "materialId": str(uuid.uuid4()), "title": "t", "chapter": "c", "subject": "s", "grade": "g", "sourceHash": "h",
        "files": [{"name": "a.txt", "contentType": "text/plain", "dataBase64": "***not base64***"}]})
    assert bad.status_code == 400


def test_summaries_need_a_model_and_send_only_the_facts(model, monkeypatch):
    sid = str(uuid.uuid4())
    model.text = "- S1 needs a conversation about attendance."
    r = client.post("/v1/summaries", headers=headers(sid), json={"kind": "class", "facts": {"class": "Class 7 A", "flaggedStudents": [{"label": "S1"}]}})
    assert r.json()["available"] is True and r.json()["summary"].startswith("- S1")
    sent = model.body()
    assert "never see names" in sent["system"] and '"label": "S1"' in sent["messages"][0]["content"]
    monkeypatch.setattr(main, "llm", lambda: Llm(Settings(llm_api_key="")))
    off = client.post("/v1/summaries", headers=headers(sid), json={"kind": "school", "facts": {}}).json()
    assert off["available"] is False and off["summary"] is None
    assert client.post("/v1/summaries", headers=headers(sid), json={"kind": "other", "facts": {}}).status_code == 422


def test_conversation_history_is_turned_into_alternating_turns():
    msgs = assistant_messages("Q?", [{"role": "assistant", "content": "orphan"}, {"role": "user", "content": "a"}, {"role": "user", "content": "b"}], [])
    assert [m["role"] for m in msgs] == ["user"]
    assert msgs[0]["content"].startswith("a\n\nb\n\n<passages>") and "no matching passages" in msgs[0]["content"]
