"""База знань RAG у ChromaDB (T-105, B3.1, ARCH-04): 10 англомовних документів, ідемпотентне індексування.

Сервер: CHROMA_URL (сервіс chroma-db у compose). Без CHROMA_URL — локальна колекція в CHROMA_PATH (розробка і тести).
Ембединги — ONNX MiniLM (модель запікається в образ mcp-travel, бо контейнер read-only).
"""

import os
from pathlib import Path
from typing import Any

import chromadb
from chromadb.utils.embedding_functions import ONNXMiniLM_L6_V2

COLLECTION = "travel_kb"
# Калібровано (ONNX MiniLM, косинус): релевантні запити — відстань до 0.71; нерелевантні — від 0.80.
# ponytail: одне значення для всіх запитів; коли з'являться інші моделі — калібрувати наново (test_knowledge_base.py)
MAX_DISTANCE = 0.72

DOCS: dict[str, str] = {
    "schengen-rules": "Short stays: up to 90 days within any 180-day period in the Schengen Area.",
    "visa-free": "Citizens of certain countries can enter the Schengen Area without a visa for up to 90 days.",
    "hotel-booking": "A hotel booking needs operator confirmation before it is final.",
    "currency": "Exchange rates are indicative and do not include bank commissions.",
    "tourist-tax": "Some cities charge a tourist tax separately from the hotel price.",
    "insurance": "Schengen entry requires medical insurance with coverage of at least 30,000 EUR.",
    "airport-transfer": "Airport transfers should be booked in advance.",
    "eu-entry": "Check that the passport is valid for at least 3 months after the planned departure.",
    "weather-guide": "Weather changes with the season; check the forecast 3 days before the trip.",
    "city-transit": "Public transport in most cities is paid with tickets or contactless cards.",
}

_collection: Any = None


def _client() -> chromadb.ClientAPI:
    url = os.getenv("CHROMA_URL", "").strip()
    if url:
        host, _, port = url.removeprefix("http://").removeprefix("https://").rstrip("/").partition(":")
        return chromadb.HttpClient(host=host, port=int(port or 8000))
    path = os.getenv("CHROMA_PATH") or str(Path(__file__).resolve().parent / "runtime" / "chroma_db")
    return chromadb.PersistentClient(path=path)


def ingest(collection: Any) -> int:
    """Індексує DOCS лише в порожню колекцію. Повторний виклик — no-op (повертає 0)."""
    if collection.count() > 0:
        return 0
    collection.add(ids=list(DOCS), documents=list(DOCS.values()))
    return len(DOCS)


def get_collection() -> Any:
    """Колекція з ідемпотентним індексуванням; ініціалізується один раз на процес."""
    global _collection
    if _collection is None:
        col = _client().get_or_create_collection(
            COLLECTION, embedding_function=ONNXMiniLM_L6_V2(), metadata={"hnsw:space": "cosine"})
        ingest(col)
        _collection = col
    return _collection


def list_documents() -> list[dict[str, str]]:
    """Документи колекції (id і текст), відсортовані за id. Лише читання: показує, що реально лежить у ChromaDB."""
    got = get_collection().get(include=["documents"])
    return sorted(({"id": i, "text": t} for i, t in zip(got["ids"], got["documents"])), key=lambda d: d["id"])


def sync(upsert: list[dict[str, str]], delete: list[str], replace: bool) -> dict[str, int]:
    """Синхронізація з records: оновити або додати документи, видалити зазначені, а за replace — прибрати все зайве.

    Повна заміна вимагає непорожнього upsert: порожня колекція знову наповнилася б із DOCS у get_collection.
    """
    col = get_collection()
    removed = 0
    if replace:
        keep = {d["id"] for d in upsert}
        stale = [i for i in col.get(include=[])["ids"] if i not in keep]
        if stale:
            col.delete(ids=stale)
        removed += len(stale)
    if delete:
        col.delete(ids=delete)
        removed += len(delete)
    if upsert:
        col.upsert(ids=[d["id"] for d in upsert], documents=[d["text"] for d in upsert])
    return {"upserted": len(upsert), "removed": removed}


def search(query: str, top_k: int) -> list[dict[str, Any]]:
    """Повертає до top_k документів {doc_id, text, distance}, відсіяних за MAX_DISTANCE.

    Після рестарту ChromaDB закешована колекція процесу стає недійсною (SC-03, Q-28): запит падає.
    Тоді скидаємо кеш і повторюємо один раз з новою колекцією.
    """
    global _collection
    try:
        res = get_collection().query(query_texts=[query], n_results=top_k)
    except Exception:
        _collection = None
        res = get_collection().query(query_texts=[query], n_results=top_k)
    return [{"doc_id": i, "text": t, "distance": round(d, 4)}
            for i, t, d in zip(res["ids"][0], res["documents"][0], res["distances"][0]) if d <= MAX_DISTANCE]
