"""Researcher-крю CrewAI (W2b, USR-10, AGENTS §13).

Два агенти в послідовному процесі:
  retriever  — викликає search_knowledge (MCP) і збирає фрагменти з doc_id;
  verifier   — без tools; формує відповідь лише з наявних фрагментів або НЕМАЄ_ДАНИХ.
Делегування вимкнено. Ліміт кроків агента — max_iter (як max_steps, AGENTS §13).
"""

from __future__ import annotations

import json
from collections.abc import Callable
from typing import Any

from crewai import Agent, Crew, Process, Task
from crewai.tools import BaseTool
from langsmith import traceable
from pydantic import Field

NO_DATA = "НЕМАЄ_ДАНИХ"
MAX_ITER = 10  # AGENTS §11 max_steps

# search_fn(query_en, top_k) -> [{"doc_id": str, "text": str}, ...]
SearchFn = Callable[[str, int], list[dict[str, Any]]]


class SearchKnowledgeTool(BaseTool):
    """Обгортка над MCP-tool search_knowledge. Записує doc_id, щоб відповідь мала джерела."""

    name: str = "search_knowledge"
    description: str = (
        "Шукає документи бази знань подорожей. Аргумент query — англійською, ключові слова. "
        "Повертає JSON зі списком фрагментів {doc_id, text}."
    )
    search_fn: Any = Field(default=None, exclude=True)
    sources: list[str] = Field(default_factory=list)
    calls: int = 0

    def _run(self, query: str) -> str:
        self.calls += 1
        hits = self.search_fn(query, 3)
        self.sources.extend(h["doc_id"] for h in hits)
        return json.dumps(hits, ensure_ascii=False) if hits else "Документів не знайдено."


def has_non_latin(text: str) -> bool:
    """True, якщо в тексті є літери поза ASCII (кирилиця тощо): такий запит треба перекласти."""
    return any(c.isalpha() and ord(c) > 127 for c in text)


def to_english_query(query: str, llm: Any) -> str:
    """Переклад запиту англійською перед пошуком (AGENTS §6, RSK-04). Англійський запит іде без змін.

    Без перекладу Retriever інколи шукав українським текстом і отримував 0 попадань (SC-03, Q-28).
    Помилка LLM не ковтається: researcher_crew впаде, endpoint відповість 503 (ARCH-10).
    """
    if not has_non_latin(query):
        return query
    out = llm.call([
        {"role": "system", "content": "Translate the user's travel question into English. "
                                      "Output only the translation, no quotes, no comments."},
        {"role": "user", "content": query},
    ])
    text = str(out).strip()
    if not text:
        raise ValueError("empty translation")
    return text


def build_crew(llm: Any, search_fn: SearchFn, query: str, query_en: str | None = None) -> tuple[Crew, SearchKnowledgeTool]:
    query_en = query_en or query
    tool = SearchKnowledgeTool(search_fn=search_fn)
    retriever = Agent(
        role="Retriever",
        goal="Знайти в базі знань документи, що відповідають запиту",
        backstory="Ти шукаєш лише через tool search_knowledge і не додаєш знань від себе.",
        tools=[tool],
        llm=llm,
        allow_delegation=False,
        max_iter=MAX_ITER,
        verbose=False,
    )
    verifier = Agent(
        role="Verifier",
        goal="Перевірити, що відповідь спирається на знайдені фрагменти",
        backstory="Ти відповідаєш лише з наданих фрагментів і не вигадуєш фактів.",
        llm=llm,
        allow_delegation=False,
        max_iter=MAX_ITER,
        verbose=False,
    )
    find = Task(
        description=(
            f"Виклич search_knowledge один раз; аргумент query має бути рівно такий (англійською): «{query_en}». "
            "Не створюй фрагменти самостійно і не коментуй результат. Поверни результат tool дослівно."
        ),
        expected_output="Дослівний результат search_knowledge (JSON-масив {doc_id, text}) або рядок «Документів не знайдено».",
        agent=retriever,
    )
    answer = Task(
        description=(
            f"Дай коротку відповідь українською на питання: {query}. Використовуй лише фрагменти з попереднього "
            f"кроку, посилайся на doc_id. Якщо фрагментів немає або вони не стосуються питання, відповідь рівно: {NO_DATA}."
        ),
        expected_output=f"Відповідь з посиланнями на doc_id або {NO_DATA}.",
        agent=verifier,
        context=[find],
    )
    crew = Crew(
        agents=[retriever, verifier],
        tasks=[find, answer],
        process=Process.sequential,
        verbose=False,
        memory=False,
        cache=False,
    )
    return crew, tool


@traceable(name="researcher_crew", run_type="chain")  # AD-11, RSK-16
def researcher_crew(query: str, llm: Any, search_fn: SearchFn) -> dict[str, Any]:
    query_en = to_english_query(query, llm)
    crew, tool = build_crew(llm, search_fn, query, query_en)
    result = crew.kickoff()
    answer = str(getattr(result, "raw", result)).strip()
    sources = [{"doc_id": d} for d in dict.fromkeys(tool.sources)]
    return {
        "answer": answer,
        "sources": sources,
        "tools_called": ["search_knowledge"] if tool.calls else [],
    }
