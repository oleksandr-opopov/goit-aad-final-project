"""HITL: approval gate для ризикових tools (A4.5, SEC-04, SEC-15, T-306, T-307).

Gate стоїть між booker_guard і booker_tools. До interrupt() він не має побічних ефектів, тож при
resume вузол перезапускається безпечно: interrupt() повертає рішення людини (ADR з ДЗ2, hitl.py).

Рішення оператора (Command(resume=...)):
  {"decision": "approve", "approver_id": "..."}
  {"decision": "edit", "approver_id": "...", "edits": {"nights": 2}}   — лише EDITABLE_FIELDS
  {"decision": "reject", "approver_id": "...", "reason": "..."}
Невалідне рішення або невалідні правки → reject (безпечний варіант). Відсутній approver_id → помилка (SEC-15).
"""

from __future__ import annotations

import json
from datetime import datetime, timezone
from pathlib import Path
from typing import Any


from guardrails import mask_value

EDITABLE_FIELDS = frozenset({"nights", "total_cost_eur"})  # ARCHITECTURE §6.2 (allow-list)
DECISIONS = frozenset({"approve", "edit", "reject"})
MAX_NIGHTS = 30  # узгоджено з MCP book_hotel
NIGHT_PRICE_EUR = 100  # єдина ціна за ніч; та сама, що в mcp_server.py. Суму рахує orchestrator, не LLM (ASI02)


def priced_args(args: dict[str, Any]) -> dict[str, Any]:
    """Додає total_cost_eur = nights * ціна за ніч. Некоректні ночі — ValueError."""
    nights = args.get("nights")
    if not isinstance(nights, int) or isinstance(nights, bool) or not 1 <= nights <= MAX_NIGHTS:
        raise ValueError("некоректна кількість ночей")
    return {**args, "total_cost_eur": nights * NIGHT_PRICE_EUR}


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def interrupt_payload(call: dict[str, Any], thread_id: str) -> dict[str, Any]:
    """Структурований запит для оператора: сира дія, а не пояснення агента."""
    return {
        "action": call["name"],
        "args": call["args"],
        "risk_level": "high",  # необоротна фінансова дія
        "message": f"Підтвердіть бронювання: {call['args']}",
        "allowed_decisions": sorted(DECISIONS),
        "editable_fields": sorted(EDITABLE_FIELDS),
        "thread_id": thread_id,
    }


def decide(call: dict[str, Any], answer: Any, thread_id: str = "") -> tuple[dict[str, Any] | None, dict[str, Any]]:
    """Чиста функція рішення: (виклик для виконання або None при reject, запис журналу)."""
    if not isinstance(answer, dict) or not answer.get("approver_id"):
        raise ValueError("approver_id обов'язковий у рішенні оператора (SEC-15)")
    decision = str(answer.get("decision", "")).strip().lower()
    if decision not in DECISIONS:
        decision = "reject"
    before = dict(call["args"])
    entry: dict[str, Any] = {
        "ts": _now(),
        "thread_id": thread_id,
        "tool": call["name"],
        "approver_id": str(answer["approver_id"]),
        "decision": decision,
        "args_before": before,
        "args_after": before,
        "ignored_fields": [],
        "recalculated": False,
        "reason": str(answer.get("reason", "")),
    }

    if decision == "reject":
        return None, entry

    if decision == "approve":
        return {**call, "args": before}, entry

    # edit: лише поля з allow-list; решту фіксуємо як ignored_fields
    edits = answer.get("edits") or {}
    if not isinstance(edits, dict):
        edits = {}
    applied = {k: v for k, v in edits.items() if k in EDITABLE_FIELDS}
    after = {**before, **applied}
    entry["ignored_fields"] = sorted(set(edits) - EDITABLE_FIELDS)

    nights = after.get("nights")
    if not isinstance(nights, int) or isinstance(nights, bool) or not 1 <= nights <= MAX_NIGHTS:
        entry["decision"] = "reject"
        entry["reason"] = "invalid_edit: nights"
        entry["args_after"] = before
        return None, entry

    # сума залежить від ночей: змінили ночі без суми — перераховуємо за ціною за ніч
    if "nights" in applied and "total_cost_eur" not in applied:
        after["total_cost_eur"] = nights * NIGHT_PRICE_EUR
        entry["recalculated"] = True

    entry["args_after"] = after
    return {**call, "args": after}, entry


def approval_gate(state: dict[str, Any]) -> dict[str, Any]:
    """Вузол LangGraph: зупиняє граф через interrupt() і застосовує рішення оператора."""
    # імпорт тут: чиста частина модуля (decide, priced_args) не потребує LangGraph і працює в BN2 (CrewAI)
    from langchain_core.messages import ToolMessage
    from langgraph.types import interrupt

    call = state["pending_approval"]
    answer = interrupt(interrupt_payload(call, state.get("thread_id", "")))
    approved_call, entry = decide(call, answer, state.get("thread_id", ""))

    if approved_call is None:
        reject_msg = ToolMessage(content="Бронювання відхилено оператором; повторний виклик не дозволено.",
                                 tool_call_id=call["id"])
        return {
            "pending_approval": None,
            "approval_log": [entry],
            "stop_reason": "rejected",
            "answer": "Бронювання відхилено оператором.",
            "messages": [reject_msg],
        }
    return {
        "pending_approval": None,
        "approval_log": [entry],
        "ready_calls": list(state.get("ready_calls", [])) + [approved_call],
    }


def write_approval_log(entries: list[dict[str, Any]], path: Path) -> None:
    """Дописує журнал рішень у JSONL. PII маскується перед записом (SEC-06)."""
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("a", encoding="utf-8") as f:
        for entry in entries:
            f.write(json.dumps(mask_value(entry), ensure_ascii=False) + "\n")
