"""Офлайн-тести researcher-крю і внутрішнього REST (T-223): scripted LLM, без мережі."""

import sys
from pathlib import Path

import pytest
from crewai.llms.base_llm import BaseLLM
from fastapi.testclient import TestClient

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from app import RUNTIME, app  # noqa: E402
from crew_researcher import NO_DATA, researcher_crew, to_english_query  # noqa: E402

TOKEN = "test-token"
ACTION = 'Thought: need documents\nAction: search_knowledge\nAction Input: {"query": "insurance schengen"}'


class ScriptedLLM(BaseLLM):
    """Відповіді в заданому порядку; без нативних tool calls, щоб перевірити текстовий ReAct."""

    def __init__(self, responses: list[str]) -> None:
        super().__init__(model="scripted")
        self._responses = list(responses)
        self.seen: list = []  # усі повідомлення, які отримала модель (для перевірки промптів)

    def call(self, messages, tools=None, callbacks=None, available_functions=None,
             from_task=None, from_agent=None, response_model=None):
        self.seen.append(messages)
        return self._responses.pop(0)

    def supports_function_calling(self) -> bool:
        return False


def _search_ok(query, top_k):
    return [{"doc_id": "insurance", "text": "Для Шенгену потрібна страховка 30 000 EUR."}]


def _search_empty(query, top_k):
    return []


def test_retriever_calls_tool_and_verifier_answers_with_sources():
    llm = ScriptedLLM([
        "Insurance for Schengen",  # переклад запиту (SC-03, Q-28)
        ACTION,
        "Thought: enough\nFinal Answer: знайдено страховку",
        "Final Answer: Так, для Шенгену потрібна страховка на 30 000 EUR (insurance).",
    ])
    result = researcher_crew("Чи потрібна страховка для Шенгену?", llm, _search_ok)
    assert "insurance" in result["answer"]
    assert result["sources"] == [{"doc_id": "insurance"}]
    assert result["tools_called"] == ["search_knowledge"]


def test_cyrillic_question_is_translated_before_retrieval():
    """SC-03 (Q-28): Retriever отримує англійський запит у промпті, а не український текст."""
    llm = ScriptedLLM([
        "Visa-free rules for Ukrainian citizens",
        ACTION,
        "Thought: enough\nFinal Answer: ок",
        "Final Answer: Так (insurance).",
    ])
    researcher_crew("Які правила безвізу для громадян України до Шенгену?", llm, _search_ok)
    assert "Visa-free rules for Ukrainian citizens" in str(llm.seen[1])  # промпт задачі пошуку
    assert "Які правила безвізу" not in str(llm.seen[1])


def test_english_question_is_not_sent_to_translation():
    llm = ScriptedLLM([])  # жодної відповіді: виклик LLM для перекладу зірвав би тест
    assert to_english_query("Visa rules for Schengen?", llm) == "Visa rules for Schengen?"
    assert llm.seen == []


def test_no_documents_yields_no_data_marker():
    llm = ScriptedLLM([
        "Weather on Mars",  # переклад запиту
        ACTION,
        "Thought: nothing\nFinal Answer: документів немає",
        f"Final Answer: {NO_DATA}",
    ])
    result = researcher_crew("Погода на Марсі?", llm, _search_empty)
    assert result["answer"] == NO_DATA
    assert result["sources"] == []


@pytest.fixture
def client(monkeypatch):
    monkeypatch.setenv("SERVICE_TOKEN", TOKEN)
    RUNTIME["search_fn"] = _search_ok
    RUNTIME["llm_factory"] = lambda: ScriptedLLM([
        "Schengen insurance",  # переклад запиту «Шенген страховка»
        ACTION,
        "Thought: enough\nFinal Answer: ок",
        "Final Answer: Так, страховка потрібна (insurance).",
    ])
    yield TestClient(app)
    RUNTIME["search_fn"] = None
    RUNTIME["llm_factory"] = None


def test_endpoint_requires_bearer_token(client):
    resp = client.post("/internal/v1/crew/research", json={"query": "x", "thread_id": "t1"})
    assert resp.status_code == 401
    resp = client.post("/internal/v1/crew/research", json={"query": "x", "thread_id": "t1"},
                       headers={"Authorization": "Bearer wrong"})
    assert resp.status_code == 401


def test_endpoint_returns_crew_result(client):
    resp = client.post("/internal/v1/crew/research", json={"query": "Шенген страховка", "thread_id": "t1"},
                       headers={"Authorization": f"Bearer {TOKEN}"})
    assert resp.status_code == 200
    body = resp.json()
    assert body["thread_id"] == "t1"
    assert set(body) >= {"answer", "sources", "tools_called", "thread_id"}


def test_endpoint_503_when_crew_fails(client, monkeypatch):
    def broken():
        raise RuntimeError("LLM down")

    RUNTIME["llm_factory"] = broken
    resp = client.post("/internal/v1/crew/research", json={"query": "x", "thread_id": "t2"},
                       headers={"Authorization": f"Bearer {TOKEN}"})
    assert resp.status_code == 503 and resp.json()["error"] == "crew_unavailable"


def test_mcp_search_works_inside_running_event_loop(monkeypatch):
    """CrewAI викликає tool у запущеному loop; раніше asyncio.run падав. Тепер виклик іде в окремому потоці."""
    import asyncio

    import app as app_module

    async def fake_mcp(query, top_k):
        return [{"doc_id": "insurance", "text": query}]

    monkeypatch.setattr(app_module, "_mcp_search", fake_mcp)

    async def inside_loop():
        return app_module.mcp_search("страховка", 1)

    assert asyncio.run(inside_loop()) == [{"doc_id": "insurance", "text": "страховка"}]


def test_opencode_adapter_returns_tool_calls_and_strips_tool_name():
    """Адаптер: tool calls повертаються списком для CrewAI; name у tool-повідомленнях не відправляється."""
    from types import SimpleNamespace as NS

    from opencode_llm import OpenCodeLLM

    sent: list[dict] = []

    class FakeCompletions:
        def __init__(self):
            self.replies = [
                NS(choices=[NS(message=NS(content=None, tool_calls=[
                    NS(id="call_1", function=NS(name="search_knowledge", arguments='{"query": "x"}'))]))]),
                NS(choices=[NS(message=NS(content="Фінальна відповідь", tool_calls=None))]),
            ]

        def create(self, **kwargs):
            sent.append(kwargs)
            return self.replies.pop(0)

    client = NS(chat=NS(completions=FakeCompletions()))
    llm = OpenCodeLLM(model="claude-haiku-5-5", api_key="k", client=client)
    tools = [{"type": "function", "function": {"name": "search_knowledge", "parameters": {}}}]
    first = llm.call([{"role": "user", "content": "q"}], tools=tools)
    assert first == [{"id": "call_1", "type": "function",
                      "function": {"name": "search_knowledge", "arguments": '{"query": "x"}'}}]
    second = llm.call([{"role": "user", "content": "q"}, {"role": "tool", "name": "search_knowledge",
                                                           "tool_call_id": "call_1", "content": "[...]"}])
    assert second == "Фінальна відповідь"
    assert "name" not in sent[1]["messages"][1]
    assert sent[0]["tools"] == tools
