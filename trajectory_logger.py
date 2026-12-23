"""Траєкторія MAS: кожен крок з полем agent_name (B1.4, T-003, T-209). PII маскується до запису (T-308).
"""

import json
import logging
import time
from pathlib import Path
from typing import Any

from guardrails import mask_value

log = logging.getLogger("orchestrator.trajectory")


class TrajectoryLogger:
    """Збирає події кроків і зберігає їх у JSON-файл (один файл на MAS). Q-20: подвійно пише в PostgreSQL, якщо є store."""

    def __init__(self, path: str | Path = "artifacts/trajectory.json", store: Any = None, model: str = "",
                 audit: Any = None) -> None:
        self.path = Path(path)
        self.events: list[dict[str, Any]] = []
        self.store = store  # PostgresTrajectoryStore або None
        self.model = model  # назва моделі LLM; дозволяє рахувати події окремо для кожної моделі
        self.audit = audit  # AuditSink або None: кроки, що входять в аудит, стають подіями для адміністратора

    def record(self, agent_name: str, thread_id: str, event: str, **data: Any) -> None:
        row = {
            "ts": time.time(),
            "agent_name": agent_name,
            "thread_id": thread_id,
            "event": event,
            "model": self.model,
            **mask_value(data),
        }
        self.events.append(row)
        if self.store is not None:
            try:
                self.store.write(row)
            except Exception as exc:  # запис у БД не має зупиняти граф
                log.warning("запис траєкторії в PostgreSQL не вдався: %s", type(exc).__name__)
        if self.audit is not None:
            try:
                self.audit.record_trajectory(row)
            except Exception as exc:  # аудит не має зупиняти граф
                log.warning("аудит не записано: %s", type(exc).__name__)

    def save(self) -> Path:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self.path.write_text(json.dumps(self.events, ensure_ascii=False, indent=2, default=str), encoding="utf-8")
        return self.path
