"""Клієнт orchestrator до crew-agents (P-10, PROTOCOLS §3.1, T-222).

Помилка або тайм-аут крю не має призводити до вигадування відповіді: researcher отримує
ResearchUnavailable і повертає stop_reason=error (ARCH-10).
"""

from __future__ import annotations

from typing import Any

import httpx
from langsmith.run_helpers import get_current_run_tree

CREW_PATH = "/internal/v1/crew/research"


class ResearchUnavailable(RuntimeError):
    """Крю недоступне, повернуло помилку або минув тайм-аут."""


def make_research_fn(base_url: str, token: str, timeout: float = 120.0, transport: httpx.AsyncBaseTransport | None = None):
    """Повертає асинхронну функцію research(query, thread_id) -> {answer, sources, tools_called}."""

    async def research(query: str, thread_id: str) -> dict[str, Any]:
        try:
            headers = {"Authorization": f"Bearer {token}"}
            run = get_current_run_tree()  # трасування: крю стає дочірнім кроком researcher у LangSmith
            if run is not None:
                headers.update(run.to_headers())
            async with httpx.AsyncClient(base_url=base_url, timeout=timeout, transport=transport) as client:
                resp = await client.post(
                    CREW_PATH,
                    json={"query": query, "thread_id": thread_id},
                    headers=headers,
                )
        except httpx.HTTPError as exc:
            raise ResearchUnavailable(f"мережева помилка: {exc}") from exc
        if resp.status_code != 200:
            raise ResearchUnavailable(f"crew-agents відповів {resp.status_code}")
        return resp.json()

    return research
