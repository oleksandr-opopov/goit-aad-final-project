# Потоки даних (data flow)

Документ описує, які дані рухаються між компонентами, у якому форматі, куди зберігаються, хто їх читає і що з ними відбувається при збоях. Усі твердження звірені з кодом і запущеним стеком (2026-12-22). Де поведінка не перевірялась наживо, це позначено.

Пов'язані документи: [PROTOCOLS.md](PROTOCOLS.md) (контракти endpoints і подій), [USER_SCENARIOS.md](USER_SCENARIOS.md) (сценарії користувачів), [ARCHITECTURE.md](ARCHITECTURE.md) (компоненти і граф), [LOGGING.md](LOGGING.md) (логи), [MONITORING.md](MONITORING.md) (здоров'я), [STUBS.md](STUBS.md) (заглушки).

---

## 1. Карта компонентів і мереж

```mermaid
flowchart LR
    C[Клієнт] -->|HTTP :8000 X-API-Key| GW[gateway · Rust]
    GW -->|Bearer SERVICE_TOKEN| ORC[orchestrator · Python · LangGraph]
    GW -->|Bearer| FB[feedback-service · Rust]
    ORC -->|MCP streamable-http, Bearer| MCP[mcp-travel · Python · FastMCP]
    ORC -->|HTTP Bearer| CRW[crew-agents · Python · CrewAI]
    ORC -->|HTTP Bearer| PM[partner-mock · Rust]
    ORC -->|SQL| PG[(records-db · PostgreSQL)]
    CRW -->|MCP streamable-http| MCP
    MCP -->|HTTP| CH[(chroma-db · ChromaDB)]
    FB -->|HTTP Bearer| CRW
    FB -->|SQL| PG
    FB -->|NATS JetStream| NATS[(nats · JetStream)]
    ORC -->|outbox → JetStream| NATS
    PM -->|NATS JetStream| NATS
    NATS -->|pull consumer| RS[records-service · Rust]
    RS -->|SQL| PG
    ORC -->|HTTPS egress| LLM[(OpenCode Go LLM)]
    CRW -->|HTTPS egress| LLM
```

| Мережа | Хто в ній | Вихід назовні |
|---|---|---|
| `edge` | gateway | так, публікує порт `127.0.0.1:8000` |
| `internal` (`internal: true`) | усі сервіси | ні; внутрішня мережа без доступу до інтернету |
| `egress` | orchestrator, crew-agents, eval-runner | так, лише для виклику LLM |

Сервіси `records-db`, `nats`, `chroma-db`, `partner-mock`, `records-service`, `feedback-service`, `mcp-travel` поза `edge`. Ззовні їх не видно; перевірка з хоста — лише через [MONITORING.md](MONITORING.md).

---

## 2. Сховища даних

| Сховище | Що містить | Хто пише | Хто читає | Життєвий цикл |
|---|---|---|---|---|
| PostgreSQL `orchestrator.checkpoints`, `checkpoint_writes`, `checkpoint_blobs` | стан графа LangGraph по `thread_id` | orchestrator (`AsyncPostgresSaver`) | orchestrator (відновлення після рестарту, `GET /threads/{id}`) | без авто-видалення |
| PostgreSQL `orchestrator.outbox` | події бронювання до доставки в NATS | orchestrator (`EventOutbox`) | orchestrator (релей) | рядки лишаються зі станом `sent`; очищення не автоматичне |
| PostgreSQL `records.*` | бронювання, платежі, верифікації, оцінки, події з NATS | records-service (консюмер) | records-service, `GET /internal/v1/bookings/{id}` | без авто-видалення |
| PostgreSQL `feedback.feedback`, `feedback.quality_scores` | відгуки і оцінки якості | feedback-service | feedback-service (`GET /internal/v1/feedback/{id}`, релей) | без авто-видалення |
| NATS JetStream `TRAVEL` (booking.requested, booking.confirmed, payment.status.changed, verification.step.completed) | події для records-service | orchestrator (через outbox), partner-mock | records-service | за замовчуванням JetStream |
| NATS JetStream `QUALITY` (feedback.submitted, quality.scored) | події для records-service | feedback-service | records-service | те саме |
| ChromaDB колекція `travel_kb` | 10 англомовних документів, ембедінги | mcp-travel (при першому пошуку) | mcp-travel (`search_knowledge`) | статична; **демо-набір** ([STUBS.md](STUBS.md)) |
| volume `fp-travel_artifacts` | `trajectory.json`, `approval_log.jsonl` | orchestrator | людина (аналіз) | до видалення volume |
| volume `fp-travel_eval-results` | результати оцінок і red-team | eval-runner | людина, звіти | до видалення volume |
| volume `fp-travel_agent-state` | `agent_state.db`, `outbox.db` | **старі SQLite-версії** | ніхто (orchestrator тепер на PostgreSQL) | застарілі; R7 у [LOGGING.md](LOGGING.md) |
| `partner-mock` (пам'ять процесу) | бронювання партнера | partner-mock | partner-mock | втрачається при рестарті контейнера ([STUBS.md](STUBS.md)) |
| Docker json-file, файли `logs/` | логи контейнерів і їх копії | Docker, `collect_logs.sh` | людина | без ліміту розміру (R2 у [LOGGING.md](LOGGING.md)) |

---

## 3. Формати даних

| Межа | Формат | Авторизація | Примітка |
|---|---|---|---|
| Клієнт → gateway | JSON по HTTP | `X-API-Key` (список у `GATEWAY_API_KEYS`) | session_id `^[A-Za-z0-9_-]{1,64}$` |
| gateway → orchestrator, feedback-service, crew-agents, partner-mock, records-service | JSON по HTTP | `Authorization: Bearer <SERVICE_TOKEN>` | один спільний токен для внутрішніх викликів (спрощення MVP) |
| orchestrator / crew-agents → mcp-travel | MCP, streamable-http | `Bearer <SERVICE_TOKEN>` | MCP-відповіді `{"status": "ok"\|"error", ...}` |
| NATS | JSON-конверт `{event_id, type, produced_at, data}` | за мережею `internal` | JetStream, at-least-once; повтори і dead-letter (`<subject>.dead`) |
| PostgreSQL | SQL, типи з таблиць ([LOGGING.md](LOGGING.md) §2 L3) | логін роллю служби (ізоляція схем, перевірено) | пароль з `.env` |
| ChromaDB | HTTP v2 клієнта Chroma | без авторизації в мережі `internal` | ембедінг `ONNXMiniLM_L6_V2` |

---

## 4. Потоки

### F1. Запит мандрівника (звичайний хід)

Перевірено наживо: SC-01 через gateway повертає `status: completed`, `tools_called: ["get_weather"]`.

| Крок | Компонент | Дані на вході | Дія | Дані на виході |
|---|---|---|---|---|
| 1 | клієнт → gateway | `POST /v1/sessions/{id}/messages`, `{"message"}`, `X-API-Key` | перевірка ключа (401), session_id (400), rate limit (429), input guard: довжина, інʼєкції (422) | — |
| 2 | gateway → orchestrator | `{"message"}` (очищений) | `POST /internal/v1/threads/{id}/messages` | — |
| 3 | orchestrator | повідомлення | завантаження стану потоку з `checkpoints`; supervisor обирає маршрут (LLM, `RouteDecision`) | подія `route` у траєкторії |
| 4 | агент (`general`, `planner`, `researcher`, `booker`) | запит і стан | ReAct або Plan-and-Execute; кожен виклик інструмента проходить `tool_guardrail` | події `tool_call`, `tool_denied` |
| 5 | інструмент | аргументи | `get_weather` і т. ін. через MCP; `search_knowledge` — ChromaDB; `researcher` — крю (F5) | MCP-відповідь `{"status", "data"}` |
| 6 | orchestrator | результат графа | `RunResult`; запис стану в `checkpoints`; `trajectory.json` через `save()` | рядок у `trajectory.json` |
| 7 | gateway | `RunResult` | output guard: маскування PII (`mask_json`), поле `pii_masked` | JSON клієнту |

Збої на кроці 5: див. розділ 5.

**Зауваження (перевірено, F1-Z1).** Історія `messages` у стані зберігається лише для маршруту `booker`. Для `general`, `planner` і `researcher` `messages_count` у `GET /v1/sessions/{id}` дорівнює 0, і другий хід не бачить першого. Деталі в [QUESTIONS.md](QUESTIONS.md) (Q-29).

### F2. Погодження оператора (HITL)

| Крок | Компонент | Дані | Дія |
|---|---|---|---|
| 1 | orchestrator | хід booker з `book_hotel` | граф зупиняється на `interrupt()`; стан з `pending_approval` записується в `checkpoints` |
| 2 | gateway → клієнт | `RunResult` зі `status: awaiting_approval`, `pending_approval` | 200 |
| 3 | оператор → gateway | `POST /v1/sessions/{id}/approval`, `{"decision", "args", "reason", "approver_id"}` | валідація (400); 404 якщо очікування немає; 409 якщо рішення не відповідає очікуванню |
| 4 | orchestrator | `Command(resume=decision)` | `approve`/`edit` → F3; `reject` або невалідне рішення → без бронювання |
| 5 | orchestrator | рішення | запис у `approval_log.jsonl` (маскування PII, append-only) і події `approval_requested`, `approval_decided` |

Перевірено: рестарт orchestrator з відкритим очікуванням зберігає його (BK-282e5a8b після рестарту, PostgreSQL).

### F3. Бронювання і верифікація

| Крок | Компонент | Дані | Дія | Подія NATS |
|---|---|---|---|---|
| 1 | orchestrator (hook `requested`) | `request_id = "<thread>:<call_id>"`, city, nights, total | рядок у `outbox` зі станом `pending`; спроба одразу відправити | `booking.requested` |
| 2 | mcp-travel → partner-mock | `POST /v1/bookings` з `request_id` (ключ ідемпотентності), `scenario` | партнер створює бронювання (201) або повертає існуюче (200) | — |
| 3 | partner-mock | створене бронювання | публікує подію оплати | `payment.status.changed` (від провайдера) |
| 4 | orchestrator (hook `confirmed`) | `booking_id`, дані | `booking.confirmed` через outbox | `booking.confirmed` |
| 5 | orchestrator (`verify`) | `booking_id` | 4 GET: `order-status`, `payment-status`, `post-booking-steps`, `tracking` | `verification.step.completed` ×4 |
| 6 | records-service | події з TRAVEL | ідемпотентність за `events_seen`; INSERT у `bookings`, `payments`, `verification_events` | — |
| 7 | orchestrator → клієнт | підсумок | текст за шаблоном `booking_reply` | — |

**Гарантії.** Outbox: подія не губиться, якщо NATS недоступний (рядок лишається `pending`, релей повторює). Консюмер ідемпотентний (`events_seen`). Партнер ідемпотентний за `request_id`.

**Прогалина (перевірено за кодом).** Збої кроку 5 позначаються як `failed` у повідомленні (тест `test_partner_down_marks_steps_failed_without_raising`), але ніхто не переробляє незавершену верифікацію пізніше. Переробки немає.

### F4. Відгук і оцінка якості

| Крок | Компонент | Дані | Дія | Подія NATS |
|---|---|---|---|---|
| 1 | клієнт → gateway | `POST /v1/feedback`, `{"text", "session_id"?}` | ключ, rate limit (по `session_id` або `feedback-anon`), input guard | — |
| 2 | gateway → feedback-service | `POST /internal/v1/feedback` | зберігає відгук (`feedback.feedback`) | `feedback.submitted` |
| 3 | feedback-service → crew-agents | `POST /internal/v1/crew/quality`, `{"text"}` | Analyst + Arbiter (CrewAI): оцінка 1–5, пояснення, прапорець інʼєкції | — |
| 4 | feedback-service | `Quality` | INSERT у `quality_scores`; статус `scored` | `quality.scored` |
| 5 | records-service | події QUALITY | INSERT у `quality_events` | — |
| 6 | feedback-service → клієнт | `{"feedback_id", "status", "quality"}` | 200 `scored`; 202 `quality_pending` або `event_pending` | — |

**Відмова.** Якщо crew або NATS недоступні, відгук лишається у статусі `quality_pending` або `event_pending`. Релей (`redrive`) доводить його до `scored` після відновлення.

**Спостереження (одна перевірка, не систематична).** Позитивний відгук «Дуже корисна відповідь, дякую» отримав оцінку 2. Шкала і рубрика оцінювання окремо не перевірялися, тож перед тим, як спиратися на оцінку, це треба перевірити.

### F5. Запит до бази знань (RAG)

| Крок | Компонент | Дані | Дія |
|---|---|---|---|
| 1 | researcher (LangGraph або крю) | питання українською | якщо є не-латинські літери, перекладається англійською (`to_english_query`) |
| 2 | crew-agents або orchestrator → mcp-travel | `search_knowledge(query, top_k)` | MCP-виклик |
| 3 | mcp-travel → ChromaDB | `query_texts=[query]`, `n_results=top_k` | ембедінг і пошук; відсіювання за `distance ≤ 0.72` |
| 4 | mcp-travel | документи `{doc_id, text, distance}` | відповідь `{"status": "ok", "data": {"results"}}` |
| 5 | агент | документи | відповідь з посиланням на `doc_id`; без документів — «немає відповіді» (без вигадування) |

**Відмова (перевірено наживо).** Chroma зупинено → `search_knowledge` повертає `status: error, error: kb_unavailable, detail: ConnectionError` (mcp-travel пише traceback у лог). Запит через crew-agents при цьому повертає HTTP 200 з відповіддю «немає даних» (`НЕМАЄ_ДАНИХ`), без вигаданих документів. Після перезапуску Chroma пошук відновлюється без перезапуску mcp-travel (кеш колекції скидається, тест `test_search_recovers_after_chroma_restart`).

### F6. Рестарт і відновлення

| Подія | Що відбувається | Перевірено |
|---|---|---|
| Рестарт orchestrator під час очікування HITL | стан читається з `checkpoints` (PostgreSQL); оператор продовжує рішенням | наживо 2026-12-22 (BK-282e5a8b) |
| Недоступний NATS під час бронювання | `outbox` тримає подію; релей доставляє після відновлення | тест `test_event_survives_bus_outage_and_is_delivered_once_bus_recovers` |
| Рестарт chroma-db | кеш колекції скидається при першій помилці, запит повторюється | наживо 2026-12-22 |
| Зупинка crew-agents | researcher відповідає «сервіс пошуку недоступний», без вигадування | наживо 2026-12-22 (`stop_reason: error`) |
| Зупинка partner-mock | кроки верифікації `failed`, бронювання не скасовується автоматично | тест `test_partner_down_marks_steps_failed_without_raising` |

### F7. Журнали і аналітичні файли

| Джерело | Куди | Документ |
|---|---|---|
| stdout/stderr контейнерів | Docker json-file → `docker logs` → `collect_logs.sh` → `logs/<мітка>/containers/` | [LOGGING.md](LOGGING.md) |
| траєкторія кроків | orchestrator → `artifacts/trajectory.json` (маскування PII) | [LOGGING.md](LOGGING.md) §2 L2 |
| журнал підтверджень | orchestrator → `artifacts/approval_log.jsonl` (append-only) | [LOGGING.md](LOGGING.md) §2 L2 |
| результати оцінок | eval-runner → `eval-results` volume → `artifacts/eval_runs/` (вручну) | [OPERATIONS.md](OPERATIONS.md) §9 |
| трасування Langfuse | увімкнено (`OBSERVABILITY=langfuse`); вміст маскується до експорту | [OPERATIONS.md](OPERATIONS.md) §13 |

### F8. Оцінки і red-team

| Крок | Дані | Дія |
|---|---|---|
| 1 | сценарії SC-01…SC-07 ([DOMAIN.md](DOMAIN.md) §7) | `evals.py` у eval-runner |
| 2 | граф LangGraph з `MemorySaver` | **граф запускається напряму в контейнері, без gateway і без orchestrator** (коментар у `evals.py` застарів: сказано, що gateway ще немає) |
| 3 | LLM (egress) | реальні виклики моделі |
| 4 | результат | `eval_results.json` і `trajectory_evals.json` у `eval-results` volume |

Отже, оцінки перевіряють логіку графа і інструментів, а не шлях через gateway, orchestrator і мережу. Шлях через сервіси перевірено окремо: F1 і F3 наживо.

### F9. Резервні копії

`scripts/backup_postgres.sh`: `pg_dump -Fc` records-db → `backups/fp-<мітка>.dump`, після запису `pg_restore --list` для перевірки. Охоплює схеми `records`, `feedback`, `orchestrator`. Перевірено (43 748 байт, архів цілий). Тільки PostgreSQL: NATS JetStream, ChromaDB і volume-и не копіюються.

### F10. Моніторинг

`scripts/healthcheck.py`: `docker inspect` контейнерів → probe-контейнер у мережі `internal` → `gateway` з хоста → `pg_isready` → опційно наскрізний запит. Результат у `logs/health/`. Опис у [MONITORING.md](MONITORING.md).

---

## 5. Матриця відмов

| Компонент, що відмовив | Які кроки страждають | Поведінка системи | Клієнт бачить |
|---|---|---|---|
| gateway | усі | недоступний endpoint | транспортна помилка |
| orchestrator | F1, F2, F3 | gateway повертає 503 `orchestrator_unavailable` | 503 |
| orchestrator, таймаут | F1, F2 | gateway повертає 504 `upstream_timeout` | 504 |
| mcp-travel | F1 (інструменти), F5 | агент повідомляє про помилку, без значень за замовчуванням | `status: completed` з поясненням або `error` |
| chroma-db | F5 | `kb_unavailable`, відповідь без документів | `stop_reason: error` |
| crew-agents | F4 (оцінка), F5 (researcher) | researcher: відмова без вигадування; відгук: `quality_pending` | `error` або 202 |
| partner-mock | F3 | кроки верифікації `failed`; бронювання не підтверджене | підсумок із `failed` |
| NATS | F3, F4 | outbox і релей зберігають події; відгук `event_pending` | 202 для відгуку |
| records-service | F3 (записи), F4 (QUALITY) | події лишаються в JetStream і повторно доставляються (до `MAX_DELIVER=5`), далі `.dead` | немає (асинхронно) |
| records-db (PostgreSQL) | F2 (стан), F3, F4 | потік не може зберегти стан (не перевірено наживо) | помилка (код не перевірено) |
| feedback-service | F4 | gateway повертає 503 або 202 | 503 / 202 |

Таблиця спирається на тести (`test_*`) і наживо перевірені рядки: chroma-db, crew-agents, orchestrator (рестарт з HITL). Інші рядки перевірено тестами, не наживо.

---

## 6. Потік PII

| Точка | Що маскується | Як |
|---|---|---|
| gateway, вхід | перевірка інʼєкцій і довжини | блокування (422 `injection_detected` або `too_long`); PII у вході не маскується |
| gateway, вихід | email, телефон, IBAN UA, картка, РНОКПП, паспорт у відповіді | `mask_json`, поле `pii_masked` |
| orchestrator, траєкторія і журнал підтверджень | ті самі шаблони | `mask_value` до запису |
| Langfuse | спани агентів з маскуванням; сховища Langfuse у мережі `obs-data`, не в `records-db` | [OPERATIONS.md](OPERATIONS.md) §13 |
| records і feedback (БД) | **не маскуються** (за кодом) | текст відгуку після перевірки входу зберігається як є; відгук може містити PII |

**Відомий хибний спрацьовувач (перевірено наживо).** `session_id` із 10 цифр (напр., `fault-1797945404`) розпізнається як РНОКПП, бо контрольна сума випадково збігається. Тобто ідентифікатори сесій можуть бути позначені як PII. Деталі в [QUESTIONS.md](QUESTIONS.md) (Q-31).

---

## 7. Що не відстежується

- Немає наскрізного ідентифікатора запиту: `thread_id` / `session_id` є в даних, але не в заголовках між сервісами (R8 у [LOGGING.md](LOGGING.md)).
- Немає історії чату в складі `messages` для не-booker маршрутів (F1-Z1).
- Немає повторної верифікації бронювання після збою (F3, прогалина).
- Немає автоматичного очищення таблиць і volume-ів; немає ліміту розміру логів.
