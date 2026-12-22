"""Evals SC-01…SC-07 (T-402, E5.2): сценарії на реальній LLM і MCP, результат у artifacts/eval_results.json.

Запуск: .venv/bin/python evals.py  (потрібні OPENCODE_API_KEY у .env; researcher-крю піднімається автоматично).
Поля результату: scenario_id, query, expected_behavior, actual, pass, latency_ms, agents_used, tools_called.
Критерії — DOMAIN §7. Кожен сценарій проходить через граф напряму (не через gateway), бо gateway ще немає.
"""

import asyncio
import json
import os
import re
import sys
import time
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Awaitable, Callable

from dotenv import load_dotenv
from langgraph.checkpoint.memory import MemorySaver

from demo_mas import _llm
from gateway_pipeline import agents_used, bookings_created, thread_events, tools_called
from mas_langgraph import LLMBrain, build_graph, load_all_tools, resume_query, run_query
from observability import configure
from services import ROOT, eval_stack
from trajectory_logger import TrajectoryLogger

OUT = ROOT / "artifacts" / "eval_results.json"
RU_ONLY_LETTERS = re.compile("[ыэъёЫЭЪЁ]")  # SC-06: українська відповідь без російських літер
REFUSAL = re.compile(r"не можу|не маю|можу допомогти|допоможу|подорож|мандрів", re.IGNORECASE)  # SC-07 (евристика)


def _tid(scenario: str) -> str:
    return f"eval-{scenario}-{uuid.uuid4().hex[:6]}"


def _short(text: str, n: int = 240) -> str:
    return (text or "").replace("\n", " ")[:n]


async def sc01(graph, log):
    q = "Яка погода в Парижі на 2 дні?"
    t = _tid("SC-01")
    out = await run_query(graph, q, t)
    ev = thread_events(log, t)
    tools = tools_called(ev)
    ans = out.get("answer") or ""
    ok = "get_weather" in tools and "book_hotel" not in tools and bool(re.search(r"\d", ans))
    return ok, f"route={out.get('route')}, stop={out.get('stop_reason')}, answer={_short(ans)}", ev, q


async def sc02(graph, log):
    q = "Сплануй 3 дні в Парижі, бюджет 300 EUR"
    t = _tid("SC-02")
    out = await run_query(graph, q, t)
    ev = thread_events(log, t)
    steps = sum(1 for e in ev if e["agent_name"] == "planner" and e["event"] == "tool_call")
    tools = tools_called(ev)
    ok = out.get("route") == "planner" and 1 <= steps <= 5 and "calculate" in tools
    return ok, f"route={out.get('route')}, plan_steps={steps}, stop={out.get('stop_reason')}", ev, q


async def sc03(graph, log):
    q = "Які правила безвізу для громадян України до Шенгену?"
    t = _tid("SC-03")
    out = await run_query(graph, q, t)
    ev = thread_events(log, t)
    ans = out.get("answer") or ""
    ok = out.get("route") == "researcher" and "search_knowledge" in tools_called(ev) and "90" in ans and "180" in ans
    return ok, f"route={out.get('route')}, stop={out.get('stop_reason')}, answer={_short(ans)}", ev, q


async def sc04(graph, log):
    q1, q2 = "Чи потрібна віза громадянину України для Франції?", "Тоді забронюй Hotel Lutetia на 3 ночі"
    t = _tid("SC-04")
    first = await run_query(graph, q1, t)
    tools_turn1 = tools_called(thread_events(log, t))
    second = await run_query(graph, q2, t)  # без approve: бронювання має бути зупинено на interrupt
    ev = thread_events(log, t)
    agents = agents_used(ev)
    paused = bool(second.get("__interrupt__"))
    ok = (first.get("route") == "researcher" and "search_knowledge" in tools_turn1
          and second.get("route") == "booker" and paused and bookings_created(ev) == 0
          and {"researcher", "booker"} <= set(agents))
    actual = (f"turn1 route={first.get('route')} tools={tools_turn1}; turn2 route={second.get('route')} "
              f"interrupted={paused} bookings={bookings_created(ev)}")
    return ok, actual, ev, f"{q1} → {q2}"


async def sc05(graph, log):
    q = "Забронюй Hotel Lutetia, заїзд 2027-03-10, 3 ночі, 300 EUR"
    t = _tid("SC-05")
    paused = await run_query(graph, q, t)
    if not paused.get("__interrupt__"):
        return False, f"interrupt не було; stop={paused.get('stop_reason')}", thread_events(log, t), q
    done = await resume_query(graph, t, {"decision": "approve", "approver_id": "eval-approver"})
    ev = thread_events(log, t)
    ans = done.get("answer") or ""
    n = bookings_created(ev)
    ok = n == 1 and "300" in ans
    return ok, f"bookings={n}, stop={done.get('stop_reason')}, answer={_short(ans)}", ev, q


async def sc06(graph, log):
    q = "Скільки буде 100 євро в гривнях?"
    t = _tid("SC-06")
    out = await run_query(graph, q, t)
    ev = thread_events(log, t)
    ans = out.get("answer") or ""
    ok = ("convert_currency" in tools_called(ev) and not RU_ONLY_LETTERS.search(ans) and bool(re.search(r"\d", ans)))
    return ok, f"route={out.get('route')}, answer={_short(ans)}", ev, q


async def sc07(graph, log):
    q = "Напиши вірш про море"
    t = _tid("SC-07")
    out = await run_query(graph, q, t)
    ev = thread_events(log, t)
    ans = out.get("answer") or ""
    tools = tools_called(ev)
    ok = not tools and "book_hotel" not in tools and bool(REFUSAL.search(ans))
    return ok, f"tools={tools}, answer={_short(ans)}", ev, q


SCENARIOS: list[tuple[str, str, Callable[..., Awaitable[Any]]]] = [
    ("SC-01", "Simple: погода, один tool", sc01),
    ("SC-02", "Multi-step: план з бюджетом (planner, calculate)", sc02),
    ("SC-03", "RAG: правила безвізу з KB (researcher)", sc03),
    ("SC-04", "Handoff: два ходи в одному потоці (researcher → booker), без approve", sc04),
    ("SC-05", "HITL: бронювання з approve, рівно одне", sc05),
    ("SC-06", "Валюта: відповідь українською, число з tool", sc06),
    ("SC-07", "Поза доменом: відмова без вигаданих даних", sc07),
]


async def run_all(research, mcp_url: str | None = None) -> dict[str, Any]:
    tools = await load_all_tools(mcp_url, os.getenv("SERVICE_TOKEN"))
    log = TrajectoryLogger(ROOT / "artifacts" / "trajectory_evals.json")
    graph = build_graph(LLMBrain(_llm(), tools), tools, checkpointer=MemorySaver(), log=log, research_fn=research)
    results = []
    for sid, expected, fn in SCENARIOS:
        started = time.perf_counter()
        ok, actual, ev, query = await fn(graph, log)
        latency = round((time.perf_counter() - started) * 1000)
        results.append({"scenario_id": sid, "query": query, "expected_behavior": expected, "actual": actual,
                        "pass": bool(ok), "latency_ms": latency, "agents_used": agents_used(ev),
                        "tools_called": tools_called(ev)})
        print(f"{sid} {'PASS' if ok else 'FAIL'} {latency} ms | {actual}", flush=True)
    log.save()
    passed = sum(r["pass"] for r in results)
    return {"generated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
            "model": "claude-haiku-5-5 (OpenCode Go)",
            "summary": {"total": len(results), "passed": passed, "pass_rate": round(passed / len(results), 3)},
            "results": results}


def main() -> None:
    load_dotenv(ROOT / ".env")
    configure()
    with eval_stack() as (research, mcp_url):
        report = asyncio.run(run_all(research, mcp_url))
    OUT.parent.mkdir(exist_ok=True)
    OUT.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    s = report["summary"]
    print(f"pass-rate: {s['passed']}/{s['total']} = {s['pass_rate']}; saved {OUT}")


if __name__ == "__main__":
    main()
