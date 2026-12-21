"""Демо HITL (T-307): approve, reject, edit через Command(resume=...) на реальній LLM і MCP через stdio.

Запуск: .venv/bin/python demo_hitl.py
Результат: artifacts/hitl_demo.txt, artifacts/approval_log.jsonl (PII маскується).
"""

import asyncio
import sys
import uuid
from pathlib import Path

from dotenv import load_dotenv
from langgraph.checkpoint.sqlite.aio import AsyncSqliteSaver

from demo_mas import _llm
from hitl import write_approval_log
from mas_langgraph import LLMBrain, build_graph, load_mcp_tools, resume_query, run_query
from trajectory_logger import TrajectoryLogger

ROOT = Path(__file__).resolve().parent
OUT = ROOT / "artifacts" / "hitl_demo.txt"
LOG = ROOT / "artifacts" / "approval_log.jsonl"
DB = ROOT / "agent_state.db"

SCENARIOS = [
    ("approve", "Забронюй готель у Парижі на 2 ночі", {"decision": "approve", "approver_id": "ops-demo"}),
    ("reject", "Забронюй готель у Римі на 1 ніч", {"decision": "reject", "approver_id": "ops-demo",
                                                    "reason": "не потрібно зараз"}),
    ("edit", "Забронюй готель у Берліні на 3 ночі",
     {"decision": "edit", "approver_id": "ops-demo", "edits": {"nights": 2}}),
]


async def main() -> None:
    load_dotenv(ROOT / ".env")
    tools = await load_mcp_tools(sys.executable, (str(ROOT / "mcp_server.py"),))
    log = TrajectoryLogger(ROOT / "artifacts" / "trajectory_hitl.json")
    lines: list[str] = []
    entries: list[dict] = []
    LOG.unlink(missing_ok=True)
    async with AsyncSqliteSaver.from_conn_string(str(DB)) as saver:
        graph = build_graph(LLMBrain(_llm(), tools), tools, checkpointer=saver, log=log)
        for name, query, decision in SCENARIOS:
            thread = f"hitl-{name}-{uuid.uuid4().hex[:6]}"
            paused = await run_query(graph, query, thread)
            interrupts = paused.get("__interrupt__", [])
            if not interrupts:
                lines += [f"[{name}] не було зупинки; stop_reason={paused.get('stop_reason')}", ""]
                continue
            payload = interrupts[0].value
            lines += [f"[{name}] запит: {query}", f"  thread: {thread}",
                      f"  awaiting_approval: {payload['action']} {payload['args']}",
                      f"  allowed: {payload['allowed_decisions']}, editable: {payload['editable_fields']}",
                      f"  рішення оператора: {decision}"]
            done = await resume_query(graph, thread, decision)
            entries += done.get("approval_log", [])
            lines += [f"  stop_reason: {done.get('stop_reason')}", f"  answer: {done.get('answer')}", ""]
    OUT.parent.mkdir(exist_ok=True)
    OUT.write_text("\n".join(lines), encoding="utf-8")
    write_approval_log(entries, LOG)
    log.save()
    print("\n".join(lines))
    print(f"saved: {OUT}, {LOG}, {log.path}")


if __name__ == "__main__":
    asyncio.run(main())
