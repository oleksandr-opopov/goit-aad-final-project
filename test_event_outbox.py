"""Outbox подій бронювання: доставка після збою шини, порядок, відновлення після рестарту, dead-letter.

Без мережі: NATS замінено фейковим JetStream, що відмовляє за сценарієм.
"""

import asyncio
import json

import httpx

from booking_integrations import BookingIntegrations
from event_outbox import MAX_ATTEMPTS, EventOutbox


class FlakyJS:
    """Фейковий JetStream: перші `fail_first` публікацій падають, далі приймає і запам'ятовує."""

    def __init__(self, fail_first: int = 0, reject_subject: str | None = None) -> None:
        self.fail_first = fail_first
        self.reject_subject = reject_subject
        self.delivered: list[tuple[str, dict]] = []

    async def publish(self, subject, payload, timeout=None):
        if self.fail_first > 0:
            self.fail_first -= 1
            raise ConnectionError("шина недоступна")
        if subject == self.reject_subject:
            raise ValueError("subject не в потоці")
        self.delivered.append((subject, json.loads(payload)))


def _hooks(outbox: EventOutbox, js: FlakyJS) -> BookingIntegrations:
    h = BookingIntegrations("nats://unused:4222", "http://partner:8400", "tok", outbox=outbox)
    h._http = httpx.AsyncClient(transport=httpx.MockTransport(lambda r: httpx.Response(404)))
    async def connect():  # підміна підключення: без мережі
        return js

    h._jetstream = connect
    return h


def test_event_survives_bus_outage_and_is_delivered_once_bus_recovers():
    outbox = EventOutbox()
    js = FlakyJS(fail_first=1)
    h = _hooks(outbox, js)

    async def run():
        assert await h._publish("booking.requested", {"request_id": "r1"}) is False  # шина впала
        assert outbox.count("pending") == 1 and js.delivered == []
        assert await h.flush() == 1  # шина відновилась — доставка
        assert outbox.count("pending") == 0

    asyncio.run(run())
    assert [s for s, _ in js.delivered] == ["booking.requested"]
    assert js.delivered[0][1]["data"]["request_id"] == "r1"


def test_delivery_keeps_order_and_each_event_has_its_own_id():
    outbox = EventOutbox()
    js = FlakyJS(fail_first=2)
    h = _hooks(outbox, js)

    async def run():
        await h._publish("booking.requested", {"request_id": "r1"})
        await h._publish("booking.confirmed", {"request_id": "r1", "booking_id": "BK-1"})
        await h.flush()
        await h.flush()

    asyncio.run(run())
    assert [s for s, _ in js.delivered] == ["booking.requested", "booking.confirmed"]
    assert len({e["event_id"] for _, e in js.delivered}) == 2


def test_outbox_on_disk_survives_orchestrator_restart(store_target):
    db = store_target  # PostgreSQL, якщо задано TEST_POSTGRES_URL; інакше файл SQLite
    EventOutbox(db).add("booking.confirmed", b'{"event_id": "e1"}')  # перший процес записав і завершився

    rows = EventOutbox(db).pending()  # новий процес бачить чергу
    assert [(s, b) for _, s, b in rows] == [("booking.confirmed", b'{"event_id": "e1"}')]


def test_poison_event_goes_dead_and_does_not_block_the_queue():
    outbox = EventOutbox()
    js = FlakyJS(reject_subject="booking.bad")
    h = _hooks(outbox, js)

    async def run():
        await h._publish("booking.bad", {"x": 1})
        await h._publish("booking.requested", {"request_id": "r2"})
        for _ in range(MAX_ATTEMPTS + 1):
            await h.flush()

    asyncio.run(run())
    assert outbox.count("dead") == 1
    assert [s for s, _ in js.delivered] == ["booking.requested"]  # решта черги пішла далі
