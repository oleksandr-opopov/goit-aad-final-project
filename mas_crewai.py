"""BN2.1: той самий багатоагентний кейс, що mas_langgraph.py, на CrewAI Flow.

Флоу: supervisor → (planner | researcher | booker | general) → respond. Кожен агент — CrewAI Agent+Task+Crew
з allowlist tools із guardrails.TOOL_PERMISSIONS. MCP-tools беруться з mcp_server.py через MCP-клієнт (MCPBridge)
і обгортаються в CrewAI BaseTool (MCPTool). booker: book_hotel не виконується одразу. BookHotelTool лише фіксує
запит, а рішення оператора (hitl.decide) застосовується синхронно в кроці gate.

Запуск:  .venv-crewai/bin/python mas_crewai.py --decision approve
Тести:   .venv-crewai/bin/python -m pytest -q test_mas_crewai.py
"""

from __future__ import annotations

import argparse
import asyncio
import json
import os
import sys
import threading
import uuid
from contextlib import AsyncExitStack
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Callable, Literal, Optional

from crewai import Agent, Crew, Process, Task
from crewai.flow.flow import Flow, listen, or_, router, start
from crewai.tools import BaseTool
from dotenv import load_dotenv
from mcp import ClientSession, StdioServerParameters
from mcp.client.stdio import stdio_client
from pydantic import BaseModel, Field, create_model

from guardrails import TOOL_PERMISSIONS, tool_guardrail
from hitl import decide, priced_args
from trajectory_logger import TrajectoryLogger

ROOT = Path(__file__).resolve().parent
CREW_DIR = ROOT / "crew-agents"
if str(CREW_DIR) not in sys.path:  # OpenCodeLLM (T-220) — той самий адаптер, що в crew-agents
    sys.path.insert(0, str(CREW_DIR))

# Політика як у mas_langgraph.LIMITS (окремий модуль без LangGraph-залежностей).
LIMITS = {"max_steps": 10, "timeout_sec": 120.0, "max_plan_steps": 5}

# Тексти промптів — ті самі, що в mas_langgraph.py (інакше порівняння некоректне).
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
NO_DOCS = "У базі знань немає відповіді на це питання."

_JSON_TYPES = {"integer": int, "number": float, "string": str, "boolean": bool}


class RouteDecision(BaseModel):
    action: Literal["planner", "booker", "researcher", "general"]


class PlanStep(BaseModel):
    tool: str
    args: dict[str, Any] = Field(default_factory=dict)
    goal: str = ""


class Plan(BaseModel):
    steps: list[PlanStep] = Field(default_factory=list, max_length=LIMITS["max_plan_steps"])


class MCPBridge:
    """Синхронний фасад над MCP-клієнтом. Сесія живе в одній фоновій задачі (вимога anyio: вхід і вихід з
    stdio-контексту в тій самій задачі); виклики інструментів ходять через неї."""

    def __init__(self, command: str = sys.executable, args: tuple[str, ...] = (str(ROOT / "mcp_server.py"),)) -> None:
        self._loop = asyncio.new_event_loop()
        threading.Thread(target=self._loop.run_forever, daemon=True).start()
        self._ready = threading.Event()
        self._session: ClientSession | None = None
        self._stop: asyncio.Event | None = None
        self._task = asyncio.run_coroutine_threadsafe(self._main(command, args), self._loop)
        while not self._ready.wait(0.1):
            if self._task.done():
                self._task.result()  # підняти помилку запуску сервера
    async def _main(self, command: str, args: tuple[str, ...]) -> None:
        self._stop = asyncio.Event()
        # env не передаємо: стандартне оточення mcp, як у langchain-mcp-adapters (LangGraph-варіант).
        # PARTNER_MOCK_URL з .env — адреса мережі compose, з Mac недоступна; сервер бере локальну заглушку.
        params = StdioServerParameters(command=command, args=list(args))
        async with AsyncExitStack() as stack:
            read, write = await stack.enter_async_context(stdio_client(params))
            self._session = await stack.enter_async_context(ClientSession(read, write))
            await self._session.initialize()
            self._ready.set()
            await self._stop.wait()

    def _run(self, coro: Any, timeout: float = 60.0) -> Any:
        return asyncio.run_coroutine_threadsafe(coro, self._loop).result(timeout)

    def list_tools(self) -> list[dict[str, Any]]:
        res = self._run(self._session.list_tools())
        return [{"name": t.name, "description": t.description or "", "inputSchema": t.inputSchema} for t in res.tools]

    def call(self, name: str, args: dict[str, Any]) -> str:
        res = self._run(self._session.call_tool(name, args))
        return "\n".join(c.text for c in res.content if getattr(c, "type", "") == "text")

    def close(self) -> None:
        self._loop.call_soon_threadsafe(self._stop.set)
        self._task.result(timeout=30)
        self._loop.call_soon_threadsafe(self._loop.stop)


def _args_model(name: str, schema: dict[str, Any], skip: frozenset[str] = frozenset()) -> type[BaseModel]:
    """Схема аргументів CrewAI з inputSchema MCP-tool (та сама, що видно LLM)."""
    required = set(schema.get("required", []))
    fields: dict[str, Any] = {}
    for key, spec in schema.get("properties", {}).items():
        if key in skip:
            continue
        typ = _JSON_TYPES.get(spec.get("type"), Any)
        fields[key] = (typ, ...) if key in required else (Optional[typ], None)
    return create_model(f"{name}_args", **fields)


class MCPTool(BaseTool):
    """CrewAI-обгортка над MCP-tool. Перед викликом перевіряє allowlist агента (SEC-03)."""

    remote: str = ""
    agent: str = ""
    bridge: Any = Field(default=None, exclude=True)
    calls: list[str] = Field(default_factory=list)

    def _run(self, **kwargs: Any) -> str:
        ok, reason = tool_guardrail(self.agent, self.remote)
        if not ok:
            return f"Заборонений tool: {self.remote} ({reason})"
        self.calls.append(self.remote)
        return self.bridge.call(self.remote, {k: v for k, v in kwargs.items() if v is not None})


class BookHotelTool(MCPTool):
    """book_hotel у CrewAI не виконує бронювання: лише фіксує запит для gate (HITL, ASI02)."""

    pending: Any = Field(default=None)

    def _run(self, **kwargs: Any) -> str:
        if self.pending is not None:
            return "дубль ризикової дії заблоковано"  # один запит на оператора за хід
        try:
            args = priced_args({k: v for k, v in kwargs.items() if v is not None})  # сума рахується тут
        except ValueError as exc:
            return f"помилка: {exc}"
        self.pending = {"name": "book_hotel", "args": args, "id": uuid.uuid4().hex}
        return "Бронювання передано оператору на погодження. Результат з'явиться після рішення оператора."


class CalcTool(BaseTool):
    """calculate: локальний інструмент проєкту (tools_legacy.py), на MCP-сервері його немає."""

    name: str = "calculate"
    description: str = "Обчислює арифметичний вираз. Аргумент expression — рядок, напр. '2*3+5'."
    agent: str = ""
    calls: list[str] = Field(default_factory=list)

    def _run(self, expression: str) -> str:
        from tools_legacy import calculate

        ok, reason = tool_guardrail(self.agent, "calculate")
        if not ok:
            return f"Заборонений tool: calculate ({reason})"
        self.calls.append("calculate")
        return str(calculate.invoke({"expression": expression}))


def _catalog(bridge: Any) -> dict[str, dict[str, Any]]:
    specs = {t["name"]: t for t in bridge.list_tools()}
    specs["calculate"] = {"name": "calculate", "description": CalcTool.model_fields["description"].default,
                          "inputSchema": {"properties": {"expression": {"type": "string"}},
                                          "required": ["expression"]}}
    return specs


def agent_tools(agent: str, bridge: Any) -> tuple[list[BaseTool], Optional[BookHotelTool]]:
    """Tools агента за TOOL_PERMISSIONS. Повертає також інструмент бронювання (для gate)."""
    specs = _catalog(bridge)
    tools: list[BaseTool] = []
    booking: Optional[BookHotelTool] = None
    for name in sorted(TOOL_PERMISSIONS.get(agent, set())):
        spec = specs.get(name)
        if spec is None:
            continue
        if name == "calculate":
            tools.append(CalcTool(agent=agent))
        elif name == "book_hotel":
            booking = BookHotelTool(name=name, description=spec["description"], remote=name, agent=agent,
                                    bridge=bridge, args_schema=_args_model(name, spec["inputSchema"],
                                                                           skip=frozenset({"request_id"})))
            tools.append(booking)
        else:
            tools.append(MCPTool(name=name, description=spec["description"], remote=name, agent=agent,
                                 bridge=bridge, args_schema=_args_model(name, spec["inputSchema"])))
    return tools, booking


def run_agent(llm: Any, role: str, goal: str, description: str, expected: str, tools: list[BaseTool] = (),
              max_iter: int = LIMITS["max_steps"]) -> str:
    """Один CrewAI-агент з одним завданням: повертає сирий текст відповіді."""
    agent = Agent(role=role, goal=goal, backstory=goal, llm=llm, tools=list(tools), allow_delegation=False,
                  max_iter=max_iter, max_execution_time=int(LIMITS["timeout_sec"]), verbose=False)
    task = Task(description=description, expected_output=expected, agent=agent)
    crew = Crew(agents=[agent], tasks=[task], process=Process.sequential, verbose=False, memory=False, cache=False)
    return str(crew.kickoff().raw).strip()


def run_structured(llm: Any, role: str, description: str, expected: str, model: type[BaseModel]) -> Any:
    """CrewAI-агент зі структурованим виходом (output_pydantic). None, якщо модель не дала валідного виходу."""
    agent = Agent(role=role, goal=description, backstory=description, llm=llm, allow_delegation=False,
                  max_iter=LIMITS["max_steps"], verbose=False)
    task = Task(description=description, expected_output=expected, agent=agent, output_pydantic=model)
    crew = Crew(agents=[agent], tasks=[task], process=Process.sequential, verbose=False, memory=False, cache=False)
    try:
        return crew.kickoff().pydantic
    except Exception:  # невалідний вихід → без рішення (як у LangGraph: general / порожній план)
        return None


@dataclass
class Deps:
    llm: Any
    bridge: Any
    log: TrajectoryLogger
    approver: Callable[[dict[str, Any]], dict[str, Any]]


class FlowState(BaseModel):
    query: str = ""
    thread_id: str = ""
    route: str = ""
    answer: str = ""
    stop_reason: str = "completed"
    agent: str = ""
    tools_called: list[str] = Field(default_factory=list)


class TravelFlow(Flow[FlowState]):
    """Той самий граф, що mas_langgraph.build_graph, у вигляді CrewAI Flow."""

    deps: Any = None

    def _log(self, agent: str, event: str, **data: Any) -> None:
        self.deps.log.record(agent, self.state.thread_id, event, **data)

    @start()
    def supervisor(self) -> str:
        decision = run_structured(self.deps.llm, "Supervisor", f"{SUPERVISOR_PROMPT}\n\nЗапит: {self.state.query}",
                                  "Назва агента: planner, booker, researcher або general", RouteDecision)
        self.state.route = decision.action if decision else "general"  # невалідний вихід → general (AGENTS §3)
        self._log("supervisor", "route", route=self.state.route)
        return self.state.route

    @router(supervisor)
    def dispatch(self) -> str:
        return self.state.route

    @listen("planner")
    def run_planner(self) -> None:
        d, s = self.deps, self.state
        allowed = agent_tools("planner", d.bridge)[0]
        names = {t.remote if isinstance(t, MCPTool) else t.name for t in allowed}
        specs = _catalog(d.bridge)
        sigs = "; ".join(f"{n}({', '.join(specs[n]['inputSchema'].get('properties', {}))})" for n in sorted(names))
        plan = run_structured(
            d.llm, "Planner",
            "Склади план з кроків. Дозволені tools із аргументами (використовуй саме ці імена аргументів): "
            f"{sigs}. Назви міст і валют передавай англійською, як у схемі tools. Для будь-якої арифметики "
            f"використовуй calculate.\n\nЗапит: {s.query}",
            "План за схемою Plan", Plan)
        steps = plan.steps if plan else []
        valid = [st for st in steps if st.tool in names][: LIMITS["max_plan_steps"]]
        if len(steps) - len(valid):
            self._log("planner", "steps_dropped", count=len(steps) - len(valid))
        by_name = {(t.remote if isinstance(t, MCPTool) else t.name): t for t in allowed}
        docs: list[str] = []
        for st in valid:  # executor: лише дозволені tools (повторна перевірка в MCPTool.calls не потрібна)
            try:
                out = by_name[st.tool]._run(**st.args) if st.tool == "calculate" else d.bridge.call(st.tool, st.args)
                docs.append(out)
            except Exception as exc:
                self._log("planner", "tool_error", tool=st.tool, error=str(exc))
            s.tools_called.append(st.tool)
            self._log("planner", "tool_call", tool=st.tool)
        s.answer = self._answer(docs) if docs else "Не вдалося скласти план з даними."
        s.stop_reason = "completed" if docs else "no_valid_steps"
        s.agent = "planner"

    @listen("researcher")
    def run_researcher(self) -> None:
        d, s = self.deps, self.state
        query_en = run_agent(d.llm, "Translator", "Translate to English. Output only the translation.",
                             s.query, "Переклад англійською")
        payload = json.loads(d.bridge.call("search_knowledge", {"query": query_en, "top_k": 3}) or "{}") or {}
        docs = [r["text"] for r in payload.get("data", {}).get("results", [])] if isinstance(payload, dict) else []
        s.tools_called.append("search_knowledge")
        self._log("researcher", "retrieve", docs=len(docs))
        s.agent = "researcher"
        if not docs:
            s.answer, s.stop_reason = NO_DOCS, "no_documents"
            return
        s.answer = self._answer(docs)
        s.stop_reason = "completed"

    @listen("booker")
    def run_booker(self) -> None:
        d, s = self.deps, self.state
        tools, booking = agent_tools("booker", d.bridge)
        raw = run_agent(d.llm, "Booker", AGENT_PROMPTS["booker"], s.query,
                        "Коротка відповідь користувачу про бронювання", tools)
        s.agent = "booker"
        s.tools_called += [n for t in tools for n in getattr(t, "calls", [])]
        if booking is None or booking.pending is None:  # модель не викликала book_hotel
            s.answer, s.stop_reason = raw, "completed"
            return
        pending = booking.pending
        self._log("booker", "approval_requested", tool="book_hotel", args=pending["args"])
        call, entry = decide(pending, d.approver(pending), s.thread_id)  # HITL: рішення оператора
        self._log("booker", "approval_decided", decision=entry["decision"], approver_id=entry["approver_id"],
                  ignored_fields=entry["ignored_fields"], recalculated=entry["recalculated"])
        if call is None:
            s.answer = "Бронювання відхилено оператором; повторний виклик не дозволено."
            s.stop_reason = "rejected"
            return
        booked = json.loads(d.bridge.call("book_hotel", call["args"]))
        s.tools_called.append("book_hotel")
        if booked.get("status") != "ok":
            s.answer, s.stop_reason = f"Бронювання не підтверджено: {booked.get('error', 'помилка')}", "error"
            return
        data = booked["data"]
        s.answer = BOOKING_TEMPLATE.format(city=data["city"], nights=data["nights"],
                                           total_cost_eur=data["total_cost_eur"], booking_id=data["booking_id"])
        s.stop_reason = "completed"

    @listen("general")
    def run_general(self) -> None:
        d, s = self.deps, self.state
        tools, _ = agent_tools("general", d.bridge)
        s.answer = run_agent(d.llm, "General", AGENT_PROMPTS["general"], s.query,
                             "Стисла відповідь користувачу", tools)
        s.stop_reason, s.agent = "completed", "general"
        s.tools_called += [n for t in tools for n in getattr(t, "calls", [])]

    @listen(or_(run_planner, run_researcher, run_booker, run_general))
    def respond(self) -> str:
        self._log(self.state.agent, "respond", stop=self.state.stop_reason)
        return self.state.answer

    def _answer(self, docs: list[str]) -> str:
        context = "\n".join(f"- {d}" for d in docs)
        return run_agent(self.deps.llm, "Verifier", ANSWER_PROMPT,
                         f"Запит: {self.state.query}\nДокументи:\n{context}", "Відповідь з наданих даних")


def run_query(deps: Deps, query: str, thread_id: str) -> dict[str, Any]:
    flow = TravelFlow()
    flow.deps = deps
    flow.kickoff(inputs={"query": query, "thread_id": thread_id})
    s = flow.state
    return {"answer": s.answer, "stop_reason": s.stop_reason, "route": s.route, "agent": s.agent,
            "tools_called": s.tools_called}


DEMO_QUERIES = [
    "Забронюй готель у Парижі на 2 ночі",
    "Яка погода в Берліні і скільки буде 100 USD в євро?",
    "Які правила Шенгену щодо віз?",
    "Яка погода в Римі?",
]


def make_llm() -> Any:
    from opencode_llm import OpenCodeLLM  # T-220: нативні tool calls, RSK-03 зберігається в адаптері

    return OpenCodeLLM(model=os.getenv("OPENCODE_GO_MODEL", "claude-haiku-5-5"),
                       api_key=os.environ["OPENCODE_API_KEY"])


def main() -> None:
    parser = argparse.ArgumentParser(description="BN2.1: CrewAI-варіант MAS подорожей")
    parser.add_argument("--decision", choices=["approve", "edit", "reject"], default="approve",
                        help="рішення демо-оператора на кожен запит бронювання")
    parser.add_argument("--out", default=str(ROOT / "artifacts" / "crewai_demo.txt"))
    args = parser.parse_args()

    load_dotenv(ROOT / ".env")
    os.environ.setdefault("CREWAI_DISABLE_TELEMETRY", "1")
    os.environ.setdefault("OTEL_SDK_DISABLED", "true")
    os.environ["LANGSMITH_PROJECT"] = "fp-travel-crewai-bn2"  # окремий проєкт для порівняння токенів (BN2.2)

    log = TrajectoryLogger(path=ROOT / "artifacts" / "trajectory_crewai.json")
    bridge = MCPBridge()
    deps = Deps(llm=make_llm(), bridge=bridge, log=log,
                approver=lambda _p: {"approver_id": "demo-operator", "decision": args.decision,
                                     "edits": {}, "reason": "демо BN2"})
    lines: list[str] = []
    try:
        for i, query in enumerate(DEMO_QUERIES, 1):
            res = run_query(deps, query, thread_id=f"crewai-demo-{i}")
            lines += [f"=== Запит {i}: {query}", f"route={res['route']} agent={res['agent']} "
                      f"stop={res['stop_reason']} tools={res['tools_called']}", f"Відповідь: {res['answer']}", ""]
            print(lines[-4], "|", lines[-3])
    finally:
        bridge.close()
        log.save()
    out = Path(args.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text("\n".join(lines), encoding="utf-8")
    print(f"записано: {out}")


if __name__ == "__main__":
    main()
