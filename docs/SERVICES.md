# Сервіси

Каталог сервісів стеку: мова, технології, порт, сховище, зв'язки. Залежності описано у файлах `requirements.txt` сервісів і `Cargo.toml` Rust-сервісів.

## 1. Сервіси агентів (Python)

| Сервіс | Порт | Технології | Функція | Сховище | Зв'язки |
|---|---|---|---|---|---|
| orchestrator | 8100 | Python 3.13, FastAPI, LangGraph, LangChain, langgraph-checkpoint-postgres, psycopg | граф MAS, HITL, outbox, трасування | PostgreSQL, схема `orchestrator` | приймає запити від gateway; викликає mcp-travel, crew-agents, partner-mock; публікує події через outbox; мережі `internal`, `egress`, `obs` |
| mcp-travel | 8200 | Python 3.13, FastMCP (`mcp` 1.30), клієнт ChromaDB | MCP-сервер: 5 tools, 2 resources, 2 prompts | ChromaDB (`travel_kb`) | приймає виклики від orchestrator і eval-runner |
| crew-agents | 8300 | Python 3.13, FastAPI, CrewAI 1.15.54 | крю `researcher` (retriever, verifier) і `quality` (analyst, arbiter) | немає | приймає від orchestrator і feedback-service; викликає mcp-travel |
| weather-service | 8700 | Python 3.13, FastAPI, httpx | погода: геокодування і прогноз Open-Meteo, кеш 15 хвилин | пам'ять процесу | приймає від mcp-travel; мережі `internal` і `egress` |
| eval-runner | немає | Python 3.13, langchain, httpx | прогони `evals.py`, `red_team.py`, `eval_w5b.py` | том `eval-results` | викликає gateway (через HTTP) або pipeline (у процесі) |

## 2. Сервіси шлюзу, даних і подій (Rust)

| Сервіс | Порт | Технології | Функція | Сховище | Зв'язки |
|---|---|---|---|---|---|
| gateway | 8000 (лише 127.0.0.1) | Rust, axum 0.8, reqwest, tokio | публічний вхід, ключі, guards, rate limit, адмін-API для консолі | немає | приймає від клієнтів; викликає orchestrator, records-service (адмін-читання і дії консолі), feedback-service |
| records-service | 8500 | Rust, axum 0.8, sqlx 0.9, async-nats | проєкція подій: бронювання, платежі, аудит, клієнти, база знань, журнал пошуку, ролі консолі | PostgreSQL, схема `records` | споживає NATS `TRAVEL`, `QUALITY`, `AUDIT`; приймає HTTP від gateway |
| feedback-service | 8600 | Rust, axum 0.8, sqlx 0.9, async-nats, reqwest | відгуки, оцінка якості, публікація подій | PostgreSQL, схема `feedback` | викликає crew-agents (quality); публікує `feedback.submitted` і `quality.scored` |
| partner-mock | 8400 | Rust, axum 0.8, tokio | імітація партнера: бронювання, оплата, верифікація, відстеження | пам'ять процесу | приймає від orchestrator; публікує `payment.status.changed` |
| shared | бібліотека | Rust | конверт подій, клієнт NATS, маскування PII, авторизація, перевірка здоров'я | немає | використовують gateway, records-service, feedback-service, partner-mock |

## 3. Інфраструктура (образи без власного коду)

| Сервіс | Образ | Функція |
|---|---|---|
| records-db | `postgres:16-alpine` | сховище операцій: схеми `records`, `feedback`, `orchestrator`; окремі ролі для кожного сервісу |
| nats | `nats:2.10-alpine` | брокер подій JetStream |
| chroma-db | `chromadb/chroma:1.5.9` | векторна база знань для RAG |
| langfuse-web, langfuse-worker | образи Langfuse | трасування агентів і інтерфейс |
| langfuse-postgres, langfuse-clickhouse, langfuse-redis, langfuse-minio | образи Langfuse | сховища Langfuse |

## 4. Потоки подій і даних

| Потік | Шлях |
|---|---|
| Бронювання | gateway → orchestrator (HITL) → partner-mock → outbox orchestrator → NATS `booking.*` і `verification.*` → records-service |
| Оплата | partner-mock → NATS `payment.status.changed` → records-service |
| Відгук | gateway → feedback-service → crew-agents (quality) → NATS `quality.scored` → records-service |
| База знань | orchestrator → mcp-travel (`search_knowledge`) → ChromaDB; адміністратор змінює статті через records-service і синхронізує індекс |
| Аудит | orchestrator → outbox → NATS `audit.event` → records-service (`audit_events`) |

Деталі подій: [PROTOCOLS.md](PROTOCOLS.md) §10.
