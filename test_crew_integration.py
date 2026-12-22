"""Інтеграція researcher ↔ crew-agents (T-222, T-223): клієнт і вузол графа, офлайн через MockTransport."""

import httpx
import pytest

from crew_client import ResearchUnavailable, make_research_fn
from mas_langgraph import NO_DATA, build_graph, run_query
from test_mas_langgraph import ScriptedBrain, _tools

pytestmark = pytest.mark.anyio


@pytest.fixture
def anyio_backend():
    return "asyncio"


def _mock(status: int, body: dict | None = None, seen: list | None = None):
    def handler(request: httpx.Request) -> httpx.Response:
        if seen is not None:
            seen.append(request)
        return httpx.Response(status, json=body or {})
    return httpx.MockTransport(handler)


async def test_client_sends_bearer_and_returns_json():
    seen: list = []
    body = {"thread_id": "t1", "answer": "ok", "sources": [{"doc_id": "insurance"}], "tools_called": ["search_knowledge"]}
    fn = make_research_fn("http://crew", "secret", transport=_mock(200, body, seen))
    out = await fn("q", "t1")
    assert out["answer"] == "ok"
    assert seen[0].headers["authorization"] == "Bearer secret"
    assert seen[0].url.path == "/internal/v1/crew/research"


async def test_client_raises_on_503():
    fn = make_research_fn("http://crew", "secret", transport=_mock(503, {"error": "crew_timeout"}))
    with pytest.raises(ResearchUnavailable):
        await fn("q", "t1")


async def test_client_raises_on_network_error():
    def boom(request):
        raise httpx.ConnectError("refused", request=request)
    fn = make_research_fn("http://crew", "secret", transport=httpx.MockTransport(boom))
    with pytest.raises(ResearchUnavailable):
        await fn("q", "t1")


async def test_researcher_node_uses_crew_answer():
    async def crew(query, thread_id):
        return {"answer": "Так, страховка 30 000 EUR (insurance).", "sources": [{"doc_id": "insurance"}],
                "tools_called": ["search_knowledge"]}
    graph = build_graph(ScriptedBrain(route="researcher", answer="unused"), _tools(), research_fn=crew)
    out = await run_query(graph, "Шенген страховка", "int-ok")
    assert out["stop_reason"] == "completed" and "30 000" in out["answer"]


async def test_researcher_node_no_data_marker_maps_to_no_documents():
    async def crew(query, thread_id):
        return {"answer": NO_DATA, "sources": [], "tools_called": []}
    graph = build_graph(ScriptedBrain(route="researcher"), _tools(), research_fn=crew)
    out = await run_query(graph, "Марс", "int-nodata")
    assert out["stop_reason"] == "no_documents"


async def test_researcher_node_crew_down_does_not_fabricate():
    async def crew(query, thread_id):
        raise ResearchUnavailable("503")
    graph = build_graph(ScriptedBrain(route="researcher", answer="FABRICATED"), _tools(), research_fn=crew)
    out = await run_query(graph, "Шенген", "int-down")
    assert out["stop_reason"] == "error"
    assert "FABRICATED" not in out["answer"]
