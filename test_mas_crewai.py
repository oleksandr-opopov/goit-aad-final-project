"""Офлайн-тести CrewAI-варіанта (BN2.1). Запуск: .venv-crewai/bin/python -m pytest -o addopts= test_mas_crewai.py LLM і MCP підмінено: мережі немає (GEN-07).

Перевіряємо: маршрутизацію супервізора, allowlist tools, HITL (approve / reject / повтор ризикової дії),
перерахунок суми на сервері (ASI02) і відкидання кроків плану без дозволеного tool.
"""

from __future__ import annotations

import json

import pytest
from pydantic import ValidationError

import mas_crewai as m
from trajectory_logger import TrajectoryLogger

SPECS = {
    "search_knowledge": {"query": {"type": "string"}, "top_k": {"type": "integer"}},
    "get_weather": {"city": {"type": "string"}},
    "convert_currency": {"amount": {"type": "number"}, "from_code": {"type": "string"}},
    "get_city_info": {"city": {"type": "string"}},
    "book_hotel": {"city": {"type": "string"}, "nights": {"type": "integer"},
                   "total_cost_eur": {"type": "number"}, "request_id": {"type": "string"}},
}


class FakeBridge:
    def __init__(self, replies: dict[str, str] | None = None) -> None:
        self.calls: list[tuple[str, dict]] = []
        self.replies = replies or {}

    def list_tools(self):
        req = {"book_hotel": ["city", "nights", "total_cost_eur"], "search_knowledge": ["query"],
               "get_weather": ["city"], "convert_currency": ["amount", "from_code"], "get_city_info": ["city"]}
        return [{"name": n, "description": f"{n} tool",
                 "inputSchema": {"properties": {k: v for k, v in SPECS[n].items()}, "required": req[n]}}
                for n in SPECS]

    def call(self, name, args):
        self.calls.append((name, dict(args)))
        return self.replies.get(name, json.dumps({"status": "ok", "data": {}}))


def _deps(bridge, approve=True):
    decision = "approve" if approve else "reject"
    return m.Deps(llm=None, bridge=bridge, log=TrajectoryLogger(path="artifacts/unused_crewai_test.json"),
                  approver=lambda _p: {"approver_id": "test-op", "decision": decision, "edits": {}, "reason": ""})


def test_researcher_returns_answer_with_retrieved_docs(monkeypatch):
    bridge = FakeBridge({"search_knowledge": json.dumps(
        {"data": {"results": [{"text": "Шенген: 90 днів із 180."}]}})})
    monkeypatch.setattr(m, "run_structured", lambda *a, **k: m.RouteDecision(action="researcher"))
    monkeypatch.setattr(m, "run_agent", lambda llm, role, goal, desc, exp, *a, **k: "Відповідь з документа"
                        if role == "Verifier" else "short query")
    res = m.run_query(_deps(bridge), "Які правила Шенгену?", "t1")
    assert res["route"] == "researcher" and res["stop_reason"] == "completed"
    assert ("search_knowledge", {"query": "short query", "top_k": 3}) in bridge.calls
    assert res["answer"] == "Відповідь з документа"


def test_researcher_without_docs_says_no_data(monkeypatch):
    bridge = FakeBridge({"search_knowledge": json.dumps({"data": {"results": []}})})
    monkeypatch.setattr(m, "run_structured", lambda *a, **k: m.RouteDecision(action="researcher"))
    monkeypatch.setattr(m, "run_agent", lambda *a, **k: "q")
    res = m.run_query(_deps(bridge), "Невідомо що", "t2")
    assert res["stop_reason"] == "no_documents" and res["answer"] == m.NO_DOCS


def test_booker_approve_books_with_server_side_total(monkeypatch):
    bridge = FakeBridge({"book_hotel": json.dumps({"status": "ok", "data": {
        "booking_id": "BK-1", "city": "Париж", "nights": 2, "total_cost_eur": 200, "state": "confirmed"}})})
    monkeypatch.setattr(m, "run_structured", lambda *a, **k: m.RouteDecision(action="booker"))

    def fake_agent(llm, role, goal, desc, exp, tools=(), **k):
        if role != "Booker":
            return "x"
        booking = next(t for t in tools if isinstance(t, m.BookHotelTool))
        # модель намагається занизити суму; сервер має порахувати 2 ночі * 100 EUR сам
        booking._run(city="Париж", nights=2, total_cost_eur=1)
        return "Чекаю погодження"

    monkeypatch.setattr(m, "run_agent", fake_agent)
    res = m.run_query(_deps(bridge), "Забронюй готель у Парижі на 2 ночі", "t3")
    assert res["stop_reason"] == "completed"
    booked = [c for c in bridge.calls if c[0] == "book_hotel"]
    assert len(booked) == 1 and booked[0][1]["total_cost_eur"] == 200
    assert "BK-1" in res["answer"]


def test_booker_reject_never_calls_book_hotel(monkeypatch):
    bridge = FakeBridge()
    monkeypatch.setattr(m, "run_structured", lambda *a, **k: m.RouteDecision(action="booker"))

    def fake_agent(llm, role, goal, desc, exp, tools=(), **k):
        next(t for t in tools if isinstance(t, m.BookHotelTool))._run(city="Рим", nights=1)
        return "ok"

    monkeypatch.setattr(m, "run_agent", fake_agent)
    res = m.run_query(_deps(bridge, approve=False), "Забронюй у Римі", "t4")
    assert res["stop_reason"] == "rejected"
    assert not [c for c in bridge.calls if c[0] == "book_hotel"]


def test_repeat_risky_call_in_same_turn_is_blocked():
    tool = m.BookHotelTool(name="book_hotel", description="d", remote="book_hotel", agent="booker",
                           bridge=FakeBridge(), args_schema=m._args_model("book_hotel", {"properties": {
                               "city": {"type": "string"}, "nights": {"type": "integer"}}, "required": ["city", "nights"]}))
    first = tool._run(city="Париж", nights=2)
    second = tool._run(city="Париж", nights=3)
    assert first.startswith("Бронювання передано") and second == "дубль ризикової дії заблоковано"
    assert tool.pending["args"]["nights"] == 2


def test_guardrail_denies_tool_outside_agent_allowlist():
    bridge = FakeBridge()
    weather = m.MCPTool(name="get_weather", description="d", remote="get_weather", agent="researcher",
                        bridge=bridge, args_schema=m._args_model("get_weather", {"properties": {"city": {"type": "string"}},
                                                                                 "required": ["city"]}))
    out = weather._run(city="Берлін")
    assert out.startswith("Заборонений tool") and bridge.calls == []


def test_planner_drops_step_with_tool_outside_allowlist(monkeypatch):
    bridge = FakeBridge()
    plan = m.Plan(steps=[m.PlanStep(tool="book_hotel", args={"city": "Рим", "nights": 1})])
    monkeypatch.setattr(m, "run_structured", lambda *a, **k: (m.RouteDecision(action="planner")
                                                              if a[1] == "Supervisor" else plan))
    monkeypatch.setattr(m, "run_agent", lambda *a, **k: "answer")
    res = m.run_query(_deps(bridge), "Заплануй поїздку", "t5")
    assert not [c for c in bridge.calls if c[0] == "book_hotel"]
    assert res["stop_reason"] == "no_valid_steps"


def test_request_id_is_not_settable_by_model():
    model = m._args_model("book_hotel", {"properties": SPECS["book_hotel"], "required": ["city"]},
                          skip=frozenset({"request_id"}))
    assert "request_id" not in model.model_fields
    with pytest.raises(ValidationError):
        model(city="Рим", nights="багато")
