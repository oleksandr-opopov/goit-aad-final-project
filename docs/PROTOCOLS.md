# Протоколи і контракти

Опис протоколів між сервісами: REST для зовнішнього входу і внутрішніх викликів, MCP для інструментів, NATS JetStream для подій, HTTPS для зовнішніх провайдерів. Архітектура: [ARCHITECTURE.md](ARCHITECTURE.md). Безпека: [SECURITY.md](SECURITY.md).

## 1. Огляд

| Зв'язок | Протокол | Формат | Автентифікація |
|---|---|---|---|
| клієнт → gateway | REST (HTTP) | JSON | заголовок `X-API-Key` |
| адміністративна консоль → gateway | REST (HTTP), префікс `/admin/v1` | JSON | заголовок `X-Admin-Key` |
| gateway → orchestrator, records-service, feedback-service | REST (внутрішній), префікс `/internal/v1` | JSON | `Authorization: Bearer <SERVICE_TOKEN>` |
| orchestrator → mcp-travel, crew-agents → mcp-travel | MCP, streamable HTTP, шлях `/mcp` | JSON-RPC 2.0 | `Bearer <SERVICE_TOKEN>` |
| orchestrator → crew-agents, feedback-service → crew-agents | REST (внутрішній) | JSON | `Bearer <SERVICE_TOKEN>` |
| orchestrator → partner-mock | REST (внутрішній) | JSON | `Bearer <SERVICE_TOKEN>` |
| mcp-travel → weather-service | REST (внутрішній) | JSON | `Bearer <SERVICE_TOKEN>` |
| сервіси ↔ NATS JetStream | NATS | JSON-конверт | мережа `internal` |
| orchestrator, crew-agents → LLM-провайдер | HTTPS, OpenAI-сумісний endpoint | JSON | ключ провайдера з `.env` |
| orchestrator → Langfuse | HTTPS (OTLP-трасування) | JSON | ключі Langfuse з `.env` |
| eval-runner → оркестратор граф | прямий виклик LangGraph у процесі | Python | немає (внутрішній процес) |

gRPC не використовується. Агенти працюють в одному процесі LangGraph, тому окремий протокол між агентами не потрібен. Взаємодія з крю CrewAI йде через REST.

## 2. REST gateway: клієнтський API

Базовий шлях `/v1`. Тіла й відповіді в JSON. `session_id` має відповідати `^[A-Za-z0-9_-]{1,64}$`.

| Метод і шлях | Призначення | Тіло | Відповідь |
|---|---|---|---|
| `POST /v1/sessions` | створити сесію; ідентифікатор видає сервер у форматі `ses_` плюс 32 hex-символи | немає | `201 {"session_id"}` |
| `POST /v1/sessions/{session_id}/messages` | надіслати повідомлення агентам | `{"message": "…", "client_id": "…"?}`; `message` до 5000 символів; `client_id` до 64 символів `A-Za-z0-9_.-` | `RunResult` |
| `GET /v1/sessions/{session_id}` | стан потоку | немає | стан потоку (статус, кількість повідомлень, очікування) |
| `GET /v1/sessions/{session_id}/approval` | поточне очікування погодження | немає | `pending_approval` або `404` |
| `POST /v1/sessions/{session_id}/approval` | рішення оператора | `{"decision": "approve \| edit \| reject", "approver_id", "reason"?, "args"?}` | `RunResult` |
| `POST /v1/feedback` | відгук користувача з оцінкою якості | `{"text", "session_id"?}` | `200` для статусу `scored`, `202` для статусу очікування |
| `GET /healthz` | живість сервісу | немає | `{"status": "ok"}` |

### 2.1 Об'єкт RunResult

Оркестратор повертає поля `session_id`, `status`, `answer`, `pending_approval`, `agents_used`, `tools_called`, `stop_reason`, `latency_ms`. Gateway додає поле `pii_masked` з типами знайдених даних.

```json
{
  "session_id": "ses_3f2a…",
  "status": "completed",
  "answer": "Текст відповіді або null",
  "pending_approval": null,
  "agents_used": ["supervisor", "general"],
  "tools_called": ["get_weather"],
  "stop_reason": null,
  "latency_ms": 4733,
  "pii_masked": []
}
```

Значення `status`:

| Значення | Джерело | Зміст |
|---|---|---|
| `completed` | orchestrator | граф завершив роботу |
| `awaiting_approval` | orchestrator | граф зупинено на `interrupt`, у `pending_approval` чекає рішення |
| `error` | orchestrator | `stop_reason: error`, наприклад коли крю недоступна |
| `blocked` | gateway | вхідний guard відхилив запит; поле `reason`: `injection_detected` або `too_long` |
| `rate_limited` | gateway | перевищено ліміт частоти |

Об'єкт `pending_approval` містить `tool`, `args`, `editable_fields` (зараз `nights` і `total_cost_eur`) і `allowed_decisions` (`approve`, `edit`, `reject`). Якщо очікування немає, поле дорівнює `null`.

### 2.2 Коди HTTP

| Код | Коли |
|---|---|
| 200 | обробка завершена, включно зі статусом `awaiting_approval` |
| 201 | сесію створено |
| 202 | відгук прийнято, оцінка або публікація події очікує відновлення |
| 400 | некоректний `session_id`, тіло або поле |
| 401 | відсутній або невірний ключ |
| 404 | немає очікування погодження або сесію не знайдено |
| 409 | потік зайнятий іншим запитом (`thread_busy`) або рішення не відповідає очікуванню |
| 422 | вхід заблоковано вхідним guard (`status: blocked`) |
| 429 | перевищено ліміт частоти; заголовок `Retry-After` містить секунди до наступного запиту |
| 503 | потрібний внутрішній сервіс недоступний |
| 504 | перевищено тайм-аут (`UPSTREAM_TIMEOUT_SEC` у gateway або `TIMEOUT_SEC` в orchestrator) |

Помилка має вигляд `{"status": "error", "error": "короткий код"}` або `{"error": "…", "code": "…"}` залежно від шару. Трасування стеку клієнту не повертається.

## 3. REST gateway: адміністративний API

Маршрути `/admin/v1/*` доступні лише з заголовком `X-Admin-Key`, значення якого є в `ADMIN_API_KEYS`. Клієнтські ключі сюди не пускаються. Відповіді проходять маскування PII. Консоль викликає ці маршрути через свій проксі.

### 3.1 Журнали, замовлення, здоров'я, агенти

| Метод і шлях | Призначення | Параметри |
|---|---|---|
| `GET /admin/v1/audit` | журнал аудиту | фільтри за сесією, бронюванням, актором, дією |
| `GET /admin/v1/bookings` | список бронювань | `status`, пагінація |
| `GET /admin/v1/bookings/{id}` | картка бронювання з платежами і перевірками | `booking_id` з `^[A-Za-z0-9_.-]{1,64}$` |
| `GET /admin/v1/feedback` | відгуки з оцінками | пагінація |
| `GET /admin/v1/stats/orders` | статистика замовлень | `range`: `day`, `week` або `month` |
| `GET /admin/v1/health` | стан сервісів за 30 днів | немає |
| `GET /admin/v1/agents` | статистика агентів за 24 години | немає |
| `GET /admin/v1/agents/{id}/actions` | останні запуски агента | `limit` |
| `GET /admin/v1/approvals` | очікування і рішення оператора | статус очікування або всі |
| `POST /admin/v1/sessions/{id}/approval` | рішення оператора з консолі | тіло як у клієнтському `approval` |
| `GET /admin/v1/search` | глобальний пошук | `q`: замовлення, клієнти, статті бази знань |
| `GET /admin/v1/customers` | список клієнтів з маскуванням | `q`, пагінація |
| `GET /admin/v1/customers/{id}` | картка клієнта з маскуванням | `customer_id` |
| `POST /admin/v1/customers/{id}/reveal` | повна картка клієнта з аудитом | `{actor_id, reason}`; запис `customer.pii_reveal` пишеться до віддачі даних |

### 3.2 База знань

| Метод і шлях | Призначення |
|---|---|
| `GET /admin/v1/kb/documents` | документи колекції ChromaDB |
| `GET /admin/v1/kb/search` | пошук у колекції з параметрами `q` і `top_k` |
| `GET /admin/v1/kb/stats` | статистика звернень агентів, параметр `range` |
| `GET /admin/v1/kb/articles` | статті з `records.kb_articles` |
| `POST /admin/v1/kb/articles` | створити статтю |
| `GET /admin/v1/kb/articles/{id}` | стаття |
| `PUT /admin/v1/kb/articles/{id}` | змінити статтю з перевіркою версії (`expected_version`) |
| `POST /admin/v1/kb/articles/{id}/delete` | видалити статтю; спершу з ChromaDB, потім з records |
| `POST /admin/v1/kb/articles/{id}/reindex` | індексувати поточний текст статті |
| `POST /admin/v1/kb/reindex-all` | повністю замінити колекцію текстом статей |

Зміна статті не змінює ChromaDB, доки не виконано `reindex`. Це фіксує поле `indexed_version` у статті.

### 3.3 Ролі і користувачі консолі

| Метод і шлях | Призначення |
|---|---|
| `POST /admin/v1/auth/login` | вхід; пароль і другий фактор передаються як SHA-256 |
| `GET /admin/v1/console/roles` | список ролей |
| `POST /admin/v1/console/roles` | створити роль |
| `PUT /admin/v1/console/roles/{id}` | змінити роль |
| `POST /admin/v1/console/roles/{id}/delete` | видалити роль, якщо її не призначено користувачам |
| `GET /admin/v1/console/users` | список користувачів |
| `GET /admin/v1/console/users/{id}` | картка користувача |
| `POST /admin/v1/console/users/{id}/access` | призначити роль і права |
| `POST /admin/v1/console/users/{id}/password` | змінити пароль |

Кожна зміна ролей і прав пишеться в аудит з `actor_id` і `reason`. Records зберігає паролі і коди другого фактора лише як SHA-256.

## 4. REST orchestrator (внутрішній)

Усі маршрути, крім `/healthz`, вимагають `Bearer <SERVICE_TOKEN>`.

| Метод і шлях | Призначення | Тіло |
|---|---|---|
| `POST /internal/v1/threads/{thread_id}/messages` | запуск графа для потоку | `{"message", "client_id"?}`; `409 thread_busy` якщо потік зайнятий; `504 timeout` при перевищенні тайм-ауту |
| `POST /internal/v1/threads/{thread_id}/resume` | рішення оператора (`Command(resume=…)`) | `{"decision", "approver_id", "reason"?, "args"?}` |
| `GET /internal/v1/threads/{thread_id}` | стан потоку з checkpointer | немає |
| `GET /internal/v1/agents/stats` | статистика агентів | параметр `hours` |
| `GET /internal/v1/agents/{agent_id}/actions` | останні запуски агента | `limit` |
| `GET /internal/v1/kb/documents` | документи бази знань через mcp-travel | немає |
| `GET /internal/v1/kb/search` | пошук через mcp-travel | `q`, `top_k`; `503 kb_unavailable` якщо ChromaDB недоступна |
| `POST /internal/v1/kb/sync` | синхронізація колекції | `{upsert, delete, replace}` |
| `GET /healthz` | живість | немає |

Статистика замовлень (`/internal/v1/stats/orders`) належить records-service. Gateway звертається до неї напряму.

## 5. REST внутрішніх сервісів

### 5.1 records-service

| Метод і шлях | Призначення |
|---|---|
| `GET /internal/v1/bookings` | список бронювань |
| `GET /internal/v1/bookings/{booking_id}` | бронювання з платежами і перевірками |
| `GET /internal/v1/audit` | журнал аудиту |
| `GET /internal/v1/approvals` | очікування і рішення оператора |
| `GET /internal/v1/customers`, `GET /internal/v1/customers/{id}` | клієнти (маскує gateway) |
| `POST /internal/v1/customers/{id}/reveal` | повна картка клієнта з аудитом |
| `GET /internal/v1/search` | пошук замовлень і клієнтів |
| `GET /internal/v1/stats/orders` | статистика замовлень |
| `GET /internal/v1/health/overview` | стан сервісів за 30 днів |
| `POST /internal/v1/health/samples` | зразки стану від gateway |
| `GET, POST /internal/v1/kb/articles`; `GET, PUT /internal/v1/kb/articles/{id}`; `POST /internal/v1/kb/articles/{id}/delete` | статті бази знань |
| `POST /internal/v1/kb/indexed` | позначка індексації статті |
| `POST /internal/v1/kb/searches` | запис звернення агента до бази знань |
| `GET /internal/v1/kb/stats` | статистика звернень |
| `GET, POST /internal/v1/console/roles`; `PUT /internal/v1/console/roles/{id}`; `POST /internal/v1/console/roles/{id}/delete` | ролі консолі |
| `GET /internal/v1/console/users`; `GET /internal/v1/console/users/{id}`; `POST …/access`; `POST …/password` | користувачі консолі |
| `POST /internal/v1/console/login` | вхід у консоль |
| `GET /healthz` | живість |

Записів у records через HTTP від агентів немає. Таблиці заповнюються подіями NATS (розділ 7).

### 5.2 feedback-service

| Метод і шлях | Призначення |
|---|---|
| `POST /internal/v1/feedback` | зберегти відгук, оцінити, опублікувати події |
| `GET /internal/v1/feedback` | список відгуків |
| `GET /internal/v1/feedback/{id}` | відгук з оцінкою |
| `GET /healthz` | живість |

### 5.3 crew-agents

| Метод і шлях | Призначення | Тіло |
|---|---|---|
| `POST /internal/v1/crew/research` | запит до крю `researcher` (retriever і verifier) | `{"query", "thread_id"}` |
| `POST /internal/v1/crew/quality` | оцінка відгуку (analyst і arbiter) | `{"feedback_id", "text"}` |
| `GET /healthz` | живість | немає |

Оцінка якості повертає число від 1 до 5, пояснення і прапорець підозри на ін'єкцію. Відповідь крю на запит містить текст відповіді і джерела.

### 5.4 partner-mock (імітація партнера)

| Метод і шлях | Призначення |
|---|---|
| `POST /v1/bookings` | створити бронювання; ідемпотентно за `request_id` |
| `GET /v1/bookings/{id}/order-status` | статус замовлення |
| `GET /v1/bookings/{id}/payment-status` | статус оплати |
| `GET /v1/bookings/{id}/post-booking-steps` | післябронювальні кроки |
| `GET /v1/bookings/{id}/tracking` | відстеження |
| `GET /healthz` | живість |

Сценарії, які задаються в тілі створення: `ok` (підтверджено і оплачено), `payment_pending` (оплата очікується), `payment_failed` (оплату відхилено). Стан зберігається в пам'яті процесу.

### 5.5 weather-service

| Метод і шлях | Призначення |
|---|---|
| `GET /internal/v1/weather?city=` | поточна погода для міста з Open-Meteo |
| `GET /healthz` | живість |

Відповіді кешуються 15 хвилин (`TTL_SECONDS = 900`). Якщо джерело недоступне, сервіс повертає помилку, а не вигадані дані.

## 6. MCP: mcp-travel

Сервер створено через `FastMCP`. Для п'яти інструментів відповідь має вигляд `{"status": "ok", "data": …}` або `{"status": "error", "error": "…"}`.

### 6.1 Інструменти

| Інструмент | Аргументи | Зміст | Ризик |
|---|---|---|---|
| `get_weather` | `city` (непорожній рядок до 80 символів; літери, пробіл, дефіс, апостроф, крапка) | поточна погода: стан, температура, вітер, кешування | читання |
| `convert_currency` | `amount` (більше 0), `from_code`, `to_code` (три літери) | сума в цільовій валюті; підтримуються EUR, USD, GBP, UAH, PLN; конвертація через EUR | читання |
| `get_city_info` | `city` | довідка про місто з трьох записів: Paris, Rome, Berlin | читання |
| `search_knowledge` | `query` (2–300 символів, хоча б одне слово довше двох символів); `top_k` (1–10, типово 3) | документи бази знань з `doc_id`, текстом і відстанню | читання, RAG |
| `book_hotel` | `city`, `nights` (1–30), `total_cost_eur` (більше 0), `request_id` (необов'язковий ключ ідемпотентності) | підтверджене бронювання | ризикова дія, лише після рішення оператора |

`book_hotel` перевіряє, що `total_cost_eur` дорівнює `nights × 100` з точністю 0,01. Якщо задано `PARTNER_MOCK_URL`, бронювання передається в partner-mock. Без нього повертається локальна заглушка зі станом `confirmed` і номером `BK-…`. Інструмент не приймає назву готелю: бронювання прив'язане до міста.

### 6.2 Ресурси

| URI | Вміст |
|---|---|
| `travel://rules/schengen` | текст чотирьох документів бази знань: правила Шенгену, безвіз, в'їзд ЄС, страхування |
| `travel://hotels/catalog` | текстовий каталог: Paris: Hotel Lumière 4★; Rome: Villa Verde 3★; Berlin: Spree Hof 4★ |

### 6.3 Промпти

| Назва | Аргументи | Призначення |
|---|---|---|
| `trip_summary` | `destination`, `nights` | шаблон підсумку подорожі |
| `booking_reply` | `hotel`, `state` | шаблон повідомлення клієнту про стан бронювання |

### 6.4 Транспорти

- **Streamable HTTP** (контейнерний стек): `http://mcp-travel:8200/mcp` з заголовком `Authorization: Bearer <SERVICE_TOKEN>`. Ендпоінт `/healthz` відкритий без токена.
- **stdio** (локальна розробка і тести): запуск `mcp_server.py` у процесі клієнта.

### 6.5 Помилки інструментів

Інструмент повертає помилку у структурі `{"status": "error"}`. Агент отримує її як результат виклику і може виправити запит. Збій транспорту піднімається як виняток, і вузол інструментів перетворює його на повідомлення про тимчасову недоступність.

## 7. Події NATS JetStream

Конверт: `{"event_id", "type", "produced_at", "data"}`. Для подій з детермінованим ключем `event_id` формується за UUID v5, тож повторна публікація має той самий ідентифікатор.

| Потік | Subject | Публікує | Споживає | Запис у records |
|---|---|---|---|---|
| `TRAVEL` | `booking.requested` | orchestrator (через outbox) | records-service | `bookings`, статус `requested` |
| `TRAVEL` | `booking.confirmed` | orchestrator (через outbox) | records-service | `bookings`, статус `confirmed` |
| `TRAVEL` | `payment.status.changed` | partner-mock | records-service | `payments` |
| `TRAVEL` | `verification.step.completed` | orchestrator | records-service | `verification_events` |
| `QUALITY` | `feedback.submitted` | feedback-service | records-service | `quality_events` |
| `QUALITY` | `quality.scored` | feedback-service | records-service | `quality_events` |
| `AUDIT` | `audit.event` | orchestrator (через outbox) | records-service | `audit_events` |

- Для кожного subject існує `<subject>.dead` для повідомлень, які не оброблено після 5 спроб (`MAX_DELIVER = 5`).
- Споживач ідемпотентний: таблиця `events_seen` за `event_id`.
- Orchestrator публікує через transactional outbox (`orchestrator.outbox`), тож подія не губиться, коли NATS тимчасово недоступний.

## 8. Автентифікація

| Межа | Механізм |
|---|---|
| клієнт → gateway | `X-API-Key` зі списку `GATEWAY_API_KEYS` |
| консоль → gateway | `X-Admin-Key` зі списку `ADMIN_API_KEYS` |
| сервіс → сервіс | `Bearer SERVICE_TOKEN` (спільний секрет у мережі `internal`) |
| orchestrator, crew-agents → LLM | ключ провайдера з `.env`, лише в тих контейнерах, яким він потрібен |

## 9. Ідемпотентність

- `POST …/messages` не ідемпотентний: кожен виклик може спричинити запити до LLM і виклики інструментів.
- `book_hotel` є ризиковою дією. Його виконує лише граф після рішення оператора (`approve` або `edit`). Після `reject` виклику немає.
- Після рішення очищається очікування погодження. Повторне рішення дає `409`.
- `POST /v1/bookings` у partner-mock ідемпотентний за `request_id`.
- Споживачі подій ідемпотентні за `event_id`.

## 10. Версіонування

- REST має префікс версії `/v1` або `/internal/v1`. Зміна обов'язкового поля або тіла запиту вимагає нової версії.
- Назви MCP-інструментів, ресурсів і промптів є контрактом. Зміна потребує оновлення цього файлу і тестів `test_mcp_server.py`.
