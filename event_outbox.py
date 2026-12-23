"""Transactional outbox для подій бронювання (закриває обмеження «немає outbox», SECURITY §8 / Status §6).

Подія спершу записується в основне сховище (PostgreSQL, схема orchestrator), потім доставляється в NATS фоновим
релеєм. Доставка йде за порядком запису. Якщо шина недоступна, подія лишається в черзі й відправляється при
відновленні. Кожен конверт має event_id, створений один раз при записі, тому повтор не дублює подію для
records-service (там дедуплікація за event_id).

Подія, яку шина відхиляє MAX_ATTEMPTS разів поспіль, позначається `dead`, щоб не блокувати решту черги.

Бекенд обирається за рядком: `postgresql://…` — PostgreSQL (основний, ADR-PG); будь-який інший рядок — файл SQLite
(лише тести і локальна розробка без контейнерів).
"""

from __future__ import annotations

import sqlite3
import threading
from datetime import datetime, timezone
from typing import Any

MAX_ATTEMPTS = 20

_PG_PREFIXES = ("postgresql://", "postgres://")

_DDL = (
    "CREATE TABLE IF NOT EXISTS outbox ("
    " id {pk},"
    " subject TEXT NOT NULL,"
    " body {blob} NOT NULL,"
    " state TEXT NOT NULL DEFAULT 'pending',"  # pending | sent | dead
    " attempts INTEGER NOT NULL DEFAULT 0,"
    " created_at TEXT NOT NULL,"
    " sent_at TEXT)"
)


def is_postgres(target: str) -> bool:
    return target.startswith(_PG_PREFIXES)


class EventOutbox:
    def __init__(self, target: str = ":memory:") -> None:
        self._pg = is_postgres(target)
        self._lock = threading.Lock()
        if self._pg:
            import psycopg  # ленивий імпорт: SQLite-режим не потребує драйвера

            self._db: Any = psycopg.connect(target, autocommit=True)
            ddl = _DDL.format(pk="BIGSERIAL PRIMARY KEY", blob="BYTEA")
        else:
            self._db = sqlite3.connect(target, check_same_thread=False)
            ddl = _DDL.format(pk="INTEGER PRIMARY KEY AUTOINCREMENT", blob="BLOB")
        with self._lock:
            self._db.execute(ddl)
            self._db.commit()

    def _sql(self, query: str) -> str:
        # psycopg використовує %s, sqlite3 — ?; запити пишемо з ? і підміняємо для PostgreSQL
        return query.replace("?", "%s") if self._pg else query

    def add(self, subject: str, body: bytes) -> int:
        with self._lock:
            cur = self._db.execute(
                self._sql("INSERT INTO outbox (subject, body, created_at) VALUES (?, ?, ?) RETURNING id"),
                (subject, body, datetime.now(timezone.utc).isoformat()))
            row_id = int(cur.fetchone()[0])
            self._db.commit()
            return row_id

    def pending(self, limit: int = 100, *, only: str | None = None, skip: str | None = None) -> list[tuple[int, str, bytes]]:
        """Очікують доставки. only/skip фільтрують за subject: релеї різних потоків ділять одну таблицю без подвійної відправки."""
        where, params = "state = 'pending'", []
        if only is not None:
            where += " AND subject = ?"
            params.append(only)
        if skip is not None:
            where += " AND subject <> ?"
            params.append(skip)
        params.append(limit)
        with self._lock:
            rows = self._db.execute(
                self._sql(f"SELECT id, subject, body FROM outbox WHERE {where} ORDER BY id LIMIT ?"),
                tuple(params)).fetchall()
            return [(int(r[0]), str(r[1]), bytes(r[2])) for r in rows]

    def mark_sent(self, row_id: int) -> None:
        with self._lock:
            self._db.execute(self._sql("UPDATE outbox SET state = 'sent', sent_at = ? WHERE id = ?"),
                             (datetime.now(timezone.utc).isoformat(), row_id))
            self._db.commit()

    def mark_failed(self, row_id: int) -> str:
        """Додає спробу; повертає новий стан (pending або dead)."""
        with self._lock:
            attempts = int(self._db.execute(
                self._sql("UPDATE outbox SET attempts = attempts + 1 WHERE id = ? RETURNING attempts"),
                (row_id,)).fetchone()[0])
            state = "dead" if attempts >= MAX_ATTEMPTS else "pending"
            self._db.execute(self._sql("UPDATE outbox SET state = ? WHERE id = ?"), (state, row_id))
            self._db.commit()
            return state

    def count(self, state: str) -> int:
        with self._lock:
            return int(self._db.execute(self._sql("SELECT COUNT(*) FROM outbox WHERE state = ?"),
                                        (state,)).fetchone()[0])

    def close(self) -> None:
        with self._lock:
            self._db.close()
