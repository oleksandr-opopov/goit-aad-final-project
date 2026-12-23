"""Orchestrator (T-502, P-02): внутрішній REST над LangGraph MAS.

Ендпоінти (PROTOCOLS §3): POST …/messages, POST …/resume, GET …/threads/{id}, GET /healthz.
Input guard і output guard тут не виконуються: їх робить gateway. Доступ лише з мережі internal, Bearer SERVICE_TOKEN.
Стан потоку зберігається в PostgreSQL (схема orchestrator, ORCH_DB_URL), тому очікування HITL переживає рестарт (K-VER-10).
"""

from __future__ import annotations

import asyncio
import hmac
import json
import os
import time
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Awaitable, Callable, Literal

from fastapi import Depends, FastAPI, Header, HTTPException, Request
from fastapi.responses import JSONResponse
from langchain_openai import ChatOpenAI
from checkpointing import choose_state_target, open_checkpointer
from trajectory_store import WINDOW_SQL, agent_actions, agent_stats, build_runs, open_store
from langgraph.types import Command
from pydantic import BaseModel, Field
import httpx

from gateway_pipeline import agents_used, thread_events, tools_called
from guardrails import mask_value
from mas_langgraph import LLMBrain, build_graph, run_query
from observability import configure as configure_observability, instrument_fastapi
from tls import ca_verify
from trajectory_logger import TrajectoryLogger
from audit_sink import AuditSink
from event_outbox import EventOutbox

Builder = Callable[[Any, TrajectoryLogger], Awaitable[Any]]  # (checkpointer, log) -> compiled graph


class MessageIn(BaseModel):
    message: str = Field(min_length=1, max_length=5000)
    # ідентифікатор клієнта для аудиту; довіряється gateway (ключ API) і не перевіряється тут
    client_id: str | None = Field(default=None, max_length=64, pattern=r"^[A-Za-z0-9_.-]+$")


class DecisionIn(BaseModel):
    decision: Literal["approve", "edit", "reject"]
    approver_id: str = Field(min_length=1, max_length=64)
    reason: str = Field(default="", max_length=500)
    args: dict[str, Any] = Field(default_factory=dict)  # для edit: лише editable_fields (PROTOCOLS §2)


def make_llm() -> ChatOpenAI:
    """OpenCode Go (OpenAI-сумісний): заголовок сесії (RSK-11) і перевірка TLS з OPENCODE_CA_BUNDLE (RSK-03)."""
    import uuid

    key = os.environ["OPENCODE_API_KEY"]
    verify = ca_verify()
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


def _pending_from_interrupt(value: dict[str, Any]) -> dict[str, Any]:
    return {"tool": value.get("action"), "args": value.get("args", {}),
            "editable_fields": value.get("editable_fields", []),
            "allowed_decisions": value.get("allowed_decisions", [])}


def _interrupt_value(interrupts: list[Any]) -> dict[str, Any] | None:
    return interrupts[0].value if interrupts else None


def _append_approval_log(entries: list[dict[str, Any]], path: Path) -> None:
    if not entries:
        return
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("a", encoding="utf-8") as f:
        for entry in entries:
            f.write(json.dumps(mask_value(entry), ensure_ascii=False) + "\n")  # SEC-06: PII маскується до запису


async def kb_post(path: str, payload: dict[str, Any]) -> Any:
    """Запис у ChromaDB через mcp-travel (синхронізація з records). Помилка мережі або не 200 — None."""
    base = os.getenv("MCP_TRAVEL_URL", "http://mcp-travel:8200/mcp").removesuffix("/mcp")
    headers = {"Authorization": f"Bearer {os.environ.get('SERVICE_TOKEN', '')}"}
    try:
        async with httpx.AsyncClient(timeout=60) as http:
            res = await http.post(f"{base}{path}", json=payload, headers=headers)
    except httpx.HTTPError:
        return None
    if res.status_code != 200:
        return None
    return res.json()


async def kb_get(path: str, params: dict[str, Any]) -> Any:
    """Читання бази знань у mcp-travel (внутрішній HTTP, той самий SERVICE_TOKEN). Помилка мережі або 5xx — None."""
    base = os.getenv("MCP_TRAVEL_URL", "http://mcp-travel:8200/mcp").removesuffix("/mcp")
    headers = {"Authorization": f"Bearer {os.environ.get('SERVICE_TOKEN', '')}"}
    try:
        async with httpx.AsyncClient(timeout=15) as http:
            res = await http.get(f"{base}{path}", params=params, headers=headers)
    except httpx.HTTPError:
        return None
    if res.status_code != 200:
        return None
    return res.json()


def create_app(*, token: str, state_db: str, artifacts_dir: str, build_graph_fn: Builder,
               timeout_sec: float = 120.0, audit: AuditSink | None = None) -> FastAPI:
    if not token:
        raise RuntimeError("SERVICE_TOKEN не задано")
    artifacts = Path(artifacts_dir)

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        store = open_store(state_db)  # Q-20: події пишуться в PostgreSQL поряд із JSON
        log = TrajectoryLogger(artifacts / "trajectory.json", store=store,
                               model=os.getenv("OPENCODE_GO_MODEL", "claude-haiku-5-5"), audit=audit)
        if audit is not None:
            audit.start()  # релей аудиту: доставляє події в NATS з повторами
        async with open_checkpointer(state_db) as saver:
            app.state.graph = await build_graph_fn(saver, log)
            app.state.log = log
            app.state.traj_store = store  # читання статистики агентів (адмін-консоль)
            app.state.locks = {}
            yield
        log.save()
        if audit is not None:
            await audit.aclose()

    app = FastAPI(title="orchestrator", lifespan=lifespan)
    instrument_fastapi(app)  # OBSERVABILITY=langfuse: серверні спани і traceparent від gateway/eval-runner

    def require_token(authorization: str | None = Header(default=None)) -> None:
        if not authorization or not hmac.compare_digest(authorization, f"Bearer {token}"):
            raise HTTPException(status_code=401, detail={"error": "unauthorized"})  # K-VER-15, TB-2

    auth = Depends(require_token)

    def lock_for(thread_id: str) -> asyncio.Lock:
        lock = app.state.locks.get(thread_id)
        if lock is None:
            lock = app.state.locks[thread_id] = asyncio.Lock()
        return lock

    def run_result(thread_id: str, out: dict[str, Any], started: float) -> dict[str, Any]:
        value = _interrupt_value(out.get("__interrupt__", []))
        events = thread_events(app.state.log, thread_id)
        if value is not None:
            status = "awaiting_approval"
        elif out.get("stop_reason") == "error":
            status = "error"
        else:
            status = "completed"
        return {
            "session_id": thread_id,
            "status": status,
            "answer": out.get("answer") or None,
            "pending_approval": _pending_from_interrupt(value) if value is not None else None,
            "agents_used": agents_used(events),
            "tools_called": tools_called(events),
            "stop_reason": out.get("stop_reason"),
            "latency_ms": round((time.perf_counter() - started) * 1000),
        }

    @app.get("/healthz")
    async def healthz() -> dict[str, str]:
        return {"status": "ok"}

    @app.post("/internal/v1/threads/{thread_id}/messages", dependencies=[auth])
    async def send_message(thread_id: str, body: MessageIn) -> dict[str, Any]:
        lock = lock_for(thread_id)
        if lock.locked():
            return JSONResponse(status_code=409, content={"error": "thread_busy"})  # PROTOCOLS §2: 409
        started = time.perf_counter()
        async with lock:
            if audit is not None:
                if body.client_id:
                    audit.bind_client(thread_id, body.client_id)
                audit.emit(actor_type="client", actor_id=body.client_id or "anonymous", action="message.received",
                           session_id=thread_id, client_id=body.client_id, details={"chars": len(body.message)})
            try:
                out = await asyncio.wait_for(run_query(app.state.graph, body.message, thread_id), timeout_sec)
            except asyncio.TimeoutError:
                return JSONResponse(status_code=504, content={"error": "timeout"})
            app.state.log.save()
        return run_result(thread_id, out, started)

    @app.post("/internal/v1/threads/{thread_id}/resume", dependencies=[auth])
    async def resume(thread_id: str, body: DecisionIn) -> Any:
        lock = lock_for(thread_id)
        if lock.locked():
            return JSONResponse(status_code=409, content={"error": "thread_busy"})
        started = time.perf_counter()
        async with lock:
            snap = await app.state.graph.aget_state({"configurable": {"thread_id": thread_id}})
            if _interrupt_value([i for t in snap.tasks for i in t.interrupts]) is None:
                return JSONResponse(status_code=409, content={"error": "no_pending_decision"})
            decision = {"decision": body.decision, "approver_id": body.approver_id,
                        "reason": body.reason, "edits": body.args}
            try:
                out = await asyncio.wait_for(
                    app.state.graph.ainvoke(Command(resume=decision),
                                            {"configurable": {"thread_id": thread_id}, "recursion_limit": 60}),
                    timeout_sec)
            except asyncio.TimeoutError:
                return JSONResponse(status_code=504, content={"error": "timeout"})
            _append_approval_log(out.get("approval_log", []), artifacts / "approval_log.jsonl")
            app.state.log.save()
        return run_result(thread_id, out, started)

    def _agent_runs(hours: int) -> list[dict[str, Any]] | None:
        store = getattr(app.state, "traj_store", None)
        if store is None:  # стан не у PostgreSQL: траєкторій у базі немає
            return None
        return build_runs(store.fetch(WINDOW_SQL, (hours,)))

    @app.get("/internal/v1/agents/stats", dependencies=[auth])
    async def agents_stats(hours: int = 24) -> Any:
        hours = min(max(hours, 1), 168)
        runs = _agent_runs(hours)
        if runs is None:
            return JSONResponse(status_code=503, content={"error": "trajectory_unavailable"})
        return {"hours": hours, "agents": agent_stats(runs)}

    @app.get("/internal/v1/agents/{agent_id}/actions", dependencies=[auth])
    async def agents_actions(agent_id: str, limit: int = 60) -> Any:
        runs = _agent_runs(168)
        if runs is None:
            return JSONResponse(status_code=503, content={"error": "trajectory_unavailable"})
        return {"agent_id": agent_id, "items": agent_actions(runs, agent_id, min(max(limit, 1), 200))}

    @app.get("/internal/v1/kb/documents", dependencies=[auth])
    async def kb_documents() -> Any:
        data = await kb_get("/internal/kb/documents", {})
        if data is None:
            return JSONResponse(status_code=503, content={"error": "kb_unavailable"})
        return data

    @app.post("/internal/v1/kb/sync", dependencies=[auth])
    async def kb_sync(payload: dict[str, Any]) -> Any:
        data = await kb_post("/internal/kb/sync", payload)
        if data is None:
            return JSONResponse(status_code=503, content={"error": "kb_unavailable"})
        return data

    @app.get("/internal/v1/kb/search", dependencies=[auth])
    async def kb_search(q: str = "", top_k: int = 3) -> Any:
        data = await kb_get("/internal/kb/search", {"q": q, "top_k": min(max(top_k, 1), 10)})
        if data is None:
            return JSONResponse(status_code=503, content={"error": "kb_unavailable"})
        return data

    @app.get("/internal/v1/threads/{thread_id}", dependencies=[auth])
    async def thread_state(thread_id: str) -> dict[str, Any]:
        snap = await app.state.graph.aget_state({"configurable": {"thread_id": thread_id}})
        value = _interrupt_value([i for t in snap.tasks for i in t.interrupts])
        messages = (snap.values or {}).get("messages", [])
        return {"thread_id": thread_id,
                "status": "awaiting_approval" if value is not None else "idle",
                "pending_approval": _pending_from_interrupt(value) if value is not None else None,
                "messages_count": len(messages)}

    return app


async def production_graph(saver: Any, log: TrajectoryLogger) -> Any:
    """Продакшн-збирання графа: MCP по HTTP, calculate, LLM, researcher-крю (за наявності CREW_AGENTS_URL)."""
    from langchain_mcp_adapters.client import MultiServerMCPClient
    from tools_legacy import calculate
    from crew_client import make_research_fn
    from booking_integrations import BookingIntegrations
    from event_outbox import EventOutbox

    token = os.environ["SERVICE_TOKEN"]
    mcp_url = os.getenv("MCP_TRAVEL_URL", "http://mcp-travel:8200/mcp")
    client = MultiServerMCPClient({"travel": {"transport": "http", "url": mcp_url,
                                              "headers": {"Authorization": f"Bearer {token}"}}})
    tools = (await client.get_tools()) + [calculate]
    crew_url = os.getenv("CREW_AGENTS_URL", "").strip()
    research = make_research_fn(crew_url, token, timeout=180) if crew_url else None
    # W5b: події NATS і верифікація у partner-mock; без PARTNER_MOCK_URL бронювання лишається локальним
    partner = os.getenv("PARTNER_MOCK_URL", "").strip()
    # outbox на томі стану: подія, що не пішла в NATS, переживає рестарт і доставляється релеєм
    hooks = None
    if partner:
        hooks = BookingIntegrations(os.getenv("NATS_URL", "nats://nats:4222"), partner, token,
                                    outbox=EventOutbox(os.getenv("OUTBOX_DB") or os.getenv("ORCH_STATE_TARGET") or "/data/state/outbox.db"))
        hooks.start()
    return build_graph(LLMBrain(make_llm(), tools), tools, checkpointer=saver, log=log, research_fn=research,
                       booking_hooks=hooks)


def create_app_from_env() -> FastAPI:
    configure_observability()
    token = os.getenv("SERVICE_TOKEN", "")
    # ORCH_DB_URL — основне сховище (PostgreSQL, схема orchestrator); STATE_DB — запасний файл SQLite (Q-19)
    state_target = choose_state_target(os.getenv("ORCH_DB_URL"), os.getenv("STATE_DB", "/data/state/agent_state.db"))
    os.environ["ORCH_STATE_TARGET"] = state_target  # outbox бере той самий бекенд, що й checkpointer
    # аудит: outbox на тому самому бекенді, окремий релей (subject audit.event); AUDIT_ENABLED=0 вимикає
    audit = None
    if os.getenv("AUDIT_ENABLED", "1") != "0":
        audit = AuditSink(os.getenv("NATS_URL", "nats://nats:4222"), EventOutbox(state_target))
    return create_app(
        token=token,
        state_db=state_target,
        artifacts_dir=os.getenv("ARTIFACTS_DIR", "/data/artifacts"),
        build_graph_fn=production_graph,
        timeout_sec=float(os.getenv("TIMEOUT_SEC", "120")),
        audit=audit,
    )
