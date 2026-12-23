"""Q-20: події траєкторії пишуться в PostgreSQL (схема orchestrator, таблиця trajectory_events) поряд із JSON-файлом.

Поле model дозволяє рахувати події і запити окремо для кожної моделі. Помилка запису не зупиняє граф: лише попередження.
"""

from __future__ import annotations

import json
import logging
import math
from typing import Any

log = logging.getLogger("orchestrator.trajectory")

DDL = """
CREATE TABLE IF NOT EXISTS orchestrator.trajectory_events (
    id         bigserial PRIMARY KEY,
    ts         timestamptz NOT NULL DEFAULT now(),
    thread_id  text NOT NULL,
    agent_name text NOT NULL,
    event      text NOT NULL,
    model      text NOT NULL DEFAULT '',
    data       jsonb NOT NULL DEFAULT '{}'::jsonb
)
"""


class PostgresTrajectoryStore:
    def __init__(self, url: str) -> None:
        import psycopg

        self._conn = psycopg.connect(url, connect_timeout=5, autocommit=True)
        self._conn.execute(DDL)

    def write(self, event: dict[str, Any]) -> None:
        data = {k: v for k, v in event.items() if k not in ("thread_id", "agent_name", "event", "model", "ts")}
        self._conn.execute(
            "INSERT INTO orchestrator.trajectory_events (thread_id, agent_name, event, model, data) "
            "VALUES (%s, %s, %s, %s, %s::jsonb)",
            (event["thread_id"], event["agent_name"], event["event"], event.get("model", ""),
             json.dumps(data, ensure_ascii=False, default=str)),
        )

    def fetch(self, sql: str, params: tuple[Any, ...]) -> list[tuple[Any, ...]]:
        """Читання для адмін-статистики. Викликається з обробника HTTP; обсяг обмежує сам запит."""
        return self._conn.execute(sql, params).fetchall()

    def close(self) -> None:
        self._conn.close()


def open_store(state_target: str) -> PostgresTrajectoryStore | None:
    """Відкриває сховище траєкторій лише коли основний стан у PostgreSQL. Недоступність → None (JSON лишається)."""
    from event_outbox import is_postgres

    if not is_postgres(state_target):
        return None
    try:
        return PostgresTrajectoryStore(state_target)
    except Exception as exc:
        log.warning("траєкторії не пишуться в PostgreSQL (%s); лишається JSON", type(exc).__name__)
        return None


# ---- Статистика агентів для адмін-консолі (GET /internal/v1/agents/...) ----

# Вікно читання: до 7 діб і не більше LIMIT рядків. Це верхня межа для нашого обсягу; для більшого потрібна агрегація в БД.
WINDOW_SQL = """
SELECT ts, thread_id, agent_name, event, data
FROM orchestrator.trajectory_events
WHERE ts >= now() - make_interval(hours => %s)
ORDER BY id
LIMIT 200000
"""

# Причини завершення, які знає консоль. Усе інше зводиться до "error", щоб не з'являлися невідомі значення.
KNOWN_OUTCOMES = {"completed", "error", "timeout", "max_steps", "no_documents", "rejected", "content_filtered"}
# Агент "supervisor" лише маршрутизує; його події не утворюють запусків.
NON_RUN_AGENTS = {"supervisor"}


def _ms(a: Any, b: Any) -> int:
    return max(0, round((b - a).total_seconds() * 1000))


def _outcome(stop_reason: Any) -> str:
    value = stop_reason if isinstance(stop_reason, str) else "completed"
    if value == "loop":
        value = "max_steps"
    return value if value in KNOWN_OUTCOMES else "error"


def _step(prev_ts: Any, ts: Any, event: str, data: dict[str, Any]) -> dict[str, Any]:
    if event == "tool_call":
        return {"name": str(data.get("tool", "tool")), "ms": _ms(prev_ts, ts), "ok": data.get("ok", True) is not False}
    if event == "approval_requested":
        return {"name": "approval", "ms": _ms(prev_ts, ts), "ok": True, "note": "очікує оператора"}
    if event == "approval_decided":
        decision = str(data.get("decision", ""))
        return {"name": "approval", "ms": _ms(prev_ts, ts), "ok": decision in ("approve", "edit"), "note": decision or None}
    return {"name": event, "ms": _ms(prev_ts, ts), "ok": True}


def build_runs(rows: list[tuple[Any, ...]]) -> list[dict[str, Any]]:
    """Запуски з рядків (ts, thread_id, agent_name, event, data), у порядку id.

    Запуск агента в потоці — події від попереднього `final` цього агента до його наступного `final`.
    Незавершені події (без `final`) запуску не утворюють.
    """
    open_: dict[tuple[str, str], list[tuple[Any, str, dict[str, Any]]]] = {}
    runs: list[dict[str, Any]] = []
    for ts, thread_id, agent, event, data in rows:
        if agent in NON_RUN_AGENTS:
            continue
        data = data if isinstance(data, dict) else {}
        key = (thread_id, agent)
        if event != "final":
            open_.setdefault(key, []).append((ts, event, data))
            continue
        events = open_.pop(key, [])
        started = events[0][0] if events else ts
        steps: list[dict[str, Any]] = []
        prev = started
        for e_ts, e_event, e_data in events:
            steps.append(_step(prev, e_ts, e_event, e_data))
            prev = e_ts
        outcome = _outcome(data.get("stop_reason"))
        run: dict[str, Any] = {
            "agent": agent,
            "thread_id": thread_id,
            "ts": ts,
            "outcome": outcome,
            "duration_ms": _ms(started, ts),
            "steps": steps,
        }
        if outcome != "completed":
            run["error"] = f"Причина: {outcome}"
        runs.append(run)
    return runs


def _percentile(sorted_values: list[int], q: float) -> int:
    """Перцентиль за методом найближчого рангу; порожній список дає 0."""
    if not sorted_values:
        return 0
    rank = min(len(sorted_values), max(1, math.ceil(q * len(sorted_values))))
    return sorted_values[rank - 1]


def agent_stats(runs: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Статистика по агентах: запуски, частка завершених, причини, затримки p50/p90 (мс)."""
    by_agent: dict[str, list[dict[str, Any]]] = {}
    for run in runs:
        by_agent.setdefault(run["agent"], []).append(run)
    stats = []
    for agent in sorted(by_agent):
        items = by_agent[agent]
        durations = sorted(r["duration_ms"] for r in items)
        reasons: dict[str, int] = {}
        for r in items:
            reasons[r["outcome"]] = reasons.get(r["outcome"], 0) + 1
        completed = reasons.get("completed", 0)
        stats.append({
            "agent_id": agent,
            "runs": len(items),
            "success_rate": round(completed / len(items), 4),
            "p50_ms": _percentile(durations, 0.5),
            "p90_ms": _percentile(durations, 0.9),
            "stop_reasons": reasons,
            "last_ts": max(r["ts"] for r in items).isoformat(),
        })
    return stats


def agent_actions(runs: list[dict[str, Any]], agent: str, limit: int) -> list[dict[str, Any]]:
    """Останні `limit` запусків агента, від старіших до новіших."""
    mine = [r for r in runs if r["agent"] == agent]
    recent = mine[-limit:]
    return [{
        "id": f"{r['thread_id']}@{r['ts'].isoformat()}",
        "ts": r["ts"].isoformat(),
        "outcome": r["outcome"],
        "duration_ms": r["duration_ms"],
        "steps": r["steps"],
        **({"error": r["error"]} if "error" in r else {}),
    } for r in recent]
