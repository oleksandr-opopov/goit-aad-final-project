"""Спостережуваність (T-401, E5.1, SEC-14): LangSmith або none.

OBSERVABILITY=none (за замовчуванням) — трасування вимкнено, жодних мережевих викликів.
OBSERVABILITY=langsmith — LANGSMITH_TRACING=true; потрібен LANGSMITH_API_KEY (ключ користувач додасть пізніше, Q-14).
"""

import os
from typing import Callable, TypeVar

from langsmith import traceable

F = TypeVar("F", bound=Callable)
MODES = ("langsmith", "none")


def mode() -> str:
    m = os.getenv("OBSERVABILITY", "none").strip().lower() or "none"
    if m not in MODES:
        raise ValueError(f"OBSERVABILITY={m!r}; дозволено: {', '.join(MODES)}")
    return m


def configure() -> str:
    """Виставляє LANGSMITH_TRACING за OBSERVABILITY. Для langsmith без ключа — помилка, а не тиха втрата трас."""
    m = mode()
    if m == "langsmith" and not os.getenv("LANGSMITH_API_KEY"):
        raise RuntimeError("OBSERVABILITY=langsmith, але LANGSMITH_API_KEY порожній у .env")
    os.environ["LANGSMITH_TRACING"] = "true" if m == "langsmith" else "false"
    return m


def trace(name: str, run_type: str = "tool") -> Callable[[F], F]:
    """Декоратор для кроків поза LangChain (MCP-виклик). Без OBSERVABILITY=langsmith — no-op."""
    return traceable(name=name, run_type=run_type)  # type: ignore[return-value]
