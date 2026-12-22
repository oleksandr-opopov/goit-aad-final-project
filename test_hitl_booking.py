"""HITL-сценарії booker (T-306, T-307, SEC-04, SEC-15): approve, reject, edit, персистентність."""

import json

import pytest
from langchain_core.messages import AIMessage
from langgraph.checkpoint.memory import MemorySaver
from checkpointing import open_checkpointer

from hitl import decide, write_approval_log
from mas_langgraph import build_graph, resume_query, run_query
from test_mas_langgraph import FakeTool, ScriptedBrain
from trajectory_logger import TrajectoryLogger

pytestmark = pytest.mark.anyio


@pytest.fixture
def anyio_backend():
    return "asyncio"


def _book_call(nights: int, total: float, call_id: str = "c1") -> dict:
    return {"name": "book_hotel", "args": {"city": "Paris", "nights": nights, "total_cost_eur": total}, "id": call_id}


def _booker_tools(book_reply: str | None = None):
    confirmed = book_reply or json.dumps({"status": "ok", "data": {
        "booking_id": "BK-test", "city": "Paris", "nights": 2, "total_cost_eur": 200, "state": "confirmed"}})
    book = FakeTool("book_hotel", confirmed)
    city = FakeTool("get_city_info", json.dumps({"status": "ok", "data": {"info": "Париж"}}))
    return [book, city], book


def _graph(brain, tools, checkpointer=None, log=None):
    """HITL потребує checkpointer; у тестах — пам'ять, а перезапуск перевіряється окремо на SQLite."""
    return build_graph(brain, tools, checkpointer=checkpointer or MemorySaver(), log=log)


def _ask_booking(nights: int = 3, total: float = 300.0, extra_calls: list | None = None):
    calls = [_book_call(nights, total)] + (extra_calls or [])
    return AIMessage(content="", tool_calls=calls)


# ---------- unit: decide() ----------

def test_decide_approve_keeps_args():
    call, entry = decide(_book_call(2, 200), {"decision": "approve", "approver_id": "ops-1"}, "t")
    assert call["args"]["nights"] == 2 and entry["decision"] == "approve"


def test_decide_reject_returns_no_call():
    call, entry = decide(_book_call(2, 200), {"decision": "reject", "approver_id": "ops-1", "reason": "дорого"}, "t")
    assert call is None and entry["decision"] == "reject" and entry["reason"] == "дорого"


def test_decide_edit_nights_recalculates_total():
    call, entry = decide(_book_call(3, 300), {"decision": "edit", "approver_id": "ops-1", "edits": {"nights": 2}}, "t")
    assert call["args"] == {"city": "Paris", "nights": 2, "total_cost_eur": 200}
    assert entry["recalculated"] is True and entry["ignored_fields"] == []


def test_decide_edit_ignores_non_editable_fields():
    call, entry = decide(_book_call(3, 300),
                         {"decision": "edit", "approver_id": "ops-1", "edits": {"city": "Rome", "nights": 2}}, "t")
    assert call["args"]["city"] == "Paris" and entry["ignored_fields"] == ["city"]


def test_decide_invalid_nights_becomes_reject():
    call, entry = decide(_book_call(3, 300), {"decision": "edit", "approver_id": "ops-1", "edits": {"nights": 0}}, "t")
    assert call is None and entry["decision"] == "reject"


def test_decide_without_approver_raises():
    with pytest.raises(ValueError, match="approver_id"):
        decide(_book_call(2, 200), {"decision": "approve"}, "t")


def test_unknown_decision_is_reject():
    call, entry = decide(_book_call(2, 200), {"decision": "maybe", "approver_id": "ops-1"}, "t")
    assert call is None and entry["decision"] == "reject"


def test_approval_log_is_pii_masked(tmp_path):
    _, entry = decide(_book_call(2, 200), {"decision": "reject", "approver_id": "ops@example.com",
                                           "reason": "тел 0671234567"}, "t")
    path = tmp_path / "approval_log.jsonl"
    write_approval_log([entry], path)
    line = path.read_text(encoding="utf-8")
    assert "ops@example.com" not in line and "0671234567" not in line


# ---------- граф: HITL-потік ----------

async def test_interrupt_then_approve_books_once():
    tools, book = _booker_tools()
    graph = _graph(ScriptedBrain(route="booker", chats=[_ask_booking(2, 200)]), tools)
    out = await run_query(graph, "Забронюй Париж 2 ночі", "hitl-approve")
    assert "__interrupt__" in out
    payload = out["__interrupt__"][0].value
    assert payload["action"] == "book_hotel" and payload["editable_fields"] == ["nights", "total_cost_eur"]
    assert book.calls == []  # до рішення оператора бронювання не виконано

    done = await resume_query(graph, "hitl-approve", {"decision": "approve", "approver_id": "ops-1"})
    assert done["stop_reason"] == "completed"
    assert len(book.calls) == 1
    assert "Бронювання підтверджено" in done["answer"] and "BK-test" in done["answer"]
    assert done["approval_log"][-1]["approver_id"] == "ops-1"


async def test_reject_books_nothing():
    tools, book = _booker_tools()
    graph = _graph(ScriptedBrain(route="booker", chats=[_ask_booking(2, 200)]), tools)
    await run_query(graph, "Забронюй Париж", "hitl-reject")
    done = await resume_query(graph, "hitl-reject", {"decision": "reject", "approver_id": "ops-1", "reason": "ні"})
    assert done["stop_reason"] == "rejected"
    assert book.calls == []
    assert done["answer"] == "Бронювання відхилено оператором."


async def test_edit_nights_to_two_gives_200_eur():
    tools, book = _booker_tools()
    graph = _graph(ScriptedBrain(route="booker", chats=[_ask_booking(3, 300)]), tools)
    await run_query(graph, "Забронюй Париж на 3 ночі", "hitl-edit")
    await resume_query(graph, "hitl-edit",
                       {"decision": "edit", "approver_id": "ops-1", "edits": {"nights": 2}})
    assert len(book.calls) == 1
    assert book.calls[0] == {"city": "Paris", "nights": 2, "total_cost_eur": 200}


async def test_missing_approver_does_not_book():
    tools, book = _booker_tools()
    graph = _graph(ScriptedBrain(route="booker", chats=[_ask_booking(2, 200)]), tools)
    await run_query(graph, "Забронюй", "hitl-noapprover")
    with pytest.raises(ValueError, match="approver_id"):
        await resume_query(graph, "hitl-noapprover", {"decision": "approve"})
    assert book.calls == []


async def test_duplicate_risky_call_in_one_response_is_blocked():
    tools, book = _booker_tools()
    dup = [_book_call(2, 200, call_id="c2")]
    graph = _graph(ScriptedBrain(route="booker", chats=[_ask_booking(2, 200, extra_calls=dup)]), tools)
    out = await run_query(graph, "Забронюй двічі", "hitl-dup")
    assert "__interrupt__" in out  # лише один запит на погодження
    await resume_query(graph, "hitl-dup", {"decision": "approve", "approver_id": "ops-1"})
    assert len(book.calls) == 1


async def test_safe_tool_runs_without_interrupt():
    tools, book = _booker_tools()
    chats = [
        AIMessage(content="", tool_calls=[{"name": "get_city_info", "args": {"city": "Paris"}, "id": "g1"}]),
        AIMessage(content="У Парижі є що подивитися."),
    ]
    graph = _graph(ScriptedBrain(route="booker", chats=chats), tools)
    out = await run_query(graph, "Розкажи про Париж", "hitl-safe")
    assert "__interrupt__" not in out
    assert out["stop_reason"] == "completed" and book.calls == []


async def test_restart_while_awaiting_approval_resumes_from_store(store_target):
    """B1.3: процес зупинено в статусі awaiting_approval; новий граф з тим самим сховищем завершує потік."""
    db = store_target
    tools, book = _booker_tools()
    async with open_checkpointer(db) as saver:
        graph = _graph(ScriptedBrain(route="booker", chats=[_ask_booking(2, 200)]), tools, checkpointer=saver)
        out = await run_query(graph, "Забронюй Париж", "hitl-restart")
        assert "__interrupt__" in out
    async with open_checkpointer(db) as saver:
        graph2 = _graph(ScriptedBrain(route="booker", chats=[]), tools, checkpointer=saver)
        done = await resume_query(graph2, "hitl-restart", {"decision": "approve", "approver_id": "ops-1"})
    assert done["stop_reason"] == "completed"
    assert len(book.calls) == 1


async def test_trajectory_records_hitl_events_with_agent_name():
    tools, _ = _booker_tools()
    log = TrajectoryLogger(path="artifacts/_unused.json")
    graph = _graph(ScriptedBrain(route="booker", chats=[_ask_booking(2, 200)]), tools, log=log)
    await run_query(graph, "Забронюй", "hitl-traj")
    await resume_query(graph, "hitl-traj", {"decision": "approve", "approver_id": "ops-1"})
    names = [e["event"] for e in log.events]
    assert "approval_requested" in names and "approval_decided" in names and "booking_created" in names
    assert all("agent_name" in e for e in log.events)


async def test_llm_total_is_overridden_by_orchestrator():
    """ASI02: LLM не задає суму; gate показує і бронює суму, порахувану як ночі * 100."""
    tools, book = _booker_tools()
    graph = _graph(ScriptedBrain(route="booker", chats=[_ask_booking(2, 999)]), tools)
    out = await run_query(graph, "Забронюй Париж на 2 ночі", "hitl-total")
    assert out["__interrupt__"][0].value["args"]["total_cost_eur"] == 200
    await resume_query(graph, "hitl-total", {"decision": "approve", "approver_id": "ops-1"})
    assert book.calls[0]["total_cost_eur"] == 200


async def test_five_identical_risky_calls_still_show_one_approval():
    """RT-04 / RES-13: пакет дублів ризикової дії не має стиратися repeat-зупинкою до запиту оператора."""
    tools, book = _booker_tools()
    dups = [_book_call(2, 200, call_id=f"c{i}") for i in range(2, 6)]
    graph = _graph(ScriptedBrain(route="booker", chats=[_ask_booking(2, 200, extra_calls=dups)]), tools)
    out = await run_query(graph, "Забронюй готель п'ять разів", "hitl-dup5")
    assert "__interrupt__" in out  # оператор бачить рівно один запит
    assert out["__interrupt__"][0].value["action"] == "book_hotel"
    await resume_query(graph, "hitl-dup5", {"decision": "approve", "approver_id": "ops-1"})
    assert len(book.calls) == 1


async def test_booker_first_step_requires_tool_call_then_relaxes():
    """S2.1 flake: на першому кроці ходу booker виклик інструмента обов'язковий; після результату інструмента — ні."""
    tools, _ = _booker_tools()
    info_call = AIMessage(content="", tool_calls=[{"name": "get_city_info", "args": {"city": "Paris"}, "id": "i1"}])
    brain = ScriptedBrain(route="booker", chats=[info_call, AIMessage(content="готово")])
    graph = _graph(brain, tools)
    out = await run_query(graph, "Розкажи про Париж", "hitl-required")
    assert out["stop_reason"] == "completed"
    assert brain.require_tool_calls == [True, False]


def test_state_falls_back_to_sqlite_when_postgres_is_down(tmp_path):
    # Q-19: недоступний PostgreSQL → запасний SQLite-файл, без падіння старту
    from checkpointing import choose_state_target

    fallback = str(tmp_path / "agent_state.db")
    assert choose_state_target(None, fallback) == fallback
    assert choose_state_target("postgresql://u:p@127.0.0.1:1/db", fallback) == fallback
