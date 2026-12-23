"""Аудит: маппінг кроків траєкторії в дії, конверт audit.event і розділення черги outbox між релеями."""

import json

from audit_sink import AuditSink, map_step
from event_outbox import EventOutbox


def test_map_step_keeps_audited_steps_and_drops_others():
    assert map_step({"event": "tool_call", "agent_name": "booker", "tool": "book_hotel"})["action"] == "tool.call"
    assert map_step({"event": "llm_call"}) is None


def test_approval_decision_is_attributed_to_approver():
    row = {"event": "approval_decided", "decision": "approve", "approver_id": "u-op", "reason": "ок",
           "recalculated": False, "ignored_fields": []}
    mapped = map_step(row)
    assert mapped["actor_type"] == "approver"
    assert mapped["actor_id"] == "u-op"
    assert mapped["action"] == "approval.approve"
    assert mapped["details"]["reason"] == "ок"


def test_emit_carries_client_and_queue_is_split_by_subject():
    outbox = EventOutbox()  # пам'ять: SQLite ":memory:"
    sink = AuditSink("nats://unused", outbox)
    sink.bind_client("ses_1", "sim-client-001")
    sink.record_trajectory({"event": "booking_created", "agent_name": "booker", "thread_id": "ses_1",
                            "booking_id": "BK-1"})
    rows = outbox.pending(only="audit.event")
    assert len(rows) == 1
    body = json.loads(rows[0][2])
    assert body["type"] == "audit.event"
    assert body["data"]["client_id"] == "sim-client-001"
    assert body["data"]["booking_id"] == "BK-1"
    assert body["data"]["session_id"] == "ses_1"
    # релей бронювань не бере події аудиту, і навпаки
    assert outbox.pending(skip="audit.event") == []
