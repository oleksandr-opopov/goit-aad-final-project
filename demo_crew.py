"""Живе демо researcher-крю (T-223): MCP по streamable HTTP, crew-agents через uvicorn, граф orchestrator.

Запуск: .venv/bin/python demo_crew.py
Результат: artifacts/crew_demo.txt, траєкторія artifacts/trajectory_crew.json (події crew_call з agent_name).
"""

import os
import socket
import subprocess
import sys
import time
import uuid
from pathlib import Path

from dotenv import dotenv_values
from langgraph.checkpoint.memory import MemorySaver

from crew_client import make_research_fn
from mas_langgraph import LLMBrain, build_graph, load_mcp_tools, run_query
from trajectory_logger import TrajectoryLogger

ROOT = Path(__file__).resolve().parent
CREW = ROOT / "crew-agents"
OUT = ROOT / "artifacts" / "crew_demo.txt"
MCP_PORT, CREW_PORT = 8200, 8300
QUERIES = [
    "Чи потрібна медична страховка для Шенгену?",
    "Які правила перебування в Шенгенській зоні?",
    "Які правила в'їзду до Шенгену для громадян Марса за законом?",  # немає в базі: очікуємо no_documents
]


def _wait(port: int, timeout: float = 30.0) -> None:
    deadline = time.time() + timeout
    while time.time() < deadline:
        with socket.socket() as s:
            if s.connect_ex(("127.0.0.1", port)) == 0:
                return
        time.sleep(0.3)
    raise RuntimeError(f"порт {port} не піднявся")


def main() -> None:
    env_file = dotenv_values(ROOT / ".env")
    os.environ.update({k: v for k, v in env_file.items() if v})  # для demo_mas._llm
    base_env = {**os.environ}
    procs = []
    try:
        procs.append(subprocess.Popen(
            [sys.executable, str(ROOT / "mcp_server.py")],
            env={**base_env, "MCP_TRANSPORT": "streamable-http", "MCP_HOST": "127.0.0.1", "MCP_PORT": str(MCP_PORT)},
            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL))
        _wait(MCP_PORT)
        crew_env = {**base_env, "MCP_TRAVEL_URL": f"http://127.0.0.1:{MCP_PORT}/mcp"}
        procs.append(subprocess.Popen(
            [str(CREW / ".venv" / "bin" / "python"), "-m", "uvicorn", "app:app", "--host", "127.0.0.1",
             "--port", str(CREW_PORT)],
            cwd=CREW, env=crew_env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL))
        _wait(CREW_PORT)

        import asyncio

        async def run() -> list[str]:
            tools = await load_mcp_tools(sys.executable, (str(ROOT / "mcp_server.py"),))
            from demo_mas import _llm  # ті самі налаштування OpenCode Go, що й у демо MAS

            research = make_research_fn(f"http://127.0.0.1:{CREW_PORT}", env_file["SERVICE_TOKEN"], timeout=180)
            log = TrajectoryLogger(ROOT / "artifacts" / "trajectory_crew.json")
            graph = build_graph(LLMBrain(_llm(), tools), tools, checkpointer=MemorySaver(), log=log,
                                research_fn=research)
            lines = [f"Researcher через crew-agents (порт {CREW_PORT}), MCP по HTTP (порт {MCP_PORT})", ""]
            for q in QUERIES:
                out = await run_query(graph, q, f"crew-{uuid.uuid4().hex[:6]}")
                lines += [f"Запит: {q}", f"  route: {out.get('route')}", f"  stop_reason: {out.get('stop_reason')}",
                          f"  answer: {out.get('answer')}", ""]
            log.save()
            return lines

        lines = asyncio.run(run())
        OUT.parent.mkdir(exist_ok=True)
        OUT.write_text("\n".join(lines), encoding="utf-8")
        print("\n".join(lines))
    finally:
        for p in procs:
            p.terminate()
        for p in procs:
            p.wait(timeout=15)


if __name__ == "__main__":
    main()
