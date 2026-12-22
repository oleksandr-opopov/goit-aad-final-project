"""Демо MAS (T-210, T-213): реальна LLM (OpenCode Go), MCP через stdio, персистентність SQLite.

Запуск:
  .venv/bin/python demo_mas.py run      # виконує запити, пише artifacts/demo_output.txt і trajectory.json
  .venv/bin/python demo_mas.py resume   # новий процес читає стан thread з agent_state.db (kill→resume)
"""

import asyncio
import os
import sys
import uuid
from pathlib import Path

import httpx
from dotenv import load_dotenv
from langchain_openai import ChatOpenAI
from langgraph.checkpoint.sqlite.aio import AsyncSqliteSaver

from mas_langgraph import LLMBrain, build_graph, load_mcp_tools, run_query
from tls import ca_verify
from tools_legacy import calculate
from trajectory_logger import TrajectoryLogger

ROOT = Path(__file__).resolve().parent
OUT = ROOT / "artifacts" / "demo_output.txt"
DB = ROOT / "agent_state.db"
THREAD = "demo-thread-1"

QUERIES = [
    ("booker", "Забронюй готель у Парижі на 2 ночі"),
    ("planner", "Склади план: погода в Римі і курс 100 EUR до USD"),
    ("researcher", "Чи потрібна медична страховка для Шенгену?"),
    ("general", "Яка погода в Берліні?"),
]


def _llm() -> ChatOpenAI:
    """OpenCode Go: OpenAI-сумісний endpoint із заголовком сесії (як у ДЗ2)."""
    key = os.getenv("OPENCODE_API_KEY")
    if not key:
        sys.exit("OPENCODE_API_KEY не задано в .env")
    verify = ca_verify()  # RSK-03: корпоративний TLS-проксі; перевірка не вимикається
    return ChatOpenAI(
        model=os.getenv("OPENCODE_GO_MODEL", "claude-haiku-5-5"),
        base_url="https://opencode.ai/inference/go/openai/v1",
        api_key=key,
        default_headers={"x-opencode-session": str(uuid.uuid4())},
        max_retries=2,
        timeout=60,
        http_client=httpx.Client(verify=verify, timeout=60),
        http_async_client=httpx.AsyncClient(verify=verify, timeout=60),
    )


async def run_demo() -> None:
    tools = await load_mcp_tools(sys.executable, (str(ROOT / "mcp_server.py"),)) + [calculate]
    log = TrajectoryLogger(ROOT / "artifacts" / "trajectory.json")
    lines: list[str] = [f"MCP tools: {sorted(t.name for t in tools)}", ""]
    async with AsyncSqliteSaver.from_conn_string(str(DB)) as saver:
        graph = build_graph(LLMBrain(_llm(), tools), tools, checkpointer=saver, log=log)
        for expected, query in QUERIES:
            thread = f"{THREAD}-{expected}-{uuid.uuid4().hex[:6]}"
            out = await run_query(graph, query, thread)
            lines += [
                f"Запит: {query}",
                f"  thread:      {thread}",
                f"  route:       {out.get('route')} (очікувано {expected})",
                f"  agent:       {out.get('agent')}",
                f"  stop_reason: {out.get('stop_reason')}",
                f"  answer:      {out.get('answer')}",
                "",
            ]
    OUT.parent.mkdir(exist_ok=True)
    OUT.write_text("\n".join(lines), encoding="utf-8")
    log.save()
    print("\n".join(lines))
    print(f"saved: {OUT}, {log.path}")


async def resume_demo(thread: str) -> None:
    async with AsyncSqliteSaver.from_conn_string(str(DB)) as saver:
        graph = build_graph(LLMBrain(_llm(), []), [], checkpointer=saver)
        state = await graph.aget_state({"configurable": {"thread_id": thread}})
    print(f"thread {thread}: stop_reason={state.values.get('stop_reason')} answer={state.values.get('answer')}")


if __name__ == "__main__":
    load_dotenv(ROOT / ".env")
    mode = sys.argv[1] if len(sys.argv) > 1 else "run"
    if mode == "run":
        asyncio.run(run_demo())
    elif mode == "resume":
        asyncio.run(resume_demo(sys.argv[2]))
    else:
        sys.exit("usage: demo_mas.py run | resume THREAD")
