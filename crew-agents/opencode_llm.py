"""LLM-адаптер CrewAI поверх OpenAI-сумісного endpoint OpenCode Go (T-220, RSK-11).

Чому не стандартний LLM(is_litellm=True): LiteLLM для OpenCode Go відправляє Claude-моделі в
anthropic-messages і додає поле `name` у повідомлення tool, а сервер його відхиляє
("anthropic-messages cannot preserve named conversation participants"). Адаптер звертається до
endpoint напряму через OpenAI SDK, тож формат повідомлень повністю наш.

Контракт CrewAI: з tools модель повертає список викликів {id, type, function{name, arguments}};
виконання tools і історію веде CrewAI. Без tool calls повертається текст відповіді.
"""

from __future__ import annotations

import os
import uuid
from pathlib import Path
from typing import Any

import httpx
from crewai.llms.base_llm import BaseLLM
from langsmith import traceable
from openai import OpenAI
from pydantic import PrivateAttr

OPENCODE_BASE_URL = "https://opencode.ai/inference/go/openai/v1"


def _ca_verify() -> bool | str:
    """RSK-03: OPENCODE_CA_BUNDLE — PEM з коренем корпоративного CA; перевірка не вимикається."""
    path = os.getenv("OPENCODE_CA_BUNDLE", "").strip()
    if not path:
        return True
    if not Path(path).is_file():
        raise FileNotFoundError(f"OPENCODE_CA_BUNDLE: файл не знайдено: {path}")
    return path


def _normalize(messages: Any) -> list[dict[str, Any]]:
    if isinstance(messages, str):
        return [{"role": "user", "content": messages}]
    out: list[dict[str, Any]] = []
    for m in messages:
        msg = dict(m)
        if msg.get("role") == "tool":
            msg.pop("name", None)  # сервер OpenCode Go не приймає name у tool-повідомленнях
        out.append(msg)
    return out


class OpenCodeLLM(BaseLLM):
    """Chat completions з нативними tool calls і заголовком сесії x-opencode-session."""

    max_tokens: int = 1024
    api_key: str = ""
    base_url: str = OPENCODE_BASE_URL
    _client: Any = PrivateAttr(default=None)

    def __init__(self, model: str, api_key: str, base_url: str = OPENCODE_BASE_URL, max_tokens: int = 1024,
                 client: Any = None, **kwargs: Any) -> None:
        super().__init__(model=model, api_key=api_key, base_url=base_url, max_tokens=max_tokens, **kwargs)
        self._client = client or OpenAI(
            base_url=base_url,
            api_key=api_key,
            default_headers={"x-opencode-session": str(uuid.uuid4())},  # Go вимагає заголовок сесії
            max_retries=2,
            timeout=120,
            http_client=httpx.Client(verify=_ca_verify(), timeout=120),  # RSK-03: корпоративний CA з OPENCODE_CA_BUNDLE
        )

    def supports_function_calling(self) -> bool:
        return True

    def call(self, messages, tools=None, callbacks=None, available_functions=None,
             from_task=None, from_agent=None, response_model=None):
        kwargs: dict[str, Any] = {
            "model": self.model,
            "messages": _normalize(messages),
            "temperature": 0,
            "max_tokens": self.max_tokens,
        }
        if tools:
            kwargs["tools"] = tools
        # Кожен виклик моделі — окремий LLM-run у LangSmith (RSK-16); без трасування — той самий виклик
        chat = traceable(name="opencode_chat", run_type="llm")(self._client.chat.completions.create)
        resp = chat(**kwargs)
        msg = resp.choices[0].message
        if msg.tool_calls:
            return [
                {"id": tc.id, "type": "function",
                 "function": {"name": tc.function.name, "arguments": tc.function.arguments}}
                for tc in msg.tool_calls
            ]
        return msg.content or ""

    def get_context_window_size(self) -> int:
        return 200_000
