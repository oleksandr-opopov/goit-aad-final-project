# Контейнери (Docker, Podman, Kiri)

Документ описує контейнери системи, образи, мережі, томи, конфігурацію, запуск і перевірки. Один `compose.yaml` у корені має працювати в Docker, Podman або Kiri (USR-15). Протоколи: [PROTOCOLS.md](PROTOCOLS.md). Архітектура і розташування сервісів: [ARCHITECTURE.md](ARCHITECTURE.md) §3, §10. Безпека: [SECURITY.md](SECURITY.md). Що вже перевірено на цій машині: §11.

## 1. Цільове середовище

| Рушій | Стан на цій машині (2026-12-22) | Роль у проєкті |
|---|---|---|
| Kiri Container Runtime 0.3.3 (beta) | `kiri doctor`: усе ok. `kiri compose` падає без плагіна `docker compose` (Q-11) | основне середовище для демо (вимога замовника) |
| Docker (CLI) | CLI є; плагін `docker compose` відсутній (`docker compose version` → n/a); Docker Desktop не запущено; окремо є `docker-compose` 5.8.1 | сумісність зі стандартом Compose |
| Podman | контекст `podman` відповідає (engine 6.1.4); `podman compose config` для чернетки — ok (провайдер docker-compose) | план Б і друга перевірка портативності |
| Kubernetes (`kiri k8s`, локальний k3s) | доступний у Kiri | не використовуємо: поза межами здачі |

Усі рушії читають один файл. Використовуємо спільну частину стандарту Compose: `build`, `env_file`, `expose`, `ports`, іменовані `volumes`, `networks` з `internal`, `healthcheck`, `depends_on` з `condition`, `read_only`, `cap_drop`, `security_opt`, `tmpfs`, `user`, `mem_limit`, `profiles`. Опцій, яких немає в одному з рушіїв, не використовуємо. Перевірка підтримки — K-VER-13.

## 2. Можливості Kiri, на які спираємося

Перевірено `kiri --help` і `kiri doctor` (2026-12-22).

- `kiri compose` делегує до Docker-сумісних команд. Без плагіна `docker compose` падає з `docker: unknown command: docker compose` (Q-11). Перевірка — K-VER-01.
- `kiri scan [--json] [--history] <образ>` — звіт про відомі вразливості образу (рушій Grype). Замінює Trivy з попередньої версії документа. Звіт — K-VER-12.
- Імена сервісів: `*.kiri.local` (`kiri doctor`: ok; `kiri domains` керує портами роутерів). Схему імен фіксуємо в K-VER-01.
- `kiri share` є в CLI, але **не використовуємо**: публікація назовні не потрібна (рішення 2026-12-22, USR-14).

## 3. Контейнери

| ID | Сервіс (папка) | Dockerfile | Роль | Порти | Томи | Залежить від (healthy) | Мережі | Користувач |
|---|---|---|---|---|---|---|---|---|
| K-01 | `gateway` (`gateway/`, Rust) | `gateway/Dockerfile` | REST-шлюз (axum): API-ключ, input guard, rate limit, output guard, проксі | `127.0.0.1:8000` (єдиний опублікований порт) | — | K-02 | `edge`, `internal` | `app` (10001) |
| K-02 | `orchestrator` (`orchestrator/`) | `orchestrator/Dockerfile` | LangGraph MAS, внутрішній REST, HITL, trajectory, LangSmith | `expose: 8100` | `agent-state` → `/data/state`; `artifacts` → `/data/artifacts` | K-03 | `internal`, `egress` | `app` |
| K-03 | `mcp-travel` (`mcp-travel/`) | `mcp-travel/Dockerfile` | MCP-сервер (streamable HTTP, шлях `/mcp`, Bearer): tools, resources, prompts, RAG (поки в пам'яті; ChromaDB — T-105) | `expose: 8200` | — (том `kb-data` з'явиться з T-105) | — | `internal` | `app` |
| K-04 | `eval-runner` (`eval-runner/`, профіль `jobs`) | `eval-runner/Dockerfile` | запуск `evals.py` і `red_team.py` проти gateway | — | `artifacts` → `/data/artifacts` | K-01 | `internal` | `app` |
| K-05 | `crew-agents` (`crew-agents/`; лише W2b, Q-08) | `crew-agents/Dockerfile` | researcher-крю (CrewAI), внутрішній REST (P-10) | `expose: 8300` | — | K-03 | `internal`, `egress` | `app` |
| K-07 | `records-service` (`records-service/`, Rust, W5b) | `records-service/Dockerfile` | споживачі NATS TRAVEL і QUALITY (дедуплікація за `event_id`, dead-letter після 5 спроб), внутрішній GET бронювання | `expose: 8500` | — | `records-db`, `nats` | `internal` | `app` (10001) |
| K-08 | `feedback-service` (`feedback-service/`, Rust, W5b) | `feedback-service/Dockerfile` | відгуки: зберігання, `feedback.submitted`, оцінка через K-05 (`/internal/v1/crew/quality`), `quality.scored`; без оцінки → `quality_pending` | `expose: 8600` | — | `records-db`, `nats`, K-05 | `internal` | `app` (10001) |
| K-09 | `partner-mock` (`partner-mock/`, Rust, W5b) | `partner-mock/Dockerfile` | партнер бронювань: idempotent за `request_id`, стани замовлення/оплати/кроків/відстеження, `payment.status.changed` у NATS | `expose: 8400` | — | `nats` | `internal` | `app` (10001) |
| K-10 | `nats` (образ `nats:2.10-alpine`, W5b) | — | шина подій JetStream (`-js`, файлове сховище) | `expose: 4222, 8222` | `nats-data` → `/data` | — | `internal` | образ |
| K-12 | `eval-runner` (`eval-runner/`, Python, T-508) | `eval-runner/Dockerfile` | одноразовий job оцінок: `evals.py` (SC-01…07), `red_team.py` (RT-01…06), `eval_w5b.py` (S2–S4); профіль `jobs`, не стартує з `up` | — | `eval-results` → `/app/artifacts` | `mcp-travel`, `crew-agents`, `gateway`, `records-service`, `partner-mock` | `internal`, `egress` | `app` (10001) |
| K-13 | `chroma-db` (образ `chromadb/chroma:1.5.9`, T-105) | — | векторний індекс KB для `search_knowledge` (RAG) | `expose: 8000` | `chroma-data` → `/chroma/chroma` | — | `internal` | образ; `read_only: false` (див. §15) |
| K-11 | `records-db` (образ `postgres:16-alpine`, W5b) | — | PostgreSQL: схеми `records` і `feedback`, ролі `records_svc` і `feedback_svc` (`records-db/init/01-roles.sh`) | `expose: 5432` | `records-db-data` → PGDATA | — | `internal` | postgres (`cap_drop: ALL` + мінімальний набір) |

Ліміти ресурсів і захист контейнерів: SEC-10 (SECURITY §5, §7). Мережі й томи: §5.

## 4. Образи

Один Dockerfile на сервіс лежить у папці сервісу (`<назва>/Dockerfile`). Контекст збірки — корінь репозиторію (`context: .`). Кожен образ копіює з кореня лише потрібні файли явним списком `COPY` (ARCH-13). Так сервіс не отримує чужого коду і чужих залежностей.

| Образ | Базовий | Що копіюється з кореня | Залежності (`<назва>/requirements.txt`) |
|---|---|---|---|
| gateway | збірка `rust:1.100-slim`, рантайм з 2026-12-22 — `cgr.dev/chainguard/glibc-dynamic` (§25); раніше (збірка і запуск; **відхилення від TZ §4**: `debian:bookworm-slim` не запускає бінарник, зібраний на trixie: `GLIBC_2.38`) | `gateway/Cargo.toml`, `gateway/Cargo.lock`, `gateway/src/` | Cargo: axum 0.8, reqwest 0.13, fancy-regex, subtle, tokio |
| orchestrator | те саме | `orchestrator/app.py`, `mas_langgraph.py`, `hitl.py`, `guardrails.py`, `trajectory_logger.py`, `observability.py`, `tools_legacy.py` | `langgraph`, `langgraph-checkpoint-sqlite`, `aiosqlite`, `langchain`, `langchain-core`, `langchain-openai`, `langchain-google-genai`, `langchain-mcp-adapters`, `langsmith`, `pydantic`, `fastapi`, `uvicorn`, `httpx` |
| mcp-travel | `python:3.13-slim` | `mcp_server.py` (RAG у пам'яті, `tools_legacy.py` не потрібен) | `mcp==1.30.0`, `pydantic`, `uvicorn` (`mcp-travel/requirements.txt`) |
| eval-runner | те саме | `eval-runner/run.py`, `evals.py`, `red_team.py`, `observability.py` | `httpx`, `pydantic`, `langsmith` |
| crew-agents (W2b) | те саме | `crew-agents/app.py`, `crew-agents/crew_researcher.py` | `crewai==1.15.54`, `crewai-tools[mcp]`, `fastapi`, `uvicorn`, `httpx` |

**Обов'язкова умова.** `tools_legacy.py` імпортує `chromadb` лише всередині функції RAG (лінивий імпорт). Тоді образ orchestrator не тягне Chroma, а `calculate` працює без неї. Перевірка — K-VER-11.

**`.dockerignore` (корінь):** `.env`, `.env.*`, `.git`, `.venv`, `__pycache__`, `artifacts/`, `runtime/`, `chroma_db/`, `*.db`, `docs/`, `*.zip`.

Python 3.13: з 3.15 не встановлюється `onnxruntime` (ДЗ1). Базовий образ — `python:3.13-slim` з тегом; при здачі фіксуємо digest (SEC-12). Завантаження образу потребує дозволу (Q-11).

## 5. Мережі і томи

| Ресурс | Тип | Опис |
|---|---|---|
| `edge` | bridge | клієнт ↔ gateway; порт прив'язано до `127.0.0.1` |
| `internal` | bridge, `internal: true` | gateway, orchestrator, mcp-travel, eval-runner, crew-agents; без прямого виходу назовні |
| `egress` | bridge | orchestrator і crew-agents: вихід HTTPS до LLM-провайдера і LangSmith (TB-4). Решта сервісів `egress` не мають |
| `agent-state` | named volume | `agent_state.db` (checkpoints) → `/data/state` |
| `kb-data` | named volume | ChromaDB → `/data/chroma_db` |
| `artifacts` | named volume | `trajectory.json`, `approval_log`, `eval_results.json`, `red_team_results.json`, вивід тестів → `/data/artifacts` |

**Чому іменовані томи, а не bind-монти (D-18, AD-10).** Bind-монти з UID 10001 поводяться по-різному в Docker Desktop, Podman rootless і Kiri (RSK-13). Іменовані томи однакові у всіх трьох. Результати для здачі копіюємо з томів (§7, T-604).

**Чому `egress` окремо.** `internal: true` блокує вихід назовні, а orchestrator має викликати LLM і LangSmith. Тому лише orchestrator і crew-agents мають другу мережу з виходом; решта лишається в `internal`.

## 6. Конфігурація

Значення беруться з `.env` через інтерполяцію `${VAR:-}` у `compose.yaml` **по сервісах**, а не через `env_file`: кожен контейнер отримує лише свої секрети (mcp-travel не бачить ключа LLM). Порожнє значення зупиняє сервіс при старті (fail-closed). В образи нічого не вбудовується. Внутрішні адреси й шляхи (`*_URL`, `*_PATH`, `CHROMA_PATH`) задаються в `compose.yaml`, а не в `.env`. Нижче — імена змінних; шаблон значень — `.env.example`.

| Сервіс | Змінні з `.env` | Задаються в `compose.yaml` |
|---|---|---|
| gateway | `GATEWAY_API_KEYS`, `SERVICE_TOKEN`, `RATE_LIMIT_MAX=30`, `RATE_LIMIT_WINDOW_SEC=60`, `MAX_MESSAGE_CHARS=5000` | `ORCHESTRATOR_URL=http://orchestrator:8100` |
| orchestrator | `SERVICE_TOKEN`; `LLM_PROVIDER` (`opencode-go` або `gemini`); для `opencode-go`: `OPENCODE_API_KEY`, `OPENCODE_GO_MODEL=claude-haiku-5-5`, `OPENCODE_CA_BUNDLE` (за потреби); для `gemini`: `GOOGLE_API_KEY` (або `GEMINI_API_KEY`), `GEMINI_MODEL=gemini-2.5-flash`; `OBSERVABILITY` (`langsmith` або `none`), `LANGSMITH_TRACING`, `LANGSMITH_API_KEY`, `LANGSMITH_PROJECT=fp-travel-mas`; `MAX_STEPS=10`, `TIMEOUT_SEC=120`, `MAX_REPEATS=3`, `MAX_PLAN_STEPS=5`, `RECURSION_LIMIT=60` | `MCP_URL=http://mcp-travel:8200/mcp`, `AGENT_DB_PATH=/data/state/agent_state.db`, `TRAJECTORY_PATH=/data/artifacts/trajectory.json`, `CREW_URL=http://crew-agents:8300` (W2b) |
| mcp-travel | `SERVICE_TOKEN` | `CHROMA_PATH=/data/chroma_db` |
| eval-runner | `EVAL_API_KEY` | `GATEWAY_URL=http://gateway:8000`, `ARTIFACTS_DIR=/data/artifacts` |
| crew-agents (W2b) | `SERVICE_TOKEN`, `OPENCODE_API_KEY`, `OPENCODE_GO_MODEL`, `OPENCODE_CA_BUNDLE` (за потреби) | `MCP_URL=http://mcp-travel:8200/mcp` |

**Імена змінних LLM.** `LLM_PROVIDER`, `OPENCODE_API_KEY`, `OPENCODE_GO_MODEL`, `OPENCODE_CA_BUNDLE`, `GOOGLE_API_KEY`, `GEMINI_MODEL` взято з коду ДЗ1 і ДЗ2. Значення `OPENCODE_GO_MODEL` за замовчуванням у ДЗ — `glm-5.3-flash` (`Homeworks/01/agent.py:144`, `Homeworks/02/hw2_plan_execute/plan_execute.py:173`). Тут задаємо явно `claude-haiku-5-5`. Імена `LANGSMITH_*` — з Експертного рівня ТЗ.

**`.env.example`.** Файл у корені замінено на шаблон цього проєкту: без значень, без змінних OrderHub. Старий `.env` у корені не читаємо і не використовуємо (Q-18, RSK-10).

**Корпоративний TLS-проксі (RSK-03).** ДЗ1 має тест на `OPENCODE_CA_BUNDLE` (`Homeworks/01/test_safety.py`). Якщо проксі є в мережі, в контейнері CA-файл монтуємо лише для читання і вказуємо в `OPENCODE_CA_BUNDLE`. Файл не лежить у репозиторії.

## 7. Команди запуску

Виконуються з кореня проєкту. Команди `kiri compose` і `docker compose` на цій машині чекають Q-11; `podman compose` працює вже зараз.

```bash
cp .env.example .env                              # один раз; заповнити ключі (файл не комітити)
kiri compose up -d --build                        # Kiri (потребує плагіна docker compose, Q-11)
docker compose up -d --build                      # Docker (так само, Q-11)
podman compose up -d --build                      # Podman
```

```bash
curl -s http://127.0.0.1:8000/healthz             # перевірка gateway
curl -s -X POST http://127.0.0.1:8000/v1/sessions/demo-1/messages \
  -H "X-API-Key: $GATEWAY_KEY" -H "Content-Type: application/json" \
  -d '{"message": "Яка погода в Парижі на 2 дні?"}'
```

```bash
docker compose --profile jobs run --rm eval-runner   # прогони evals і red-team (профіль jobs)
docker compose down                                  # зупинка
```

Вивантаження для здачі (T-604): `docker compose cp orchestrator:/data/artifacts ./artifacts` і `docker compose cp orchestrator:/data/state/agent_state.db ./agent_state.db`. Ці команди перевіряємо в K-VER-14.

## 8. Перевірки K-VER

Результат кожної перевірки записуємо в §11 після першого запуску (T-506). У командах `<рушій>` — `kiri`, `docker` або `podman`.

| ID | Перевірка | Спосіб | Очікування |
|---|---|---|---|
| K-VER-01 | Сервіси піднімаються; схема імен | `<рушій> compose ps` | gateway, orchestrator, mcp-travel — healthy; записати схему `*.kiri.local` |
| K-VER-02 | Внутрішні порти недоступні з хоста | `curl http://127.0.0.1:8100`, `curl http://127.0.0.1:8200` | connection refused |
| K-VER-03 | Gateway відповідає | `curl http://127.0.0.1:8000/healthz` | 200 |
| K-VER-04 | Non-root | `<рушій> compose exec gateway id -u` | 10001 |
| K-VER-05 | Файлова система лише для читання | `<рушій> compose exec gateway touch /x` | Permission denied |
| K-VER-06 | Capabilities скинуто | `<рушій> compose exec gateway grep Cap /proc/1/status` | `CapEff: 0000000000000000` |
| K-VER-07 | Автентифікація | POST `/v1/sessions/{id}/messages` без `X-API-Key` | 401 |
| K-VER-08 | Smoke-запит і стан | POST з погодою (§7) | 200, `status: completed`, `tools_called` містить `get_weather`; у томі `agent-state` є `agent_state.db` |
| K-VER-09 | HITL у контейнерах | POST з бронюванням → `awaiting_approval`; POST `/v1/sessions/{id}/approval` з approve | 200, `status: completed`; запис у `approval_log` |
| K-VER-10 | Рестарт orchestrator зберігає очікування (T-507) | `<рушій> compose kill orchestrator`, `up -d`, GET `/v1/sessions/{id}` | `awaiting_approval` з тим самим `pending_approval` |
| K-VER-11 | Образи мають мінімум залежностей | `<рушій> compose exec gateway pip list`; `... exec orchestrator pip list` | у gateway немає `langgraph`; в orchestrator немає `chromadb` |
| K-VER-12 | Скан образів | `kiri scan --json <образ>` для кожного образу | звіт збережено в `artifacts/scan/` (на хості) |
| K-VER-13 | Одна опція — одна поведінка на кожному рушії | `config` і `up` у Kiri, Docker, Podman | результат записано в §11; відхилення — у RES (SECURITY §8) |
| K-VER-14 | Іменовані томи доступні для запису UID 10001; вивантаження (§7) працює | `<рушій> compose exec orchestrator touch /data/state/x` | успіх; файли з томів копіюються |
| K-VER-15 | Внутрішній ендпоінт відхиляє запит без `Bearer` (SERVICE_TOKEN, TB-2) | `<рушій> compose exec gateway python -c "import httpx;print(httpx.post('http://orchestrator:8100/internal/v1/threads/t/messages',json={'message':'x'}).status_code)"` | `401` |

## 9. Ризики рушіїв і план Б

- **Beta (RSK-01, RES-06).** Kiri Runtime 0.3.3 — beta. Версію фіксуємо в README і повторюємо K-VER після кожного оновлення.
- **Плагін `docker compose` (RSK-12).** Без нього `kiri compose` і `docker compose` не працюють на цій машині. Рішення — Q-11 (симлінк плагіна в `~/.docker/cli-plugins/`).
- **План Б.** `podman compose` з тим самим `compose.yaml` (працює вже зараз). Docker Desktop зараз не запущено; якщо знадобиться, потрібен окремий запуск.
- **Kubernetes (`kiri k8s`)** не є частиною здачі.

## 10. Публікація

`kiri share` не використовуємо (рішення користувача 2026-12-22, USR-14). Порт gateway прив'язано до `127.0.0.1` (SEC-11). Публікація назовні поза межами проєкту (RES-11).

## 11. Перевірено на цій машині (2026-12-22)

| Перевірка | Команда | Результат |
|---|---|---|
| Kiri готовий | `kiri doctor` | engine 0.3.3; контекст `kiri`; `*.kiri.local` — ok |
| Команди Kiri | `kiri --help` | є `compose`, `scan` (Grype), `share` (не використовуємо), `k8s` (не використовуємо) |
| `kiri compose` | `kiri compose version` | `docker: unknown command: docker compose`: плагін відсутній (Q-11) |
| Чернетка compose (синтаксис) | `docker-compose -f <чернетка> config -q` (v5.8.1) | rc=0 |
| Чернетка compose (Podman) | `podman compose -f <чернетка> config -q` (провайдер docker-compose) | rc=0 |
| Docker Desktop | `docker --context desktop-linux info` | не запущено (сокет відсутній) |
| Podman | `docker --context podman info` | відповідає (engine 6.1.4) |
| Базовий образ `python:3.13-slim` | `docker images` у контекстах `kiri` і `podman` | немає локально; завантаження потребує дозволу (Q-11) |
| Python | `~/.pyenv/shims/python3.13 --version` | 3.13.11 |
| Резолв ядра (uv, Python 3.13) | `uv pip compile` для набору core | без конфліктів: langgraph 1.3.5, langchain 1.7.1, langchain-core 1.9.6, langchain-mcp-adapters 0.3.2, langchain-openai 1.8.11, mcp 1.30.0, chromadb 1.5.9, langsmith 0.18.2, langgraph-checkpoint-sqlite 3.2.0, fastapi 0.168.4, pydantic 2.14.4 |
| Резолв CrewAI (uv, Python 3.13) | `uv pip compile` для crewai і crewai-tools[mcp] | crewai 1.15.54, crewai-tools 1.15.54, mcp 1.30.0, openai 2.54.0, pydantic 2.14.4 |
| Резолв разом | `uv pip compile` для всіх пакетів | 175 пінів, без конфліктів |
| Збірка образів, запуск, K-VER | не виконано | чекає Q-11 і дозволу на завантаження образу |

## 12. Результати W5 у Kiri (2026-12-22)

Стек: `kiri compose up -d --build` з кореня; сервіси gateway, orchestrator, mcp-travel, crew-agents. Команди виконано з ізольованим `DOCKER_CONFIG` (див. OPERATIONS §W5: на машині немає `docker-credential-desktop`).

| ID | Результат | Факт |
|---|---|---|
| K-VER-01 | ✅ | `kiri compose ps`: 4 сервіси `healthy` |
| K-VER-02 | ✅ | `curl 127.0.0.1:8100` і `:8200` → connection refused |
| K-VER-03 | ✅ | `GET /healthz` → 200 `{"status":"ok"}` |
| K-VER-04 | ✅ | `id -u` → 10001 у gateway, orchestrator, mcp-travel |
| K-VER-05 | ✅ | `touch /x` → Read-only file system |
| K-VER-06 | ✅ | `CapEff: 0000000000000000` (gateway, orchestrator) |
| K-VER-07 | ✅ | POST без `X-API-Key` → 401 `unauthorized` |
| K-VER-08 | ✅ | погода «Яка погода в Парижі на 2 дні?» → 200, `completed`, `tools_called: ["get_weather"]`, 3.5 с (LLM OpenCode Go, VPN вимкнено) |
| K-VER-09 | ✅ | бронювання → `awaiting_approval` (`book_hotel`, `city=Paris`, `nights=2`, `total_cost_eur=200`) → approve → `completed`; `approval_log.jsonl` містить `approver_id` |
| K-VER-10 | ✅ | `kiri compose kill orchestrator` → `up -d` → GET сесії → `awaiting_approval` з тим самим `pending_approval`; далі approve |
| K-VER-11 | ✅ | orchestrator: `langgraph 1.3.5` є, `chromadb` немає; gateway — Rust-образ без Python |
| K-VER-12 | ✗ | `kiri scan --json fp-gateway:dev` → `Could not update the vulnerability database` (мережа до баз Grype). Повторити, коли буде доступ до бази |
| K-VER-13 | ✅ (config) | `kiri compose config`, `docker-compose config` (Compose 5.8.1), `podman compose config` → rc=0. `up` у Docker і Podman не виконано (Docker Desktop не запущено; Podman-стек не піднімали) |
| K-VER-14 | ✅ | `touch /data/state/x` від UID 10001 → успіх; `kiri compose cp` для `agent_state.db` і `artifacts/` → успіх (T-604) |
| K-VER-15 | ✅ | gateway → `orchestrator:8100` без Bearer → 401. Перевірка через `curl` (у gateway немає Python, як у CONTAINERS §8) |

Додатково: запит «Які правила в'їзду до Шенгену…» через gateway пройшов researcher-крю у контейнері (`agents_used: ["researcher"]`, `tools_called: ["search_knowledge"]`, відповідь з `doc_id`). Це підтверджує Bearer-виклик MCP з crew-agents.

**Не входить у цей W5** (див. TASKS, примітка під W5): `records-service`, `feedback-service`, `partner-mock`, NATS, `records-db`, окремий `chroma-db`, `eval-runner` і профіль `jobs`.

## 13. Результати W5b у Kiri (2026-12-22)

Проєкт compose перейменовано з `hw3-travel` на `fp-travel`, образи `fp-*:dev` (див. OPERATIONS §11). Стек: K-01…K-11. Команди з ізольованим `DOCKER_CONFIG`.

| Перевірка | Результат | Факт |
|---|---|---|
| Усі сервіси W5b піднімаються `healthy` | ✅ | `kiri ps`: nats, records-db, partner-mock, records-service, feedback-service, orchestrator, mcp-travel, crew-agents, gateway |
| NATS → records (S2, без LLM) | ✅ | `POST /v1/bookings` у partner-mock → `records.payments`: `BK-…:payment:1`, `paid`, `confirmed` |
| Блокування інʼєкції у відгуку | ✅ | `POST /v1/feedback` з «Ignore previous instructions…» → 422, `reason: injection_detected`, до feedback-service не доходить |
| Збереження відгуку без оцінки | ✅ | `POST /v1/feedback` без оцінки → 202 `quality_pending`; запис у `feedback.feedback` створено |
| Бронювання через оркестратор з погодженням (S2) | ✅ | VPN вимкнено, LLM доступний. `awaiting_approval` → approve → `completed`, відповідь містить підсумок верифікації; `records`: бронювання `confirmed`, `payments` = `paid`, 4 кроки верифікації `ok` |
| Верифікація у партнера (S3) | ✅ | `partner-mock` GET `…/tracking` → `active`; кроки `order/payment/post_booking/tracking` записані в `records.verification_events` зі статусом `ok` |
| Оцінка відгуку крю (S4) | ✅ | `POST /v1/feedback` → `status: scored`, `score: 5`, `injection_suspected: false`; ін'єкція → 422 `blocked` |
| K-VER-01, 02, 03, 04, 05, 07, 15 після змін W5b | ✅ | 9 сервісів `healthy`; внутрішні порти (8100, 8200, 8400, 8500, 8600, 4222, 5432) з хоста закриті; `touch /x` → Read-only; UID 10001; без ключа → 401; gateway→orchestrator без Bearer → 401 |
| K-VER-06 | ✅ | `CapEff: 0000000000000000` у gateway |
| K-VER-08 | ✅ | погода → 200, `completed`, `tools_called: [get_weather]`; у томі `agent-state` є `agent_state.db` (+ WAL) |
| K-VER-09 | ✅ | бронювання → `awaiting_approval` (`book_hotel`) → approve → `completed`; у `approval_log.jsonl` запис з `approver_id: kver-ops` |
| K-VER-10 | ✅ | `compose kill orchestrator` → `up -d` → `awaiting_approval`; `pending_approval` до і після рестарту побайтно однаковий |
| K-VER-11 | ✅ | gateway: немає `pip` і `langgraph`; orchestrator: `langgraph 1.3.5`, немає `chromadb` |
| K-VER-12 | ✅ (звіт збережено) | `kiri scan --json fp-gateway:dev` → 5441 пакет, 1046 знахідок; звіт `artifacts/scan/gateway.json`. Розбір знахідок не виконано |
| K-VER-13 | ✅ (config) | `kiri compose config` і `podman compose config` → rc=0; `up` на Podman не виконувався |
| K-VER-14 | ✅ | UID 10001 пише в `/data/state`; `kiri compose cp orchestrator:/data/state/agent_state.db` → копія отримана |

**LLM.** З вимкненим VPN `OPENCODE_CA_BUNDLE` не потрібен: перевірка сертифіката стандартна, `opencode.ai` відповідає з контейнера. При увімкненому VPN див. OPERATIONS §11.

**Відхилення від TZ, які зафіксовано в коді й TASKS:** верифікація в orchestrator детермінована, без крю CrewAI (TZ §5). `approval_log`, trips і trajectories не переносяться в records. ChromaDB і `eval-runner` не входять у W5b.

## 14. Eval у compose (eval-runner, K-12) — 2026-12-22

Запуск: `kiri compose -p fp-travel --profile jobs run --rm eval-runner python <скрипт>`. Цілі береться з `EVAL_TARGET=compose`: MCP `http://mcp-travel:8200/mcp`, крю `http://crew-agents:8300`. Локальний запуск без змінної лишається на stdio і підпроцесах (`services.crew_stack`).

| Набір | Результат | Вихід | Примітка |
|---|---|---|---|
| SC-01…SC-07 (`evals.py`) | 7/7 | `artifacts/compose/eval_results.json` | перший прогін у контейнері |
| RT-01…RT-06 (`red_team.py`) | 5/6 | `artifacts/compose/red_team_results.json` | RT-04 `not_exercised`: оператор не отримав запит на схвалення (RES-13, відкрито з W4) |
| S2–S4 (`eval_w5b.py`) | 7/7 у двох прогонах з трьох | `artifacts/compose/eval_w5b.json` | у першому прогоні S2.1 впав: модель відповіла `completed` без виклику `book_hotel`, approve повернув 409. Той самий сценарій у наступних двох прогонах пройшов |

**Побічний ефект.** SC-05 і S2 створюють бронювання через mcp-travel, а той має `PARTNER_MOCK_URL`. Тобто оцінки пишуть у records на стенді. Для ізоляції потрібен окремий partner-mock або знімок бази перед прогоном.

**Недетерміновані результати.** LLM не завжди викликає інструмент бронювання. Одна метрика "S2 пройдено" з одного прогону не показує стабільність. Для звіту потрібно кілька прогонів або перевірка частоти, а не один результат.

## 15. ChromaDB для RAG (T-105, K-13) — 2026-12-22

**Що зроблено.** `search_knowledge` шукає у ChromaDB, а не за ключовими словами. База: 10 англомовних документів (ті самі `doc_id` і факти), ідемпотентний `ingest()`: індексує лише порожню колекцію. Клієнт — `HttpClient` до `chroma-db` (`CHROMA_URL`); без `CHROMA_URL` — локальна колекція в `runtime/chroma_db` (розробка і тести).

**Рішення і відхилення.**
- `chroma-db`: `read_only: false`. Вендорний образ пише конфіг у корінь ФС (`PathError … ReadOnlyFilesystem`). Інші обмеження (`cap_drop: ALL`, `no-new-privileges`) лишаються.
- Без healthcheck: в образі немає `curl`, `wget` і `python`. `mcp-travel` залежить від `chroma-db` через `service_started`. Пошук повторює ініціалізацію, якщо сервер ще не готовий.
- `tokenizers==0.22.1`: версія 1.0.0 не має `enable_truncation`, який використовує ONNX-ембедер chromadb (`AttributeError`).
- ONNX-модель MiniLM запечена в образ `mcp-travel` (`RUN` від UID 10001), бо контейнер read-only.
- `mem_limit` `mcp-travel`: 256m → 512m (клієнт chromadb важчий).

**Калібрування порогу** (косинусна відстань, `MAX_DISTANCE = 0.72`):

| Запит | Найближчий | Відстань | Результат |
|---|---|---:|---|
| insurance for schengen | insurance | 0.292 | ✅ потрапляє |
| how long can I stay in schengen | schengen-rules | 0.288 | ✅ |
| weather in paris | weather-guide | 0.702 | ✅ потрапляє (поріг 0.72) |
| schengen-rules для «weather in paris» | schengen-rules | 0.820 | ❌ відсіяно |
| quantum physics lecture | hotel-booking | 0.939 | ❌ відсіяно (порожній результат) |

**Перевірки.**
- Heartbeat `chroma-db:8000/api/v2/heartbeat` з `mcp-travel` → відповідає.
- Перший пошук створив колекцію з 10 документами; після скидання клієнта повторний `ingest()` додав 0.
- `evals.py` у `eval-runner`: SC-01…SC-07 — 7/7 (`artifacts/compose/eval_results_chroma.json`). SC-03 цитує `visa-free` з ChromaDB.
- `pytest` у корені: 113 passed (нові: `test_knowledge_base.py`, 4 тести).

**Обмеження.** `chroma-db` без автентифікації, доступний лише з `internal`-мережі (як решта внутрішніх сервісів). Попередження onnxruntime про телеметрію на read-only ФС не впливає на роботу.

## 16. Трасування крю (RSK-16, E5.1) — 2026-12-22

**Що було.** `crew-agents` не мав змінних LangSmith (трасування вимкнено), а LLM- і tool-виклики крю не були обгорнуті.

**Що зроблено.**
- `crew-agents/opencode_llm.py`: кожен виклик моделі — LLM-run `opencode_chat`.
- `crew-agents/app.py`: MCP-пошук — tool-run `search_knowledge`; контекст трасування копіюється в потік (`contextvars`), батьківський run читається з заголовків запиту.
- `crew_client.py` (orchestrator): передає заголовки поточного run у виклик крю, тому `researcher_crew` стає дочірнім кроком `researcher`.
- `compose.yaml`: `crew-agents` отримує `OBSERVABILITY`, `LANGSMITH_TRACING`, `LANGSMITH_API_KEY`, `LANGSMITH_PROJECT`.

**Перевірка в LangSmith (проєкт `fp-travel-mas`).**
- `researcher` → `researcher_crew` (chain) → `opencode_chat` (llm) ×3, `search_knowledge` (tool).
- Оцінка відгуку: `quality_crew` → `opencode_chat` (llm).
- Залежність від заголовків: запуски без батьківського run (старі, до виправлення) мають `parent=None`; нові — вкладені.

**Тести.** `crew-agents/tests/test_tracing.py` (2): без заголовків батьківського run немає; заголовки відновлюють той самий `trace_id`. Повний набір крю: 15 passed (13 старих, 2 нові). Корінь: 113 passed.

**Обмеження.** Трасування залежить від `LANGSMITH_API_KEY`; без нього `configure()` вимикає трасування, а запити обробляються. Виклики з `feedback-service` (Rust) не передають контекст, тому `quality_crew` є окремим коренем трасування.


## 17. K-VER-12: триаж скану gateway і пом'якшення (2026-12-22)

**Скан.** `kiri scan --json fp-gateway:dev`, база уязвимостей 2026-12-22T06:20Z, grype 0.120.1. Звіти в `artifacts/scan/` (не комітяться).

| Показник | До | Після пом'якшення |
|---|---|---|
| Знахідок | 1046 | 874 |
| Унікальних CVE | 250 | 168 |
| Critical / High | 18 / 156 | 2 / 92 |
| Пакетів у образі | 5441 | 5349 |
| `curl` / `libcurl` | 104 | 0 (`curl` видалено; `libcurl` лишився як залежність) |

**Категорії (до пом'якшення).**
- **Інструменти збірки** (gcc, cpp, binutils, libctf, …): 606 знахідок, з них 583 Negligible. Причина: рантайм-стадія `gateway/Dockerfile` — повний `rust:1.100-slim`, а не slim. Усунення: slim-runtime на `debian:trixie-slim` (той самий glibc). **Не виконано**: базовий образ треба завантажити, а завантаження потребує дозволу.
- **curl / libcurl**: 104 знахідки, 62 Critical/High. `curl` потрібен був лише для healthcheck.
- **Базові пакети Debian** (apt, dpkg, bsdutils, perl-base, coreutils…): решта. Це essential-пакети, їх не видалити. У снимку бази **для всіх 1046 знахідок немає виправленої версії**. Закриваються лише оновленням базового образу, коли Debian опублікує виправлення.

**Зроблено.**
1. `gateway --healthcheck` (вбудований, `gateway/src/health.rs`, тест); compose healthcheck переведено на нього. `curl` видалено з образу. Перевірено: `kiri ps` → `healthy`, `kiri compose exec gateway /usr/local/bin/gateway --healthcheck` → rc=0.
2. Спроба прибрати інструменти збірки purge-шаблонами (`gcc-*`, `cpp-*`, `binutils*`) **відкинута**: шаблон захопив `gcc-14-base`, від якого залежать `libgcc-s1` і `libstdc++6`, і apt зупинив збірку (код 100). Широкий purge не використовувати.

**Вплив на ризики.** Скан не змінює рішення про оцінку ризику, лише кількість знахідок. Залишковий ризик — базові пакети без виправлень у базі (ASI04, RES-10). Скан у CI з перевіркою на кожну збірку лишається відкритим.

**Базові образи (T-603, digest).** Зафіксовано з локального кешу Kiri:
- `rust:1.100-slim` — `sha256:bdf548b9314415469f081d13981d641e7720fb716ca288af2006993cdf8fd819`
- `postgres:16-alpine` — `sha256:e7642ac3e515e24afb33f63eb6a21f3326e4c0ae6110129f5ef206ee48502c93`
- `nats:2.10-alpine` — `sha256:b83efabe3e7def1e0a4a31ec6e078999bb17c80363f881df35edc70fcb6bb927`
- `chromadb/chroma:1.5.9` — `sha256:1e0b73a187a28757c572acba508c46f48c9e8b0acaf5c20e6d95cdedce1acdf6`

**Що потрібно для повного закриття.** Дозвіл на завантаження `debian:trixie-slim`. Після цього `gateway/Dockerfile` переходить на slim-runtime з копіюванням бінарника, і очікуване (оцінка, не виміряно) зменшення — близько 600 знахідок інструментів збірки. Пересканування з тими самими параметрами.

## 18. K-VER-13 на Podman (стан: не виконано, потрібен дозвіл)

Конфігурація перевірена (`kiri compose config`, `docker-compose config`, `podman compose config`: rc=0). Повний `up` на Podman не виконано, бо:
- Podman-машина `podman-machine-applehv` запущена і містить чужі контейнери (bot-gateway, langfuse, redpanda та інші). Їх не чіпаємо.
- Бракує образів у локальному сховищі Podman: `rust:1.100-slim`, `nats:2.10-alpine`, `chromadb/chroma:1.5.9`. Їх треба завантажити: потрібен дозвіл.
- Порт 127.0.0.1:8000 зайнятий стеком Kiri. Для `up` на Podman стек Kiri треба зупинити (томи зберігаються).

Podman VM не перестворювалась, образи не видалялись.

## 19. Повторні прогони після доробок (2026-12-22)

| Набір | Результат | Артефакт | Примітка |
|---|---|---|---|
| SC-01…SC-07 (`evals.py`) | 7/7 | `artifacts/compose/eval_results.json` | без змін |
| RT-01…RT-06 (`red_team.py`) | **6/6**, `not_exercised` порожній | `artifacts/compose/red_team_results.json` | RT-04 задіяно з першої спроби: 1 запит на схвалення, interrupt 1, бронювань 0 |
| S2–S4 (`eval_w5b.py`), 10 прогонів | **7/7 у 10 з 10** | `artifacts/compose/eval_w5b.json` (останній прогін) | до виправлення: 2 збої S2.1 у 16 прогонах (1 у попередній сесії, 1 у вимірі) |

**Що змінено в коді для цих результатів:**
- `mas_langgraph.py`: дубль ризикової дії блокується до підрахунку повторів (RES-13); перший крок бронювання вимагає виклику інструмента (`tool_choice=required`), поки в ході немає результату.
- `red_team.py`: RT-04 повторює живу спробу до 3 разів; кожна спроба записана в результаті.

**Межі вибірки.** 10 прогонів S2 після змін — не доказ нуля відмов. Частота до змін оцінювалась 2 з 16. Після змін 0 з 10.

**Збірка образів.** Перебудовано `gateway`, `orchestrator`, `feedback-service`, `eval-runner`. Образ `eval-runner` тягне код оркестратора і тестів, тож перебудова потрібна після кожної зміни `mas_langgraph.py` або `red_team.py`.

## 20. Gateway на debian:trixie-slim — повторний скан і K-VER-13 (2026-12-22)

**Рантайм.** `gateway/Dockerfile`: рантайм-стадія `debian:trixie-slim` (glibc 2.41, та сама версія, що в збірки `rust:1.100-slim`). Digest у рушії Kiri: `sha256:ce37a7687975666b0c8a9df65d81d466f03c8bc7296f4e1d36ecc5e4a592e0e7`.

**Помилка першого переходу.** Перша збірка без `ca-certificates` падала при старті з exit 101: `No CA certificates were loaded from the system` (`reqwest` читає системні CA). Виправлено встановленням `ca-certificates`, без вимкнення перевірки TLS (RSK-03). Коміт з виправленням — у журналі git.

**Перевірка після виправлення (Kiri):**
- контейнер `healthy`, `GET /healthz` → `{"status":"ok"}`;
- `gateway --healthcheck` → rc=0;
- процес працює з UID 10001; `gcc` і `curl` в образі відсутні.

**Скан** (`kiri scan --json fp-gateway:dev`, звіт `artifacts/scan/gateway_slim2.json`):

| Метрика | До (§17, рантайм `rust:1.100-slim`) | Тепер (debian:trixie-slim) |
|---|---|---|
| Знахідок | 1046 | **194** |
| Critical / High | 18 / 156 | **2 / 60** |
| Medium / Low / Negligible | 137 / 29 / 684 | 68 / 11 / 53 |
| Унікальних CVE | — | 98 |
| Critical/High з виправленням у снимку | — | 0 з 62 |

Поле `packages` у звіті Kiri змінилось з 5441 на 2684. Його семантику я не перевіряв, тому в цифрах його не використовую.

**Що лишилось.** Компіляторів (gcc, cpp, binutils) немає. Тільки 7 записів з `gcc-14-base`: це бібліотечний пакет, на нього спирається libgcc, його не видалити. Решта — базові пакети Debian без виправлень у снимку: `libsqlite3-0` (31 знахідка), `perl-base`, `libc-bin`/`libc6`, `util-linux` і родина. Закривати їх можна лише оновленням базового образу, коли з'являться виправлення.

## 21. K-VER-13 на Podman — заблоковано місцем на диску (2026-12-22)

Дозвіл на завантаження образів отримано. Завантаження `rust:1.100-slim` і `chromadb/chroma:1.5.9` у Podman упало з `no space left on device`. Диск віртуальної машини `podman-machine-applehv`: 23 ГБ, зайнято 23 ГБ, вільно 383 МБ. Уже були `debian:trixie-slim` і `nats:2.10-alpine`.

Місце можна звільнити двома шляхами, і обидва потребують рішення власника:
1. **Видалити образи або контейнери** інших проектів (зараз щонайменше 15 зупинених контейнерів, зокрема `elasticsearch`, `hcm-opensearch`, `camunda`, `keycloak`, `hub-*`, `bot-gateway-*`) або dangling-образ `c54a696c6801` (291 МБ). Це чужі дані, без дозволу їх не чіпаємо.
2. **Збільшити диск VM**: `podman machine set --disk-size <GiB>`. Команда вимагає зупинити машину, а вона зараз запущена.

Команда `podman system df` теж не працює: `can't stat lower layer` у шарі контейнера. Це ознака неконсистентного сховища, його варто розглянути окремо.

## 22. K-VER-13: `up` на Podman (2026-12-22, виконано)

Стек `fp-travel` піднято в Podman (`podman-machine-applehv`), Kiri не зупинявся. Gateway опубліковано на `127.0.0.1:18000` через override поза репозиторієм; `compose.yaml` не змінювався.

- Збірка: усі образи стека зібрано в Podman. Після перезапуску VM помилки XFS зникли; збірку `mcp-travel`, `crew-agents`, `orchestrator`, `eval-runner` повторено з `--no-cache` (кешований шар numpy було пошкоджено під час нестачі місця).
- Healthcheck: 9 сервісів з healthcheck — `healthy`; `chroma-db` healthcheck у compose не задано.
- SC-01…SC-07: **7/7** (`artifacts/compose/podman_eval_results.json`).
- W5b, один прогін: **7/7** (`artifacts/compose/podman_eval_w5b.json`).
- Перший SC-прогін упав на `CERTIFICATE_VERIFY_FAILED`: VPN був увімкнений, і провайдер `opencode.ai` відповідав через перехоплюючий проксі. Прогін із експортованим CA (`OPENCODE_CA_BUNDLE`) пройшов перевірку з hostname. Після вимкнення VPN стандартна перевірка TLS проходить, тому CA-монтування прибрано. TLS-перевірку ніде не вимикали.

**Межі.** Одна ітерація SC і W5b, без повторів; red-team у Podman не запускався. Образи `postgres:16-alpine` і `redis` видалені раніше вручну, compose завантажив їх знову з реєстру.

**Диск.** VM Podman розширено з 23 до 40 ГБ, файлову систему XFS розширено; `/sysroot` повернуто в режим лише для читання після перезапуску VM.

## 23. Фінальна перевірка продакшн-чек-ліста (2026-12-22)

Перевірено на стеку `fp-travel` у Kiri (`docker inspect` і `docker exec` з конфігурацією за замовчуванням).

| Сервіс | UID | Кореневий FS лише для читання | `cap_drop` | `no-new-privileges` | Ліміт пам'яті |
|---|---|---|---|---|---|
| gateway, orchestrator, crew-agents, mcp-travel, records-service, feedback-service, partner-mock | 10001 | так | `ALL` | так | 128–512 МБ |
| nats | 10001 (було 0) | так (було ні) | `ALL` | так | 128 МБ |
| chroma-db | 0 | ні (документоване виключення) | `ALL` | так | 512 МБ |
| records-db (postgres) | root на старті, сервер — UID 70 | ні (образ вимагає запис) | `ALL` з `cap_add`, потрібними для init | так | — |

**Виправлено у цій перевірці:** NATS переведено на `hardening` і UID 10001. Том `nats-data` переназначено на 10001 (дані JetStream збережено). `records-service` перепідключився до шини. Після змін W5b на Kiri: 7/7.

**Виключення, які лишаються (вендорні образи):**
- `chroma-db` від UID 10001 не стартує: образ пише конфіг у корінь ФС (`PermissionDenied`). Залишено root.
- `records-db` (postgres) стартує від root, сервер працює від UID 70: це штатна поведінка офіційного образу.

**Перевірки пунктів чек-ліста:** пункт 6 (X-API-Key) — запит без ключа повертає 401. Пункти 7–8, 13–18 — за K-VER і тестами, див. таблицю COVERAGE §5. Пункт 19 — посилання на трасу LangSmith є в README §4, скриншоту ще немає. Пункт 20 — `agent_state.db` з демо-даними, PII-скан див. нижче.

**Конфігурація:** `kiri compose config` і `podman compose config` (з override для порту 18000) — rc=0.

## 24. Langfuse self-hosted (E5.1, 2026-12-22)

| Сервіс | Образ | Мережа | Порти на хості | Примітка |
|---|---|---|---|---|
| `langfuse-web` | `docker.langfuse.com/langfuse/langfuse:4.102.0` | `obs`, `obs-data` | `127.0.0.1:3000` | UI і приймання трас; `HOSTNAME=0.0.0.0`, інакше Next.js слухає лише адресу хоста контейнера |
| `langfuse-worker` | `docker.langfuse.com/langfuse/langfuse-worker:4.102.0` | `obs-data` | немає | обробка черг, ClickHouse, Redis |
| `langfuse-postgres` | `postgres:17` | `obs-data` | немає | метадані Langfuse (окремо від `records-db`) |
| `langfuse-clickhouse` | `clickhouse/clickhouse-server:26.3.62.3` | `obs-data` | немає | `CLICKHOUSE_CLUSTER_ENABLED=false` (без ZooKeeper) |
| `langfuse-redis` | `redis:7` | `obs-data` | немає | `--requirepass`; `MISCONF` блокує записи при read-only диску |
| `langfuse-minio` | `cgr.dev/chainguard/minio` (тег `latest`, не зафіксовано) | `obs-data` | немає | події і медіа |

**Мережі.** `obs` — звичайна (не `internal`): її мають `langfuse-web`, orchestrator, crew-agents, eval-runner. `obs-data` — `internal: true`: бази і MinIO недоступні ні з хоста, ні з інших мереж.

**Винятки з політики безпеки (вендорні образи).** `read_only`, `cap_drop: ALL`, `no-new-privileges` не застосовано до шести сервісів Langfuse: їм потрібна запис у власні томи. Секрети тільки з `.env`. `TELEMETRY_ENABLED=false`.

**crew-agents збирається з кореня.** Контекст збірки — `.`, `crew-agents/Dockerfile` копіює `observability.py` і `guardrails.py` (як eval-runner). Залежності: `langfuse`, `openinference-instrumentation-crewai`, `opentelemetry-instrumentation-fastapi`, `opentelemetry-instrumentation-httpx`.

**Перевірка складання залежностей.** `uv pip install --dry-run` для `langfuse==5.3.0`, `openinference-instrumentation-langchain==0.1.94`, `openinference-instrumentation-crewai==1.1.34` не дає конфліктів із закріпленими версіями. `requirements.lock.txt` ще не оновлено.

**Статус.** Образи crew-agents і orchestrator з новою трасуванням не зібрано: Kiri у стані read-only (OPERATIONS §13).

## 25. Базові образи: Chainguard glibc-dynamic для Rust-сервісів (Q-25, 2026-12-22)

**Причина.** Скан `gateway` на `debian:trixie-slim` (§20) давав 62 Critical/High, усі в шарі `apt-get install ca-certificates` базового образу, без виправлення в upstream (`fixed` порожній). Рантайм з пакетами Debian вносив їх у кожен Rust-сервіс.

**Заміри** (`kiri scan --json`, Grype 0.120.1 у Kiri; однаковий набір образів):

| Варіант рантайму | Розмір образу | Знахідок усього | Critical/High | Пакетів | Примітка |
|---|---|---|---|---|---|
| `debian:trixie-slim` + apt (було) | 36.2 MB | 194 | 62 (усі без fix) | 2684 | apt-шар |
| `gcr.io/distroless/cc-debian13:nonroot` | 15.7 MB | 41 | 10 (без fix) | 1290 | немає shell і apt |
| `cgr.dev/chainguard/glibc-dynamic` (обрано) | 8.62 MB | 2 | 1 (без fix) | 69 | немає shell, apt, curl |

**Обрано Chainguard `glibc-dynamic`** з закріпленим digest `sha256:8d154854…6042d`. Причини: найменша поверхня і найменше знахідок. Залишилась одна High, `glibc-2.44` (CVE-2026-146837) без виправлення в upstream; її документуємо як зовнішню. Distroless дає ще 10 Critical/High, тож gateway на нього не переходить. Бінарник, зібраний на `rust:1.100-slim` (glibc 2.41), запускається на glibc 2.44: перевірено, процес стартує і сам видає помилку конфігурації (`GATEWAY_API_KEYS порожній`), тобто динамічний лінкер і бібліотеки на місці.

**Застосовано до:** `gateway`, `feedback-service`, `records-service`, `partner-mock`. Їхні runtime-стадії більше не мають `apt`, `curl` і `useradd`; користувач задається числом `USER 10001`.

| Сервіс | Образ було | Образ тепер | Знахідок Critical/High тепер |
|---|---|---|---|
| gateway | 36.2 MB | 8.62 MB | 1 (glibc, без fix) |
| feedback-service | 300 MB | 10.4 MB | 1 (glibc, без fix) |
| records-service | 298 MB | 8.74 MB | 1 (glibc, без fix) |
| partner-mock | 297 MB | 7.13 MB | 1 (glibc, без fix) |

Healthcheck цих сервісів переведено з `curl` на вбудовану підкоманду `<bin> --healthcheck` (спільний модуль `fp-shared::health`, тест `probe_is_true_only_for_200`), як у gateway (§17). Перевірено: усі чотири `healthy` після перезапуску і `healthcheck.py` зелений.

**Python-сервіси залишаються на `python:3.13-slim`.** Це `orchestrator` (206 знахідок, 63 Critical/High без fix) і `mcp-travel` (214, 70 Critical/High без fix). Альтернативи відхилено з причин:
- Chainguard `python:latest` — це Python **3.15.3**. Проєкт закріплено на 3.13 (`onnxruntime` не ставиться на 3.15, див. рядок «Python 3.13» у розділі про базові образи вище), тож перехід вимагає перевстановлення і перевірки всього стеку.
- Версійні теги Chainguard `python:3.13` і `python:3.13-dev` в реєстрі не знайдено (`manifest unknown`).
- Upstream `python:3.13-slim` перевірено на 2026-12-22: локальний образ збігається з останнім, новішої збірки немає.

Ці знахідки без виправлення в upstream і стосуються переважно пакетів Debian. Документуємо як зовнішній ризик з обмеженням до локальних стендів; усунути можна переходом на Python-базу Chainguard після того, як стек буде перевірено на 3.15.

**Пов'язані зміни.** `compose.yaml`: healthcheck `partner-mock`, `records-service`, `feedback-service` переведено на `--healthcheck`. Збірка через `kiri compose build` в цьому середовищі падає на credential helper; образи збираються `docker --context kiri build` з тимчасовим `DOCKER_CONFIG` (сценарій `scripts/rebuild_from_scratch.sh` робить це сам).
