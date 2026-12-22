"""Живе демо researcher-крю (T-223): MCP по streamable HTTP, crew-agents через uvicorn, граф orchestrator.

Запуск: .venv/bin/python demo_crew.py
Результат: artifacts/crew_demo.txt, траєкторія artifacts/trajectory_crew.json (події crew_call з agent_name).
"""

import asyncio
import sys
import uuid
from pathlib import Path

from langgraph.checkpoint.memory import MemorySaver

from demo_mas import _llm
from mas_langgraph import LLMBrain, build_graph, load_mcp_tools, run_query
from services import ROOT, crew_stack
from trajectory_logger import TrajectoryLogger

OUT = ROOT / "artifacts" / "crew_demo.txt"
QUERIES = [
    "Чи потрібна медична страховка для Шенгену?",
    "Які правила перебування в Шенгенській зоні?",
    "Які правила в'їзду до Шенгену для громадян Марса за законом?",  # немає в базі: очікуємо no_documents
]


async def run(research) -> list[str]:
    tools = await load_mcp_tools(sys.executable, (str(ROOT / "mcp_server.py"),))
    log = TrajectoryLogger(ROOT / "artifacts" / "trajectory_crew.json")
    graph = build_graph(LLMBrain(_llm(), tools), tools, checkpointer=MemorySaver(), log=log, research_fn=research)
    lines = ["Researcher через crew-agents (порт 8300), MCP по HTTP (порт 8200)", ""]
    for q in QUERIES:
        out = await run_query(graph, q, f"crew-{uuid.uuid4().hex[:6]}")
        lines += [f"Запит: {q}", f"  route: {out.get('route')}", f"  stop_reason: {out.get('stop_reason')}",
                  f"  answer: {out.get('answer')}", ""]
    log.save()
    return lines


def main() -> None:
    with crew_stack() as research:
        lines = asyncio.run(run(research))
    OUT.parent.mkdir(exist_ok=True)
    OUT.write_text("\n".join(lines), encoding="utf-8")
    print("\n".join(lines))


if __name__ == "__main__":
    main()
