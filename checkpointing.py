"""Checkpointer LangGraph: PostgreSQL як основне сховище стану потоків, SQLite лише для тестів і локальної розробки.

Рядок `postgresql://…` (з `?options=-csearch_path%3Dorchestrator`) відкриває AsyncPostgresSaver зі схемою
orchestrator; інший рядок — файл SQLite. Вибір один, в одному місці: оркестратор і тести використовують цю функцію,
тож поведінка однакова. Вимога курсу B1.3 формулює SqliteSaver; відхилення і його обґрунтування — у QUESTIONS.md.
"""

from __future__ import annotations

from collections.abc import AsyncGenerator
from contextlib import asynccontextmanager
from typing import Any

from event_outbox import is_postgres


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
