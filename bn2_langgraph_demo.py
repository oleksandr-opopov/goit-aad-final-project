"""BN2.2: LangGraph-варіант на тих самих чотирьох запитах, що mas_crewai.py (для порівняння токенів і результатів).

Той самий LLM, те саме рішення демо-оператора (approve) і окремий проєкт LangSmith. Запуск:
    .venv/bin/python bn2_langgraph_demo.py --decision approve
Результат: artifacts/langgraph_demo.txt; трасування: проєкт fp-travel-langgraph-bn2.
"""

from __future__ import annotations

import argparse
import asyncio
import os
from pathlib import Path

from dotenv import load_dotenv
from langgraph.checkpoint.memory import MemorySaver

from demo_mas import _llm
from mas_langgraph import LLMBrain, build_graph, load_all_tools, resume_query, run_query
from observability import configure
from trajectory_logger import TrajectoryLogger

ROOT = Path(__file__).resolve().parent
# Той самий набір, що DEMO_QUERIES у mas_crewai.py (окремий модуль без CrewAI-залежностей).
DEMO_QUERIES = [
    "Забронюй готель у Парижі на 2 ночі",
    "Яка погода в Берліні і скільки буде 100 USD в євро?",
    "Які правила Шенгену щодо віз?",
    "Яка погода в Римі?",
]


async def main_async(decision: str) -> list[str]:
    tools = await load_all_tools()
    log = TrajectoryLogger(ROOT / "artifacts" / "trajectory_langgraph_bn2.json")
    graph = build_graph(LLMBrain(_llm(), tools), tools, checkpointer=MemorySaver(), log=log)
    lines: list[str] = []
    for i, query in enumerate(DEMO_QUERIES, 1):
        tid = f"langgraph-demo-{i}"
        res = await run_query(graph, query, tid)
        if res.get("__interrupt__"):  # HITL: оператор приймає рішення, граф продовжує
            res = await resume_query(graph, tid, {"decision": decision, "approver_id": "demo-operator",
                                                  "edits": {}, "reason": "демо BN2"})
        lines += [f"=== Запит {i}: {query}",
                  f"route={res.get('route')} agent={res.get('agent')} stop={res.get('stop_reason')}",
                  f"Відповідь: {res.get('answer')}", ""]
        print(lines[-4], "|", lines[-3], flush=True)
    log.save()
    return lines


def main() -> None:
    parser = argparse.ArgumentParser(description="BN2.2: LangGraph-варіант на демо-запитах")
    parser.add_argument("--decision", choices=["approve", "edit", "reject"], default="approve")
    args = parser.parse_args()
    load_dotenv(ROOT / ".env")
    os.environ["LANGSMITH_PROJECT"] = "fp-travel-langgraph-bn2"
    configure()
    lines = asyncio.run(main_async(args.decision))
    out = ROOT / "artifacts" / "langgraph_demo.txt"
    out.write_text("\n".join(lines), encoding="utf-8")
    print(f"записано: {out}")


if __name__ == "__main__":
    main()
