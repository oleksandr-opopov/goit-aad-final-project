"""Офлайн-тести REST orchestrator (T-502, T-507): auth, HITL через API, crash-resume з SQLite. Без мережі і LLM."""

import importlib.util
import json
import sys
from pathlib import Path

from fastapi.testclient import TestClient
from langchain_core.messages import AIMessage

from mas_langgraph import build_graph
from test_mas_langgraph import FakeTool, ScriptedBrain

ROOT = Path(__file__).resolve().parent
TOKEN = "test-service-token"
# форма відповіді mcp_server.book_hotel (city, nights, total_cost_eur, booking_id, state)
BOOKED = {"booking_id": "BK-test", "city": "Paris", "nights": 2, "total_cost_eur": 200, "state": "confirmed"}


def _load_orchestrator():
    # pydantic разрешает строковые аннотации через sys.modules: модуль має бути зареєстрований до виконання
    spec = importlib.util.spec_from_file_location("orchestrator_app", ROOT / "orchestrator" / "app.py")
    mod = importlib.util.module_from_spec(spec)
    sys.modules["orchestrator_app"] = mod
    spec.loader.exec_module(mod)
    return mod


orch = _load_orchestrator()


def _book_msg(nights=2, total=200.0):
    return AIMessage(content="", tool_calls=[{"name": "book_hotel", "id": "c1",
                                              "args": {"city": "Paris", "nights": nights, "total_cost_eur": total}}])


def _builder(book: FakeTool):
    async def build(saver, log):
        brain = ScriptedBrain(route="booker", chats=[_book_msg()])
        return build_graph(brain, [book, FakeTool("get_city_info", json.dumps({"status": "ok", "data": {}}))],
                           checkpointer=saver, log=log)
    return build


def _app(tmp_path: Path, book: FakeTool, state_db: str | None = None):
    return orch.create_app(token=TOKEN, state_db=state_db or str(tmp_path / "state.db"), artifacts_dir=str(tmp_path / "art"),
                           build_graph_fn=_builder(book))


def _auth():
    return {"Authorization": f"Bearer {TOKEN}"}


def test_internal_endpoints_reject_missing_or_wrong_token(tmp_path):
    book = FakeTool("book_hotel", json.dumps({"status": "ok", "data": BOOKED}))
    with TestClient(_app(tmp_path, book)) as c:
        assert c.post("/internal/v1/threads/t1/messages", json={"message": "x"}).status_code == 401
        bad = {"Authorization": "Bearer nope"}
        assert c.get("/internal/v1/threads/t1", headers=bad).status_code == 401
        assert c.get("/healthz").status_code == 200


def test_booking_waits_for_approval_then_books_once(tmp_path):
    book = FakeTool("book_hotel", json.dumps({"status": "ok", "data": BOOKED}))
    with TestClient(_app(tmp_path, book)) as c:
        r = c.post("/internal/v1/threads/t-book/messages", json={"message": "Забронюй Paris на 2 ночі"}, headers=_auth())
        body = r.json()
        assert r.status_code == 200 and body["status"] == "awaiting_approval"
        assert body["pending_approval"]["tool"] == "book_hotel"
        assert book.calls == []  # до рішення оператора побічних ефектів немає (ARCH-02)

        r2 = c.post("/internal/v1/threads/t-book/resume",
                    json={"decision": "approve", "approver_id": "ops-1"}, headers=_auth())
        out = r2.json()
        assert r2.status_code == 200 and out["status"] == "completed"
        assert len(book.calls) == 1 and "book_hotel" in out["tools_called"]
    lines = (tmp_path / "art" / "approval_log.jsonl").read_text(encoding="utf-8").strip().splitlines()
    assert len(lines) == 1 and json.loads(lines[0])["approver_id"] == "ops-1"


def test_reject_never_books(tmp_path):
    book = FakeTool("book_hotel", json.dumps({"status": "ok", "data": BOOKED}))
    with TestClient(_app(tmp_path, book)) as c:
        c.post("/internal/v1/threads/t-rej/messages", json={"message": "Забронюй"}, headers=_auth())
        r = c.post("/internal/v1/threads/t-rej/resume",
                   json={"decision": "reject", "approver_id": "ops-1", "reason": "не треба"}, headers=_auth())
        assert r.status_code == 200 and r.json()["stop_reason"] == "rejected"
        assert book.calls == []


def test_resume_without_pending_decision_is_409(tmp_path):
    book = FakeTool("book_hotel", json.dumps({"status": "ok", "data": BOOKED}))
    with TestClient(_app(tmp_path, book)) as c:
        r = c.post("/internal/v1/threads/none/resume",
                   json={"decision": "approve", "approver_id": "ops-1"}, headers=_auth())
        assert r.status_code == 409


def test_crash_resume_keeps_pending_approval_across_restart(tmp_path, store_target):
    """K-VER-10 у мініатюрі: очікування HITL переживає рестарт процесу (новий застосунок на тому самому SQLite)."""
    book = FakeTool("book_hotel", json.dumps({"status": "ok", "data": BOOKED}))
    with TestClient(_app(tmp_path, book, store_target)) as c:
        c.post("/internal/v1/threads/t-crash/messages", json={"message": "Забронюй"}, headers=_auth())
    # перший процес завершено; новий застосунок читає той самий state.db
    book2 = FakeTool("book_hotel", json.dumps({"status": "ok", "data": BOOKED}))
    with TestClient(_app(tmp_path, book2, store_target)) as c:
        st = c.get("/internal/v1/threads/t-crash", headers=_auth()).json()
        assert st["status"] == "awaiting_approval" and st["pending_approval"]["tool"] == "book_hotel"
        r = c.post("/internal/v1/threads/t-crash/resume",
                   json={"decision": "approve", "approver_id": "ops-2"}, headers=_auth())
        assert r.json()["status"] == "completed"
        assert len(book2.calls) == 1 and book.calls == []
