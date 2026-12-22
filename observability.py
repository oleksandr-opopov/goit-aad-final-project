"""Спостережуваність (T-401, E5.1, SEC-14): Langfuse self-hosted через OpenTelemetry.

OBSERVABILITY=none (за замовчуванням) — трасування вимкнено, жодних мережевих викликів.
OBSERVABILITY=langfuse — спани LangChain/LangGraph (OpenInference), CrewAI, HTTP між сервісами (httpx)
і FastAPI-ендпоїнти crew-agents надходять у Langfuse self-hosted: LANGFUSE_BASE_URL, LANGFUSE_PUBLIC_KEY,
LANGFUSE_SECRET_KEY. Перед експортом вміст спанів проходить mask_pii (mask_otel_spans): PII не виходить із процесу.

Ідентифікатори (session, thread, request, booking) не маскуються: 10-значний ідентифікатор інакше
хибно позначається як РНОКПП (Q-31).
"""

from __future__ import annotations

import inspect
import os
import re
from collections.abc import Callable, Iterable
from functools import wraps
from typing import Any, TypeVar

from opentelemetry import trace as otel_trace

from guardrails import mask_pii

F = TypeVar("F", bound=Callable[..., Any])
MODES = ("langfuse", "none")
REQUIRED_ENV = ("LANGFUSE_BASE_URL", "LANGFUSE_PUBLIC_KEY", "LANGFUSE_SECRET_KEY")
INSTRUMENTS = ("langchain", "crewai", "httpx")

# Ключі атрибутів, де лежить вміст (вхід, вихід, повідомлення, промпти, аргументи, метадані)
_CONTENT_KEY = re.compile(r"input|output|message|content|prompt|completion|argument|result|text|query|metadata", re.I)
# Ідентифікатори не маскуються
_ID_KEY = re.compile(r"session|thread|request|booking|feedback|\.id$", re.I)
_TRACER_NAME = "fp-travel"


def _should_export_span(span: Any) -> bool:
    """Типові правила Langfuse + власний трейсер застосунку (спани з @trace)."""
    from langfuse import is_default_export_span

    scope = getattr(span, "instrumentation_scope", None)
    return is_default_export_span(span) or (scope is not None and scope.name == _TRACER_NAME)
_state: dict[str, Any] = {"client": False, "instrumented": set()}


def mode() -> str:
    m = os.getenv("OBSERVABILITY", "none").strip().lower() or "none"
    if m not in MODES:
        raise ValueError(f"OBSERVABILITY={m!r}; дозволено: {', '.join(MODES)}")
    return m


def _mask_span_attributes(attributes: dict[str, Any]) -> dict[str, str]:
    """Повертає лише ті атрибути вмісту, у яких знайдено PII, уже замасковані."""
    replacements: dict[str, str] = {}
    for key, value in attributes.items():
        if not isinstance(value, str) or not _CONTENT_KEY.search(key) or _ID_KEY.search(key):
            continue
        masked, found = mask_pii(value)
        if found:
            replacements[key] = masked
    return replacements


def mask_otel_spans(*, params: Any) -> Any:
    """Hook Langfuse SDK (виконується під час експорту): маскує PII у вмісті спанів."""
    from langfuse.types import MaskOtelSpansResult, OtelSpanPatch

    patches = {}
    for identifier, span in params.spans.items():
        replacements = _mask_span_attributes(dict(span.attributes))
        if replacements:
            patches[identifier] = OtelSpanPatch(set_attributes=replacements)
    return MaskOtelSpansResult(span_patches=patches) if patches else None


def _instrument(name: str) -> None:
    if name in _state["instrumented"]:
        return
    if name == "langchain":
        from openinference.instrumentation.langchain import LangChainInstrumentor

        LangChainInstrumentor().instrument()
    elif name == "crewai":
        from openinference.instrumentation.crewai import CrewAIInstrumentor

        CrewAIInstrumentor().instrument(skip_dep_check=True, use_event_listener=True)
    elif name == "httpx":
        from opentelemetry.instrumentation.httpx import HTTPXClientInstrumentor

        HTTPXClientInstrumentor().instrument()
    else:
        raise ValueError(f"невідома інструментація: {name!r}; дозволено: {', '.join(INSTRUMENTS)}")
    _state["instrumented"].add(name)


def configure(instrument: Iterable[str] = ("langchain", "httpx")) -> str:
    """Для langfuse створює клієнт з маскуванням і вмикає інструментації. Без ключів — помилка, а не тиха втрата трас."""
    m = mode()
    if m == "langfuse":
        missing = [v for v in REQUIRED_ENV if not os.getenv(v, "").strip()]
        if missing:
            raise RuntimeError(f"OBSERVABILITY=langfuse, але порожні: {', '.join(missing)} (перевірте .env)")
        if not _state["client"]:
            from langfuse import Langfuse

            # should_export_span: за замовчуванням Langfuse пропускає лише свій трейсер і GenAI/LLM-інструментації,
            # тож власні спани @trace (MCP, crew, LLM-виклики поза LangChain) інакше відкидались мовчки.
            Langfuse(mask_otel_spans=mask_otel_spans, should_export_span=_should_export_span)  # реєструє глобальний TracerProvider з маскуванням
            _state["client"] = True
        for name in instrument:
            _instrument(name)
    return m


def instrument_fastapi(app: Any) -> None:
    """Для langfuse: серверні спани FastAPI і прийом traceparent від orchestrator."""
    if mode() != "langfuse":
        return
    from opentelemetry.instrumentation.fastapi import FastAPIInstrumentor

    FastAPIInstrumentor.instrument_app(app)


def trace(name: str, run_type: str = "tool") -> Callable[[F], F]:
    """Декоратор для кроків поза LangChain (MCP-виклик, крю, LLM-виклик).

    Без OBSERVABILITY=langfuse TracerProvider не налаштовано, тому OpenTelemetry повертає no-op спани.
    Рішення про вмикання приймає configure(), тож декоратор не залежить від порядку імпортів.
    """
    kind = run_type.upper()

    def deco(fn: F) -> F:
        tracer = otel_trace.get_tracer(_TRACER_NAME)
        attributes = {"openinference.span.kind": kind}
        if inspect.iscoroutinefunction(fn):

            @wraps(fn)
            async def awrapper(*args: Any, **kwargs: Any) -> Any:
                with tracer.start_as_current_span(name, attributes=attributes):
                    return await fn(*args, **kwargs)

            return awrapper  # type: ignore[return-value]

        @wraps(fn)
        def wrapper(*args: Any, **kwargs: Any) -> Any:
            with tracer.start_as_current_span(name, attributes=attributes):
                return fn(*args, **kwargs)

        return wrapper  # type: ignore[return-value]

    return deco
