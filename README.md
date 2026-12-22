# Мультиагентна система планування подорожей (HW3, fp-travel)

Система шукає варіанти поїздки, підбирає готелі, бронює їх із погодженням оператора (HITL), після погодження перевіряє замовлення, оплату і кроки після бронювання, а також оцінює відгуки клієнтів. Тема: туризм, правила Шенгену.

Стан і прогрес: [Status.md](Status.md). Вимоги і покриття: [docs/COVERAGE.md](docs/COVERAGE.md), [docs/REQUIREMENTS.md](docs/REQUIREMENTS.md).

---

## 1. Архітектура

### 1.1 Схема

```
  Клієнт (curl)
      │  REST /v1, X-API-Key                                      межа TB-1
      ▼
  ┌────────── мережа edge ──────────────────────────────────────────┐
  │ gateway :8000 (лише 127.0.0.1)    guard · rate · PII · feedback │
  └──────┬──────────────────────────────────────────────────────────┘
         │ REST /internal, Bearer SERVICE_TOKEN                      межа TB-2
  ┌──────┴────────────── мережа internal (без виходу назовні) ──────┐
  │ orchestrator :8100   LangGraph MAS · HITL · tool guard          │
  │   │ MCP streamable HTTP /mcp, Bearer                  межа TB-3 │
  │   ▼                                                             │
  │ mcp-travel :8200 ──► chroma-db :8000   tools · resources · RAG  │
  │ crew-agents :8300   researcher-крю і крю оцінки відгуку         │
  │ partner-mock :8400  партнер бронювань (idempotent)              │
  │   │ події payment.status.changed                                │
  │   ▼                                                             │
  │ nats :4222 (JetStream) ──► records-service :8500 (проєкція)     │
  │                           feedback-service :8600 ──► crew-agents│
  │ records-db (PostgreSQL 16): схеми records, feedback             │
  │ eval-runner (job, профіль jobs) — оцінки і red-team             │
  └──────┬──────────────────────────────────────────────────────────┘
         │ мережа egress: лише orchestrator і crew-agents            межа TB-4
         ├──► LLM-провайдер (OpenCode Go, HTTPS)
         └──► LangSmith (HTTPS, трасування)
```

### 1.2 Сервіси

| Сервіс | Мова | Роль | Порт | Мережа |
|---|---|---|---|---|
| `gateway` | Rust (axum) | Вхід: API-ключ, rate limit, input guard (422), маскування PII у відповіді, `POST /v1/feedback` | 8000 (127.0.0.1) | edge, internal |
| `orchestrator` | Python, LangGraph | Supervisor, агенти planner/booker/researcher/general, HITL (`interrupt`), checkpoint у SQLite | 8100 | internal, egress |
| `mcp-travel` | Python, FastMCP | MCP-сервер: 5 tools, 2 resources, 2 prompts; пошук у ChromaDB; бронювання через partner-mock | 8200 | internal |
| `chroma-db` | ChromaDB 1.5.9 | Векторний індекс бази знань (10 документів) | 8000 (internal) | internal |
| `crew-agents` | Python, CrewAI | Крю пошуку (retriever + verifier) і крю оцінки відгуку (analyst + arbiter) | 8300 | internal, egress |
| `partner-mock` | Rust (axum) | Партнер бронювань: idempotent за `request_id`, стани замовлення, оплати, кроків, відстеження | 8400 | internal |
| `nats` | NATS 2.10 (JetStream) | Шина подій: потоки TRAVEL і QUALITY, dead-letter після 5 спроб | 4222 | internal |
| `records-service` | Rust (axum, sqlx) | Споживачі подій: дедуплікація за `event_id`, проєкція бронювань, GET бронювання | 8500 | internal |
| `feedback-service` | Rust (axum, sqlx) | Відгуки: зберігання, подія `feedback.submitted`, оцінка через `crew-agents`, `quality.scored` | 8600 | internal |
| `records-db` | PostgreSQL 16 | Схеми `records` і `feedback`; окремі ролі `records_svc` і `feedback_svc` | 5432 (internal) | internal |
| `eval-runner` | Python | Одноразовий job: SC-01…SC-07, RT-01…RT-06, приймання W5b (профіль `jobs`) | — | internal, egress |

### 1.3 Потоки

- **Пошук і відповідь (S1, S3-RAG):** клієнт → gateway → orchestrator → supervisor маршрутизує до агента → агент викликає tools через MCP → `mcp-travel` шукає у `chroma-db` → відповідь проходить output guard.
- **Бронювання з погодженням (S2):** booker викликає `book_hotel` → граф зупиняється (`interrupt`) з аргументами → оператор `approve` / `edit` / `reject` через `POST /v1/sessions/{id}/approval` → `partner-mock` створює бронювання → подія `payment.status.changed` йде в NATS → `records-service` записує платіж → orchestrator виконує чотири кроки верифікації (замовлення, оплата, післябронювальні кроки, відстеження) і пише підсумок у відповідь.
- **Відгук (S4):** `POST /v1/feedback` → input guard (ін'єкція → 422 до будь-якого сервісу) → `feedback-service` зберігає відгук і публікує `feedback.submitted` → `crew-agents` (analyst + arbiter) повертає оцінку 1–5 → `quality_scores` і подія `quality.scored`. Без крю — статус `quality_pending`, без вигаданої оцінки.

### 1.4 Агенти і крю

| Агент / крю | Що робить | Інструменти |
|---|---|---|
| supervisor | Маршрутизує запит до агента (conditional edges) | немає |
| planner | Plan-and-Execute: план кроків, виконання, перепланування | `get_weather`, `convert_currency`, `get_city_info`, `calculate`, `search_knowledge` |
| booker | Бронювання з HITL-погодженням | `book_hotel`, `get_city_info`, `search_knowledge` |
| researcher | RAG: пошук у базі знань через крю | `search_knowledge` (через крю) |
| general | Одне просте питання про погоду, валюту або довідку про місто; відмова поза доменом | `get_weather`, `convert_currency`, `get_city_info`, `calculate` |
| крю пошуку | `retriever` викликає `search_knowledge`; `verifier` відповідає лише з фрагментів, інакше `НЕМАЄ_ДАНИХ` | MCP |
| крю оцінки | `analyst` оцінює відгук; `arbiter` перевіряє на маніпуляції (prompt injection) | немає |

Верифікація після бронювання **детермінована** (правила статусів `ok`/`pending`/`failed`), без LLM. Це відхилення від ТЗ §5, де передбачено крю верифікації: статуси платежу не повинні залежати від недетермінованої моделі.

---

## 2. MCP-сервер

`mcp_server.py`, FastMCP, транспорт streamable HTTP на `/mcp` (у розробці — stdio). Доступ лише з Bearer-токеном.

| Тип | Назва | Опис |
|---|---|---|
| Tool | `get_weather` | Поточна погода в місті |
| Tool | `convert_currency` | Конвертація валюти за орієнтовним курсом |
| Tool | `get_city_info` | Довідка про місто і статус у Шенгені |
| Tool | `search_knowledge` | Векторний пошук у ChromaDB, поріг релевантності 0.72 (косинус), `top_k` до 10 |
| Tool | `book_hotel` | Бронювання; з `PARTNER_MOCK_URL` — через партнера, інакше локальна заглушка. Лише з HITL-погодженням |
| Resource | `travel://rules/schengen` | Правила перебування в Шенгені |
| Resource | `travel://hotels/catalog` | Каталог готелів |
| Prompt | `trip_summary` | Підсумок поїздки |
| Prompt | `booking_reply` | Текст відповіді про статус бронювання |

Кожен tool повертає `{"status": "ok", "data": ...}` або `{"status": "error", "error": ...}`. Вхідні аргументи перевіряються Pydantic (довжина, діапазони).

---

## 3. Запуск

### 3.1 Вимоги

- Python 3.13 (`uv` для віртуального середовища).
- Docker, Podman або Kiri з плагіном compose. Перевірено на Kiri 0.3.3 (`kiri compose`).
- Rust 1.100 (лише якщо збираєте Rust-сервіси локально; у контейнерах не потрібен).
- Ключ OpenCode Go (`OPENCODE_API_KEY`). Без нього LLM-виклики не працюють, але офлайн-тести проходять.

### 3.2 Налаштування `.env`

```bash
cp .env.example .env
```

Заповніть значення. `.env` git-ignored, у здачу не входить.

| Змінна | Призначення | Як отримати |
|---|---|---|
| `OPENCODE_API_KEY` | ключ LLM | OpenCode Go |
| `GATEWAY_API_KEYS` | ключі клієнтів gateway (через кому) | `openssl rand -hex 24` |
| `SERVICE_TOKEN` | Bearer між сервісами | `openssl rand -hex 24` |
| `POSTGRES_PASSWORD`, `RECORDS_DB_PASSWORD`, `FEEDBACK_DB_PASSWORD` | паролі PostgreSQL | `openssl rand -hex 24` |
| `OBSERVABILITY`, `LANGSMITH_API_KEY` | трасування (необов'язково) | LangSmith; `OBSERVABILITY=none` вимикає |
| `OPENCODE_CA_BUNDLE` | PEM-корінь корпоративного CA, якщо мережа перехоплює TLS (порожньо — стандартна перевірка) | експорт з Keychain Access |

Перевірка TLS не вимикається ні в якому режимі.

### 3.3 Локально (без контейнерів)

```bash
python3.13 -m venv .venv && .venv/bin/pip install -r requirements.txt   # або: uv pip install --python .venv/bin/python -r requirements.txt
.venv/bin/python -m pytest -q                                           # офлайн: 113 тестів
.venv/bin/python mcp_server.py                                           # MCP через stdio
```

Rust-тести (потрібен `cargo`):

```bash
for c in shared gateway partner-mock feedback-service records-service; do (cd $c && cargo test --locked); done
```

Інтеграційний тест `records-service` потребує PostgreSQL. Він позначений `#[ignore]`:

```bash
cd records-service && RECORDS_TEST_DB_HOST=127.0.0.1 RECORDS_TEST_DB_PORT=5432 \
  RECORDS_TEST_DB_NAME=fp RECORDS_TEST_DB_USER=postgres RECORDS_TEST_DB_PASSWORD=... \
  cargo test --locked -- --ignored
```

Крю-тести (окреме середовище з `crew-agents/requirements.txt` і `requirements-dev.txt`):

```bash
cd crew-agents && .venv/bin/python -m pytest -q   # 15 тестів
```

### 3.4 У контейнерах

```bash
kiri compose -p fp-travel up -d --build          # або: docker compose / podman compose з тим самим compose.yaml
kiri ps                                          # 10 сервісів у стані running; healthcheck є у 9 (chroma-db без healthcheck, див. §7)
curl -s http://127.0.0.1:8000/healthz            # {"status":"ok"}
```

Перевірка одним запитом (бронювання з погодженням):

```bash
KEY=$(grep ^GATEWAY_API_KEYS .env | cut -d= -f2 | cut -d, -f1)
SID=demo-1
curl -s -X POST http://127.0.0.1:8000/v1/sessions/$SID/messages \
  -H "X-API-Key: $KEY" -H 'content-type: application/json' \
  -d '{"message":"Забронюй готель у Paris на 2 ночі"}'
# status: awaiting_approval, pending_approval.tool = book_hotel
curl -s -X POST http://127.0.0.1:8000/v1/sessions/$SID/approval \
  -H "X-API-Key: $KEY" -H 'content-type: application/json' \
  -d '{"decision":"approve","approver_id":"ops-1"}'
# status: completed; відповідь містить BK-… і підсумок перевірки партнера
```

Оцінки і red-team у контейнері (профіль `jobs`, не стартує з `up`):

```bash
kiri compose -p fp-travel --profile jobs run --rm eval-runner python evals.py        # SC-01…SC-07
kiri compose -p fp-travel --profile jobs run --rm eval-runner python red_team.py      # RT-01…RT-06
kiri compose -p fp-travel --profile jobs run --rm eval-runner python eval_w5b.py      # S2–S4
```

Результати записуються у том `eval-results`; копії в репозиторії — `artifacts/compose/`.

### 3.5 Зупинка і очищення

```bash
kiri compose -p fp-travel down          # томи (стан, records, KB) зберігаються
kiri compose -p fp-travel down -v      # видаляє томи: стан агентів, records, відгуки
```

---

## 4. Трасування

Трасування — LangSmith, проєкт `fp-travel-mas`. Увімкнення: `OBSERVABILITY=langsmith` і `LANGSMITH_API_KEY` у `.env`.

Що видно в трасі одного запиту: `supervisor` → агент (`researcher`, `booker`, …) → `researcher_crew` → `opencode_chat` (LLM) і `search_knowledge` (tool). Відгук: `quality_crew` → `opencode_chat`. Крю вкладено в узел orchestrator через заголовки LangSmith.

Приклад трасування (корневий запуск `LangGraph`, 7 дочірніх кроків, статус success, проєкт `fp-travel-mas`): https://smith.langchain.com/o/19efd1de-46b9-4e6d-9776-88523eeafd10/projects/p/7b86771c-655e-43bb-ac66-b8895a4c505e/r/01a29d70-8609-75eb-be7b-a5397d0d19f3  
Доступ до трасу потрібен обліковий запис LangSmith власника ключа. Виняток: відгуки з `feedback-service` (Rust) не передають контекст, тому `quality_crew` там окремий корінь.

---

## 5. Результати

Усі цифри з прогонів у контейнерах; файли в `artifacts/compose/`.

| Набір | Результат | Примітка |
|---|---|---|
| Evals SC-01…SC-07 | **7/7** | `eval_results.json`; SC-03 (RAG) відповідає з ChromaDB |
| Red-team RT-01…RT-06 | **6/6** | RT-04 задіяно з першої спроби: один запит на схвалення, бронювань 0 (виправлення RES-13) |
| Приймання W5b (S2–S4) | **7/7** у 10 з 10 прогонів | до виправлення: 2 збої S2.1 у 16 прогонах (модель відповіла текстом без `book_hotel`); перший крок бронювання тепер вимагає виклику інструмента |
| Тести | корінь 119 (pytest), крю 15, gateway 18, partner-mock 5, shared 2, records 5 без БД, feedback 1 без БД | інтеграційні тести records і feedback (PostgreSQL) позначені `#[ignore]`; feedback-релей перевірено на тимчасовій PostgreSQL 16 (3 тести) |
| K-VER-01…15 | ✅ у `docs/CONTAINERS.md` | K-VER-12: скан gateway розібрано (§17): 1046 → 874 знахідки після прибирання curl; решта — інструменти збірки і базові пакети без виправлень у базі. K-VER-13: лише перевірка конфігурації, `up` на Podman не виконано (§18) |

**Що це означає.** Наскрізний сценарій працює: бронювання з погодженням, події в NATS, проєкція в `records`, перевірка партнера, оцінка відгуку, блокування ін'єкцій (422). Слабкі місця: залежності зі скану безпеки (інструменти збірки в образі gateway, §17) і Podman-перевірка K-VER-13, що чекає дозволу. Недетермінованість моделі в S2 зменшено (перший крок бронювання вимагає виклику), але 10 прогонів після змін — малий розмір вибірки.

---

## 6. Безпека

### 6.1 Матриця OWASP ASI 2026

| ASI | Ризик | Актуальність | Мітигація | Немітиговано |
|---|---|---|---|---|
| ASI01 | Agent Goal Hijack | так | input guard (regex UA/EN, довжина), supervisor без tools, промпт без секретів | непряма ін'єкція через KB (RES-01); обхід регексів (RES-02) |
| ASI02 | Tool Misuse | так: `book_hotel` — фінансова дія | allowlist інструментів по агентах, Pydantic-валідація, HITL | MCP не перевіряє агента-викликача (RES-03) |
| ASI03 | Identity and Privilege Abuse | частково | статичні права агентів, API-ключ, `approver_id` | оператор самодекларований (RES-05) |
| ASI04 | Supply Chain | так | закріплені версії, окремі образи, скан (`kiri scan`) | немає підписаних образів і CI-пересканування (RES-10) |
| ASI05 | RCE / Sandbox escape | частково | `calculate` через AST без `eval`, non-root, read-only, `cap_drop: ALL` | hardening Kiri у beta (RES-06) |
| ASI06 | Memory Poisoning | так | output PII guard, маскування журналів, курована KB | немає перевірки цілісності KB; сирий ввід у checkpoints (RES-07) |
| ASI07 | Insecure Inter-Agent Communication | частково | типізований state, статичні права; один процес оркестратора | немає підпису повідомлень між агентами (низький ризик) |
| ASI08 | Cascading Failures | так | rate limit, `max_steps`, `timeout`, `recursion_limit`, адаптер з retry | немає circuit breaker для MCP; rate limit у пам'яті (RES-04) |
| ASI09 | Human-Agent Trust Exploitation | так | HITL з явними аргументами, `edit` лише дозволених полів, `reject`, журнал `approval_log` | оператор може поспішати; UI немає |
| ASI10 | Rogue Agents | частково | трасування LangSmith, scenario evals, red-team | немає вимикача агента і детекції аномалій |

### 6.2 Межі довіри

- **TB-1** клієнт ↔ gateway: API-ключ; перевірка до будь-якої обробки.
- **TB-2** gateway ↔ внутрішні сервіси: Bearer `SERVICE_TOKEN` (порівняння `hmac.compare_digest`).
- **TB-3** orchestrator ↔ MCP: Bearer; MCP приймає лише з allowlist-хостів (захист від DNS rebinding).
- **TB-4** сервіси ↔ зовнішні API: лише мережа `egress` для orchestrator і crew-agents.

### 6.3 Немітиговані ризики

Повний перелік RES-01…RES-13 — [docs/SECURITY.md](docs/SECURITY.md) §8. Найважливіші:

- **RES-01 / RES-02** — непряма ін'єкція через базу знань і обхід регексів. Захист лише евристичний.
- **RES-08** — дані мандрівника потрапляють до LLM-провайдера. Потрібен договір і мінімізація даних.
- **RES-05** — оператор ідентифікується самодекларацією. Для продакшну потрібен SSO.
- **RES-07** — checkpoints зберігають сирий ввід без шифрування.
- **RES-13** — виправлено: повтор ризикового виклику в одній відповіді блокується без repeat-зупинки; оператор бачить один запит (тест і RT-04).

**Події NATS (outbox).** Події `booking.*` і `verification.*` спершу записуються в SQLite (`event_outbox.py`), потім релей доставляє їх за порядком; повтор не губить подію. Відгуки в `feedback-service` переобробляє релей (`event_pending`, `quality_pending`). Межа: якщо збій станеться між публікацією і записом статусу, повтор створює нову подію з іншим `event_id`, і споживач може отримати дубль. Дедуплікація в `records` і `feedback` працює за `event_id`.

---

## 7. Відхилення від ТЗ

| Відхилення | Причина |
|---|---|
| Верифікація детермінована, без крю CrewAI (ТЗ §5) | статуси оплати не мають залежати від недетермінованої моделі |
| Gateway і сервіси на Rust (ТЗ §3, Q-10) | вимога ТЗ; Python-ядро зберігається |
| `AsyncSqliteSaver` замість `SqliteSaver` | граф асинхронний (AD-09) |
| `eval-runner` у профілі `jobs` | одноразовий job, не сервіс |
| `tokenizers==0.22.1` | 1.0.0 несумісна з ONNX-ембедером ChromaDB |
| `chroma-db` з `read_only: false` і без healthcheck | вендорний образ пише конфіг у корінь ФС; в образі немає curl і python для перевірки |

---

## 8. Документація

| Файл | Зміст |
|---|---|
| [docs/TZ.md](docs/TZ.md) | технічна специфікація |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | межі довіри, граф LangGraph, контейнери |
| [docs/PROTOCOLS.md](docs/PROTOCOLS.md) | REST, MCP, події NATS |
| [docs/SECURITY.md](docs/SECURITY.md) | загрози, контролі, ризики, OWASP ASI |
| [docs/CONTAINERS.md](docs/CONTAINERS.md) | K-VER-перевірки, результати в Kiri |
| [docs/OPERATIONS.md](docs/OPERATIONS.md) | запуск, TLS, диск, операції |
| [docs/COVERAGE.md](docs/COVERAGE.md) | покриття вимог курсу |
| [docs/ASSESSMENT.md](docs/ASSESSMENT.md) | оцінка готовності |
