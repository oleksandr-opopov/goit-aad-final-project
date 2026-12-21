# Контейнери на Kiri

Документ описує контейнери системи, образи, мережі, томи, конфігурацію, запуск і перевірки. Протоколи між контейнерами: [PROTOCOLS.md](PROTOCOLS.md). Архітектура: [ARCHITECTURE.md](ARCHITECTURE.md). Безпека: [SECURITY.md](SECURITY.md).

## 1. Цільове середовище

[Kiri](https://runkiri.com/) складається з кількох продуктів. Стан і статус беруться з сайту (перевірено 2026-12-21).

| Продукт | Статус | Використання в проєкті |
|---|---|---|
| Kiri Container Runtime 0.3.3 | beta; платформи і системні вимоги звірити на runkiri.com | основне середовище: запуск і демо |
| Kiri Linux `v0.3.0-alpha.2` | alpha; immutable Linux без SSH, керування через API | не використовуємо; опція для окремого сервера |
| `kiri k8s start` (локальний k3s) | доступний у Runtime | не використовуємо в курсовій частині |

Kiri Runtime сумісний з Docker: за даними runkiri.com, працюють `docker` і `docker compose`, збірка через BuildKit. Тому той самий `deploy/compose.yaml` можна запустити в Docker Desktop або OrbStack (план B, §9).

## 2. Можливості Kiri, на які спираємося

Наведено зі сторінки runkiri.com/runtime. Можливості, від яких залежить здача, перевіряються в §8.

- `kiri compose` запускає Compose-файл. Підкоманди і прапорці звіряємо з `kiri compose --help` (K-VER-01).
- Збірка образів через BuildKit (`docker build`).
- Імена сервісів виду `<name>.kiri.localhost` (приклад на сайті: `api.myapp.kiri.localhost`). Точну схему для проєкту фіксуємо в K-VER-01.
- Скан образів на відомі вразливості: плагін Trivy (за даними runkiri.com). Звіт — K-VER-12.
- `kiri share <порт>`: публічне HTTPS-посилання. За даними runkiri.com, відкрити його може будь-хто, хто має посилання. **Лише gateway і лише за рішенням (OP-H07).**

## 3. Контейнери

| ID | Сервіс | Образ | Роль | Порти | Томи | Залежить від | Мережі | Користувач |
|---|---|---|---|---|---|---|---|---|
| K-01 | `gateway` | `deploy/Dockerfile.gateway` | REST-шлюз (FastAPI): API-ключ, guards, rate limit, проксі | 8000 (публікується), решта `expose` | — | K-02 | `edge`, `internal` | `app` (10001) |
| K-02 | `orchestrator` | `deploy/Dockerfile.agent-core` | LangGraph MAS, внутрішній REST, HITL, trajectory | 8100 (`expose`) | `agent-state` (bind `./runtime/state`) → `/data/state`; `artifacts` (bind `./artifacts`) → `/data/artifacts` | K-03 (healthy) | `internal` | `app` |
| K-03 | `travel-mcp` | `deploy/Dockerfile.travel-mcp` | MCP-сервер (streamable HTTP): tools, resources, prompts, RAG | 8200 (`expose`) | `kb-data` (bind `./runtime/kb`) → `/data/chroma_db` | — | `internal` | `app` |
| K-04 | `eval-runner` (профіль `jobs`) | `deploy/Dockerfile.agent-core` (та сама збірка, інша команда) | запуск `evals.py` і `red_team.py` проти gateway | — | `artifacts` → `/data/artifacts` | K-01 (healthy) | `internal` | `app` |

Ліміти ресурсів і захист контейнерів: SEC-10 (SECURITY §5, §7).

## 4. Образи

Один образ на роль. Кожен образ копіює лише потрібні файли (явний список `COPY`). Це зменшує поверхню атаки і не дає сервісу чужих залежностей (ARCH-13).

| Образ | Базовий | Що копіюється | Залежності |
|---|---|---|---|
| `Dockerfile.gateway` | `python:3.13-slim` | `services/gateway.py`, `guardrails.py` (input, output, rate) | `fastapi`, `uvicorn`, `httpx`, `pydantic` |
| `Dockerfile.agent-core` | `python:3.13-slim` | `services/orchestrator.py`, `mas_langgraph.py`, `hitl.py`, `guardrails.py` (tool), `trajectory_logger.py`, `observability.py`, `tools_legacy.py`, `evals.py`, `red_team.py` | `langgraph`, `langgraph-checkpoint-sqlite`, `langchain`, `langchain-mcp-adapters`, `fastapi`, `uvicorn`, `httpx` |
| `Dockerfile.travel-mcp` | `python:3.13-slim` | `mcp_server.py`, `tools_legacy.py` | `mcp>=1.20,<2`, `chromadb`, `pydantic` |

**Обов'язкова умова.** `tools_legacy.py` імпортує `chromadb` лише всередині функції RAG (лінивий імпорт). Тоді `agent-core` не тягне Chroma, а `calculate` працює без неї.

**Контекст збірки** — корінь репозиторію: `build: { context: .., dockerfile: deploy/Dockerfile.<name> }` у `compose.yaml`.

**`.dockerignore` (корінь):** `.env`, `.venv/`, `__pycache__/`, `artifacts/`, `runtime/`, `chroma_db/`, `*.db`, `docs/`, `.git/`.

Python 3.13: з 3.15 не встановлюється `onnxruntime` (ДЗ1). Базовий образ — `python:3.13-slim` з тегом, а при здачі фіксуємо digest.

## 5. Мережі і томи

| Ресурс | Тип | Опис |
|---|---|---|
| `edge` | мережа (bridge) | клієнт ↔ gateway |
| `internal` | мережа з `internal: true` | gateway, orchestrator, travel-mcp, eval-runner; без прямого виходу назовні |
| `agent-state` | bind `./runtime/state` | `agent_state.db` (checkpoints) |
| `kb-data` | bind `./runtime/kb` | ChromaDB (каталог `chroma_db`) |
| `artifacts` | bind `./artifacts` | `trajectory.json`, `approval_log`, `eval_results.json`, `red_team_results.json`, вивід тестів |

**Для здачі (T-604).** `runtime/state/agent_state.db` копіюємо в корінь як `agent_state.db`; `runtime/kb/` — як `chroma_db/`; `artifacts/` — як є. Якщо Kiri не підтримує bind-монтування, переходимо на іменовані томи і забираємо файли через `docker cp` (RSK-01). Право запису для UID 10001 у `runtime/` перевіряємо в K-VER-08.

## 6. Конфігурація

Значення беруться з `.env` через `env_file` кожного сервісу. В образи нічого не вбудовується. Нижче лише імена змінних.

| Сервіс | Змінні |
|---|---|
| gateway | `GATEWAY_API_KEYS`, `SERVICE_TOKEN`, `ORCHESTRATOR_URL=http://orchestrator:8100`, `RATE_LIMIT_MAX=30`, `RATE_LIMIT_WINDOW_SEC=60`, `MAX_MESSAGE_CHARS=5000` |
| orchestrator | `SERVICE_TOKEN`; `LLM_PROVIDER` (`opencode-go` або `gemini`); для `opencode-go`: `OPENCODE_API_KEY`, `OPENCODE_GO_MODEL=claude-haiku-5-5`; для `gemini`: `GOOGLE_API_KEY` (або `GEMINI_API_KEY`); `OPENCODE_CA_BUNDLE` (за потреби); `MCP_URL=http://travel-mcp:8200/mcp`; `AGENT_DB_PATH=/data/state/agent_state.db`; `TRAJECTORY_PATH=/data/artifacts/trajectory.json`; `OBSERVABILITY` (`langsmith` або `none`); `LANGSMITH_TRACING`, `LANGSMITH_API_KEY`, `LANGSMITH_PROJECT=hw3-travel-mas`; `MAX_STEPS=10`, `TIMEOUT_SEC=120`, `MAX_REPEATS=3`, `MAX_PLAN_STEPS=5`, `RECURSION_LIMIT=60` |
| travel-mcp | `SERVICE_TOKEN`, `CHROMA_PATH=/data/chroma_db` |
| eval-runner | `GATEWAY_URL=http://gateway:8000`, `EVAL_API_KEY`, `ARTIFACTS_DIR=/data/artifacts` |

**Імена змінних LLM.** `LLM_PROVIDER`, `OPENCODE_API_KEY`, `OPENCODE_GO_MODEL`, `OPENCODE_CA_BUNDLE`, `GOOGLE_API_KEY` / `GEMINI_API_KEY` взято з коду ДЗ1 і ДЗ2. У ДЗ2 значення `OPENCODE_GO_MODEL` за замовчуванням інше (`glm-5.3-flash`), тому його задаємо явно. Імена `LANGSMITH_*` — з Експертного завдання ТЗ.

**`.env.example`.** Поточний файл у корені містить змінні від попереднього проєкту (`POSTGRES_*`, `ORDERHUB_*`, `PORTAL_*`, `LANGFUSE_*`). Його замінюємо на шаблон цього проєкту (T-004, RSK-10).

**Корпоративний TLS-проксі (RSK-03).** У ДЗ1 і ДЗ2 виклики до OpenCode Go проходили через перехоплення TLS. Тому для orchestrator треба змонтувати CA-бандл як файл лише для читання і вказати його в `OPENCODE_CA_BUNDLE`. Файл не лежить у репозиторії.

## 7. Команди запуску

Виконуються з кореня проєкту. Синтаксис `kiri compose` звіряємо з `kiri compose --help` (K-VER-01). Якщо потрібної підкоманди немає, той самий файл запускаємо через `docker compose` (Docker-сумісність, RSK-01).

```bash
cp .env.example .env                                   # один раз; заповнити ключі
kiri compose -f deploy/compose.yaml up -d --build      # збірка і запуск трьох сервісів
kiri compose -f deploy/compose.yaml ps                 # стан сервісів
curl -s http://localhost:8000/healthz                  # перевірка gateway
```

```bash
# демо-запит (ключ з GATEWAY_API_KEYS)
curl -s -X POST http://localhost:8000/v1/sessions/demo-1/messages \
  -H "X-API-Key: $GATEWAY_KEY" -H "Content-Type: application/json" \
  -d '{"message": "Яка погода в Парижі на 2 дні?"}'
```

```bash
# прогони evals і red-team (профіль jobs)
kiri compose -f deploy/compose.yaml --profile jobs run --rm eval-runner
# зупинка
kiri compose -f deploy/compose.yaml down
```

## 8. Перевірки K-VER

Кожна перевірка має записаний результат у цьому розділі після першого запуску (T-506).

| ID | Перевірка | Спосіб | Очікування |
|---|---|---|---|
| K-VER-01 | Сервіси піднімаються | `kiri compose -f deploy/compose.yaml ps` | gateway, orchestrator, travel-mcp — healthy; записати схему імен `*.kiri.localhost` |
| K-VER-02 | Внутрішні порти недоступні з хоста | `curl localhost:8100`, `curl localhost:8200` | connection refused |
| K-VER-03 | Gateway відповідає | `curl localhost:8000/healthz` | 200 |
| K-VER-04 | Non-root | `docker compose -f deploy/compose.yaml exec gateway id -u` | 10001 |
| K-VER-05 | Файлова система лише для читання | `docker compose -f deploy/compose.yaml exec gateway touch /x` | Permission denied |
| K-VER-06 | Capabilities скинуто | `docker compose -f deploy/compose.yaml exec gateway grep Cap /proc/1/status` | `CapEff: 0000000000000000` |
| K-VER-07 | Автентифікація | POST `/v1/sessions/{id}/messages` без `X-API-Key` | 401 |
| K-VER-08 | Smoke-запит і запис стану | POST з погодою (див. §7) | 200, `status: completed`, `tools_called` містить `get_weather`; з'являється `runtime/state/agent_state.db` |
| K-VER-09 | HITL у контейнерах | POST з бронюванням → `awaiting_approval`; POST `/v1/sessions/{id}/approval` з approve | 200, `status: completed`; запис у `approval_log` |
| K-VER-10 | Рестарт оркестратора зберігає очікування (T-507) | `docker compose -f deploy/compose.yaml kill orchestrator`, `up -d`, GET `/v1/sessions/{id}` | `awaiting_approval` з тим самим `pending_approval` |
| K-VER-11 | Образи мають мінімум залежностей | `docker compose -f deploy/compose.yaml exec gateway pip list` | немає `langgraph`, `chromadb` |
| K-VER-12 | Скан образів | скан Trivy (плагін Kiri) для кожного з трьох образів | звіт збережено в `artifacts/` |

Якщо Kiri не підтримує окрему опцію compose (`read_only`, `cap_drop`, `internal`, `profiles`, bind-монтування), фіксуємо відхилення в цьому розділі і додаємо запис у RES (SECURITY §8).

## 9. Ризики Kiri і план B

- **Beta і alpha (RSK-01, RES-06).** Зміни можуть ламати поведінку. Ризик зменшуємо фіксацією версії Kiri в README і повторним прогоном K-VER після оновлення.
- **План B.** Той самий `deploy/compose.yaml` у Docker Desktop або OrbStack. Команди `docker compose` замість `kiri compose`. K-VER повторюємо.
- **Kiri Linux і k3s** не є частиною здачі. Їх можна показати як опцію, але без обіцянок щодо продакшну.

## 10. Публікація через `kiri share`

- `kiri share 8000` дає публічне HTTPS-посилання лише на gateway.
- Оркестратор і MCP ніколи не публікуються (SEC-11).
- Eval-runner, `.env` і дані томів не публікуються.
- Вмикається лише за рішенням людини (OP-H07). Час, посилання і момент зупинки записуються в OPERATIONS §6.
