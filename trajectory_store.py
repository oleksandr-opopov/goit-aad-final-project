"""Q-20: події траєкторії пишуться в PostgreSQL (схема orchestrator, таблиця trajectory_events) поряд із JSON-файлом.

Поле model дозволяє рахувати події і запити окремо для кожної моделі. Помилка запису не зупиняє граф: лише попередження.
"""

from __future__ import annotations

import json
import logging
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
