"""T-106: MCP-сервер піднімається через streamable HTTP і відповідає по мережі."""

import json
import os
import socket
import subprocess
import sys
import time
from pathlib import Path

import pytest
from mcp import ClientSession
from mcp.client.streamable_http import streamable_http_client

ROOT = Path(__file__).resolve().parent


def _free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


@pytest.fixture
def http_server():
    port = _free_port()
    env = {**os.environ, "MCP_TRANSPORT": "streamable-http", "MCP_HOST": "127.0.0.1", "MCP_PORT": str(port)}
    proc = subprocess.Popen([sys.executable, str(ROOT / "mcp_server.py")], env=env,
                            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    deadline = time.time() + 15
    while time.time() < deadline:
        with socket.socket() as s:
            if s.connect_ex(("127.0.0.1", port)) == 0:
                break
        time.sleep(0.2)
    yield f"http://127.0.0.1:{port}/mcp"
    proc.terminate()
    proc.wait(timeout=10)


@pytest.fixture
def anyio_backend():
    """Лише asyncio: trio не залежність проєкту (anyio 4.9 інакше параметризує і trio)."""
    return "asyncio"


@pytest.mark.anyio
async def test_streamable_http_call_tool(http_server):
    async with streamable_http_client(http_server) as (read, write, _):
        async with ClientSession(read, write) as session:
            await session.initialize()
            tools = await session.list_tools()
            assert "search_knowledge" in {t.name for t in tools.tools}
            result = await session.call_tool("search_knowledge", {"query": "insurance Schengen", "top_k": 1})
    data = json.loads(result.content[0].text)
    assert data["status"] == "ok" and data["data"]["results"][0]["doc_id"] == "insurance"
