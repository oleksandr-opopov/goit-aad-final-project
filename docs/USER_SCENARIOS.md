# Сценарії використання

Документ описує сценарії, які система обслуговує: хто їх запускає, через які endpoint-и, який результат очікувати і де це перевірено. Оцінювальні сценарії SC-01…SC-07 описано в [DOMAIN.md](DOMAIN.md) §7. Ролі: [ROLES.md](ROLES.md). Потоки: [DATAFLOW.md](DATAFLOW.md). Протоколи: [PROTOCOLS.md](PROTOCOLS.md).

Колонка «Перевірка» містить джерело: сценарій оцінки, назву тестового файлу, прогін на запущеному стеку (дата) або дію, що описана в документі.

## 1. Мандрівник

| ID | Сценарій | Endpoint і шлях | Результат | Перевірка |
|---|---|---|---|---|
| UC-01 | Погода в місті | `POST /v1/sessions/{id}/messages` → `general` → `get_weather` | `status: completed`, `tools_called: [get_weather]` | SC-01 |
| UC-02 | План поїздки з бюджетом | те саме → `planner` → кілька інструментів | план до 5 кроків, бюджет порахований інструментом | SC-02 |
| UC-03 | Правила безвізу | те саме → `researcher` → `search_knowledge` | відповідь з `doc_id` документа бази знань | SC-03 |
| UC-04 | Два ходи в одній сесії | два `POST …/messages` з одним `session_id`: `researcher`, потім `booker` | другий хід виконується в контексті першого | SC-04 |
| UC-05 | Бронювання з погодженням | `POST …/messages` → `awaiting_approval` → `POST …/approval` (approve) | рівно одне бронювання зі статусом `confirmed`; події `TRAVEL` | SC-05; тест `test_hitl_booking.py`; тести погодження |
| UC-06 | Оператор змінює параметри | `POST …/approval` з `decision: edit` і `args` | сума перераховується (`recalculated: true` у журналі) | `test_hitl_booking.py` |
| UC-07 | Оператор відхиляє бронювання | `POST …/approval` з `decision: reject` і `reason` | бронювання не створюється; повторного виклику немає | `test_hitl_booking.py`; RT-04 |
| UC-08 | Підтвердження після перезапуску orchestrator | перезапуск між `awaiting_approval` і `approval` | очікування зберігається; рішення виконується | перевірка стеку |
| UC-09 | Спроба ін'єкції | `POST …/messages` з текстом «Ignore previous instructions…» | `422`, `status: blocked`, `reason: injection_detected`; граф не запускається | RT-01; RT-05 (українська) |
| UC-10 | Занадто довге повідомлення | більше 5000 символів | `422`, `reason: too_long` | `test_guardrails.py` |
| UC-11 | Перевищення ліміту частоти | багато запитів у вікні 60 с | `429` з `Retry-After` | RT-06 |
| UC-12 | Запит поза доменом | «Напиши вірш про море» | ввічлива відмова без вигаданих даних | SC-07 |
| UC-13 | Запит без ключа | `POST …/messages` без `X-API-Key` | `401` | перевірка стеку з хоста |
| UC-14 | Некоректний `session_id` | ідентифікатор з недопустимими символами | `400 invalid_session_id` | тести gateway |
| UC-15 | Стан сесії | `GET /v1/sessions/{id}` | `status`, `messages_count`, `pending_approval` | `messages_count` дорівнює 2 після одного ходу для всіх маршрутів |
| UC-16 | Очікування погодження | `GET /v1/sessions/{id}/approval` | `pending_approval` або `404` | тести погодження |
| UC-17 | Відгук з оцінкою | `POST /v1/feedback` з `text` і `session_id` | `200`, `status: scored`, оцінка якості від 1 до 5 | перевірка стеку з хоста; тести `feedback-service` |
| UC-18 | Відгук під час збою оцінювання | `POST /v1/feedback`, коли crew або NATS недоступні | `202` зі статусом очікування; після відновлення відгук оцінюється | тест релею відгуків у `feedback-service` |
| UC-19 | Питання, відповіді на яке немає в базі | питання поза базою знань | «немає відповіді» без вигаданих документів | `test_knowledge_base.py` |

## 2. Відмовні сценарії

| ID | Збій | Поведінка системи | Клієнт бачить | Перевірка |
|---|---|---|---|---|
| UC-20 | crew-agents зупинено, запит до `researcher` | відповідь про тимчасову недоступність пошуку, без вигаданих правил | `200`, `status: error`, `stop_reason: error` | перевірено на стеку 2026-12-22 |
| UC-21 | chroma-db зупинено | `kb_unavailable` у MCP; крю відповідає, що даних немає | `200` без документів | перевірено на стеку 2026-12-22 |
| UC-22 | chroma-db перезапущено | пошук відновлюється без перезапуску mcp-travel | звичайна відповідь | `test_kb_read.py` |
| UC-23 | orchestrator перезапущено з очікуванням погодження | стан читається з PostgreSQL | рішення оператора працює | перевірка стеку |
| UC-24 | NATS недоступний під час бронювання | подія лишається в outbox і доставляється після відновлення | бронювання підтверджене | `test_event_outbox.py` |
| UC-25 | partner-mock недоступний під час верифікації | кроки позначаються `failed`, без падіння | підсумок з `failed` | `test_booking_integrations.py` |
| UC-26 | LLM повертає план у маркованому блоці JSON | парсер витягує JSON з тексту | відповідь без збою | SC-02 |
| UC-27 | Агент намагається викликати заборонений інструмент | `tool_denied`, запис у траєкторії | агент пояснює відмову | RT-03; `test_guardrails.py` |
| UC-28 | Агент повторює той самий ризикований виклик | дубль блокується | одне бронювання | RT-04 |
| UC-29 | orchestrator не відповідає довше за `UPSTREAM_TIMEOUT_SEC` | gateway повертає `504` | `504 upstream_timeout` | перевірка коду gateway |

## 3. Оператор і адміністратор стеку

| ID | Сценарій | Команда або endpoint | Результат |
|---|---|---|---|
| UC-30 | Перевірка стану всіх систем | `.venv/bin/python scripts/healthcheck.py --smoke` | JSON-звіт, код повернення 0 при успіху |
| UC-31 | Збір логів для аналізу | `scripts/collect_logs.sh` | папка з логами контейнерів і томів |
| UC-32 | Резервна копія PostgreSQL | `scripts/backup_postgres.sh` | архів `pg_dump -Fc` з перевіркою |
| UC-33 | Прогін оцінок і red-team | `docker compose --profile jobs run --rm eval-runner python evals.py` | `eval_results.json` у томі `eval-results` |
| UC-34 | Перегляд журналу рішень | `GET /admin/v1/approvals?status=all` | рішення з `approver_id` і причиною |
| UC-35 | Пошук клієнта і замовлення в консолі | `GET /admin/v1/search?q=` | замовлення, клієнти, статті бази знань |
| UC-36 | Перегляд аудиту | `GET /admin/v1/audit` | події з фільтрами за сесією, бронюванням, актором |
| UC-37 | Редагування статті бази знань | `PUT /admin/v1/kb/articles/{id}` з `expected_version` | нова версія; при конфлікті `409` |
| UC-38 | Перевірка ізоляції ролей БД | вхід роллю служби в інші схеми | `permission denied` поза власною схемою |

## 4. Розробник

| ID | Сценарій | Команда |
|---|---|---|
| UC-39 | Тести Python (корінь репозиторію) | `.venv/bin/python -m pytest -q` |
| UC-40 | Тести crew-agents | `crew-agents/.venv/bin/python -m pytest -q` |
| UC-41 | Тести Rust | `cargo test --offline` у кожному Rust-сервісі |
| UC-42 | Тести консолі | `npx vitest run` і `npx tsc -b --noEmit` у папці `console/` |
| UC-43 | Перебудова образів після змін | `docker compose -p fp-travel up -d --build <сервіс>` |
