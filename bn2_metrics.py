"""BN2.2: збирає виміряні метрики обох варіантів MAS для таблиці в README §9.

Що міряємо:
  - LOC: рядки файлу оркестрації (усі рядки і рядки без порожніх і без коментарів);
  - токени: сума total_tokens по LLM-запусках проєкту LangSmith (проєкти, де крутили той самий набір запитів);
  - запуски LLM, помилки, середня тривалість кореневого запуску.
Запис: artifacts/bn2_metrics.json. Запуск: .venv/bin/python bn2_metrics.py (потрібен LANGSMITH_API_KEY у .env).
"""

from __future__ import annotations

import json
from pathlib import Path
from statistics import mean

from dotenv import load_dotenv
from langsmith import Client

ROOT = Path(__file__).resolve().parent
FILES = {"langgraph": ROOT / "mas_langgraph.py", "crewai": ROOT / "mas_crewai.py"}
PROJECTS = {"langgraph": "fp-travel-langgraph-bn2", "crewai": "fp-travel-crewai-bn2"}
OUT = ROOT / "artifacts" / "bn2_metrics.json"


def loc(path: Path) -> dict[str, int]:
    lines = path.read_text(encoding="utf-8").splitlines()
    code = [ln for ln in lines if ln.strip() and not ln.strip().startswith("#")]
    return {"lines_total": len(lines), "lines_code": len(code)}


def tokens(client: Client, project: str) -> dict:
    llm = list(client.list_runs(project_name=project, run_type="llm"))
    roots = list(client.list_runs(project_name=project, is_root=True))
    durations = [(r.end_time - r.start_time).total_seconds() for r in roots if r.end_time and r.start_time]
    return {
        "root_runs": len(roots),
        "llm_calls": len(llm),
        "tokens_total": sum(r.total_tokens or 0 for r in llm),
        "tokens_prompt": sum(r.prompt_tokens or 0 for r in llm),
        "tokens_completion": sum(r.completion_tokens or 0 for r in llm),
        "errors_root": sum(1 for r in roots if r.error),
        "mean_root_seconds": round(mean(durations), 2) if durations else None,
    }


def main() -> None:
    load_dotenv(ROOT / ".env")
    client = Client()
    report = {fw: {"file": FILES[fw].name, **loc(FILES[fw]), "langsmith_project": PROJECTS[fw],
                   **tokens(client, PROJECTS[fw])} for fw in FILES}
    OUT.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps(report, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
