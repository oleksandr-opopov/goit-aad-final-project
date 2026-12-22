# Протоколи і контракти

Протоколи й контракти між сервісами: REST для зовнішнього входу і внутрішніх викликів, MCP для інструментів, HTTPS для зовнішніх сервісів. Архітектура: [ARCHITECTURE.md](ARCHITECTURE.md). Контейнери: [CONTAINERS.md](CONTAINERS.md). Безпека: [SECURITY.md](SECURITY.md).

## 1. Огляд

| ID | Зв'язок | Протокол | Формат | Автентифікація | Навіщо |
|---|---|---|---|---|---|
| P-01 | клієнт → gateway | REST (HTTP) | JSON, OpenAPI | `X-API-Key` | публічний вхід |
| P-02 | gateway → orchestrator | REST (внутрішній) | JSON | `Authorization: Bearer <SERVICE_TOKEN>` | запуск MAS, рішення оператора |
| P-03 | orchestrator → mcp-travel (контейнер) | MCP, streamable HTTP, шлях `/mcp` | JSON-RPC 2.0 | Bearer через заголовки клієнта | tools, resources, prompts |
| P-04 | orchestrator → mcp-travel (розробка, тести) | MCP, stdio | JSON-RPC 2.0 | локальний процес | швидкі тести без мережі |
| P-05 | orchestrator → LLM-провайдер | HTTPS | REST провайдера (OpenAI-сумісний endpoint) | ключ провайдера з `.env` | генерація і structured output |
| P-06 | orchestrator → LangSmith | HTTPS | REST | `LANGSMITH_API_KEY` | трасування |
| P-07 | eval-runner → gateway | REST | JSON | `X-API-Key` (окремий ключ для задач) | прогони evals і red-team |
| P-08 | orchestrator ↔ SQLite | файл, SQL | — | доступ лише через volume | checkpoints |
| P-09 | mcp-travel ↔ ChromaDB | локальний клієнт | — | доступ лише через volume | RAG |
| P-10 | orchestrator → crew-agents (W2b) | REST (внутрішній) | JSON | `Authorization: Bearer <SERVICE_TOKEN>` | researcher-крю (CrewAI), Q-08 |

## 2. REST gateway (P-01)

Базовий шлях `/v1`. Тіла й відповіді в JSON.

| Метод і шлях | Призначення | Тіло | Відповідь |
|---|---|---|---|
| `POST /v1/sessions` | створити сесію; ідентифікатор видає сервер (`ses_` + 32 hex, Q-33) | — | `201` `{session_id}` |
| `POST /v1/sessions/{session_id}/messages` | надіслати повідомлення | `{"message": "…"}`, до 5000 символів | `RunResult` |
| `GET /v1/sessions/{session_id}` | стан сесії | — | `{session_id, status, messages_count, pending_approval}` |
| `GET /v1/sessions/{session_id}/approval` | поточне очікування оператора | — | `pending_approval` або 404 |
| `POST /v1/sessions/{session_id}/approval` | рішення оператора | `{"decision": "approve \| edit \| reject", "args": {…}, "reason": "…", "approver_id": "…"}` | `RunResult` |
| `POST /v1/feedback` | відгук користувача; оцінка якості синхронно | `{"text": "…", "session_id": "…"?}` | `200` `{feedback_id, status: "scored", quality: {score, explanation, injection_suspected}}`; `202` `{feedback_id, status: "quality_pending" \| "event_pending"}`; `422` (вхід заблоковано); `429` (ліміт) |
| `GET /healthz` | живість сервісу | — | `{"status": "ok"}` |

`session_id` відповідає `^[A-Za-z0-9_-]{1,64}$`.

**`RunResult`:**

```json
{
  "session_id": "s-001",
  "status": "completed | awaiting_approval | blocked | rate_limited | error",
  "answer": "текст або null",
  "pending_approval": {
    "tool": "book_hotel",
    "args": {"hotel_name": "Hotel Lutetia", "check_in": "2027-03-10", "nights": 3, "total_cost": 300.0},
    "editable_fields": ["check_in", "nights", "total_cost"],
    "allowed_decisions": ["approve", "edit", "reject"]
  },
  "agents_used": ["supervisor", "booker"],
  "tools_called": ["book_hotel"],
  "stop_reason": "completed | max_steps | timeout | loop | rejected | error | null",
  "pii_masked": ["EMAIL"],
  "latency_ms": 1840
}
```

`pending_approval` є `null`, якщо очікування немає. `status: blocked` має поле `reason`: `injection_detected`, `too_long`, `invalid_input`.

**Коди HTTP:**

| Код | Коли |
|---|---|
| 200 | обробка завершена, включно зі станом `awaiting_approval` |
| 400 | некоректний `session_id` або тіло |
| 401 | немає або невірний `X-API-Key` |
| 404 | немає очікування погодження |
| 409 | потік зайнятий іншим запитом або рішення не відповідає очікуванню |
| 422 | заблоковано input guard (`status: blocked`, `reason`) |
| 429 | перевищено rate limit (заголовок `Retry-After`) |
| 503 | оркестратор або MCP недоступні |
| 504 | перевищено `timeout` оркестратора |

## 3. REST оркестратора (P-02, внутрішній)

| Метод і шлях | Призначення | Тіло | Відповідь |
|---|---|---|---|
| `POST /internal/v1/threads/{thread_id}/messages` | запуск MAS на повідомленні | `{"message": "…"}` | `RunResult` (без output guard) |
| `POST /internal/v1/threads/{thread_id}/resume` | рішення оператора через `Command(resume=…)` | `{"decision", "args", "reason", "approver_id"}` | `RunResult` |
| `GET /internal/v1/threads/{thread_id}` | стан потоку | — | `{thread_id, status, pending_approval, messages_count}` |
| `GET /healthz` | живість | — | `{"status": "ok"}` |

Output guard не виконується в оркестраторі: відповідь іде через gateway. Input guard також виконується на gateway. Оркестратор не приймає запитів ззовні мережі `internal`.

### 3.1 REST crew-agents (P-10, W2b, Q-08)

| Метод і шлях | Призначення | Тіло | Відповідь |
|---|---|---|---|
| `POST /internal/v1/crew/research` | запит до researcher-крю | `{"query": "…", "thread_id": "…"}` | `{"answer": "…", "sources": [{"doc_id": "…"}], "tools_called": ["search_knowledge"]}` |
| `POST /internal/v1/crew/quality` | оцінка відгуку (analyst + arbiter) | `{"feedback_id": "…", "text": "…"}` (`text` до 5000 символів) | `{"feedback_id", "score": 1–5, "explanation", "injection_suspected"}`; `503` `crew_timeout` або `crew_unavailable` (без вигаданої оцінки) |
| `GET /healthz` | живість | — | `{"status": "ok"}` |

Автентифікація — `Authorization: Bearer <SERVICE_TOKEN>`; без токена або з невірним — `401`. Відповідь `thread_id` повторює запит; `sources` — унікальні `doc_id`, які повернув `search_knowledge`; `tools_called` — `["search_knowledge"]` або `[]`. Крю недоступне або минув тайм-аут (`TIMEOUT_SEC`, 120 с) — `503` з `{"error": "crew_unavailable"}` або `{"error": "crew_timeout"}`; orchestrator тоді повертає `stop_reason=error` (ARCH-10). Маркер «немає даних» від verifier — `НЕМАЄ_ДАНИХ` (orchestrator переводить його в `no_documents`).

Якщо Q-08 відповідає «ні» (крю в процесі orchestrator), цей розділ видаляємо.

### 3.2 REST records-service (внутрішній, C-REC)

| Метод і шлях | Призначення | Відповідь |
|---|---|---|
| `GET /internal/v1/bookings/{booking_id}` | стан бронювання з `records.bookings` | `200` `{request_id, booking_id, city, nights, total, status}`; `401` без `Bearer`; `404 booking_not_found` |
| `GET /healthz` | живість | `{"status": "ok"}` |

Записів через HTTP немає: `records` заповнюється лише з NATS (розділ 10).

### 3.3 REST feedback-service (внутрішній, C-FBK)

| Метод і шлях | Призначення | Тіло | Відповідь |
|---|---|---|---|
| `POST /internal/v1/feedback` | зберегти відгук, оцінити, опублікувати події | `{"text": "…", "session_id": "…"?}` | `200`/`202` як у `POST /v1/feedback` (gateway); `422` або `503` пробросяться |
| `GET /internal/v1/feedback/{id}` | відгук з оцінкою | — | відгук і `quality` (або `null`) |
| `GET /healthz` | живість | — | `{"status": "ok"}` |

Оцінка: feedback-service викликає `POST /internal/v1/crew/quality` у crew-agents (розділ 3.1). Публікує `feedback.submitted` і `quality.scored` (розділ 10).

### 3.4 REST partner-mock (зовнішній партнер, імітація)

| Метод і шлях | Призначення | Тіло або відповідь |
|---|---|---|
| `POST /v1/bookings` | створити бронювання (ідемпотентно за `request_id`) | тіло `{request_id, city, nights, total_cost_eur, scenario?}`; `201` створено; `200` уже існує; `422 invalid_booking` або `invalid_scenario`; `503 event_bus_unavailable`; `401` без `Bearer` |
| `GET /v1/bookings/{id}/order-status` | статус замовлення | `{booking_id, status}` |
| `GET /v1/bookings/{id}/payment-status` | статус оплати | `{booking_id, status}` |
| `GET /v1/bookings/{id}/post-booking-steps` | післябронювальні кроки | `{booking_id, steps}` |
| `GET /v1/bookings/{id}/tracking` | відстеження | `{booking_id, state}` |
| `GET /healthz` | живість | `{"status": "ok"}` |

Сценарії (`scenario`): `ok` (підтверджено, оплачено), `payment_pending`, `payment_failed` (скасовано). Усі читання повертають `401` без токена і `404 booking_not_found` для невідомого `id`. Сховище в пам'яті (S10 у [STUBS.md](STUBS.md)).


## 4. MCP surface: mcp-travel (P-03, P-04)

Сервер: `FastMCP(name="mcp-travel", instructions=…)`. Кожен tool повертає `{"status": "ok", "data": …}` або `{"status": "error", "error": "…"}` (конверт з ДЗ1 `ok()` / `err()`).

### 4.1 Tools

| Tool | Аргументи (тип, обмеження) | Повертає | Ризик |
|---|---|---|---|
| `get_weather` | `city: str` (2–60, латиниця, пробіл, дефіс); `days: int` (1–7, строгий int) | прогноз на `days` днів | читання |
| `convert_currency` | `amount: float` (>0, ≤1e9, скінченне); `from_currency`, `to_currency` ∈ {UAH, USD, EUR, PLN} | сума у валюті цільової | читання |
| `get_city_info` | `city: str` | країна, валюта, часовий пояс | читання |
| `search_knowledge` | `query: str` (3–200); `top_k: int` (1–5, за замовчуванням 3) | список `{doc_id, title, text}` | читання (RAG) |
| `book_hotel` | `city: str`; `nights: int` (1–30); `total_cost_eur: float` (має дорівнювати `nights × 100`) | `{booking_id: "BK-…", city, nights, total_cost_eur, state: "confirmed"}` (факт коду `mcp_server.py`, перевірено W5) | **ризикова фінансова дія, лише після HITL** |

### 4.2 Resources

| URI | MIME | Зміст |
|---|---|---|
| `travel://rules/schengen` | text/plain | правила Шенгену (текст документа KB) |
| `travel://hotels/catalog` | application/json | список `{name, city, price_eur_per_night, stars}` |

### 4.3 Prompts

| Назва | Аргументи | Призначення |
|---|---|---|
| `trip_summary` | `city: str`, `days: int`, `tone: str = "professional"` (professional, empathetic, concise) | шаблон підсумку плану |
| `booking_reply` | `guest_name: str`, `hotel_name: str`, `check_in: str`, `nights: int`, `tone: str = "professional"` | шаблон повідомлення про бронювання або відмову |

### 4.4 Транспорти

- **stdio** (розробка і тести, P-04): `MultiServerMCPClient({"travel": {"transport": "stdio", "command": "python", "args": ["mcp_server.py"]}})`. README `langchain-mcp-adapters` зазначає, що stdio призначений для застосунків на машині користувача. Тому в контейнерах його не використовуємо.
- **Захист HTTP-сервера (W5).** `/mcp` вимагає `Authorization: Bearer <SERVICE_TOKEN>` (без токена — 401). `/healthz` відкритий. Host-заголовок перевіряється allow-list'ом `MCP_ALLOWED_HOSTS` (за замовчуванням `mcp-travel:*,localhost:*,127.0.0.1:*`); без цього клієнт з іменем сервісу отримує 421.
- **streamable HTTP** (контейнер, P-03): `{"transport": "http", "url": "http://mcp-travel:8200/mcp", "headers": {"Authorization": "Bearer …"}}`. README адаптера: клієнтський транспорт `http` (або `streamable_http`) підтримує заголовки; для stdio заголовків немає.
- **Сервер у контейнері.** У гілці `mcp` 1.x transport `streamable-http` (назву перевірити при T-503 за сигнатурою `FastMCP.run`).

### 4.5 Помилки MCP

- **Помилка виконання tool** (валідація, «не знайдено»): сервер повертає `isError`. Адаптер передає її моделі як `ToolMessage` зі статусом `error`, і агент може виправитися (поведінка за замовчуванням, README адаптера).
- **Транспортна помилка або збій сесії**: адаптер піднімає виняток. Вузол `tools` перехоплює його і повертає `ToolMessage` з текстом «інструмент тимчасово недоступний» (ARCH §6.4).

## 5. Автентифікація

- **P-01:** `X-API-Key`, список ключів у `GATEWAY_API_KEYS` (через кому). Порівняння через `hmac.compare_digest`.
- **P-02 і P-03:** `SERVICE_TOKEN`, спільний секрет між сервісами у внутрішній мережі. Ротація: SECURITY SEC-09.
- **P-05 і P-06:** ключі провайдерів з `.env` (в образи не вбудовуються).
- Ключі не потрапляють у журнали і в `trajectory.json` (SECURITY §6).

## 6. Версіонування

- REST: префікс `/v1`. Зміна тіла або обов'язкового поля потребує `/v2`.
- MCP: назви tools, resources і prompts є контрактом. Їх зміна потребує оновлення цього файлу і `test_mcp_server.py`.

## 7. Формат помилок REST

```json
{"status": "error", "error": "короткий опис", "code": "invalid_session_id"}
```

Стеки трасувань клієнту не повертаються. Вони лишаються в журналі сервісу без PII.

## 8. Ідемпотентність

- `POST …/messages` не ідемпотентний: кожен виклик може спричинити запит до LLM. Клієнт повторює тільки за потреби.
- `book_hotel` не ідемпотентний: повторний виклик створює друге бронювання. Тому єдиний шлях виклику — HITL, а повтор після reject заборонено (AGENTS §5).
- `POST …/approval` після першого рішення очищає очікування. Повторне рішення дає 409.

## 9. Відхилені протоколи

| ID | Протокол | Рішення | Обґрунтування | Коли переглянути |
|---|---|---|---|---|
| G-01 | gRPC | не використовуємо | один внутрішній hop gateway → orchestrator; JSON достатній; `.proto` і кодогенерація додають роботу без балів ТЗ | потокова передача токенів або сотні викликів на секунду |
| A-01 | A2A (Agent-to-Agent) | не використовуємо | агенти в одному процесі LangGraph; крю CrewAI викликається через REST (P-10), A2A не потрібен | якщо агенти з різних фреймворків мають працювати як незалежні сервіси з власним каталогом агентів |
| — | черги повідомлень (Kafka, RabbitMQ) | не використовуємо | відповіді синхронні; черги для демо не потрібні | якщо HITL стане асинхронним на дні |

## 10. Події NATS (JetStream)

Конверт (сумісний з `shared/src/envelope.rs`): `{"event_id": UUID, "type": "<subject>", "produced_at": RFC 3339, "data": {…}}`.

| Потік | Subjects | Хто публікує | Хто споживає | Дані, що записуються |
|---|---|---|---|---|
| `TRAVEL` | `booking.requested` | orchestrator (через outbox) | records-service | `bookings` зі статусом `requested` |
| `TRAVEL` | `booking.confirmed` | orchestrator (через outbox) | records-service | `bookings` зі статусом `confirmed`, `booking_id` |
| `TRAVEL` | `payment.status.changed` | partner-mock | records-service | `payments` |
| `TRAVEL` | `verification.step.completed` | orchestrator | records-service | `verification_events` |
| `QUALITY` | `feedback.submitted` | feedback-service | records-service | `quality_events` (тип `feedback.submitted`) |
| `QUALITY` | `quality.scored` | feedback-service | records-service | `quality_events` |

- Кожен потік має `<subject>.dead` для повідомлень, що не обробились після `MAX_DELIVER = 5` спроб.
- Ідемпотентність консюмера: таблиця `events_seen` (за `event_id`).
- Оркестратор публікує через transactional outbox (`orchestrator.outbox`): подія не губиться, якщо NATS недоступний.
- Перевірено наживо 2026-12-22: усі шість subjects записані в `records.events_seen` (`verification.step.completed` 116, `payment.status.changed` 48, `feedback.submitted` 32, `quality.scored` 31, `booking.requested` 29, `booking.confirmed` 29). Записи в `records.bookings` 29, `payments` 48, `verification_events` 116, `quality_events` 63.
