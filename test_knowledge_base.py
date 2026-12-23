"""База знань у ChromaDB (T-105): ідемпотентне індексування і пороговий пошук. Локальна колекція у tmp_path."""

import chromadb
import pytest
from chromadb.utils.embedding_functions import ONNXMiniLM_L6_V2

import knowledge_base as kb


@pytest.fixture
def collection(tmp_path, monkeypatch):
    monkeypatch.delenv("CHROMA_URL", raising=False)
    monkeypatch.setenv("CHROMA_PATH", str(tmp_path / "chroma"))
    monkeypatch.setattr(kb, "_collection", None)
    yield kb.get_collection()
    monkeypatch.setattr(kb, "_collection", None)


def test_ingest_indexes_ten_docs_once(collection):
    assert collection.count() == len(kb.DOCS) == 10
    assert kb.ingest(collection) == 0  # повторно — no-op
    assert collection.count() == 10


def test_search_ranks_relevant_doc_first_and_drops_off_topic(collection):
    hits = kb.search("insurance for schengen", top_k=3)
    assert hits and hits[0]["doc_id"] == "insurance"
    assert all(h["distance"] <= kb.MAX_DISTANCE for h in hits)
    assert kb.search("quantum physics lecture", top_k=3) == []


def test_docs_are_english_and_keep_schengen_facts():
    assert "90 days" in kb.DOCS["schengen-rules"] and "180-day" in kb.DOCS["schengen-rules"]
    assert all(text.isascii() or "EUR" in text for text in kb.DOCS.values())


def test_chroma_url_selects_http_client(monkeypatch):
    seen = {}
    monkeypatch.setenv("CHROMA_URL", "http://chroma-db:8000")
    monkeypatch.setattr(chromadb, "HttpClient", lambda host, port: seen.update(host=host, port=port) or "client")
    assert kb._client() == "client"
    assert seen == {"host": "chroma-db", "port": 8000}


def test_search_recovers_after_chroma_restart(monkeypatch):
    """Q-28: закешована колекція з попереднього процесу ChromaDB падає; search бере свіжу і повертає документ."""
    class Stale:
        def query(self, **kwargs):
            raise RuntimeError("collection is gone after chroma restart")

    class Fresh:
        def query(self, **kwargs):
            return {"ids": [["visa-free"]], "documents": [["Citizens ... 90 days"]], "distances": [[0.3]]}

    cols = iter([Fresh()])  # Stale уже в кеші; після скидання створюється Fresh

    class FakeClient:
        def get_or_create_collection(self, *args, **kwargs):
            return next(cols)

    monkeypatch.setattr(kb, "_client", lambda: FakeClient())
    monkeypatch.setattr(kb, "ingest", lambda collection: 0)
    monkeypatch.setattr(kb, "_collection", Stale())  # кеш від старого процесу
    hits = kb.search("visa-free rules", top_k=3)
    assert [h["doc_id"] for h in hits] == ["visa-free"]


def test_relevance_threshold_is_not_lowered_below_070():
    """Q-22: поріг дистанції не менший за 0.70 (вищий = поблажливіший). Знизити його — зламати цей тест."""
    assert kb.MAX_DISTANCE >= 0.70


def test_search_drops_hits_just_beyond_threshold(monkeypatch):
    """Q-22: негативний тест: документ трохи вище порогу відсіюється, трохи нижче — лишається."""
    class Fake:
        def query(self, **kwargs):
            return {"ids": [["near", "far"]], "documents": [["a", "b"]],
                    "distances": [[kb.MAX_DISTANCE - 0.01, kb.MAX_DISTANCE + 0.01]]}

    monkeypatch.setattr(kb, "get_collection", lambda: Fake())
    hits = kb.search("anything", top_k=2)
    assert [h["doc_id"] for h in hits] == ["near"]


def test_list_documents_returns_all_stored_docs_sorted(collection):
    docs = kb.list_documents()
    assert [d["id"] for d in docs] == sorted(kb.DOCS)
    assert {d["id"]: d["text"] for d in docs} == kb.DOCS


def test_sync_upserts_deletes_and_replaces(collection):
    kb.sync([{"id": "insurance", "text": "Schengen insurance must cover at least 30,000 EUR of medical costs."}], [], False)
    assert collection.count() == 10
    assert "30,000 EUR" in collection.get(ids=["insurance"], include=["documents"])["documents"][0]
    kb.sync([], ["city-transit"], False)
    assert collection.count() == 9
    kb.sync([{"id": "only-one", "text": "A single replaced article with enough text."}], [], True)
    assert [i for i in collection.get(include=[])["ids"]] == ["only-one"]
