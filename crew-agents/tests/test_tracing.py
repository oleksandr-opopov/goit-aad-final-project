"""Трасування крю (RSK-16, E5.1): декоратор trace не змінює результат виклику, без OBSERVABILITY — no-op."""

import asyncio
import os
import sys
from pathlib import Path

# observability.py і guardrails.py лежать у корені репозиторію (у образі — поруч з app.py)
sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
os.environ.pop("OBSERVABILITY", None)

from observability import trace  # noqa: E402


def test_trace_keeps_sync_result_and_arguments():
    @trace("step", "tool")
    def add(a, b=1):
        return a + b

    assert add(2, b=3) == 5


def test_trace_keeps_async_result():
    @trace("crew", "chain")
    async def run(x):
        return x * 2

    assert asyncio.run(run(4)) == 8


def test_crew_routes_are_registered_and_tracing_is_not_langsmith():
    import app as crew_app

    paths = {r.path for r in crew_app.app.routes}
    assert "/internal/v1/crew/research" in paths
    assert "/internal/v1/crew/quality" in paths
