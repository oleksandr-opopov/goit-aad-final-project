"""Офлайн-тести інтеграцій бронювання (W5b, S2/S3): події NATS, верифікація у partner-mock, request_id.

Без мережі: partner-mock і NATS замінено httpx.MockTransport і записом подій.
"""

import asyncio
import json

import httpx
from langchain_core.messages import AIMessage
from langgraph.checkpoint.memory import MemorySaver

from booking_integrations import BookingIntegrations
from mas_langgraph import build_graph, resume_query, run_query
from test_mas_langgraph import FakeTool, ScriptedBrain
from trajectory_logger import TrajectoryLogger

BOOKED = {"booking_id": "BK-1", "city": "Paris", "nights": 2, "total_cost_eur": 200, "state": "confirmed"}


def partner(fail: bool = False) -> httpx.MockTransport:
    def handler(request: httpx.Request) -> httpx.Response:
        if fail:
            raise httpx.ConnectError("partner-mock недоступний")
        path = request.url.path
        replies = {"order-status": {"status": "confirmed"}, "payment-status": {"status": "paid"},
                   "post-booking-steps": {"steps": [{"name": "voucher", "status": "done"}]},
                   "tracking": {"state": "active"}}
        key = path.rsplit("/", 1)[-1]
        return httpx.Response(200, json=replies[key]) if key in replies else httpx.Response(404)
    return httpx.MockTransport(handler)


def hooks_with(fail: bool = False) -> BookingIntegrations:
    h = BookingIntegrations("nats://unused:4222", "http://partner:8400", "tok")
    h._http = httpx.AsyncClient(transport=partner(fail), headers={"Authorization": "Bearer tok"})
    h.events = []

    async def record(subject, data):
        h.events.append((subject, data))
        return True

    h._publish = record
    return h


def test_verify_checks_every_step_and_publishes_provider_keyed_events():
    hooks = hooks_with()
    summary = asyncio.run(hooks.verify("BK-1"))
    steps = [(s, d["step"], d["status"], d["provider_event_id"]) for s, d in hooks.events]
    assert steps == [("verification.step.completed", st, "ok", f"BK-1:{st}")
                     for st in ("order", "payment", "post_booking", "tracking")]
    assert summary == "Перевірка партнера — замовлення: ok; оплата: ok; післябронювальні кроки: ok; відстеження: ok."


def test_partner_down_marks_steps_failed_without_raising():
    hooks = hooks_with(fail=True)
    summary = asyncio.run(hooks.verify("BK-1"))
    assert {d["status"] for _, d in hooks.events} == {"failed"}
    assert "оплата: failed" in summary


class RecordingHooks:
    def __init__(self) -> None:
        self.requested_calls: list[tuple[str, dict]] = []
        self.confirmed_calls: list[tuple[str, dict]] = []

    async def requested(self, request_id, args):
        self.requested_calls.append((request_id, args))

    async def confirmed(self, request_id, booking):
        self.confirmed_calls.append((request_id, booking))
        return "Перевірка партнера — усі кроки: ok."


class BrokenHooks(RecordingHooks):
    async def confirmed(self, request_id, booking):
        raise RuntimeError("NATS недоступний")


def _book_call():
    return AIMessage(content="", tool_calls=[{"name": "book_hotel", "id": "c1",
                                              "args": {"city": "Paris", "nights": 2, "total_cost_eur": 200}}])


def _graph(hooks, book):
    brain = ScriptedBrain(route="booker", chats=[_book_call()])
    log = TrajectoryLogger(path="artifacts/_unused_trajectory.json")
    return build_graph(brain, [book], checkpointer=MemorySaver(), log=log, booking_hooks=hooks)


def test_booking_passes_request_id_and_reports_confirmed_with_verification():
    book = FakeTool("book_hotel", json.dumps({"status": "ok", "data": BOOKED}))
    hooks = RecordingHooks()
    graph = _graph(hooks, book)
    thread = "t-hooks"
    asyncio.run(run_query(graph, "Забронюй Paris на 2 ночі", thread))
    out = asyncio.run(resume_query(graph, thread, {"decision": "approve", "approver_id": "ops-1"}))
    assert book.calls[0]["request_id"] == f"{thread}:c1"
    assert hooks.requested_calls[0][0] == f"{thread}:c1" and hooks.requested_calls[0][1]["nights"] == 2
    assert hooks.confirmed_calls[0][1]["booking_id"] == "BK-1"
    assert out["answer"].endswith("Перевірка партнера — усі кроки: ok.")


def test_broken_hook_does_not_stop_booking():
    book = FakeTool("book_hotel", json.dumps({"status": "ok", "data": BOOKED}))
    graph = _graph(BrokenHooks(), book)
    asyncio.run(run_query(graph, "Забронюй Paris на 2 ночі", "t-broken"))
    out = asyncio.run(resume_query(graph, "t-broken", {"decision": "approve", "approver_id": "ops-1"}))
    assert out["stop_reason"] == "completed" and out["booking"]["booking_id"] == "BK-1"
    assert "Бронювання підтверджено" in out["answer"]
