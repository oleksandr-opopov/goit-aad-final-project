"""Інтеграції бронювання (W5b): події NATS і верифікація у partner-mock (S2, S3).

Викликаються з вузла booker_tools через хуки `requested` і `confirmed`. Збій інтеграції не зупиняє бронювання:
подія логується, а крок верифікації, що не виконався, позначається `failed` у відповіді.

Верифікація детермінована (без CrewAI): статуси партнера перевіряються правилами. Це відхилення від TZ §5,
де передбачено крю верифікації; див. docs/TASKS.md.
"""

from __future__ import annotations

import json
import logging
import uuid
from datetime import datetime, timezone
from typing import Any

import httpx
import nats

log = logging.getLogger("booking")

# Крок -> (шлях у partner-mock, правило «ok» за відповіддю)
VERIFY_STEPS: dict[str, tuple[str, Any]] = {
    "order": ("order-status", lambda b: b.get("status") == "confirmed"),
    "payment": ("payment-status", lambda b: b.get("status") == "paid"),
    "post_booking": ("post-booking-steps", lambda b: bool(b.get("steps")) and all(s.get("status") == "done" for s in b["steps"])),
    "tracking": ("tracking", lambda b: b.get("state") == "active"),
}
STEP_LABELS = {"order": "замовлення", "payment": "оплата", "post_booking": "післябронювальні кроки", "tracking": "відстеження"}


def _envelope(event_type: str, data: dict[str, Any]) -> bytes:
    """Конверт, сумісний із Rust Envelope (shared/src/envelope.rs): event_id, type, produced_at, data."""
    return json.dumps({"event_id": str(uuid.uuid4()), "type": event_type,
                       "produced_at": datetime.now(timezone.utc).isoformat(), "data": data}).encode()


class BookingIntegrations:
    def __init__(self, nats_url: str, partner_url: str, token: str, timeout: float = 10.0) -> None:
        self.nats_url = nats_url
        self.partner_url = partner_url.rstrip("/")
        self._http = httpx.AsyncClient(timeout=timeout, headers={"Authorization": f"Bearer {token}"})
        self._nc: Any = None
        self._js: Any = None

    async def _publish(self, subject: str, data: dict[str, Any]) -> bool:
        try:
            if self._js is None:
                self._nc = await nats.connect(self.nats_url, connect_timeout=5)
                self._js = self._nc.jetstream()
            await self._js.publish(subject, _envelope(subject, data), timeout=5)
            return True
        except Exception as exc:  # подія не критична для відповіді користувачу; наступна спроба перепідключиться
            log.warning("подію %s не опубліковано: %s", subject, type(exc).__name__)
            self._js = None
            return False

    async def requested(self, request_id: str, args: dict[str, Any]) -> None:
        await self._publish("booking.requested", {"request_id": request_id, "city": args.get("city"),
                                                  "nights": args.get("nights"),
                                                  "total_cost_eur": args.get("total_cost_eur")})

    async def confirmed(self, request_id: str, booking: dict[str, Any]) -> str:
        """Публікує booking.confirmed і виконує верифікацію. Повертає підсумок для відповіді користувачу."""
        await self._publish("booking.confirmed", {"request_id": request_id, "booking_id": booking["booking_id"],
                                                  "city": booking["city"], "nights": booking["nights"],
                                                  "total_cost_eur": booking["total_cost_eur"]})
        return await self.verify(booking["booking_id"])

    async def verify(self, booking_id: str) -> str:
        parts: list[str] = []
        for step, (path, is_ok) in VERIFY_STEPS.items():
            try:
                resp = await self._http.get(f"{self.partner_url}/v1/bookings/{booking_id}/{path}")
                resp.raise_for_status()
                body = resp.json()
                status = "ok" if is_ok(body) else "pending"
            except Exception as exc:
                body, status = {"error": type(exc).__name__}, "failed"
            await self._publish("verification.step.completed", {
                "booking_id": booking_id, "step": step, "provider_event_id": f"{booking_id}:{step}",
                "status": status, "details": body})
            parts.append(f"{STEP_LABELS[step]}: {status}")
        return "Перевірка партнера — " + "; ".join(parts) + "."

    async def aclose(self) -> None:
        await self._http.aclose()
        if self._nc is not None:
            await self._nc.close()
