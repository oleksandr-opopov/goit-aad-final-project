"""Checkpointer LangGraph: PostgreSQL як основне сховище стану потоків; SQLite — запасний варіант (Q-19).

Рядок `postgresql://…` (з `?options=-csearch_path%3Dorchestrator`) відкриває AsyncPostgresSaver зі схемою
orchestrator; інший рядок — файл SQLite. Вибір один, в одному місці: оркестратор і тести використовують цю функцію,
тож поведінка однакова. Вимога курсу B1.3 формулює SqliteSaver; відхилення і його обґрунтування — у QUESTIONS.md.
"""

from __future__ import annotations

import logging
from collections.abc import AsyncGenerator
from contextlib import asynccontextmanager
from typing import Any

from event_outbox import is_postgres

log = logging.getLogger("orchestrator.state")


def choose_state_target(primary: str | None, fallback: str) -> str:
    """Q-19: PostgreSQL — основне сховище. Якщо він недоступний при старті, беремо SQLite-файл і пишемо попередження."""
    if not primary:
        return fallback
    try:
        import psycopg

        with psycopg.connect(primary, connect_timeout=5):
            pass
        return primary
    except Exception as exc:  # будь-яка помилка підключення → запасний варіант
        log.warning("PostgreSQL недоступний (%s): стан потоків і outbox працюють на SQLite %s", type(exc).__name__, fallback)
        return fallback


@asynccontextmanager
async def open_checkpointer(target: str) -> AsyncGenerator[Any, None]:
    if is_postgres(target):
        from langgraph.checkpoint.postgres.aio import AsyncPostgresSaver

        async with AsyncPostgresSaver.from_conn_string(target) as saver:
            await saver.setup()  # ідемпотентно створює таблиці checkpoints і checkpoint_writes у схемі
            yield saver
    else:
        from langgraph.checkpoint.sqlite.aio import AsyncSqliteSaver

        async with AsyncSqliteSaver.from_conn_string(target) as saver:
            yield saver
