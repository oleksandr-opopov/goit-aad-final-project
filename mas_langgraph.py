"""Багатоагентна система планування подорожей на LangGraph (W2: B1.1–B1.5, B3.5).

Супервізор маршрутизує запит до агентів: planner (Plan-and-Execute), researcher (Agentic RAG),
booker і general (ReAct). LLM доступна через інтерфейс Brain: LLMBrain для реального запуску
і ScriptedBrain у тестах (офлайн, T-214).
"""

from __future__ import annotations

import asyncio
import json
import os
from typing import Annotated, Any, Literal, Protocol, TypedDict

from langchain_core.messages import AIMessage, BaseMessage, HumanMessage, SystemMessage, ToolMessage
from langgraph.graph import END, START, StateGraph
from langgraph.graph.message import add_messages
from pydantic import BaseModel, Field

from trajectory_logger import TrajectoryLogger

# AGENTS §11. calculate — локальний tool (tools_legacy.py), не MCP: MCP має 5 tools (DOMAIN §63).
TOOL_PERMISSIONS: dict[str, set[str]] = {
    "supervisor": set(),
    "planner": {"get_weather", "convert_currency", "get_city_info", "calculate", "search_knowledge"},
    "booker": {"book_hotel", "get_city_info", "search_knowledge"},
    "researcher": {"search_knowledge"},
    "general": {"get_weather", "convert_currency", "get_city_info", "calculate"},
}
RISKY_TOOLS = {"book_hotel"}  # HITL у W3
LIMITS = {"max_steps": 10, "timeout_sec": 120.0, "max_repeats": 3, "max_plan_steps": 5}

Route = Literal["planner", "booker", "researcher", "general"]


class RouteDecision(BaseModel):
    """Рішення супервізора (AGENTS §3)."""

    action: Route = Field(description="Агент, якому передати запит")


class PlanStep(BaseModel):
    tool: str = Field(description="Назва tool з дозволеного списку")
    args: dict[str, Any] = Field(default_factory=dict)
    goal: str = Field(default="", description="Навіщо цей крок")


class Plan(BaseModel):
    steps: list[PlanStep] = Field(default_factory=list, max_length=LIMITS["max_plan_steps"])


class Brain(Protocol):
    """Інтерфейс до LLM. Реалізації: LLMBrain (реальна модель) і ScriptedBrain (тести)."""

    async def route(self, query: str) -> Route: ...
    async def plan(self, query: str, tool_names: list[str]) -> list[PlanStep]: ...
    async def chat(self, messages: list[BaseMessage], tool_names: list[str]) -> AIMessage: ...
    async def translate_en(self, text: str) -> str: ...
    async def answer(self, query: str, docs: list[str]) -> str: ...


SUPERVISOR_PROMPT = (
    "Ти супервізор агентів подорожей. Обери агента: planner — запит на складання плану або маршруту, "
    "або запит із кількома завданнями одночасно (наприклад, погода і курс валют разом), коли потрібен "
    "порядок кроків; booker — бронювання готелю; researcher — довідкові питання про правила, документи, "
    "Шенген; general — одне просте питання про погоду, валюту або довідку про місто."
)
AGENT_PROMPTS = {
    "booker": "Ти агент бронювання. Використовуй tools. Бронювання потребує підтвердження оператора.",
    "general": "Ти загальний помічник подорожей. Відповідай стисло, використовуй tools, не вигадуй даних.",
}
ANSWER_PROMPT = (
    "Відповідай лише на основі наданих документів і результатів tools. Не додавай рекомендацій, порад чи "
    "фактів, яких немає в даних. Якщо даних немає або вони не відповідають запиту, так і скажи."
)


class MASState(TypedDict, total=False):
    query: str
    thread_id: str
    route: str
    plan: list[dict[str, Any]]
    step_results: list[dict[str, Any]]
    messages: Annotated[list[BaseMessage], add_messages]
    answer: str
    stop_reason: str
    agent: str


class LLMBrain:
    """Реальна LLM (OpenAI-сумісний endpoint OpenCode Go або Gemini)."""

    def __init__(self, llm: Any, tools: list[Any]) -> None:
        self.llm = llm
        self._tools = tools  # інструменти прив'язуються до моделі; allowlist застосовує граф

    async def route(self, query: str) -> Route:
        try:
            decision = await self.llm.with_structured_output(RouteDecision).ainvoke(
                [SystemMessage(SUPERVISOR_PROMPT), HumanMessage(query)]
            )
            return decision.action
        except Exception:  # невалідний вихід → general (AGENTS §3)
            return "general"

    async def plan(self, query: str, tool_specs: list[str]) -> list[PlanStep]:
        prompt = (
            "Склади план з кроків. Дозволені tools із аргументами (використовуй саме ці імена аргументів): "
            + "; ".join(tool_specs)
            + ". Назви міст і валют передавай англійською, як у схемі tools."
        )
        result = await self.llm.with_structured_output(Plan).ainvoke(
            [SystemMessage(prompt), HumanMessage(query)]
        )
        return result.steps

    async def chat(self, messages: list[BaseMessage], tool_names: list[str]) -> AIMessage:
        allowed = [t for t in self._tools if t.name in tool_names]  # allowlist для кожного агента
        return await self.llm.bind_tools(allowed).ainvoke(messages)

    async def translate_en(self, text: str) -> str:
        out = await self.llm.ainvoke([SystemMessage("Translate to English. Output only the translation."), HumanMessage(text)])
        return str(out.content).strip()

    async def answer(self, query: str, docs: list[str]) -> str:
        context = "\n".join(f"- {d}" for d in docs)
        out = await self.llm.ainvoke(
            [SystemMessage(ANSWER_PROMPT), HumanMessage(f"Запит: {query}\nДокументи:\n{context}")]
        )
        return str(out.content)


def tools_for(agent: str, tools_by_name: dict[str, Any]) -> list[Any]:
    """Allowlist per agent (AGENTS §11, T-212). Невідомий агент — порожній список."""
    allowed = TOOL_PERMISSIONS.get(agent, set())
    return [t for name, t in tools_by_name.items() if name in allowed]


def _as_text(result: Any) -> str:
    """langchain-mcp-adapters повертає список блоків [{'type': 'text', 'text': ...}]; беремо текст."""
    if isinstance(result, str):
        return result
    if isinstance(result, list):
        parts = [b.get("text", "") for b in result if isinstance(b, dict) and b.get("type") == "text"]
        if parts:
            return "\n".join(parts)
    return json.dumps(result, ensure_ascii=False)


async def _call_tool(tool: Any, args: dict[str, Any]) -> str:
    return _as_text(await tool.ainvoke(args))


def build_graph(brain: Brain, tools: list[Any], checkpointer: Any = None, log: TrajectoryLogger | None = None):
    """Збирає граф MAS. tools — LangChain tools з MCP; brain — LLM-інтерфейс."""
    tools_by_name = {t.name: t for t in tools}
    log = log or TrajectoryLogger()

    def _record(state: MASState, agent: str, event: str, **data: Any) -> None:
        log.record(agent, state.get("thread_id", ""), event, **data)

    async def supervisor(state: MASState) -> dict:
        route = await brain.route(state["query"])
        _record(state, "supervisor", "route", route=route)
        return {"route": route, "agent": "supervisor"}

    async def planner(state: MASState) -> dict:
        allowed = tools_for("planner", tools_by_name)
        names = [t.name for t in allowed]
        specs = [f"{t.name}({', '.join(t.args)})" for t in allowed]  # сигнатури для планувальника
        steps = await brain.plan(state["query"], specs)
        valid = [s for s in steps if s.tool in names][: LIMITS["max_plan_steps"]]
        dropped = len(steps) - len(valid)
        if dropped:
            _record(state, "planner", "steps_dropped", count=dropped)  # кроки без дозволеного tool відкинуто
        results: list[dict[str, Any]] = []
        for step in valid:  # executor: лише дозволені читальні tools
            try:
                out = await _call_tool(tools_by_name[step.tool], step.args)
                results.append({"tool": step.tool, "output": out})
            except Exception as exc:  # помилка tool не валить граф
                results.append({"tool": step.tool, "error": str(exc)})
            _record(state, "planner", "tool_call", tool=step.tool)
        docs = [r["output"] for r in results if "output" in r]
        # ponytail: replanner не реалізовано, один прохід плану; додамо, якщо план не покриває запит
        answer = await brain.answer(state["query"], docs) if docs else "Не вдалося скласти план з даними."
        stop = "completed" if docs else "no_valid_steps"
        return {"plan": [s.model_dump() for s in valid], "step_results": results, "answer": answer,
                "stop_reason": stop, "agent": "planner"}

    async def researcher(state: MASState) -> dict:
        query_en = await brain.translate_en(state["query"])
        tool = tools_by_name.get("search_knowledge")
        docs: list[str] = []
        if tool is not None:
            raw = await _call_tool(tool, {"query": query_en, "top_k": 3})
            try:
                payload = json.loads(raw)
            except json.JSONDecodeError:
                payload = {}
            docs = [r["text"] for r in payload.get("data", {}).get("results", [])]
        _record(state, "researcher", "retrieve", docs=len(docs))
        if not docs:
            return {"answer": "У базі знань немає відповіді на це питання.", "stop_reason": "no_documents",
                    "agent": "researcher"}
        answer = await brain.answer(state["query"], docs)
        return {"answer": answer, "stop_reason": "completed", "agent": "researcher"}

    async def react(agent: str, state: MASState) -> dict:
        allowed = tools_for(agent, tools_by_name)
        names = [t.name for t in allowed]
        messages: list[BaseMessage] = [SystemMessage(AGENT_PROMPTS[agent]), HumanMessage(state["query"])]
        repeats: dict[str, int] = {}
        steps = 0
        stop = "completed"
        answer = ""

        async def loop() -> None:
            nonlocal steps, stop, answer
            while True:
                if steps >= LIMITS["max_steps"]:
                    stop, answer = "max_steps", "Досягнуто ліміт кроків; часткова відповідь."
                    return
                ai = await brain.chat(messages, names)
                steps += 1
                messages.append(ai)
                if not ai.tool_calls:
                    answer = str(ai.content)
                    return
                for call in ai.tool_calls:
                    key = f"{call['name']}:{json.dumps(call['args'], sort_keys=True)}"
                    repeats[key] = repeats.get(key, 0) + 1
                    if repeats[key] > LIMITS["max_repeats"]:
                        stop, answer = "repeat", "Виявлено повтор однакового виклику; зупинено."
                        return
                    if call["name"] not in names:  # tool guard (A4.3)
                        content = f"Заборонений tool: {call['name']}"
                    elif call["name"] in RISKY_TOOLS and agent != "booker":
                        content = "Ризикові дії лише для booker з підтвердженням."
                    else:
                        try:
                            content = await _call_tool(tools_by_name[call["name"]], call["args"])
                        except Exception as exc:
                            content = f"помилка: {exc}"
                    _record(state, agent, "tool_call", tool=call["name"])
                    messages.append(ToolMessage(content=content, tool_call_id=call["id"]))

        try:
            await asyncio.wait_for(loop(), timeout=LIMITS["timeout_sec"])
        except asyncio.TimeoutError:
            stop, answer = "timeout", "Час вичерпано; часткова відповідь."
        return {"answer": answer, "stop_reason": stop, "agent": agent}

    async def booker(state: MASState) -> dict:
        return await react("booker", state)

    async def general(state: MASState) -> dict:
        return await react("general", state)

    async def respond(state: MASState) -> dict:
        _record(state, state.get("agent", "respond"), "final", stop_reason=state.get("stop_reason"))
        return {}

    def pick(state: MASState) -> str:
        return state.get("route", "general")

    graph = StateGraph(MASState)
    for name, node in [("supervisor", supervisor), ("planner", planner), ("researcher", researcher),
                       ("booker", booker), ("general", general), ("respond", respond)]:
        graph.add_node(name, node)
    graph.add_edge(START, "supervisor")
    graph.add_conditional_edges("supervisor", pick,
                                {"planner": "planner", "booker": "booker", "researcher": "researcher",
                                 "general": "general"})
    for name in ("planner", "booker", "researcher", "general"):
        graph.add_edge(name, "respond")
    graph.add_edge("respond", END)
    return graph.compile(checkpointer=checkpointer)


async def run_query(graph: Any, query: str, thread_id: str) -> dict[str, Any]:
    """Один хід у потоці thread_id (SC-04: handoff між ходами)."""
    config = {"configurable": {"thread_id": thread_id}, "recursion_limit": 60}
    return await graph.ainvoke({"query": query, "thread_id": thread_id}, config)


async def load_mcp_tools(command: str = "python", args: tuple[str, ...] = ("mcp_server.py",)) -> list[Any]:
    """MCP tools через MultiServerMCPClient (stdio для розробки, B3.5)."""
    from langchain_mcp_adapters.client import MultiServerMCPClient

    client = MultiServerMCPClient({"travel": {"command": command, "args": list(args), "transport": "stdio"}})
    return await client.get_tools()
