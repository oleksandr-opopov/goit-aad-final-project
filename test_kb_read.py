"""Читання бази знань для консолі: внутрішні HTTP-маршрути mcp-travel і проксі оркестратора. Без мережі і LLM."""

import importlib.util
import sys
from pathlib import Path

import pytest
from starlette.testclient import TestClient

import knowledge_base as kb

ROOT = Path(__file__).resolve().parent
TOKEN = "test-service-token"


@pytest.fixture
def mcp_client(tmp_path, monkeypatch):
    monkeypatch.delenv("CHROMA_URL", raising=False)
    monkeypatch.setenv("CHROMA_PATH", str(tmp_path / "chroma"))
    monkeypatch.setattr(kb, "_collection", None)
    import mcp_server

    yield TestClient(mcp_server.build_http_app(TOKEN))
    monkeypatch.setattr(kb, "_collection", None)


def _auth():
    return {"Authorization": f"Bearer {TOKEN}"}


def test_mcp_kb_routes_require_the_service_token(mcp_client):
    assert mcp_client.get("/internal/kb/documents").status_code == 401
    assert mcp_client.get("/internal/kb/search", params={"q": "insurance"}).status_code == 401
    assert mcp_client.get("/healthz").status_code == 200


def test_mcp_kb_documents_lists_the_collection(mcp_client):
    res = mcp_client.get("/internal/kb/documents", headers=_auth())
    assert res.status_code == 200
    body = res.json()
    assert body["collection"] == "travel_kb" and body["max_distance"] == kb.MAX_DISTANCE
    assert len(body["documents"]) == len(kb.DOCS) == 10


def test_mcp_kb_search_finds_and_validates(mcp_client):
    ok = mcp_client.get("/internal/kb/search", params={"q": "insurance for schengen", "top_k": 1}, headers=_auth())
    assert ok.status_code == 200 and ok.json()["results"][0]["doc_id"] == "insurance"
    assert mcp_client.get("/internal/kb/search", params={"q": "insurance", "top_k": 0}, headers=_auth()).status_code == 400
    assert mcp_client.get("/internal/kb/search", params={"q": "a", "top_k": 3}, headers=_auth()).status_code == 400
    assert mcp_client.get("/internal/kb/search", params={"q": "insurance", "top_k": "x"}, headers=_auth()).status_code == 400


def _orch():
    spec = importlib.util.spec_from_file_location("orchestrator_app", ROOT / "orchestrator" / "app.py")
    mod = importlib.util.module_from_spec(spec)
    sys.modules.setdefault("orchestrator_app", mod)
    spec.loader.exec_module(mod)
    return mod


def test_orchestrator_proxies_kb_reads_with_auth_and_maps_upstream_failure(tmp_path, monkeypatch):
    from fastapi.testclient import TestClient as FastAPIClient
    import test_orchestrator_api as api

    orch = api.orch
    calls = []

    async def fake_get(path, params):
        calls.append((path, params))
        if path.endswith("/documents"):
            return {"collection": "travel_kb", "max_distance": 0.72, "documents": [{"id": "visa-free", "text": "x"}]}
        return None if params["q"] == "down" else {"results": []}

    monkeypatch.setattr(orch, "kb_get", fake_get)
    book = api.FakeTool("book_hotel", "{}")
    with FastAPIClient(api._app(tmp_path, book)) as c:
        assert c.get("/internal/v1/kb/documents").status_code == 401
        res = c.get("/internal/v1/kb/documents", headers=api._auth())
        assert res.status_code == 200 and res.json()["documents"][0]["id"] == "visa-free"
        assert c.get("/internal/v1/kb/search", params={"q": "down", "top_k": 99}, headers=api._auth()).status_code == 503
    assert calls[-1] == ("/internal/kb/search", {"q": "down", "top_k": 10})


def test_mcp_kb_sync_requires_token_and_valid_body(mcp_client):
    body = {"upsert": [{"id": "visa-free", "text": "Visa-free entry for up to 90 days in any 180-day period."}], "delete": [], "replace": False}
    assert mcp_client.post("/internal/kb/sync", json=body).status_code == 401
    ok = mcp_client.post("/internal/kb/sync", json=body, headers=_auth())
    assert ok.status_code == 200 and ok.json()["upserted"] == 1
    assert mcp_client.post("/internal/kb/sync", json={"upsert": [], "delete": [], "replace": True}, headers=_auth()).status_code == 400
    assert mcp_client.post("/internal/kb/sync", json={"upsert": [{"id": "x/y", "text": "long enough text here"}]}, headers=_auth()).status_code == 400
    assert mcp_client.post("/internal/kb/sync", content=b"not json", headers=_auth()).status_code == 400
