# HW3: мультиагентна система для подорожей (туризм)

> Статус: каркас репозиторію (W0). Код, запуск і результати з'являться у хвилях W1–W6.

## Структура

- **Ядро курсу** (артефакти ТЗ; розміщення в монорепо — Q-07): `mas_langgraph.py`, `mcp_server.py`, `tools_legacy.py`, `trajectory_logger.py`, `guardrails.py`, `hitl.py`, `observability.py`, `evals.py`, `red_team.py`, `mas_crewai.py` (бонус), тести `test_mcp_server.py` і `tests/`.
- **Мікросервіси**, кожен у своїй папці: `gateway`, `orchestrator`, `mcp-travel`, `eval-runner`; `crew-agents` — за рішенням Q-08.
- **Контейнери:** один `compose.yaml` для Docker, Podman або Kiri (W5).
- **Документація:** `docs/`. Індекс: [docs/README.md](docs/README.md). Стан задач: [docs/TASKS.md](docs/TASKS.md). Покриття вимог і відкриті питання: [docs/COVERAGE.md](docs/COVERAGE.md).
