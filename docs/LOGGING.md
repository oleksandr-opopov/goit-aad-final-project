# Логування: де зберігаються логи, формати, перевірка і обсяг

Документ описує всі логи проєкту fp-travel: де вони лежать, у якому форматі, що в них є, як їх перевірити та скільки вони займають. Цифри виміряні 2026-12-22 на поточному стеку (Kiri, Docker-контексти `kiri`). Де значення не перевірене, прямо написано «не перевірено».

Пов'язані документи: [OPERATIONS.md](OPERATIONS.md) (запуск), [SECURITY.md](SECURITY.md) (PII і маскування), [COVERAGE.md](COVERAGE.md) (статуси), README, розділ 4.1.

---

## 1. Огляд: чотири канали

| # | Канал | Хто пише | Де лежить | Для чого |
|---|---|---|---|---|
| L1 | Стандартний вивід контейнерів (stdout/stderr) | усі сервіси | журнал Docker на хості (`json-file`) | діагностика, помилки, старт/стоп |
| L2 | Файли-журнали агентів | orchestrator, eval-runner | volume `fp-travel_artifacts`, `fp-travel_eval-results` | траєкторія кроків, журнал підтверджень, результати оцінок |
| L3 | Записи в PostgreSQL | orchestrator, records-service, feedback-service | `records-db`, схеми `orchestrator`, `records`, `feedback` | стан, бронювання, події, оцінки якості |
| L4 | Трасування Langfuse (self-hosted, на цій машині) | orchestrator, crew-agents, eval-runner (LangChain, CrewAI, httpx) | Langfuse web і worker, сховища Langfuse у мережі `obs-data` | відлагодження агентів; вміст маскується до експорту (SEC-14) |

Окремо існують застарілі SQLite-файли (`agent_state.db`, `outbox.db`) у volume `fp-travel_agent-state`. Їх описано в розділі 7.

---

## 2. Джерела логів

### L1. Стандартний вивід контейнерів

| Сервіс | Мова | Формат рядка | Джерело |
|---|---|---|---|
| orchestrator | Python (uvicorn) | текст: `INFO:     Started server process [1]` | uvicorn; додаткового `logging` немає |
| mcp-travel | Python (FastMCP + uvicorn) | текст uvicorn + рядки `logging` (див. нижче) | `basicConfig` у `mcp_server.py` (режим streamable-http) |
| crew-agents | Python (FastAPI + uvicorn) | текст uvicorn + рядки `logging` | `basicConfig` у `crew-agents/app.py` |
| gateway | Rust (axum) | JSON | `tracing_subscriber::fmt().json()` |
| feedback-service | Rust | JSON | те саме |
| records-service | Rust | JSON | те саме |
| partner-mock | Rust | JSON | те саме |
| nats | NATS | текст | образ `nats:2.10-alpine` |
| records-db | PostgreSQL | текст | образ `postgres:16-alpine` |
| chroma-db | ChromaDB | текст | образ `chromadb/chroma:1.5.9` |
| eval-runner | Python (job) | текст у терміналі | контейнер створюється з `--rm`, його логи зникають після завершення (див. розділ 6) |

Формат рядків у `docker logs -t` (додається Docker):

```text
2026-12-22T12:48:28.845982000Z INFO:     Started server process [1]
2026-12-22T12:49:05.661979000Z ERROR    Error in standalone SSE      streamable_http.py:775
2026-12-22T10:30:11.051026000Z {"timestamp":"2026-12-22T10:30:11.043389Z","level":"INFO","fields":{"message":"gateway listening","bind":"0.0.0.0:8000"},"target":"gateway"}
```

Рядки Python-логера (`crew-agents`, `mcp-travel`) мають вигляд:

```text
2026-12-22 12:51:01,505 ERROR crew_agents: search_knowledge via MCP failed: query_len=23 top_k=3
```

Час у них — локальний час контейнера (у наших контейнерах UTC), без часового пояса в рядку. Перевірено: рядок з'явився в `docker logs` після відтворення збою.

Rust-рядки мають поля `timestamp` (RFC 3339, UTC), `level`, `fields.message` та додаткові поля події, `target` (ім'я модуля).

### L2. Файли-журнали в volume

| Файл | Volume | Хто пише | Формат | Коли перезаписується |
|---|---|---|---|---|
| `trajectory.json` | `fp-travel_artifacts` → `/data/artifacts` (orchestrator) | `TrajectoryLogger` | JSON-масив (відступ 2), події з полем `ts` | при кожному `save()`, тобто після кожного запиту; містить події поточного процесу orchestrator |
| `approval_log.jsonl` | те саме | orchestrator | JSON Lines, по одному запису в рядок | тільки дописується (`append`) |
| `eval_results.json` | `fp-travel_eval-results` → `/app/artifacts` (eval-runner) | `evals.py` | один JSON-об'єкт | при кожному прогоні оцінок |
| `trajectory_evals.json` | те саме | `evals.py` | JSON-масив подій (той самий формат, що в `trajectory.json`) | при кожному прогоні |
| `eval_w5b.json`, `red_team_results.json`, `trajectory_redteam.json` | те саме | скрипти оцінок | JSON | при відповідних прогонах |
| `agent_state.db`, `outbox.db` | `fp-travel_agent-state` → `/data/state` | старі SQLite-версії | SQLite | **застарілі**, див. розділ 7 |

Схема події траєкторії (`trajectory.json` і `trajectory_evals.json`):

```json
{
  "ts": 1797941977.9111493,
  "agent_name": "booker",
  "thread_id": "pg-restart-1797941969",
  "event": "booking_created",
  "booking_id": "BK-282e5a8b"
}
```

- `ts` — час у секундах від epoch (float, UTC).
- `agent_name` — хто зробив крок (`supervisor`, `planner`, `booker`, `researcher`, `general`, `crew` тощо).
- `thread_id` — ідентифікатор розмови; ним можна зв'язати події одного запиту.
- `event` — тип події, решта полів залежить від типу.

Типи подій, які пише граф LangGraph (`mas_langgraph.py`): `route`, `tool_call`, `tool_denied`, `retrieve`, `crew_call`, `crew_error`, `approval_requested`, `approval_decided`, `booking_created`, `steps_dropped`, `hook_failed`. У прогоні оцінок також з'являється `final` (із `stop_reason`). Поля `ts` і `event` є в кожній події.

Схема запису `approval_log.jsonl`:

```json
{"ts": "2026-12-22T08:46:32.491578+00:00", "thread_id": "w5b-1797929188", "tool": "book_hotel",
 "approver_id": "ops-1", "decision": "approve",
 "args_before": "{'city': 'Paris', 'nights': 2, ...}", "args_after": "{'city': 'Paris', 'nights': 2, ...}",
 "ignored_fields": "[]", "recalculated": "False", "reason": ""}
```

- `ts` — ISO 8601 з часовим поясом UTC (на відміну від `trajectory.json`).
- `args_before` / `args_after` — рядки з Python-представлення словника (`repr`), не вкладений JSON-об'єкт. Це слабкість формату, див. розділ 7.
- Кожен запис проходить `mask_value` до запису (SEC-06).

Схема `eval_results.json`:

```json
{"generated_at": "...", "model": "...", "summary": {...},
 "results": [{"scenario_id": "SC-03", "query": "...", "expected_behavior": "...", "actual": "...",
              "agents_used": [...], "tools_called": [...], "latency_ms": 8525, "pass": true}]}
```

### L3. PostgreSQL (records-db)

| Схема | Таблиця | Що зберігає | Колонки (тип) |
|---|---|---|---|
| `orchestrator` | `checkpoints` | знімки стану графа LangGraph по `thread_id` | серіалізований стан (LangGraph `checkpoint`) |
| `orchestrator` | `checkpoint_writes` | проміжні записи каналів | серіалізовані значення |
| `orchestrator` | `checkpoint_blobs` | великі значення стану | серіалізовані значення |
| `orchestrator` | `checkpoint_migrations` | версії схеми checkpointer | службова |
| `orchestrator` | `outbox` | події для NATS (transactional outbox) | `id:bigint, subject:text, body:bytea, state:text, attempts:integer, created_at:text, sent_at:text` |
| `records` | `bookings` | бронювання | `request_id, booking_id, city, nights:int, total_cost_eur:numeric, status, updated_at` |
| `records` | `payments` | події платежів | `id, booking_id, provider_event_id, status, order_status, received_at` |
| `records` | `events_seen` | ідемпотентність споживача NATS | `event_id:uuid, subject, processed_at` |
| `records` | `quality_events` | події якості | `event_id, event_type, feedback_id, payload:jsonb, received_at` |
| `records` | `verification_events` | кроки верифікації бронювання | `id, booking_id, step, provider_event_id, status, details:jsonb, received_at` |
| `feedback` | `feedback` | відгуки користувачів | `id:uuid, session_id, text, status, created_at` |
| `feedback` | `quality_scores` | оцінки якості відгуків | `feedback_id, score:smallint, explanation, injection_suspected:bool, scored_at` |

Поточні обсяги (вимірено): `orchestrator.checkpoints` 19 рядків, `checkpoint_writes` 83, `checkpoint_blobs` 29, `outbox` 12; `records.bookings` 29, `payments` 47, `events_seen` 282. Розмір усіх таблиць разом — порядку 1 МБ.

### L4. Langfuse (self-hosted, з 2026-12-22)

LangSmith замінено на Langfuse, що працює на цій машині. Актуальний опис: [OPERATIONS.md](OPERATIONS.md) §13 і [CONTAINERS.md](CONTAINERS.md) §24. Абзаци нижче про LangSmith історичні; маскування до експорту (`mask_otel_spans`) додано.

### L4-історія. LangSmith

`LANGSMITH_TRACING` задається в `compose.yaml` і береться з `.env`. Значення за замовчуванням `false`. До 2026-12-22 у `.env` стояло `true`, і orchestrator та crew-agents надсилали трасу LLM-викликів (промпти, відповіді, виклики інструментів) у хмару LangSmith, проєкт `fp-travel-mas`. **Зараз трасування вимкнено**: `.env` містить `LANGSMITH_TRACING=false`, обидва сервіси пересоздано і перевірено (`false` у середовищі контейнерів).

Маскування PII (`mask_pii`) застосовується до `trajectory.json` і `approval_log.jsonl`, але в коді проєкту не знайдено його застосування до трас LangSmith. Тобто тексти користувача в трасах потрапляють у хмару без маскування. Перевірити, чи це так і для crew-agents, не вдалося: там `LANGSMITH_TRACING` теж задано в `compose.yaml`, але поточне значення в crew-agents не перевірялося.

---

## 3. Що саме зберігається (і що ні)

| Тип даних | Де | Маскується? |
|---|---|---|
| Тексти запитів і відповідей агентів | `trajectory.json` (поля результатів), LangSmith (якщо увімкнено), PostgreSQL (`checkpoints`) | у `trajectory.json` так (`mask_value`); у LangSmith і checkpoints — не знайдено |
| Аргументи бронювання (місто, ночі, сума) | `approval_log.jsonl`, `checkpoints`, `records.bookings` | у `approval_log` так |
| Ідентифікатор підтверджувача (`approver_id`, напр. `ops-1`) | `approval_log.jsonl`, `trajectory.json` | ні, шаблони PII його не змінюють; це службовий ідентифікатор, а не особисті дані |
| Email, телефон, IBAN UA, номер картки, РНОКПП, паспорт | ті самі місця, де є тексти | маскуються шаблонами `mask_pii`: `[EMAIL_REDACTED]`, `[PHONE_REDACTED]`, `[IBAN_UA_REDACTED]`, `[CARD_REDACTED]`, `[IPN_REDACTED]`, `[PASSPORT_REDACTED]` |
| Токени, ключі, паролі | лише в `.env` і в середовищі контейнерів | у логи не пишуться (перевірено пошуком шаблонів у зібраних логах: 0 збігів) |
| Текст запиту до пошуку знань | не пишеться в логи (лише довжина `query_len`) | — |

Правило для нового коду: у логи не потрапляють секрети і текст запиту користувача; помилки пишуться з типом винятку і traceback.

---

## 4. Обсяг

Виміряно на поточних даних:

| Що | Обсяг | Як виміряно |
|---|---|---|
| Логи контейнерів, один повний прогін SC (7 сценаріїв) | **+74 КБ** | різниця розмірів `container.log` усіх контейнерів проєкту до і після `evals.py` |
| Логи контейнерів, усього на зараз | ≈ 370 КБ | сума `container.log` після прогону |
| `mcp-travel`, рядків у логах | 1 996, з них 1 690 — рамки traceback | підрахунок у зібраному логу |
| `eval_results.json` (один прогін) | ≈ 5 КБ | файл у volume |
| `trajectory_evals.json` (один прогін, 29 подій) | ≈ 5 КБ | файл у volume |
| `trajectory.json` (поточний процес) | 746 Б | файл у volume |
| `approval_log.jsonl` (29 записів) | ≈ 10 КБ, ≈ 350 Б на запис | файл у volume |
| PostgreSQL, усі схеми | ≈ 1 МБ | `pg_total_relation_size` |
| Застарілі SQLite (`agent_state.db`, `outbox.db`) | 1,4 МБ і 78 КБ | файли у volume |
| Eval-runner stdout (один прогін) | ≈ 4 КБ | вивід `evals.py` у терміналі; у репозиторій попередні копії лежать у `artifacts/eval_runs/` |

Прогноз: один прогін оцінок дає близько 80–90 КБ разом (логи контейнерів плюс результати). Без ліміту розміру Docker-журнал росте безмежно. Для поточного обсягу це не критично, але на тривалій роботі варто обмежити (див. розділ 7).

Найбільший шум — `mcp-travel`. За 6 збоїв `Error in standalone SSE` (`ClosedResourceError`) записано 1 690 рядків рамок traceback, тобто приблизно 280 рядків на один збій. Причина не розбиралась. Ймовірно, це закриття GET-потоку SSE клієнтом: crew-agents відкриває нову MCP-сесію на кожен пошук.

---

## 5. Як перевірити

Усі команди перевірені на поточному стеку.

```bash
# Логи одного сервісу з часом Docker за останні 10 хвилин
docker logs -t --since 10m fp-travel-crew-agents-1

# Лише помилки в усіх контейнерах проєкту
for c in $(docker ps --filter label=com.docker.compose.project=fp-travel --format '{{.Names}}'); do
  docker logs "$c" 2>&1 | grep -E 'ERROR|"level":"ERROR"|Traceback' | sed "s/^/$c: /"
done

# Зібрати все в локальну папку (git-ignored)
SINCE=2h scripts/collect_logs.sh

# Траєкторія останнього запиту (читання з volume без зміни)
docker run --rm -v fp-travel_artifacts:/v:ro --entrypoint cat fp-mcp-travel:dev /v/trajectory.json | python3 -m json.tool | head -40

# Останні записи журналу підтверджень
docker run --rm -v fp-travel_artifacts:/v:ro --entrypoint tail fp-mcp-travel:dev -n 3 /v/approval_log.jsonl

# Результати оцінок: підсумок
docker run --rm -v fp-travel_eval-results:/a:ro --entrypoint python fp-eval-runner:dev \
  -c "import json; d=json.load(open('/a/eval_results.json')); print(d['summary'])"

# Розмір файлу Docker-журналу контейнера на хості
stat -f %z "$(docker inspect -f '{{.LogPath}}' fp-travel-orchestrator-1)"

# PostgreSQL: таблиці й розміри
docker exec -i fp-travel-records-db-1 sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB"' <<'SQL'
\dt orchestrator.*
\dt records.*
SQL
```

Зібраний архів без Docker:

```bash
tar -xzOf logs/<мітка>/volumes/fp-travel_artifacts.tar.gz ./trajectory.json | python3 -m json.tool | head -40
```

---

## 6. На що орієнтуємось

- **Python:** стандартний модуль `logging` з `basicConfig` (текст). Виняток записується через `log.exception` з traceback. Структурованого JSON у Python-сервісах немає.
- **Rust:** `tracing` з `tracing-subscriber` у JSON-режимі. Рівень через `RUST_LOG`, за замовчуванням `info`.
- **Траєкторія і журнал підтверджень:** власний формат JSON / JSON Lines, без зовнішньої схеми.
- **Часові мітки:** RFC 3339 (Docker `-t`, Rust), epoch-секунди (`trajectory.json`), ISO 8601 (`approval_log.jsonl`). Три різні формати в одному проєкті.
- **Не використовуються:** OpenTelemetry, централізований збір (Loki, ELK, Datadog). Логи живуть локально в Docker і volume-ах.
- **Ідентифікатори для зв'язування:** `thread_id` є в `trajectory.json`, `approval_log.jsonl`, `checkpoints`. У рядках контейнерів його немає, тому зв'язати uvicorn-рядок із подією траєкторії неможливо.

---

## 7. Ризики і прогалини

| # | Що | Наслідок | Варіанти вирішення |
|---|---|---|---|
| R1 | ~~`LANGSMITH_TRACING=true` в orchestrator~~ **Закрито 2026-12-22:** трасування вимкнено (`.env`, пересоздано orchestrator і crew-agents) | тексти користувача більше не йдуть у LangSmith. Щоб знову увімкнути трасування, треба або спершу додати приховування вхідних даних (`hide_inputs`/`hide_outputs`) з `mask_pii`, або свідомо прийняти ризик для розробки | — |
| R2 | Docker `json-file` без `max-size` | журнал росте без обмеження | додати `logging: options: {max-size: 10m, max-file: "3"}` у `compose.yaml` для кожного сервісу |
| R3 | шум з `ClosedResourceError` у `mcp-travel` (1 690 рядків за 6 збоїв) | ускладнює пошук реальних помилок | з'ясувати причину в SDK або відфільтрувати класи винятків у логері |
| R4 | різні формати (текст у Python, JSON у Rust, три формати часу) | важко агрегувати | перевести Python-сервіси на JSON-логер (наприклад, `python-json-logger`) і привести час до RFC 3339 UTC |
| R5 | `args_before` / `args_after` у `approval_log.jsonl` — рядки `repr`, не JSON | незручно розбирати | писати вкладений JSON-об'єкт |
| R6 | логи eval-runner зникають через `--rm` | результати є лише у файлах, а текст прогону втрачається | зберігати `evals.py` stdout у volume або в `artifacts/eval_runs/` автоматично |
| R7 | застарілі `agent_state.db` і `outbox.db` у volume `fp-travel_agent-state`; том ще змонтовано в orchestrator як `/data/state` | плутають аналіз; orchestrator їх не пише (ORCH_DB_URL задано) | видалити файли і том після підтвердження; прибрати монтування з compose |
| R8 | немає спільного ідентифікатора запиту між сервісами | важко простежити один запит через gateway → orchestrator → crew-agents → mcp-travel | передавати `X-Request-ID` і писати його в усі логи |
| R9 | `trajectory.json` перезаписується при кожному `save()` і містить лише події поточного процесу | після перезапуску orchestrator історія цього файлу втрачається | дописувати в JSON Lines, як `approval_log.jsonl` |

Рішення щодо R1 і R7 потрібне від власника проєкту. Решта — технічні покращення, їх можна робити окремо.
