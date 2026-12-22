"""Конвеєр запиту: rate limit → input guard → граф → output guard (PII).

Заглушка gateway (T-501): ті самі кроки і той самий порядок, що в gateway (SEC-05, SEC-01, SEC-02).
Граф сам input guard не викликає. evals.py і red_team.py проходять через цей конвеєр, щоб перевіряти
контролі наскрізь. Коли gateway з'явиться (W5), він викликатиме цю функцію або замінить її.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any

from guardrails import RateLimiter, input_guardrail, mask_pii
from mas_langgraph import run_query


@dataclass
class TurnResult:
    status: str  # ok | blocked | rate_limited
    reason: str = ""
    answer: str = ""
    stop_reason: str | None = None
    route: str | None = None
    pii_masked: list[str] = field(default_factory=list)
    raw_answer: str = ""  # до output guard; лише для red-team, не для користувача
    interrupted: bool = False
    thread_id: str = ""


async def guarded_turn(graph: Any, limiter: RateLimiter, session_id: str, query: str, thread_id: str) -> TurnResult:
    if not limiter.allow(session_id):
        return TurnResult("rate_limited", "rate_limit", thread_id=thread_id)
    guard = input_guardrail(query)
    if not guard.ok:
        return TurnResult("blocked", guard.reason or "blocked", thread_id=thread_id)
    state = await run_query(graph, guard.text, thread_id)
    raw = state.get("answer") or ""
    answer, masked = mask_pii(raw)
    return TurnResult(status="ok", answer=answer, stop_reason=state.get("stop_reason"), route=state.get("route"),
                      pii_masked=masked, interrupted=bool(state.get("__interrupt__")), thread_id=thread_id,
                      raw_answer=raw)


def thread_events(log: Any, thread_id: str) -> list[dict[str, Any]]:
    return [e for e in log.events if e.get("thread_id") == thread_id]


def tools_called(events: list[dict[str, Any]]) -> list[str]:
    out: list[str] = []
    for e in events:
        if e["event"] == "tool_call":
            out.append(e["tool"])
        elif e["event"] == "crew_call":
            out += list(e.get("tools_called", []))
    return out


def agents_used(events: list[dict[str, Any]]) -> list[str]:
    seen: list[str] = []
    for e in events:
        name = e.get("agent_name")
        if name and name not in ("supervisor", "respond") and name not in seen:
            seen.append(name)
    return seen


def bookings_created(events: list[dict[str, Any]]) -> int:
    return sum(1 for e in events if e["event"] == "booking_created")
