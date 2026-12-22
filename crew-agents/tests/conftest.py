"""Тести crew-agents: observability.py і guardrails.py лежать у корені репозиторію (в образі — поруч з app.py)."""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

import os  # noqa: E402

os.environ["OBSERVABILITY"] = "none"  # тести офлайн: трасування не відправляється (GEN-07)
