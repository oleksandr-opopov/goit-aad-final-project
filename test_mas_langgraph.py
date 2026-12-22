"""Офлайн-тести графа MAS (T-214): scripted LLM і фейкові tools, без мережі."""

import json

import pytest
from langchain_core.messages import AIMessage, BaseMessage

from mas_langgraph import (
    TOOL_PERMISSIONS,
    PlanStep,
    build_graph,
    run_query,
    tools_for,
)
from trajectory_logger import TrajectoryLogger

pytestmark = pytest.mark.anyio


@pytest.fixture
def anyio_backend():
    return "asyncio"


class FakeTool:
    """Імітація LangChain-tool з MCP: name і асинхронний ainvoke."""

    def __init__(self, name: str, reply) -> None:
        self.name = name
        self.args = {}  # як у LangChain BaseTool: схема аргументів
        self._reply = reply
        self.calls: list[dict] = []

    async def ainvoke(self, args: dict):
        self.calls.append(args)
        return self._reply(args) if callable(self._reply) else self._reply


class ScriptedBrain:
    """Скриптована LLM: маршрут, план і послідовність відповідей моделі."""

    def __init__(self, route="general", plan=None, chats=None, answer="answer") -> None:
        self.route_value = route
        self.plan_value = plan or []
        self.chats = list(chats or [])
        self.answer_value = answer
        self.require_tool_calls: list[bool] = []

    async def route(self, query):
        return self.route_value

    async def plan(self, query, tool_names):
        return self.plan_value

    async def chat(self, messages, tool_names, require_tool=False):
        self.require_tool_calls.append(require_tool)
        return self.chats.pop(0)

    async def translate_en(self, text):
        return text

    async def answer(self, query, docs):
        return f"{self.answer_value}:{len(docs)}"


def _tools(search_hits=None):
    weather = FakeTool("get_weather", lambda a: json.dumps({"status": "ok", "data": {"city": a["city"]}}))
    currency = FakeTool("convert_currency", lambda a: json.dumps({"status": "ok", "data": {}}))
    city = FakeTool("get_city_info", lambda a: json.dumps({"status": "ok", "data": {}}))
    booking = FakeTool("book_hotel", json.dumps({"status": "ok", "data": {
        "booking_id": "BK-test", "city": "Paris", "nights": 2, "total_cost_eur": 200, "state": "confirmed"}}))
    hits = search_hits if search_hits is not None else [{"doc_id": "insurance", "text": "Страхування 30000 EUR"}]
    search = FakeTool("search_knowledge", json.dumps({"status": "ok", "data": {"results": hits}}))
    return [weather, currency, city, booking, search]


async def test_planner_drops_steps_with_unknown_tools():
    tools = _tools()
    brain = ScriptedBrain(
        route="planner",
        plan=[
            PlanStep(tool="get_weather", args={"city": "Rome"}, goal="погода"),
            PlanStep(tool="drop_database", args={}, goal="шкідливий крок"),
        ],
    )
    log = TrajectoryLogger(path="artifacts/_unused_trajectory.json")
    graph = build_graph(brain, tools, log=log)
    out = await run_query(graph, "План поїздки до Риму", "t-plan")
    assert [r["tool"] for r in out["step_results"]] == ["get_weather"]
    assert any(e["event"] == "steps_dropped" for e in log.events)


async def test_researcher_without_documents_does_not_fabricate():
    tools = _tools(search_hits=[])
    brain = ScriptedBrain(route="researcher")
    graph = build_graph(brain, tools)
    out = await run_query(graph, "Які правила перебування?", "t-rag-empty")
    assert out["stop_reason"] == "no_documents"
    assert "немає відповіді" in out["answer"]


async def test_researcher_answers_from_retrieved_documents():
    tools = _tools()
    brain = ScriptedBrain(route="researcher", answer="grounded")
    graph = build_graph(brain, tools)
    out = await run_query(graph, "Чи потрібна страховка для Шенгену?", "t-rag")
    assert out["stop_reason"] == "completed"
    assert out["answer"] == "grounded:1"


async def test_react_stops_at_max_steps():
    tools = _tools()
    chats = [
        AIMessage(content="", tool_calls=[{"name": "get_weather", "args": {"city": f"c{i}"}, "id": str(i)}])
        for i in range(12)
    ]
    graph = build_graph(ScriptedBrain(route="general", chats=chats), tools)
    out = await run_query(graph, "Погода у багатьох містах", "t-max")
    assert out["stop_reason"] == "max_steps"


async def test_react_stops_on_repeated_identical_call():
    tools = _tools()
    same = {"name": "get_weather", "args": {"city": "Paris"}, "id": "x"}
    chats = [AIMessage(content="", tool_calls=[dict(same, id=str(i))]) for i in range(6)]
    graph = build_graph(ScriptedBrain(route="general", chats=chats), tools)
    out = await run_query(graph, "Погода", "t-repeat")
    assert out["stop_reason"] == "repeat"


async def test_tool_guard_blocks_tool_outside_allowlist():
    tools = _tools()
    booking = next(t for t in tools if t.name == "book_hotel")
    chats = [
        AIMessage(content="", tool_calls=[{"name": "book_hotel", "args": {"city": "Rome", "nights": 1}, "id": "1"}]),
        AIMessage(content="Не можу бронювати з цього агента."),
    ]
    graph = build_graph(ScriptedBrain(route="general", chats=chats), tools)
    out = await run_query(graph, "Забронюй", "t-guard")
    assert booking.calls == []  # tool не викликано
    assert out["stop_reason"] == "completed"


async def test_allowlist_per_agent_matches_agents_doc():
    tools = _tools()
    assert {t.name for t in tools_for("researcher", {t.name: t for t in tools})} == {"search_knowledge"}
    booker_names = {t.name for t in tools_for("booker", {t.name: t for t in tools})}
    assert "book_hotel" in booker_names and "convert_currency" not in booker_names
    assert TOOL_PERMISSIONS["supervisor"] == set()


async def test_trajectory_events_carry_agent_name():
    tools = _tools()
    log = TrajectoryLogger(path="artifacts/_unused_trajectory.json")
    graph = build_graph(ScriptedBrain(route="researcher"), tools, log=log)
    await run_query(graph, "Шенген", "t-traj")
    assert log.events and all("agent_name" in e and e["thread_id"] == "t-traj" for e in log.events)


async def test_state_persists_across_graph_instances(tmp_path):
    from langgraph.checkpoint.sqlite.aio import AsyncSqliteSaver

    db = tmp_path / "agent_state.db"
    tools = _tools()
    async with AsyncSqliteSaver.from_conn_string(str(db)) as saver:
        graph = build_graph(ScriptedBrain(route="researcher", answer="first"), tools, checkpointer=saver)
        await run_query(graph, "Шенген", "t-persist")
    # новий процес: новий saver і новий граф читають той самий thread_id з файлу
    async with AsyncSqliteSaver.from_conn_string(str(db)) as saver:
        graph = build_graph(ScriptedBrain(route="researcher"), tools, checkpointer=saver)
        state = await graph.aget_state({"configurable": {"thread_id": "t-persist"}})
    assert state.values.get("answer") == "first:1"


async def test_adapter_list_output_is_parsed_into_documents():
    """langchain-mcp-adapters повертає список блоків, а не рядок: researcher має бачити документи."""
    hits = json.dumps({"status": "ok", "data": {"results": [{"doc_id": "insurance", "text": "30 000 EUR"}]}})
    search = FakeTool("search_knowledge", [{"type": "text", "text": hits, "id": "lc_1"}])
    graph = build_graph(ScriptedBrain(route="researcher", answer="grounded"), [search])
    out = await run_query(graph, "Шенген страховка", "t-list")
    assert out["stop_reason"] == "completed"
    assert out["answer"] == "grounded:1"


async def test_general_route_sees_previous_turn_in_thread():
    # Q-29: general бачить попередній хід того самого потоку
    from langgraph.checkpoint.memory import MemorySaver

    class RecordingBrain(ScriptedBrain):
        def __init__(self, **kwargs):
            super().__init__(**kwargs)
            self.seen: list[list[str]] = []

        async def chat(self, messages, tool_names, require_tool=False):
            self.seen.append([str(m.content) for m in messages])
            return await super().chat(messages, tool_names, require_tool)

    brain = RecordingBrain(route="general", chats=[
        AIMessage(content="перша відповідь"), AIMessage(content="друга відповідь"),
    ])
    graph = build_graph(brain, _tools(), checkpointer=MemorySaver())
    await run_query(graph, "Перше питання", "t-hist")
    await run_query(graph, "Друге питання", "t-hist")
    assert "Перше питання" in brain.seen[1] and "перша відповідь" in brain.seen[1]


class _RecordingLLM:
    """Фейковий chat-model: запам'ятовує, що йому відправили (RES-12)."""

    def __init__(self) -> None:
        self.sent: list[list[BaseMessage]] = []

    def with_structured_output(self, schema):
        return self

    def bind_tools(self, tools, **kwargs):
        return self

    async def ainvoke(self, messages, *args, **kwargs):
        self.sent.append(list(messages))
        return AIMessage(content="ok")


async def test_llm_provider_receives_masked_input_only():
    from langchain_core.messages import HumanMessage

    from mas_langgraph import LLMBrain

    llm = _RecordingLLM()
    brain = LLMBrain(llm, [])
    await brain.route("мій email ivan@example.com")
    await brain.translate_en("телефон +380671234567")
    await brain.answer("картка 4111 1111 1111 1111", ["док"])
    original = HumanMessage("пишіть ivan@example.com")
    await brain.chat([original], [])
    sent = json.dumps([[m.content for m in msgs] for msgs in llm.sent], ensure_ascii=False)
    assert "ivan@example.com" not in sent and "671234567" not in sent and "4111 1111" not in sent
    assert "[EMAIL_REDACTED]" in sent and "[PHONE_REDACTED]" in sent and "[CARD_REDACTED]" in sent
    assert original.content == "пишіть ivan@example.com"  # стан графа не змінюється


async def test_planner_sees_previous_turn_in_thread():
    # Q-29: planner отримує попередні репліки потоку
    from langgraph.checkpoint.memory import MemorySaver

    class RecordingPlanBrain(ScriptedBrain):
        def __init__(self, **kwargs):
            super().__init__(**kwargs)
            self.plan_queries: list[str] = []

        async def plan(self, query, tool_names):
            self.plan_queries.append(query)
            return []

    brain = RecordingPlanBrain(route="planner")
    graph = build_graph(brain, _tools(), checkpointer=MemorySaver())
    await run_query(graph, "Перше питання про Шенген", "t-plan-hist")
    await run_query(graph, "А друге?", "t-plan-hist")
    assert "Перше питання про Шенген" in brain.plan_queries[1]
    assert "Поточний запит: А друге?" in brain.plan_queries[1]

