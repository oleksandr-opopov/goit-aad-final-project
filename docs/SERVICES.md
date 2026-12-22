# Сервіси: мова, технології, роль

Дата: 2026-12-22. Джерело: `compose.yaml`, `Cargo.toml`, `requirements*.txt`, `Dockerfile` кожного сервісу.

**Правило вибору мови (уточнення замовника, 2026-12-22).** Агенти пишемо на Python: оркестрація LangGraph, MCP-сервер, CrewAI-крю, оцінки. Сервіси, бекенд, події, підписки і міжсервісні інтеграції можуть бути на будь-якій мові. Rust використано для шлюзу і сервісів даних. Це закриває питання Q-10.

## 1. Агенти (Python)

| Сервіс | Порт | Мова і технології | Що робить | Сховище | Зв'язок |
|---|---|---|---|---|---|
| `orchestrator` | 8100 (internal) | Python 3.13, FastAPI, LangGraph 1.3.5, langchain 1.7.1, langchain-openai, langgraph-checkpoint-postgres 3.3.0, psycopg 3.3.10 | Супервізор і агенти planner, booker, researcher, general; HITL через `interrupt`/`Command(resume=...)` | PostgreSQL, схема `orchestrator`: checkpoints і outbox. SQLite лише для тестів | HTTP від gateway; MCP-клієнт до `mcp-travel`; HTTP до `crew-agents` і `partner-mock`; NATS (через outbox) |
| `mcp-travel` | 8200 (internal) | Python 3.13, FastMCP (`mcp` 1.30.0), chromadb-клієнт 1.5.9 | MCP-сервер: 5 tools, 2 resources, 2 prompts | ChromaDB через `CHROMA_URL` | Викликається з `orchestrator` і `eval-runner` по MCP (streamable-http) |
| `crew-agents` | 8300 (internal) | Python 3.13, FastAPI, CrewAI 1.15.54, адаптер `OpenCodeLLM` (BaseLLM) | Два крю: `researcher` (Retriever, Verifier; `POST /internal/v1/crew/research`, Q-08) і `quality` (Analyst, Arbiter; `POST /internal/v1/crew/quality`) | немає (без стану) | HTTP від `orchestrator` (research) і `feedback-service` (quality) |
| `eval-runner` | — (job, профіль `jobs`) | Python 3.13, langchain 1.7.1, langsmith 0.18.2, httpx; образ `eval-runner/Dockerfile`, код у корені: `evals.py`, `red_team.py`, `eval_w5b.py` | SC-01…SC-07 evals і RT-01…RT-06 red-team; звіти JSON | файли `artifacts/` | `evals.py` і `red_team.py` ідуть через `gateway_pipeline` (у процесі, не через HTTP gateway); `eval_w5b.py` — HTTP до `gateway` |

Допоміжний Python-код у корені (`mas_langgraph.py`, `hitl.py`, `guardrails.py`, `event_outbox.py`, `checkpointing.py`, `knowledge_base.py`) використовується `orchestrator` і `mcp-travel`. Окремий `mas_crewai.py` — бонус BN2.

## 2. Сервіси даних, шлюз і події (Rust)

| Сервіс | Порт | Мова і технології | Що робить | Сховище | Зв'язок |
|---|---|---|---|---|---|
| `gateway` | 8000 (`127.0.0.1` на хості) | Rust, axum 0.8, reqwest 0.13, tokio, serde | Публічна точка входу: X-API-Key, input/output guard, rate limit, проксі до `orchestrator` | немає | HTTP від клієнта; HTTP до `orchestrator` |
| `records-service` | 8500 (internal) | Rust, axum 0.8, sqlx 0.9 (PostgreSQL), async-nats 0.53, tokio | Проєкція бронювань і платежів; дедуплікація подій за `event_id` | PostgreSQL, схема `records` (`bookings`, `payments`, `events_seen`, …) | споживає NATS JetStream `TRAVEL`/`QUALITY`; HTTP від `orchestrator` |
| `feedback-service` | 8600 (internal) | Rust, axum 0.8, sqlx 0.9 (PostgreSQL), async-nats 0.53, reqwest | Відгуки і оцінки якості; статуси `submitted`, `event_pending`, `quality_pending`, `scored` | PostgreSQL, схема `feedback` | NATS: публікує `feedback.submitted` і `quality.scored` (споживача в сервісі немає); HTTP до `crew-agents` (quality-крю); HTTP від `gateway` |
| `partner-mock` | 8400 (internal) | Rust, axum 0.8, tokio, serde | Імітація партнерського API бронювання, оплати і верифікації | пам'ять процесу | HTTP від `orchestrator` |
| `shared` | — (бібліотека) | Rust, async-nats 0.53, serde, tokio | Спільні типи подій і клієнт NATS (крейт `fp-shared`) | — | — |

## 3. Інфраструктура (образи без власного коду)

| Сервіс | Образ | Роль |
|---|---|---|
| `records-db` | `postgres:16-alpine` | Основне сховище операцій: схеми `records`, `feedback`, `orchestrator`; ролі `records_svc`, `feedback_svc`, `orchestrator_svc` |
| `nats` | `nats:2.10-alpine` | Брокер подій, JetStream (стріми `TRAVEL`, `QUALITY`) |
| `chroma-db` | `chromadb/chroma:1.5.9` | Векторна база для knowledge base (колекція `travel_kb`) |

## 4. Потоки подій і даних

- Бронювання: `gateway` → `orchestrator` (HITL) → `partner-mock` → `orchestrator.outbox` → NATS `booking.*` / `verification.*` → `records-service` (`records.bookings`).
- Відгуки: `gateway` → `feedback-service` → `crew-agents` (quality-крю) → NATS `quality.scored` → `records-service` (стрім `QUALITY`).
- Знання: `orchestrator` → `mcp-travel` (`search_knowledge`) → ChromaDB.
- Оцінка: `evals.py` і `red_team.py` ідуть через `gateway_pipeline`; трасування всіх агентів і крю — LangSmith (`fp-travel-mas`).

## 5. Що змінилося відносно початкового плану

- Рекомендація Q-10 була «лише Python», а фактично gateway і сервіси даних написані на Rust. Уточнення замовника (мова сервісів вільна, агенти на Python) узгоджує це з вимогами; Q-10 закрито.
- Стан оркестратора переведено з SQLite на PostgreSQL (див. Q-19).
