"""Text extraction, chunking and embeddings: no database needed."""
import io
import zipfile

import pytest

from app.chunking import chunk, normalise
from app.embeddings import DIMENSIONS, LocalHashEmbedder, VoyageEmbedder, terms
from app.config import Settings
from app.extract import ExtractionError, extract, kind_of
from app.store import IndexFile, IndexRequest, Passage, build_chunks, keyword_query, select_passages


def make_pdf(lines: list[str]) -> bytes:
    """The same minimal one-page PDF the API's demo seed writes."""
    text = "\n".join(f"BT /F1 11 Tf 56 {740 - i * 18} Td ({line}) Tj ET" for i, line in enumerate(lines))
    objs = [
        "<< /Type /Catalog /Pages 2 0 R >>",
        "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
        f"<< /Length {len(text)} >>\nstream\n{text}\nendstream",
        "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    ]
    out = "%PDF-1.4\n"
    offsets = []
    for i, o in enumerate(objs):
        offsets.append(len(out))
        out += f"{i + 1} 0 obj\n{o}\nendobj\n"
    xref = len(out)
    out += f"xref\n0 {len(objs) + 1}\n0000000000 65535 f \n" + "".join(f"{o:010d} 00000 n \n" for o in offsets)
    out += f"trailer\n<< /Size {len(objs) + 1} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n"
    return out.encode("latin-1")


def make_office(parts: dict[str, str]) -> bytes:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        for name, xml in parts.items():
            z.writestr(name, xml)
    return buf.getvalue()


W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"'
A = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"'


def test_reads_text_from_pdf_word_powerpoint_and_plain_text():
    pdf = extract("notes.pdf", "application/pdf", make_pdf(["Speed = distance / time", "Velocity has a direction"]))
    assert pdf[0].location == "page 1" and "Velocity has a direction" in pdf[0].text

    docx = make_office({"word/document.xml": f'<w:document {W}><w:body><w:p><w:r><w:t>Cells are the unit</w:t></w:r><w:r><w:t> of life.</w:t></w:r></w:p><w:p><w:r><w:t>Nucleus controls the cell.</w:t></w:r></w:p></w:body></w:document>'})
    assert extract("cells.docx", "", docx)[0].text == "Cells are the unit of life.\nNucleus controls the cell."

    pptx = make_office({
        "ppt/slides/slide10.xml": f"<p:sld {A} xmlns:p='p'><a:p><a:r><a:t>Tenth</a:t></a:r></a:p></p:sld>",
        "ppt/slides/slide2.xml": f"<p:sld {A} xmlns:p='p'><a:p><a:r><a:t>Second</a:t></a:r></a:p></p:sld>",
    })
    assert [(s.location, s.text) for s in extract("deck.pptx", "", pptx)] == [("slide 2", "Second"), ("slide 10", "Tenth")]

    assert extract("a.txt", "text/plain", "Fractions: ½".encode())[0].text == "Fractions: ½"


def test_skips_images_and_rejects_broken_files():
    assert kind_of("photo.png", "image/png") is None
    assert extract("photo.png", "image/png", b"\x89PNG") is None
    with pytest.raises(ExtractionError):
        extract("broken.docx", "", b"PK\x03\x04 not really a zip")
    with pytest.raises(ExtractionError):
        extract("broken.pdf", "application/pdf", b"%PDF-1.4 garbage")


def test_chunks_are_bounded_overlap_and_keep_every_paragraph():
    paras = [f"Paragraph {i}. " + "Plants make food in their leaves. " * 8 for i in range(12)]
    chunks = chunk("\n\n".join(paras), target=900, overlap=150)
    assert len(chunks) > 3
    assert all(len(c) <= 900 + 150 + 2 for c in chunks)
    joined = "\n".join(chunks)
    assert all(f"Paragraph {i}." in joined for i in range(12))
    # Consecutive chunks share text (the overlap).
    assert chunks[1][:40] in chunks[0]
    assert chunk("   \n\n  ") == []
    # A single giant sentence is still cut to size.
    assert all(len(c) <= 1100 for c in chunk("x" * 5000))
    assert normalise("a\t\tb  \r\n\n\n\nc") == "a b\n\nc"


def test_local_embeddings_are_deterministic_normalised_and_topical():
    e = LocalHashEmbedder()
    a, b, c = e.embed(["Speed is distance divided by time", "speed equals distance over the time taken", "The Constitution of India came into force in 1950"])
    assert len(a) == DIMENSIONS and abs(sum(x * x for x in a) - 1) < 1e-9
    assert e.embed(["Speed is distance divided by time"])[0] == a
    dot = lambda x, y: sum(p * q for p, q in zip(x, y))  # noqa: E731
    assert dot(a, b) > 0.3 > dot(a, c)
    assert terms("The reactions are moving at speed in classes") == ["reaction", "mov", "speed", "class"]
    # Only letters and digits reach the full-text query, so it is always valid syntax.
    assert keyword_query("What's the speed? (km/h) & ! | ;--") == "km | speed"


def test_voyage_embeddings_ask_for_512_dimensions():
    import httpx

    seen = {}

    def handler(request: httpx.Request) -> httpx.Response:
        import json
        seen.update(json.loads(request.content))
        seen["auth"] = request.headers["authorization"]
        n = len(seen["input"])
        return httpx.Response(200, json={"data": [{"index": i, "embedding": [float(i)] * DIMENSIONS} for i in reversed(range(n))]})

    e = VoyageEmbedder(Settings(voyage_api_key="vk-test", embedding_provider="voyage"), httpx.Client(transport=httpx.MockTransport(handler)))
    out = e.embed(["a", "b"], "query")
    assert [v[0] for v in out] == [0.0, 1.0]
    assert seen["output_dimension"] == DIMENSIONS and seen["input_type"] == "query" and seen["auth"] == "Bearer vk-test"
    assert e.name == "voyage:voyage-3.5-lite:512"
    with pytest.raises(ValueError):
        VoyageEmbedder(Settings(voyage_api_key=""))


def test_a_material_becomes_a_title_chunk_plus_file_chunks():
    req = IndexRequest(
        material_id="00000000-0000-0000-0000-000000000001", title="Motion: notes", chapter="Motion", subject="Science", grade="Class 9",
        description="Read before class", link_url=None, source_hash="h",
        files=[IndexFile("motion.pdf", "application/pdf", make_pdf(["Speed = distance / time"])), IndexFile("diagram.png", "image/png", b"\x89PNG"),
               IndexFile("bad.docx", "", b"PK\x03\x04 nope")],
    )
    chunks, skipped, errors = build_chunks(req, 300, 400)
    assert chunks[0] == ("Motion: notes", "Science · Class 9 · Motion: Motion: notes\nRead before class")
    assert chunks[1][0] == "motion.pdf, page 1" and "Speed = distance / time" in chunks[1][1]
    assert chunks[1][1].startswith("Science · Class 9 · Motion")
    assert skipped == ["diagram.png"] and len(errors) == 1


def test_passage_selection_drops_weak_duplicate_and_title_only_matches():
    def p(mid, sim, kw=False, ordinal=1, body="text"):
        return Passage("c", mid, "src", f"header\n{body}{mid}{ordinal}{sim}", sim, kw, 0.0, ordinal)

    out = select_passages([p("a", 0.6), p("a", 0.5, ordinal=0), p("b", 0.25), p("c", 0.2, kw=True), p("d", 0.1, kw=True)], 0.12, 6)
    assert [(x.material_id, x.ordinal) for x in out] == [("a", 1), ("c", 1)]
    # The title chunk stays when it is the only match for its material.
    assert [x.ordinal for x in select_passages([p("e", 0.4, ordinal=0)], 0.12, 6)] == [0]
    assert select_passages([p("f", 0.05)], 0.12, 6) == []
