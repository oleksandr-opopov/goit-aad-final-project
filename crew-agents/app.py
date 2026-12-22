"""crew-agents: внутрішній REST-сервіс для researcher-крю (C-CRW, P-10, PROTOCOLS §3.1).

POST /internal/v1/crew/research   Authorization: Bearer <SERVICE_TOKEN>
GET  /healthz
"""

from __future__ import annotations

import asyncio
import contextvars
import hmac
import json
import logging
import os
import uuid
from concurrent.futures import ThreadPoolExecutor
from typing import Any

from fastapi import FastAPI, Header, HTTPException, Request
from fastapi.responses import JSONResponse
from langsmith import traceable
from langsmith.run_helpers import tracing_context
from langsmith.run_trees import RunTree
from pydantic import BaseModel, Field

from crew_quality import quality_crew
from crew_researcher import researcher_crew

TIMEOUT_SEC = float(os.getenv("TIMEOUT_SEC", "120"))

# Логи в stderr (docker logs). CrewAI сам ковтає винятки tool, тож причину пишемо тут.
log = logging.getLogger("crew_agents")
logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")


class ResearchIn(BaseModel):
    query: str = Field(min_length=1, max_length=5000)
    thread_id: str = Field(min_length=1, max_length=200)


# Фабрики залежностей. У тестах підміняються; у контейнері — реальні LLM і MCP.
RUNTIME: dict[str, Any] = {"llm_factory": None, "search_fn": None}


def make_llm() -> Any:
    """LLM для крю: адаптер OpenCodeLLM з нативними tool calls і заголовком сесії (T-220, RSK-11)."""
    from opencode_llm import OpenCodeLLM

    return OpenCodeLLM(
        model=os.getenv("OPENCODE_GO_MODEL", "claude-haiku-5-5"),
        api_key=os.environ["OPENCODE_API_KEY"],
    )


@traceable(name="search_knowledge", run_type="tool")  # крок крю: MCP-пошук (RSK-16)
def mcp_search(query: str, top_k: int = 3) -> list[dict[str, Any]]:
    """Синхронний виклик MCP search_knowledge по streamable HTTP (MCP_TRAVEL_URL).

    CrewAI викликає tool всередині запущеного event loop, тож asyncio.run тут не можна.
    Виклик іде в окремому потоці з власним loop.
    """
    ctx = contextvars.copy_context()  # трасування: контекст LangSmith має дійти до потоку
    try:
        with ThreadPoolExecutor(max_workers=1) as pool:
            return pool.submit(ctx.run, asyncio.run, _mcp_search(query, top_k)).result(timeout=60)
    except Exception:
        log.exception("search_knowledge via MCP failed: query_len=%d top_k=%d", len(query), top_k)
        raise


async def _mcp_search(query: str, top_k: int) -> list[dict[str, Any]]:
    import httpx
    from mcp import ClientSession
    from mcp.client.streamable_http import streamable_http_client

    # mcp-travel вимагає Bearer SERVICE_TOKEN (P-03, TB-2): передаємо його в клієнті HTTP
    headers = {"Authorization": f"Bearer {os.environ.get('SERVICE_TOKEN', '')}"}
    async with httpx.AsyncClient(headers=headers, timeout=60) as http:
        async with streamable_http_client(os.environ["MCP_TRAVEL_URL"], http_client=http) as (read, write, _):
            async with ClientSession(read, write) as session:
                await session.initialize()
                res = await session.call_tool("search_knowledge", {"query": query, "top_k": top_k})
    payload = json.loads(res.content[0].text)
    # Помилка tool раніше ставала порожнім результатом і виглядала як «документів немає».
    # Тепер це явний виняток: у логах crew-agents видно причину (kb_unavailable, тип винятку).
    if payload.get("status") != "ok":
        raise RuntimeError(f"search_knowledge failed: {payload.get('error')} ({payload.get('detail', '-')})")
    return payload.get("data", {}).get("results", [])


def _llm() -> Any:
    factory = RUNTIME["llm_factory"] or make_llm
    return factory()


def _search() -> Any:
    return RUNTIME["search_fn"] or mcp_search


app = FastAPI(title="crew-agents", version="0.1.0")


class QualityIn(BaseModel):
    feedback_id: str = Field(min_length=1, max_length=64)
    text: str = Field(min_length=1, max_length=5000)


@app.get("/healthz")
async def healthz() -> dict[str, str]:
    return {"status": "ok"}



def _parent_trace(request: Request) -> Any:
    """Батьківський run із заголовків LangSmith (передає orchestrator); None, якщо їх немає."""
    return RunTree.from_headers(dict(request.headers))


@app.post("/internal/v1/crew/research")
async def research(body: ResearchIn, request: Request, authorization: str | None = Header(default=None)) -> dict[str, Any]:
    expected = os.environ.get("SERVICE_TOKEN", "")
    token = authorization.removeprefix("Bearer ") if authorization and authorization.startswith("Bearer ") else ""
    if not expected or not hmac.compare_digest(token, expected):
        raise HTTPException(status_code=401, detail="unauthorized")
    try:
        with tracing_context(parent=_parent_trace(request)):
            result = await asyncio.wait_for(
                asyncio.to_thread(researcher_crew, body.query, _llm(), _search()),
                timeout=TIMEOUT_SEC,
            )
    except asyncio.TimeoutError:
        return JSONResponse(status_code=503, content={"error": "crew_timeout"})
    except Exception:  # крю недоступне: researcher відповість без вигадування (ARCH-10)
        return JSONResponse(status_code=503, content={"error": "crew_unavailable"})
    return {"thread_id": body.thread_id, **result}


@app.post("/internal/v1/crew/quality")
async def quality(body: QualityIn, request: Request, authorization: str | None = Header(default=None)) -> dict[str, Any]:
    """Оцінка відгуку крю analyst+arbiter (S4). Помилка крю — 503, без вигаданої оцінки."""
    expected = os.environ.get("SERVICE_TOKEN", "")
    token = authorization.removeprefix("Bearer ") if authorization and authorization.startswith("Bearer ") else ""
    if not expected or not hmac.compare_digest(token, expected):
        raise HTTPException(status_code=401, detail="unauthorized")
    try:
        with tracing_context(parent=_parent_trace(request)):
            verdict = await asyncio.wait_for(asyncio.to_thread(quality_crew, body.text, _llm()), timeout=TIMEOUT_SEC)
    except asyncio.TimeoutError:
        return JSONResponse(status_code=503, content={"error": "crew_timeout"})
    except Exception:  # крю недоступне або вердикт не розібрано
        return JSONResponse(status_code=503, content={"error": "crew_unavailable"})
    return {"feedback_id": body.feedback_id, **verdict}
