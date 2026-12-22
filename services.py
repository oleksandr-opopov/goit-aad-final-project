"""Запуск стеку для живих прогонів: MCP (streamable HTTP) і crew-agents (uvicorn). Використовує demo_crew, evals, red_team."""

import os
import socket
import subprocess
import sys
import time
from contextlib import contextmanager
from pathlib import Path

from dotenv import dotenv_values

from crew_client import make_research_fn

ROOT = Path(__file__).resolve().parent
CREW = ROOT / "crew-agents"
MCP_PORT, CREW_PORT = 8200, 8300


def eval_mcp_url() -> str | None:
    """EVAL_TARGET=compose (job eval-runner): MCP за URL з env; інакше None (stdio-підпроцес)."""
    if os.getenv("EVAL_TARGET") == "compose":
        return os.getenv("MCP_TRAVEL_URL", "http://mcp-travel:8200/mcp")
    return None


@contextmanager
def eval_stack():
    """Віддає (research_fn, mcp_url) для оцінок. У compose — крю і MCP за URL; локально — підпроцеси (crew_stack)."""
    if os.getenv("EVAL_TARGET") == "compose":
        from crew_client import make_research_fn

        research = make_research_fn(os.environ["CREW_AGENTS_URL"], os.environ["SERVICE_TOKEN"], timeout=180)
        yield research, eval_mcp_url()
    else:
        with crew_stack() as research:
            yield research, None


def _wait(port: int, timeout: float = 30.0) -> None:
    deadline = time.time() + timeout
    while time.time() < deadline:
        with socket.socket() as s:
            if s.connect_ex(("127.0.0.1", port)) == 0:
                return
        time.sleep(0.3)
    raise RuntimeError(f"порт {port} не піднявся")


@contextmanager
def crew_stack():
    """Піднімає MCP і крю, віддає research_fn. Процеси завершуються на виході з блоку."""
    env_file = dotenv_values(ROOT / ".env")
    os.environ.update({k: v for k, v in env_file.items() if v})  # для _llm() у демо і оцінках
    base_env = {**os.environ}
    procs: list[subprocess.Popen] = []
    try:
        procs.append(subprocess.Popen(
            [sys.executable, str(ROOT / "mcp_server.py")],
            env={**base_env, "MCP_TRANSPORT": "streamable-http", "MCP_HOST": "127.0.0.1", "MCP_PORT": str(MCP_PORT)},
            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL))
        _wait(MCP_PORT)
        procs.append(subprocess.Popen(
            [str(CREW / ".venv" / "bin" / "python"), "-m", "uvicorn", "app:app", "--host", "127.0.0.1",
             "--port", str(CREW_PORT)],
            cwd=CREW, env={**base_env, "MCP_TRAVEL_URL": f"http://127.0.0.1:{MCP_PORT}/mcp"},
            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL))
        _wait(CREW_PORT)
        yield make_research_fn(f"http://127.0.0.1:{CREW_PORT}", env_file["SERVICE_TOKEN"], timeout=180)
    finally:
        for p in procs:
            p.terminate()
        for p in procs:
            p.wait(timeout=15)
