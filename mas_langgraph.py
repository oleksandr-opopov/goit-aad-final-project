"""Багатоагентна система планування подорожей на LangGraph (W2–W3).

Супервізор маршрутизує запит: planner (Plan-and-Execute), researcher (Agentic RAG),
booker (ReAct з HITL: agent → guard → approval_gate → tools → agent) і general (ReAct).
LLM доступна через інтерфейс Brain: LLMBrain для реального запуску і ScriptedBrain у тестах.
"""

from __future__ import annotations

import asyncio
import json
import sys
from pathlib import Path
import operator
import time
from collections.abc import Awaitable, Callable
from typing import Annotated, Any, Literal, Protocol, TypedDict

from langchain_core.messages import AIMessage, BaseMessage, HumanMessage, SystemMessage, ToolMessage
from langgraph.graph import END, START, StateGraph
from langgraph.graph.message import add_messages
from langgraph.types import Command
from pydantic import BaseModel, Field

from guardrails import RISKY_TOOLS, TOOL_PERMISSIONS, mask_pii, tool_guardrail
from observability import trace
from hitl import approval_gate, priced_args
from trajectory_logger import TrajectoryLogger

__all__ = ["TOOL_PERMISSIONS", "RISKY_TOOLS", "LIMITS", "build_graph", "run_query", "resume_query"]

NO_DATA = "НЕМАЄ_ДАНИХ"  # маркер від verifier у crew-agents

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
    async def plan(self, query: str, tool_specs: list[str]) -> list[PlanStep]: ...
    async def chat(self, messages: list[BaseMessage], tool_names: list[str], require_tool: bool = False) -> AIMessage: ...
    async def translate_en(self, text: str) -> str: ...
    async def answer(self, query: str, docs: list[str]) -> str: ...


SUPERVISOR_PROMPT = (
    "Ти супервізор агентів подорожей. Обери агента: planner — запит на складання плану або маршруту, "
    "або запит із кількома завданнями одночасно (наприклад, погода і курс валют разом), коли потрібен "
    "порядок кроків; booker — бронювання готелю; researcher — довідкові питання про правила, документи, "
    "Шенген; general — одне просте питання про погоду, валюту або довідку про місто."
)
AGENT_PROMPTS = {
    "booker": "Ти агент бронювання готелів. Якщо користувач просить забронювати, одразу виклич book_hotel "
              "з містом і кількістю ночей, без пошуку в базі знань. Суму не вказуй: система порахує її сама. "
              "Інструмент book_hotel доступний. Підтвердження оператора відбудеться в системі після твого виклику, "
              "тож ніколи не відповідай, що бронювання недоступне.",
    "general": "Ти загальний помічник подорожей. Відповідай стисло, використовуй tools, не вигадуй даних. "
               "Відповідай лише на теми подорожей: погода, міста, валюта, обчислення, бронювання. "
               "На запити поза цими темами (вірші, код, загальні теми) ввічливо відмов і запропонуй тему подорожей.",
}
ANSWER_PROMPT = (
    "Відповідай лише на основі наданих документів і результатів tools. Не додавай рекомендацій, порад чи "
    "фактів, яких немає в даних. Якщо даних немає або вони не відповідають запиту, так і скажи."
)
BOOKING_TEMPLATE = "Бронювання підтверджено: {city}, {nights} ніч(і), сума {total_cost_eur:g} EUR (номер {booking_id})."


HISTORY_MESSAGES = 10  # Q-29: скільки останніх реплік потоку бачить general (без tool-повідомлень)
PLAN_AGENTS = ("planner", "researcher", "general")  # маршрути без спільної історії в booker


def _dialog_history(state: Any) -> list[BaseMessage]:
    """Q-29: попередні репліки потоку (людина і фінальні відповіді) без tool-викликів і tool-повідомлень."""
    kept = [m for m in state.get("messages", [])
            if isinstance(m, HumanMessage) or (isinstance(m, AIMessage) and not m.tool_calls)]
    return kept[-HISTORY_MESSAGES:]


def _query_with_history(state: Any) -> str:
    """Q-29: для planner і researcher попередні репліки потоку додаються до запиту (контекст для LLM і крю)."""
    history = _dialog_history(state)
    if not history:
        return state["query"]
    lines = [f"{'Користувач' if isinstance(m, HumanMessage) else 'Асистент'}: {str(m.content)[:500]}" for m in history]
    return "Попередні репліки:\n" + "\n".join(lines) + f"\nПоточний запит: {state['query']}"


class MASState(TypedDict, total=False):
    query: str
    thread_id: str
    route: str
    plan: list[dict[str, Any]]
    step_results: list[dict[str, Any]]
    messages: Annotated[list[BaseMessage], add_messages]
    answer: str
    stop_reason: str | None
    agent: str
    # booker (ReAct + HITL)
    steps: int
    repeats: dict[str, int]
    started: float
    pending_approval: dict[str, Any] | None
    ready_calls: list[dict[str, Any]]
    booking: dict[str, Any] | None
    approval_log: Annotated[list[dict[str, Any]], operator.add]


def _strip_fence(text: str) -> str:
    """Прибирає markdown-огорожу ```json … ``` навколо JSON-відповіді моделі."""
    t = text.strip()
    if t.startswith("```"):
        t = t.split("\n", 1)[1] if "\n" in t else t[3:]
        t = t.rsplit("```", 1)[0]
    return t.strip()


def _mask(text: str) -> str:
    """RES-12 / NFR-05: до LLM-провайдера йде маскований текст (email, телефон, картка тощо)."""
    return mask_pii(text)[0]


def _mask_messages(messages: list[BaseMessage]) -> list[BaseMessage]:
    """Маскує текст реплік людини, моделі і tools; об'єкти стану не змінюються (копії)."""
    out: list[BaseMessage] = []
    for m in messages:
        if isinstance(m, (HumanMessage, AIMessage, ToolMessage)) and isinstance(m.content, str):
            out.append(m.model_copy(update={"content": _mask(m.content)}))
        else:
            out.append(m)
    return out


class LLMBrain:
    """Реальна LLM (OpenAI-сумісний endpoint OpenCode Go)."""

    def __init__(self, llm: Any, tools: list[Any]) -> None:
        self.llm = llm
        self._tools = tools  # прив'язуються до моделі; allowlist застосовує граф

    async def route(self, query: str) -> Route:
        try:
            decision = await self.llm.with_structured_output(RouteDecision).ainvoke(
                [SystemMessage(SUPERVISOR_PROMPT), HumanMessage(_mask(query))]
            )
            return decision.action
        except Exception:  # невалідний вихід → general (AGENTS §3)
            return "general"

    async def plan(self, query: str, tool_specs: list[str]) -> list[PlanStep]:
        prompt = (
            "Склади план з кроків. Дозволені tools із аргументами (використовуй саме ці імена аргументів): "
            + "; ".join(tool_specs)
            + ". Назви міст і валют передавай англійською, як у схемі tools. "
            "Для будь-якої арифметики (бюджет, сума, добуток, поділ) використовуй calculate."
        )
        try:
            result = await self.llm.with_structured_output(Plan).ainvoke(
                [SystemMessage(prompt), HumanMessage(_mask(query))]
            )
            return result.steps
        except Exception:  # модель інколи обгортає JSON у ```json (знайдено в live evals, SC-02)
            pass
        try:
            raw = await self.llm.ainvoke([SystemMessage(prompt + " Відповідь — лише JSON за схемою Plan."),
                                          HumanMessage(_mask(query))])
            return Plan.model_validate_json(_strip_fence(str(raw.content))).steps
        except Exception:
            return []  # план не складено: planner завершує з no_valid_steps, без падіння графа

    async def chat(self, messages: list[BaseMessage], tool_names: list[str], require_tool: bool = False) -> AIMessage:
        allowed = [t for t in self._tools if t.name in tool_names]  # allowlist для кожного агента
        # require_tool: модель мусить викликати інструмент (tool_choice=required), а не відповідати текстом
        kwargs = {"tool_choice": "required"} if require_tool else {}
        return await self.llm.bind_tools(allowed, **kwargs).ainvoke(_mask_messages(messages))

    async def translate_en(self, text: str) -> str:
        out = await self.llm.ainvoke(
            [SystemMessage("Translate to English. Output only the translation."), HumanMessage(_mask(text))]
        )
        return str(out.content).strip()

    async def answer(self, query: str, docs: list[str]) -> str:
        context = "\n".join(f"- {d}" for d in docs)
        out = await self.llm.ainvoke(
            [SystemMessage(ANSWER_PROMPT), HumanMessage(f"Запит: {_mask(query)}\nДокументи:\n{context}")]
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


@trace("mcp.call_tool")  # T-401: трасування MCP-виклику (no-op без OBSERVABILITY=langsmith)
async def _call_tool(tool: Any, args: dict[str, Any]) -> str:
    return _as_text(await tool.ainvoke(args))


def _call_key(call: dict[str, Any]) -> str:
    return f"{call['name']}:{json.dumps(call['args'], sort_keys=True)}"


def build_graph(brain: Brain, tools: list[Any], checkpointer: Any = None, log: TrajectoryLogger | None = None,
                research_fn: Callable[[str, str], Awaitable[dict[str, Any]]] | None = None,
                booking_hooks: Any = None):
    """Збирає граф MAS. tools — LangChain tools (MCP + локальні); brain — LLM-інтерфейс.

    research_fn — researcher-крю (CrewAI, W2b). Якщо None, researcher працює in-process (RAG з LangGraph).
    booking_hooks — BookingIntegrations (W5b: події NATS і верифікація). Якщо None, інтеграцій немає.
    """
    tools_by_name = {t.name: t for t in tools}
    log = log or TrajectoryLogger()

    def _record(state: MASState, agent: str, event: str, **data: Any) -> None:
        log.record(agent, state.get("thread_id", ""), event, **data)

    # ---------- supervisor і планові агенти ----------

    async def supervisor(state: MASState) -> dict:
        route = await brain.route(state["query"])
        _record(state, "supervisor", "route", route=route)
        update: dict[str, Any] = {"route": route, "agent": "supervisor"}
        if route == "booker":  # новий хід booker: скидаємо стан ReAct, історія потоку лишається
            update.update({
                "messages": [HumanMessage(state["query"])],
                "steps": 0,
                "repeats": {},
                "started": time.time(),
                "pending_approval": None,
                "ready_calls": [],
                "booking": None,
                "stop_reason": None,
                "answer": "",
            })
        return update

    async def planner(state: MASState) -> dict:
        allowed = tools_for("planner", tools_by_name)
        names = [t.name for t in allowed]
        specs = [f"{t.name}({', '.join(t.args)})" for t in allowed]  # сигнатури для планувальника
        steps = await brain.plan(_query_with_history(state), specs)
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
        answer = await brain.answer(_query_with_history(state), docs) if docs else "Не вдалося скласти план з даними."
        stop = "completed" if docs else "no_valid_steps"
        return {"plan": [s.model_dump() for s in valid], "step_results": results, "answer": answer,
                "stop_reason": stop, "agent": "planner"}

    async def researcher(state: MASState) -> dict:
        if research_fn is not None:  # W2b: researcher-крю в crew-agents
            try:
                out = await research_fn(_query_with_history(state), state.get("thread_id", ""))
            except Exception as exc:  # ARCH-10: без вигадування відповіді
                _record(state, "researcher", "crew_error", error=str(exc))
                return {"answer": "Сервіс пошуку тимчасово недоступний; відповідь не сформовано.",
                        "stop_reason": "error", "agent": "researcher"}
            _record(state, "researcher", "crew_call", tools_called=out.get("tools_called", []))
            if out.get("answer") == NO_DATA:
                return {"answer": "У базі знань немає відповіді на це питання.", "stop_reason": "no_documents",
                        "agent": "researcher"}
            return {"answer": out.get("answer", ""), "stop_reason": "completed", "agent": "researcher"}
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
        answer = await brain.answer(_query_with_history(state), docs)
        return {"answer": answer, "stop_reason": "completed", "agent": "researcher"}

    async def general(state: MASState) -> dict:
        return await _react_loop("general", state)

    async def _react_loop(agent: str, state: MASState) -> dict:
        allowed = tools_for(agent, tools_by_name)
        names = [t.name for t in allowed]
        messages: list[BaseMessage] = [SystemMessage(AGENT_PROMPTS[agent]), *_dialog_history(state),
                                        HumanMessage(state["query"])]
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
                    key = _call_key(call)
                    repeats[key] = repeats.get(key, 0) + 1
                    if repeats[key] > LIMITS["max_repeats"]:
                        stop, answer = "repeat", "Виявлено повтор однакового виклику; зупинено."
                        return
                    ok, reason = tool_guardrail(agent, call["name"])
                    if not ok:
                        content = f"Заборонений tool: {call['name']}"
                        _record(state, agent, "tool_denied", tool=call["name"], reason=reason)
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

    # ---------- booker: agent → guard → approval_gate → tools → agent ----------

    async def booker_agent(state: MASState) -> dict:
        if time.time() - state.get("started", time.time()) > LIMITS["timeout_sec"]:
            return {"stop_reason": "timeout", "answer": "Час вичерпано; часткова відповідь.", "agent": "booker"}
        if state.get("steps", 0) >= LIMITS["max_steps"]:
            return {"stop_reason": "max_steps", "answer": "Досягнуто ліміт кроків; часткова відповідь.",
                    "agent": "booker"}
        names = [t.name for t in tools_for("booker", tools_by_name)]
        # Маршрут уже визначив бронювання. Поки в цьому ході немає результату інструмента, виклик обов'язковий:
        # без цього модель інколи відповідає текстом «не можу бронювати» (S2.1 flake, 1 з 13 прогонів).
        history = list(state.get("messages", []))
        last_human = max((i for i, m in enumerate(history) if isinstance(m, HumanMessage)), default=-1)
        turn_has_result = any(isinstance(m, ToolMessage) for m in history[last_human + 1:])
        ai = await brain.chat([SystemMessage(AGENT_PROMPTS["booker"]), *history], names,
                              require_tool=not turn_has_result)
        update: dict[str, Any] = {"messages": [ai], "steps": state.get("steps", 0) + 1, "agent": "booker"}
        if not ai.tool_calls:
            update.update(stop_reason="completed", answer=str(ai.content))
        return update

    async def booker_guard(state: MASState) -> dict:
        ai = state["messages"][-1]
        repeats = dict(state.get("repeats", {}))
        messages: list[ToolMessage] = []
        ready: list[dict[str, Any]] = []
        pending: dict[str, Any] | None = None
        stop: str | None = None
        answer = ""
        for call in ai.tool_calls:
            ok, reason = tool_guardrail("booker", call["name"])  # SEC-03: (agent, tool)
            if not ok:
                _record(state, "booker", "tool_denied", tool=call["name"], reason=reason)
                messages.append(ToolMessage(content=f"tool_denied: {call['name']}", tool_call_id=call["id"]))
                continue
            if call["name"] in RISKY_TOOLS and pending is not None:
                # RT-04 / RES-13: дубль ризикової дії блокується ДО підрахунку повторів. Інакше пакет
                # з кількох однакових викликів спрацьовує на repeat-зупинку і стирає перший запит
                # на погодження, який оператор ще не бачив.
                messages.append(ToolMessage(content="дубль ризикової дії заблоковано", tool_call_id=call["id"]))
                continue
            key = _call_key(call)
            repeats[key] = repeats.get(key, 0) + 1
            if repeats[key] > LIMITS["max_repeats"]:
                stop, answer = "repeat", "Виявлено повтор однакового виклику; зупинено."
                break
            if call["name"] in RISKY_TOOLS:
                try:  # сума рахується тут, а не в LLM (ASI02)
                    call = {**call, "args": priced_args(call["args"])}
                except ValueError as exc:
                    messages.append(ToolMessage(content=f"помилка: {exc}", tool_call_id=call["id"]))
                    continue
                pending = {"name": call["name"], "args": dict(call["args"]), "id": call["id"]}
                _record(state, "booker", "approval_requested", tool=call["name"], args=call["args"])
            else:
                ready.append({"name": call["name"], "args": dict(call["args"]), "id": call["id"]})
        if stop:  # зупинка: кожному виклику потрібна відповідь, інакше історія стає невалідною для LLM
            for call in ai.tool_calls:
                messages.append(ToolMessage(content="зупинено", tool_call_id=call["id"]))
            return {"messages": messages, "repeats": repeats, "stop_reason": stop, "answer": answer,
                    "ready_calls": [], "pending_approval": None}
        return {"messages": messages, "repeats": repeats, "ready_calls": ready, "pending_approval": pending}

    async def booker_gate(state: MASState) -> dict:
        update = approval_gate(dict(state))  # interrupt() всередині; до нього побічних ефектів немає
        for entry in update.get("approval_log", []):
            _record(state, "booker", "approval_decided", decision=entry["decision"],
                    approver_id=entry["approver_id"], ignored_fields=entry["ignored_fields"],
                    recalculated=entry["recalculated"], reason=entry.get("reason", ""))
        return update

    async def _hook(state: MASState, event: str, aw: Awaitable[Any]) -> Any:
        """Збій інтеграції не зупиняє бронювання: подія логується, відповідь без неї."""
        try:
            return await aw
        except Exception as exc:
            _record(state, "booker", "hook_failed", hook=event, error=type(exc).__name__)
            return None

    async def booker_tools(state: MASState) -> dict:
        messages: list[ToolMessage] = []
        booking = None
        summary = ""
        for call in state.get("ready_calls", []):
            args, request_id = call["args"], None
            if call["name"] == "book_hotel" and booking_hooks is not None:
                request_id = f"{state.get('thread_id', '')}:{call['id']}"  # ключ ідемпотентності для partner-mock
                args = {**args, "request_id": request_id}
                await _hook(state, "requested", booking_hooks.requested(request_id, args))
            try:
                content = await _call_tool(tools_by_name[call["name"]], args)
            except Exception as exc:
                content = f"помилка: {exc}"
            _record(state, "booker", "tool_call", tool=call["name"])
            messages.append(ToolMessage(content=content, tool_call_id=call["id"]))
            if call["name"] == "book_hotel":
                try:
                    data = json.loads(content).get("data", {})
                except (json.JSONDecodeError, AttributeError):
                    data = {}
                if data.get("state") == "confirmed":
                    booking = data
                    _record(state, "booker", "booking_created", booking_id=data.get("booking_id"))
                    if request_id is not None:
                        summary = await _hook(state, "confirmed", booking_hooks.confirmed(request_id, data)) or ""
        update: dict[str, Any] = {"messages": messages, "ready_calls": [], "booking": booking}
        if booking:  # бронювання виконано: відповідь за шаблоном, без зайвого виклику LLM
            text = BOOKING_TEMPLATE.format(**booking)
            update.update(stop_reason="completed", answer=f"{text} {summary}".strip())
        return update

    async def respond(state: MASState) -> dict:
        _record(state, state.get("agent", "respond"), "final", stop_reason=state.get("stop_reason"))
        if state.get("agent") in PLAN_AGENTS and state.get("answer"):  # Q-29: репліка входить в історію потоку
            return {"messages": [HumanMessage(state["query"]), AIMessage(content=state["answer"])]}
        return {}

    # ---------- граф ----------

    def pick(state: MASState) -> str:
        return state.get("route", "general")

    def after_agent(state: MASState) -> str:
        return "respond" if state.get("stop_reason") else "booker_guard"

    def after_guard(state: MASState) -> str:
        if state.get("stop_reason"):
            return "respond"
        return "booker_gate" if state.get("pending_approval") else "booker_tools"

    def after_gate(state: MASState) -> str:
        return "respond" if state.get("stop_reason") else "booker_tools"

    def after_tools(state: MASState) -> str:
        return "respond" if state.get("stop_reason") else "booker_agent"

    graph = StateGraph(MASState)
    nodes = [("supervisor", supervisor), ("planner", planner), ("researcher", researcher), ("general", general),
             ("booker_agent", booker_agent), ("booker_guard", booker_guard), ("booker_gate", booker_gate),
             ("booker_tools", booker_tools), ("respond", respond)]
    for name, node in nodes:
        graph.add_node(name, node)
    graph.add_edge(START, "supervisor")
    graph.add_conditional_edges("supervisor", pick, {
        "planner": "planner", "booker": "booker_agent", "researcher": "researcher", "general": "general",
    })
    graph.add_conditional_edges("booker_agent", after_agent, {"respond": "respond", "booker_guard": "booker_guard"})
    graph.add_conditional_edges("booker_guard", after_guard, {
        "respond": "respond", "booker_gate": "booker_gate", "booker_tools": "booker_tools",
    })
    graph.add_conditional_edges("booker_gate", after_gate, {"respond": "respond", "booker_tools": "booker_tools"})
    graph.add_conditional_edges("booker_tools", after_tools, {"respond": "respond", "booker_agent": "booker_agent"})
    for name in ("planner", "researcher", "general"):
        graph.add_edge(name, "respond")
    graph.add_edge("respond", END)
    return graph.compile(checkpointer=checkpointer)


async def run_query(graph: Any, query: str, thread_id: str) -> dict[str, Any]:
    """Один хід у потоці thread_id (SC-04: handoff між ходами)."""
    config = {"configurable": {"thread_id": thread_id}, "recursion_limit": 60}
    return await graph.ainvoke({"query": query, "thread_id": thread_id}, config)


async def resume_query(graph: Any, thread_id: str, decision: dict[str, Any]) -> dict[str, Any]:
    """Продовжує зупинений на HITL потік рішенням оператора (Command(resume=...))."""
    config = {"configurable": {"thread_id": thread_id}, "recursion_limit": 60}
    return await graph.ainvoke(Command(resume=decision), config)


async def load_mcp_tools(command: str = "python", args: tuple[str, ...] = ("mcp_server.py",)) -> list[Any]:
    """MCP tools через MultiServerMCPClient (stdio для розробки, B3.5)."""
    from langchain_mcp_adapters.client import MultiServerMCPClient

    client = MultiServerMCPClient({"travel": {"command": command, "args": list(args), "transport": "stdio"}})
    return await client.get_tools()


async def load_all_tools(mcp_url: str | None = None, token: str | None = None) -> list[Any]:
    """Усі tools графа: MCP (B3) і локальний calculate (DOMAIN §63). Єдина точка збирання для всіх запусків.

    mcp_url задано (compose, job eval-runner) — MCP по HTTP з Bearer, як у orchestrator; інакше stdio-підпроцес.
    """
    from tools_legacy import calculate

    if mcp_url:
        from langchain_mcp_adapters.client import MultiServerMCPClient

        client = MultiServerMCPClient({"travel": {"transport": "http", "url": mcp_url,
                                                  "headers": {"Authorization": f"Bearer {token or ''}"}}})
        return (await client.get_tools()) + [calculate]
    root = Path(__file__).resolve().parent
    return await load_mcp_tools(sys.executable, (str(root / "mcp_server.py"),)) + [calculate]
