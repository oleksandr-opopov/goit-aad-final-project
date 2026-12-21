"""Траєкторія MAS: кожен крок з полем agent_name (B1.4, T-003, T-209). PII маскується до запису (T-308).
"""

import json
import time
from pathlib import Path
from typing import Any

from guardrails import mask_value


class TrajectoryLogger:
    """Збирає події кроків і зберігає їх у JSON-файл (один файл на MAS)."""

    def __init__(self, path: str | Path = "artifacts/trajectory.json") -> None:
        self.path = Path(path)
        self.events: list[dict[str, Any]] = []

    def record(self, agent_name: str, thread_id: str, event: str, **data: Any) -> None:
        self.events.append(
            {
                "ts": time.time(),
                "agent_name": agent_name,
                "thread_id": thread_id,
                "event": event,
                **mask_value(data),
            }
        )

    def save(self) -> Path:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self.path.write_text(json.dumps(self.events, ensure_ascii=False, indent=2, default=str), encoding="utf-8")
        return self.path
