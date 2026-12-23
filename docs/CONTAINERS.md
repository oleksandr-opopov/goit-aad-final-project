# Контейнери, образи, мережі і томи

Документ описує склад контейнерного стеку, образи, мережі, томи, конфігурацію і команди запуску. Вся конфігурація міститься в `compose.yaml` у корені репозиторію. Безпека контейнерів: [SECURITY.md](SECURITY.md) §7. Потоки між мережами: [DATAFLOW.md](DATAFLOW.md) §1.

## 1. Середовище виконання

| Рушій | Команда | Статус |
|---|---|---|
| Kiri Container Runtime 0.3.3 | `kiri compose up -d --build` | основне середовище, стек запущено повністю |
| Docker Compose | `docker compose up -d --build` | конфігурація перевірена через `docker compose config` |
| Podman | `podman compose up -d --build` | конфігурація перевірена через `podman compose config` |

Kiri визначає образи і контейнери так само, як Docker. Для перевірки образів використовується `kiri scan` (Grype). Назва проєкту compose: `fp-travel`.

## 2. Сервіси

| Сервіс | Образ або Dockerfile | Мережі | Порти | Пам'ять | Призначення |
|---|---|---|---|---|---|
| gateway | `fp-gateway:dev` (Rust) | `edge`, `internal` | `127.0.0.1:8000` | 128 МБ | публічний REST API, обмеження частоти, маскування |
| orchestrator | `fp-orchestrator:dev` (Python, FastAPI, LangGraph) | `internal`, `egress`, `obs` | `8100` внутрішній | 512 МБ | граф агентів, погодження, outbox |
| mcp-travel | `fp-mcp-travel:dev` (Python, FastMCP) | `internal`, `obs` | `8200` внутрішній | 512 МБ | інструменти MCP, ресурси, промпти |
| crew-agents | `fp-crew-agents:dev` (Python, CrewAI) | `internal`, `egress`, `obs` | `8300` внутрішній | 512 МБ | крю researcher і оцінка відгуків |
| weather-service | `fp-weather-service:dev` (Python, FastAPI) | `internal`, `egress` | `8700` внутрішній | 128 МБ | погода через Open-Meteo |
| partner-mock | `fp-partner-mock:dev` (Rust) | `internal` | `8400` внутрішній | 128 МБ | імітація партнера бронювань |
| records-service | `fp-records-service:dev` (Rust) | `internal` | `8500` внутрішній | 128 МБ | споживач подій, проєкція, адміністративні дані |
| feedback-service | `fp-feedback-service:dev` (Rust) | `internal` | `8600` внутрішній | 128 МБ | відгуки і оцінки |
| eval-runner | `fp-eval-runner:dev` (Python) | `internal`, `egress`, `obs` | немає | 512 МБ | оцінки і red-team, профіль `jobs` |
| chroma-db | `chromadb/chroma:1.5.9` | `internal` | `8000` внутрішній | 512 МБ | векторна база знань |
| nats | `nats:2.10-alpine` | `internal` | `4222`, `8222` внутрішні | 128 МБ | JetStream |
| records-db | `postgres:16-alpine` | `internal` | `5432` внутрішній | 256 МБ | PostgreSQL зі схемами `records`, `feedback`, `orchestrator` |
| langfuse-web | `langfuse/langfuse` | `obs`, `obs-data` | `127.0.0.1:3000` | не обмежено | веб-інтерфейс трасування |
| langfuse-worker | `langfuse/langfuse-worker` | `obs-data` | немає | не обмежено | фонова обробка трасування |
| langfuse-postgres | `postgres:17` | `obs-data` | немає | не обмежено | база Langfuse |
| langfuse-clickhouse | `clickhouse/clickhouse-server` | `obs-data` | немає | не обмежено | сховище спанів |
| langfuse-redis | `redis:7` | `obs-data` | немає | не обмежено | черга Langfuse |
| langfuse-minio | `chainguard/minio` | `obs-data` | немає | не обмежено | сховище подій Langfuse |

Внутрішні сервіси публікують порти лише всередині мережі (`expose`). З хоста доступні gateway (8000) і Langfuse (3000), обидва на `127.0.0.1`.

## 3. Образи

Один Dockerfile на кожен сервіс лежить у папці сервісу: `<назва>/Dockerfile`. Контекст збірки — корінь репозиторію (`context: .`), тож образ копіює з кореня спільні модулі (`guardrails.py`, `mas_langgraph.py`, `observability.py` тощо).

| Тип | Базовий образ | Особливість |
|---|---|---|
| Python-сервіси | `python:3.13-slim` | залежності з `requirements.txt` сервісу |
| Rust-сервіси | мінімальний образ Chainguard `glibc-dynamic` з фіксованим digest | бінарний файл у `/app`; процес від UID 10001 |
| eval-runner | Python 3.13 | має копію спільних модулів для оцінок |

Образи з тегом `:dev` збираються локально. Збірка окремого сервісу: `docker compose build <сервіс>`. Після зміни коду сервіс перезапускається: `docker compose up -d --no-deps --build <сервіс>`.

## 4. Мережі

| Мережа | Параметри | Сервіси |
|---|---|---|
| `edge` | звичайна мережа | gateway |
| `internal` | `internal: true` (без прямого виходу назовні) | усі сервіси застосунку |
| `egress` | звичайна мережа з виходом назовні | orchestrator, crew-agents, eval-runner, weather-service |
| `obs` | звичайна мережа для трасування | orchestrator, crew-agents, mcp-travel, eval-runner, langfuse-web |
| `obs-data` | `internal: true` | langfuse-web, langfuse-worker і сховища Langfuse |

## 5. Томи

| Том | Монтується в | Зміст |
|---|---|---|
| `agent-state` | orchestrator (`/data/state`) | файли стану, зокрема `agent_state.db` для локального запуску |
| `artifacts` | orchestrator (`/data/artifacts`) | `trajectory.json`, `approval_log.jsonl` |
| `chroma-data` | chroma-db | векторний індекс бази знань |
| `eval-results` | eval-runner | результати оцінок і red-team |
| `nats-data` | nats | сховище JetStream |
| `records-db-data` | records-db | дані PostgreSQL |
| `langfuse-postgres-data`, `langfuse-clickhouse-data`, `langfuse-clickhouse-logs`, `langfuse-minio-data`, `langfuse-redis-data` | сховища Langfuse | дані трасування |

Томи є іменованими. Bind-монти не використовуються, щоб не залежати від відображення UID у різних рушіях.

## 6. Конфігурація

Змінні читаються з `.env` у корені (шаблон: `.env.example`). Шаблон містить усі змінні, на які посилається `compose.yaml`. Секретні значення в шаблоні порожні.

| Група | Змінні |
|---|---|
| LLM | `LLM_PROVIDER`, `OPENCODE_API_KEY`, `OPENCODE_GO_MODEL`, `OPENCODE_CA_BUNDLE`, `GOOGLE_API_KEY`, `GEMINI_MODEL` |
| Трасування | `OBSERVABILITY`, `LANGFUSE_*`, `LANGSMITH_*` |
| Доступ | `GATEWAY_API_KEYS`, `ADMIN_API_KEYS`, `SERVICE_TOKEN`, `EVAL_API_KEY` |
| Ліміти | `MAX_STEPS`, `TIMEOUT_SEC`, `MAX_REPEATS`, `MAX_PLAN_STEPS`, `RECURSION_LIMIT`, `UPSTREAM_TIMEOUT_SEC`, `RATE_LIMIT_MAX`, `RATE_LIMIT_WINDOW_SEC`, `MAX_MESSAGE_CHARS` |
| Адреси сервісів | `NATS_URL`, `CHROMA_URL`, `PARTNER_MOCK_URL`, `CREW_AGENTS_URL`, `MCP_TRAVEL_URL`, `RECORDS_SERVICE_URL`, `FEEDBACK_SERVICE_URL` |
| База даних | `POSTGRES_USER`, `POSTGRES_DB`, `POSTGRES_PASSWORD`, `RECORDS_DB_PASSWORD`, `FEEDBACK_DB_PASSWORD`, `ORCH_DB_PASSWORD` |

## 7. Команди

```bash
docker compose up -d --build                         # запуск усього стеку
docker compose ps                                    # стан
docker compose logs -f orchestrator                  # журнал сервісу
docker compose restart gateway                       # перезапуск одного сервісу
docker compose --profile jobs run --rm eval-runner python evals.py
docker compose down                                  # зупинка без видалення томів
docker compose down -v                               # зупинка з видаленням томів (дані зникають)
```

Перевірка конфігурації без запуску: `docker compose config --quiet`.

## 8. Перевірки контейнерів

| Перевірка | Команда або джерело | Очікуваний результат |
|---|---|---|
| усі сервіси запущені | `docker compose ps` | статус `running`, для сервісів з перевіркою здоров'я — `healthy` |
| внутрішні порти закриті з хоста | спроба доступу до `8100`, `8200`, `8400`, `8500`, `8600`, `4222`, `5432` | немає відповіді |
| процес не від root | `docker compose exec orchestrator id -u` | `10001` |
| файлова система лише для читання | спроба запису в `/app` | відмова |
| привілеї обмежено | `docker inspect` поля `CapEff` | `0` |
| схеми БД ізольовані | запит з роллю служби до чужої схеми | `permission denied` |
| вразливості образів | `kiri scan --json <образ>` | звіт з переліком знахідок за базою Grype |

## 9. Альтернативні рушії

Стек є сумісним з Docker Compose і Podman Compose. Файл `compose.yaml` не містить специфічних для Kiri конструкцій. При переході на інший рушій змінюються лише команди запуску.
