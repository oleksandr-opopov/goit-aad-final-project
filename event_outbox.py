"""Transactional outbox для подій бронювання (закриває обмеження «немає outbox», SECURITY §8 / Status §6).

Подія спершу записується в SQLite (на томі стану оркестратора), потім доставляється в NATS фоновим релеєм.
Доставка йде за порядком запису. Якщо шина недоступна, подія лишається в черзі й відправляється при відновленні.
Кожен конверт має event_id, створений один раз при записі, тому повтор не дублює подію для records-service
(там дедуплікація за event_id).

Подія, яку шина відхиляє MAX_ATTEMPTS разів поспіль, позначається `dead`, щоб не блокувати решту черги.
"""

from __future__ import annotations

import sqlite3
import threading
from datetime import datetime, timezone

MAX_ATTEMPTS = 20


class EventOutbox:
    def __init__(self, path: str = ":memory:") -> None:
        self._db = sqlite3.connect(path, check_same_thread=False)
        self._lock = threading.Lock()
        with self._lock:
            self._db.execute(
                "CREATE TABLE IF NOT EXISTS outbox ("
                " id INTEGER PRIMARY KEY AUTOINCREMENT,"
                " subject TEXT NOT NULL,"
                " body BLOB NOT NULL,"
                " state TEXT NOT NULL DEFAULT 'pending',"  # pending | sent | dead
                " attempts INTEGER NOT NULL DEFAULT 0,"
                " created_at TEXT NOT NULL,"
                " sent_at TEXT)")
            self._db.commit()

    def add(self, subject: str, body: bytes) -> int:
        with self._lock:
            cur = self._db.execute(
                "INSERT INTO outbox (subject, body, created_at) VALUES (?, ?, ?)",
                (subject, body, datetime.now(timezone.utc).isoformat()))
            self._db.commit()
            return int(cur.lastrowid)

    def pending(self, limit: int = 100) -> list[tuple[int, str, bytes]]:
        with self._lock:
            rows = self._db.execute(
                "SELECT id, subject, body FROM outbox WHERE state = 'pending' ORDER BY id LIMIT ?", (limit,))
            return [(int(r[0]), str(r[1]), bytes(r[2])) for r in rows.fetchall()]

    def mark_sent(self, row_id: int) -> None:
        with self._lock:
            self._db.execute("UPDATE outbox SET state = 'sent', sent_at = ? WHERE id = ?",
                             (datetime.now(timezone.utc).isoformat(), row_id))
            self._db.commit()

    def mark_failed(self, row_id: int) -> str:
        """Додає спробу; повертає новий стан (pending або dead)."""
        with self._lock:
            self._db.execute("UPDATE outbox SET attempts = attempts + 1 WHERE id = ?", (row_id,))
            attempts = self._db.execute("SELECT attempts FROM outbox WHERE id = ?", (row_id,)).fetchone()[0]
            state = "dead" if attempts >= MAX_ATTEMPTS else "pending"
            self._db.execute("UPDATE outbox SET state = ? WHERE id = ?", (state, row_id))
            self._db.commit()
            return state

    def count(self, state: str) -> int:
        with self._lock:
            return int(self._db.execute("SELECT COUNT(*) FROM outbox WHERE state = ?", (state,)).fetchone()[0])
