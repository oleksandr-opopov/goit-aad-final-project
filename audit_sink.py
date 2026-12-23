"""Аудит дій: клієнти, агенти, погоджувачі. Подія йде в NATS subject `audit.event` (потік AUDIT) і далі в records-service,
таблицю `audit_events`. Адміністратор читає її через gateway (`/admin/v1/audit`).

Подія записується в outbox синхронно, поряд із траєкторією; релей доставляє її в NATS з повторами, тож збій шини
не губить запис. Дані вже маскуються логером траєкторії (T-308), а records-service маскує деталі ще раз (NFR-05).

Прив'язка клієнта до сесії (client_id) живе в пам'яті процесу. Після рестарту оркестратора події погодження
отримують client_id = None (відомий ліміт; зберігати в стані графа — окрема задача).
"""

from __future__ import annotations

import asyncio
import json
import logging
import uuid
from datetime import datetime, timezone
from typing import Any

import nats

from event_outbox import EventOutbox

log = logging.getLogger("orchestrator.audit")
AUDIT_SUBJECT = "audit.event"
RELAY_INTERVAL_SEC = 2.0


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _envelope(data: dict[str, Any]) -> bytes:
    """Конверт, сумісний із Rust Envelope (shared/src/envelope.rs)."""
    return json.dumps({"event_id": str(uuid.uuid4()), "type": AUDIT_SUBJECT, "produced_at": _now(), "data": data},
                      ensure_ascii=False, default=str).encode()


def map_step(row: dict[str, Any]) -> dict[str, Any] | None:
    """Крок траєкторії → дія аудиту. Кроки без значення для аудиту (наприклад, route) не повертають нічого,
    крім маршруту, який потрібен, щоб видно було, куди пішов запит."""
    event, agent = row.get("event"), row.get("agent_name") or ""
    if event == "route":
        return {"actor_type": "agent", "actor_id": "supervisor", "action": "agent.route", "details": {"route": row.get("route")}}
    if event == "approval_requested":
        return {"actor_type": "agent", "actor_id": agent, "action": "approval.requested",
                "details": {"tool": row.get("tool"), "args": row.get("args", {})}}
    if event == "approval_decided":
        return {"actor_type": "approver", "actor_id": row.get("approver_id") or "unknown",
                "action": f"approval.{row.get('decision')}",
                "details": {"reason": row.get("reason", ""), "recalculated": row.get("recalculated"),
                            "ignored_fields": row.get("ignored_fields", [])}}
    if event == "tool_call":
        return {"actor_type": "agent", "actor_id": agent, "action": "tool.call", "details": {"tool": row.get("tool")}}
    if event == "tool_denied":
        return {"actor_type": "agent", "actor_id": agent, "action": "tool.denied",
                "details": {"tool": row.get("tool"), "reason": row.get("reason")}}
    if event == "booking_created":
        return {"actor_type": "agent", "actor_id": agent, "action": "booking.created", "booking_id": row.get("booking_id"),
                "details": {}}
    if event == "final":
        return {"actor_type": "agent", "actor_id": agent, "action": "order.finished",
                "details": {"stop_reason": row.get("stop_reason")}}
    if event == "hook_failed":
        return {"actor_type": "system", "actor_id": "booking-integration", "action": "integration.failed",
                "details": {"hook": row.get("hook"), "error": row.get("error")}}
    return None


class AuditSink:
    def __init__(self, nats_url: str, outbox: EventOutbox) -> None:
        self.nats_url = nats_url
        self.outbox = outbox
        self._nc: Any = None
        self._js: Any = None
        self._relay: asyncio.Task | None = None
        self._clients: dict[str, str] = {}  # thread_id → client_id (див. докстрінг модуля)

    def bind_client(self, thread_id: str, client_id: str) -> None:
        self._clients[thread_id] = client_id

    def client_for(self, thread_id: str) -> str | None:
        return self._clients.get(thread_id)

    def emit(self, *, actor_type: str, actor_id: str, action: str, session_id: str | None,
             client_id: str | None = None, booking_id: str | None = None, details: dict[str, Any] | None = None) -> None:
        self.outbox.add(AUDIT_SUBJECT, _envelope({
            "ts": _now(), "actor_type": actor_type, "actor_id": actor_id or "unknown", "action": action,
            "session_id": session_id, "client_id": client_id, "booking_id": booking_id, "details": details or {},
        }))

    def record_trajectory(self, row: dict[str, Any]) -> None:
        """Викликається логером траєкторії на кожному кроці. Сама фільтрує кроки, що не входять в аудит."""
        mapped = map_step(row)
        if mapped is None:
            return
        thread = row.get("thread_id") or ""
        self.emit(**mapped, session_id=thread, client_id=self.client_for(thread))

    async def flush(self) -> int:
        """Доставляє очікувані події аудиту за порядком. Зупиняється на першій помилці шини."""
        sent = 0
        for row_id, subject, body in self.outbox.pending(only=AUDIT_SUBJECT):
            try:
                js = await self._jetstream()
                await js.publish(subject, body, timeout=5)
            except Exception as exc:
                state = self.outbox.mark_failed(row_id)
                log.warning("аудит не доставлено (%s), стан: %s", type(exc).__name__, state)
                self._js = None
                break
            self.outbox.mark_sent(row_id)
            sent += 1
        return sent

    async def _jetstream(self) -> Any:
        if self._js is None:
            self._nc = await nats.connect(self.nats_url, connect_timeout=5)
            self._js = self._nc.jetstream()
        return self._js

    def start(self, interval: float = RELAY_INTERVAL_SEC) -> None:
        async def loop() -> None:
            while True:
                await asyncio.sleep(interval)
                try:
                    await self.flush()
                except Exception:
                    log.exception("релей аудиту")

        self._relay = asyncio.create_task(loop())

    async def aclose(self) -> None:
        if self._relay is not None:
            self._relay.cancel()
        if self._nc is not None:
            await self._nc.close()
