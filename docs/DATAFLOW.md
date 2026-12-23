# Потоки даних

Документ описує, які дані рухаються між компонентами, у якому форматі, де зберігаються і що відбувається під час збоїв. Протоколи: [PROTOCOLS.md](PROTOCOLS.md). Архітектура: [ARCHITECTURE.md](ARCHITECTURE.md). Сценарії користувачів: [USER_SCENARIOS.md](USER_SCENARIOS.md).

## 1. Карта потоків

```mermaid
flowchart LR
    C[Клієнт] -->|HTTP :8000, X-API-Key| GW[gateway]
    GW -->|Bearer SERVICE_TOKEN| ORC[orchestrator, LangGraph]
    GW -->|Bearer| FB[feedback-service]
    ORC -->|MCP streamable HTTP, Bearer| MCP[mcp-travel]
    ORC -->|HTTP, Bearer| CRW[crew-agents]
    ORC -->|HTTP, Bearer| PM[partner-mock]
    ORC -->|SQL, схема orchestrator| PG[(records-db, PostgreSQL)]
    CRW -->|MCP| MCP
    MCP -->|HTTP| CH[(chroma-db)]
    FB -->|HTTP, Bearer| CRW
    FB -->|SQL, схема feedback| PG
    FB -->|NATS| NATS[(nats, JetStream)]
    ORC -->|outbox, NATS| NATS
    PM -->|NATS| NATS
    NATS -->|споживач| RS[records-service]
    RS -->|SQL, схема records| PG
    ORC -->|HTTPS| LLM[(LLM-провайдер)]
    CRW -->|HTTPS| LLM
```

| Мережа | Сервіси | Вихід назовні |
|---|---|---|
| `edge` | gateway | так, порт `127.0.0.1:8000` |
| `internal` | усі сервіси | ні |
| `egress` | orchestrator, crew-agents, eval-runner, weather-service | так, лише для HTTPS-викликів |
| `obs`, `obs-data` | агентні сервіси, Langfuse і його сховища | внутрішні |

## 2. Сховища

| Сховище | Що містить | Хто пише | Хто читає |
|---|---|---|---|
| PostgreSQL, схема `orchestrator`: `checkpoints`, `checkpoint_writes`, `checkpoint_blobs` | стан графа по `thread_id` | orchestrator (`AsyncPostgresSaver`) | orchestrator (відновлення після рестарту) |
| PostgreSQL, схема `orchestrator`: `outbox` | події бронювання до доставки в NATS | orchestrator | orchestrator (релей) |
| PostgreSQL, схема `records`: `bookings`, `payments`, `verification_events`, `quality_events`, `events_seen`, `audit_events`, `customers`, `kb_articles`, `kb_search_log`, `health_samples`, `console_roles`, `console_users` | проєкція подій і дані консолі | records-service (консюмер і HTTP-обробники) | records-service, gateway через адміністративний API |
| PostgreSQL, схема `feedback`: `feedback`, `quality_scores` | відгуки і оцінки якості | feedback-service | feedback-service |
| NATS JetStream, потік `TRAVEL` | події бронювання, оплати, верифікації | orchestrator (через outbox), partner-mock | records-service |
| NATS JetStream, потік `QUALITY` | події відгуків і оцінок | feedback-service | records-service |
| NATS JetStream, потік `AUDIT` | події аудиту | orchestrator (через outbox) | records-service |
| ChromaDB, колекція `travel_kb` | 10 англомовних документів з ембедінгами | mcp-travel | mcp-travel |
| Том `artifacts` | `trajectory.json`, `approval_log.jsonl` | orchestrator | людина (аналіз) |
| Том `eval-results` | результати оцінок і red-team | eval-runner | людина, звіти |
| Том `agent-state` | файли стану orchestrator; стан потоків у контейнерному стеку зберігається в PostgreSQL (`orchestrator.checkpoints`), файл `agent_state.db` використовується при локальному запуску з `AsyncSqliteSaver` | orchestrator | orchestrator |
| Пам'ять процесу partner-mock | бронювання партнера | partner-mock | partner-mock |

## 3. Формати на межах

| Межа | Формат | Автентифікація |
|---|---|---|
| клієнт → gateway | JSON по HTTP | `X-API-Key` |
| gateway → сервіси | JSON по HTTP | `Bearer <SERVICE_TOKEN>` |
| orchestrator, crew-agents → mcp-travel | MCP, JSON-RPC, streamable HTTP | `Bearer <SERVICE_TOKEN>` |
| сервіси → NATS | JSON-конверт `{event_id, type, produced_at, data}` | мережа `internal` |
| сервіси → PostgreSQL | SQL, окремий логін для кожного сервісу | пароль з `.env` |
| mcp-travel → ChromaDB | HTTP-клієнт ChromaDB | мережа `internal` |

## 4. Потоки

### 4.1 Звичайний хід мандрівника

| Крок | Компонент | Дія | Результат |
|---|---|---|---|
| 1 | клієнт → gateway | `POST /v1/sessions/{id}/messages` | перевірка ключа, `session_id`, ліміту частоти, розміру і вхідного guard |
| 2 | gateway → orchestrator | `POST /internal/v1/threads/{id}/messages` | запуск графа з текстом, що пройшов вхідний guard |
| 3 | orchestrator | завантаження стану потоку з checkpointer; вузол `supervisor` вибирає маршрут | подія маршруту в траєкторії |
| 4 | агент | ReAct або Plan-and-Execute; кожен виклик інструмента проходить `tool_guardrail` | події `tool_call` або `tool_denied` |
| 5 | інструмент | MCP-виклик або крю `researcher` (4.5) | відповідь `{"status", "data"}` |
| 6 | orchestrator | вузол `respond`, запис стану в checkpointer, запис траєкторії | `RunResult` |
| 7 | gateway | вихідний guard маскує PII у всьому тілі відповіді; поле `pii_masked` | JSON клієнту |

### 4.2 Погодження оператора

| Крок | Компонент | Дія |
|---|---|---|
| 1 | orchestrator | агент `booker` пропонує `book_hotel`; вузол `booker_gate` викликає `interrupt`; стан з `pending_approval` записується в checkpointer |
| 2 | gateway → клієнт | `RunResult` зі `status: awaiting_approval` і `pending_approval` |
| 3 | оператор → gateway | `POST /v1/sessions/{id}/approval` з `decision`, `args`, `reason`, `approver_id` |
| 4 | orchestrator | `Command(resume=decision)`: `approve` або `edit` переходять до виконання, `reject` завершує запит без бронювання |
| 5 | orchestrator | запис рішення в `approval_log.jsonl` з маскуванням PII; події `approval.<decision>` |

Оркестратор після перезапуску читає очікування з checkpointer, тож рішення можна надіслати після відновлення сервісу.

### 4.3 Бронювання і верифікація

| Крок | Компонент | Дія | Подія NATS |
|---|---|---|---|
| 1 | orchestrator | створює рядок `booking.requested` в outbox і намагається одразу відправити | `booking.requested` |
| 2 | mcp-travel → partner-mock | `POST /v1/bookings` з `request_id` (ключ ідемпотентності) | немає |
| 3 | partner-mock | публікує зміну стану оплати | `payment.status.changed` |
| 4 | orchestrator | після підтвердження партнера додає `booking.confirmed` в outbox | `booking.confirmed` |
| 5 | orchestrator | викликає чотири перевірки партнера: `order-status`, `payment-status`, `post-booking-steps`, `tracking` | `verification.step.completed` (по одному на крок) |
| 6 | records-service | споживає події, пропускає дублікати за `events_seen`, записує `bookings`, `payments`, `verification_events` | немає |
| 7 | orchestrator → клієнт | відповідь за шаблоном `booking_reply` | немає |

Гарантії: outbox зберігає подію, якщо NATS недоступний, релей повторює доставку. Споживач ідемпотентний. Партнер ідемпотентний за `request_id`.

### 4.4 Відгук і оцінка якості

| Крок | Компонент | Дія | Подія NATS |
|---|---|---|---|
| 1 | клієнт → gateway | `POST /v1/feedback`: ключ, ліміт частоти, вхідний guard | немає |
| 2 | gateway → feedback-service | зберігає відгук зі статусом `submitted` | `feedback.submitted` |
| 3 | feedback-service → crew-agents | `POST /internal/v1/crew/quality`: крю analyst і arbiter повертають оцінку 1–5, пояснення, прапорець ін'єкції | немає |
| 4 | feedback-service | записує оцінку в `quality_scores`, статус `scored` | `quality.scored` |
| 5 | records-service | записує події в `quality_events` | немає |
| 6 | клієнт | `200` зі статусом `scored` або `202` зі статусом `quality_pending` чи `event_pending` | немає |

Якщо крю або NATS недоступні, відгук лишається у статусі очікування. Після відновлення сервісу відгук оцінюється і публікується.

### 4.5 Запит до бази знань (RAG)

| Крок | Компонент | Дія |
|---|---|---|
| 1 | researcher | якщо запит не латиницею, перекладає його англійською |
| 2 | researcher | викликає `search_knowledge(query, top_k)` через MCP |
| 3 | mcp-travel | шукає в ChromaDB за косинусною відстанню; відкидає результати з відстанню більше 0.72 |
| 4 | mcp-travel | повертає `{doc_id, text, distance}` |
| 5 | researcher | формує відповідь з посиланням на `doc_id`; без результатів відповідає, що відповіді немає |

У крю `researcher` ті самі кроки виконує retriever. Verifier перевіряє, що відповідь спирається на знайдені документи, і повертає `НЕМАЄ_ДАНИХ`, якщо підтвердження немає.

Якщо ChromaDB недоступна, `search_knowledge` повертає `status: error` з кодом `kb_unavailable`. Агент відповідає без вигаданих документів. Після перезапуску ChromaDB пошук працює без перезапуску mcp-travel.

### 4.6 Відновлення після перезапуску

| Подія | Поведінка |
|---|---|
| перезапуск orchestrator з очікуванням погодження | стан читається з PostgreSQL; рішення оператора продовжує граф |
| NATS недоступний під час бронювання | подія лишається в outbox і доставляється після відновлення |
| перезапуск ChromaDB | пошук відновлюється при наступному запиті |
| зупинка crew-agents | researcher відповідає, що сервіс пошуку недоступний; відгук лишається в очікуванні |
| зупинка partner-mock | кроки верифікації позначаються як `failed`; бронювання не скасовується автоматично |

### 4.7 Журнали і результати

| Джерело | Призначення | Місце |
|---|---|---|
| stdout і stderr контейнерів | діагностика | `docker logs`, скрипт `scripts/collect_logs.sh` |
| траєкторія кроків | аналіз роботи MAS | `trajectory.json` у томі `artifacts` |
| журнал рішень оператора | аудит погоджень | `approval_log.jsonl` у томі `artifacts` |
| результати оцінок і red-team | звіт про якість | `eval_results.json`, `red_team_results.json` у томі `eval-results` |
| трасування агентів | налагодження і аналіз | Langfuse (детальніше: [MONITORING.md](MONITORING.md)) |

### 4.8 Оцінки і red-team

`evals.py` і `red_team.py` працюють через `gateway_pipeline.py`. Конвеєр виконує ті самі кроки, що й gateway: ліміт частоти, вхідний guard, граф LangGraph, вихідний guard. Сценарії SC-01…SC-07 запускають граф напряму, тож перевіряють логіку агентів і інструментів. Шлях через мережу перевіряється окремим прогоном стеку.

### 4.9 Резервна копія і здоров'я

- `scripts/backup_postgres.sh` робить логічну копію PostgreSQL (формат `pg_dump -Fc`) для схем `records`, `feedback`, `orchestrator` і перевіряє архів через `pg_restore --list`.
- `scripts/healthcheck.py` перевіряє стан контейнерів, внутрішні ендпоінти, PostgreSQL і опційно наскрізний сценарій. Результат записує в `logs/health/`.

## 5. Матриця відмов

| Компонент | Що постраждало | Поведінка | Клієнт бачить |
|---|---|---|---|
| gateway | усі запити | недоступний порт | помилка з'єднання |
| orchestrator | запити, погодження, бронювання | gateway повертає `503 orchestrator_unavailable` | `503` |
| orchestrator, тайм-аут | запит | gateway повертає `504 upstream_timeout` | `504` |
| mcp-travel | інструменти | агент повідомляє про помилку і не вигадує значення | `completed` з поясненням або `error` |
| chroma-db | пошук у базі знань | `kb_unavailable`, відповідь без документів | `stop_reason: error` |
| crew-agents | researcher, відгуки | відповідь без вигадування; відгук у статусі очікування | `error` або `202` |
| partner-mock | верифікація | кроки `failed` | підсумок з `failed` |
| NATS | події | outbox і релей зберігають події; відгук у статусі очікування | `202` для відгуку |
| records-service | проєкція | події лишаються в JetStream і повторно доставляються до 5 спроб, далі в `.dead` | без впливу на клієнта |
| feedback-service | відгуки | gateway повертає `503` або `202` | `503` або `202` |

## 6. Маскування PII за потоками

| Точка | Що маскується |
|---|---|
| вхідний guard gateway | не маскує, а блокує: ін'єкції (`422 injection_detected`) і довжину (`422 too_long`) |
| вихідний guard gateway | email, телефон, IBAN UA, картка, РНОКПП, паспорт у всьому тілі відповіді; поле `pii_masked` |
| траєкторія і журнал рішень у orchestrator | ті самі шаблони до запису |
| вхід до LLM-провайдера | ті самі шаблони маскуються до відправки (`_mask` у `mas_langgraph.py`) |
| відгуки і пояснення оцінок | маскуються до запису в `feedback` і `quality_scores` |
| відповідь партнера в `verification_events` | маскується рекурсивно за значеннями |
| адміністративний API | email і телефон клієнтів маскуються, повне значення видається лише через дію з аудитом |

Ідентифікатори (`session_id`, `booking_id`, `thread_id`) не маскуються.
