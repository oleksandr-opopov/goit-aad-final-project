# ТЗ: технічна специфікація v1

Дата: 2026-12-22. Статус: чернетка для затвердження студентом. Зафіксовані рішення Q-07…Q-18 з відповідей студента. Цей документ замінює розміщення каталогів у [ARCHITECTURE](ARCHITECTURE.md) §10 і [CONTAINERS](CONTAINERS.md) §3–§4. Вимоги курсу — [REQUIREMENTS](REQUIREMENTS.md). План — [PLAN](PLAN.md).

## 1. Рішення за відповідями Q-07…Q-18

| Q | Рішення | Наслідок |
|---|---|---|
| Q-07 | Підпроєкти в корені, кожен у своєму каталозі з власним `Dockerfile` | ТЗ-артефакти (`mas_langgraph.py`, `mcp_server.py` тощо) лишаються в корені як еталон ТЗ; сервіси копіюють потрібні файли при збірці |
| Q-08 | Кілька крю CrewAI: пошук, верифікація, оцінка якості відгуку | Оркестрація, HITL і checkpoint лишаються в LangGraph (§5) |
| Q-09 | Повний BN2 — після Етапу A і верифікації | Пояснення BN2 у §13 |
| Q-10 | Python — ядро; мікросервіси на Rust; записи в PostgreSQL; векторний пошук у ChromaDB в окремому інстансі | §3, §7 |
| Q-11 | Дозволено все, що не потребує адміністратора; корпоративні сертифікати і проксі обходимо або повідомляємо | Виконано: плагін `docker compose` (симлінк), завантажено `python:3.13-slim`, `postgres:16-alpine`, `nats:2.10-alpine`. Не вдалось: `chromadb/chroma`, `rust:1.100-slim` — немає місця в VM Podman (§11) |
| Q-12 | Продакшн = усі тести зелені + реалізована архітектура ТЗ + перевірка вимог на всіх рівнях; вимоги оновлюються за фактом | Документація — окремий етап після перевірки (§12) |
| Q-13 | Етап A — паралельні кластери задач; оркестрація, профілювання і job-и відкладено; observability через LangSmith; evals обов'язкові | §13 |
| Q-14 | LangSmith впроваджено за документацією в усіх місцях; API-ключ студент додасть пізніше | До тестування — перевірка коду без ключа (трасування вимкнено, офлайн-тести зелені) |
| Q-15 | Handoff між ходами одного `thread_id` (SC-04) | AGENTS §12 |
| Q-16 | Локальні коміти, без push; автор без змін | Push — пізніше, окремим процесом у GitHub |
| Q-17 | gRPC не використовуємо; події через NATS JetStream | §8–§9 |
| Q-18 | `.env` пересоздано; ключі OpenCode Go і Google взято з `Homeworks/02` і перевірено запитами (HTTP 200); старий `.env` вилучено з проєкту | Старий файл у `~/OrderHub-env-backup/` (права 600). Ключ Google з `Practice/01` відхилено (HTTP 400), не використовуємо |

## 2. Мета і межі

Автономна багатоагентна система планування подорожей (туризм, Шенген). Система шукає варіанти, підбирає їх, бронює з HITL-підтвердженням, після згоди перевіряє замовлення, оплату і кроки після бронювання, відстежує статуси, оцінює якість відгуку про поїздку.

Вимоги до запуску: усе піднімається локально одним `compose.yaml` у Docker, Podman або Kiri. Публікації назовні немає (USR-14). Gateway слухає лише `127.0.0.1`.

## 3. Підпроєкти в корені

| Каталог | Мова і фреймворк | Роль | Призначення | Порт (внутрішній) |
|---|---|---|---|---|
| `orchestrator/` | Python 3.13, FastAPI над LangGraph (ядро з кореня) | агент (MAS) | супервізор, Plan-and-Execute, Agentic RAG, HITL, checkpoint SQLite, трасування | 8100 |
| `crew-agents/` | Python 3.13, CrewAI | агенти (крю) | крю пошуку, крю верифікації, крю оцінки відгуку | 8300 |
| `mcp-travel/` | Python 3.13, FastMCP | MCP-адаптер | tools, resources, prompts (`mcp_server.py` з кореня) поверх `partner-mock` і ChromaDB | 8200 |
| `eval-runner/` | Python 3.13 | job (відкладено) | evals SC-01…SC-07 і red-team RT-01…RT-06 | — |
| `gateway/` | Rust (axum, tokio) | мікросервіс | публічний REST `/v1`, `X-API-Key`, rate limit, ліміт розміру тіла, проксі до `orchestrator` | 8000 (на хості — лише `127.0.0.1`) |
| `records-service/` | Rust (axum, sqlx) | мікросервіс | зберігання і обробка записів: траєкторії, бронювання, платежі, `verification_events`, `approval_log`; споживає події NATS | 8500 |
| `feedback-service/` | Rust (axum, sqlx) | мікросервіс | прийом відгуку про поїздку, виклик крю оцінки, зберігання `quality_scores`, події `quality.scored` | 8600 |
| `partner-mock/` | Rust (axum) | мок зовнішніх систем | бронювання, оплата, статуси замовлення і кроків після бронювання (детерміновані сценарії) | 8400 |

Інфраструктура без нашого коду (описана в `compose.yaml`):

| Сервіс | Образ | Призначення |
|---|---|---|
| `records-db` | `postgres:16-alpine` | сховище записів; схеми `records` і `feedback` |
| `chroma-db` | `chromadb/chroma:1.5.9` | векторний пошук, колекція `travel_kb`; окремий інстанс |
| `nats` | `nats:2.10-alpine` з JetStream | шина подій (§8) |

Корінь (ТЗ-еталон): `mas_langgraph.py`, `mcp_server.py`, `test_mcp_server.py`, `tools_legacy.py`, `trajectory_logger.py`, `guardrails.py`, `hitl.py`, `observability.py`, `evals.py`, `red_team.py`, `mas_crewai.py` (BN2, Етап B), `requirements.txt`, `.env.example`, `README.md`, `compose.yaml`.

## 4. Однакова структура підпроєкту

Python-підпроєкт:
- `Dockerfile` (образ `python:3.13-slim`, користувач UID 10001, явні `COPY` з кореня);
- `requirements.txt` з фіксованими версіями;
- `app/` (код сервісу), `tests/` (pytest, офлайн).

Rust-підпроєкт:
- `Dockerfile` (збірка в `rust:1.100-slim`, запуск у `debian:bookworm-slim` від UID 10001);
- `Cargo.toml`, `Cargo.lock`;
- `src/` (`main.rs`, `config.rs`, `routes.rs`, `error.rs`, `db.rs`, `events.rs`);
- `migrations/` (лише сервіси з БД), `tests/` (`cargo test`).

Спільні правила для всіх сервісів: `GET /healthz`; JSON-логи в stdout без PII; graceful shutdown; тайм-аути на всі зовнішні виклики; `read_only`, `cap_drop: ALL`, `no-new-privileges`; конфігурація лише з змінних середовища. Документація — тільки в `docs/` (правило проєкту).

## 5. Агенти і крю

| Агент або крю | Фреймворк | Інструменти | Вихід | Де працює |
|---|---|---|---|---|
| Супервізор (`planner`, `booker`, `researcher`, `general`) | LangGraph | — (маршрутизація, `RouteDecision`) | маршрут | `orchestrator` |
| Planner (Plan-and-Execute) | LangGraph | читальні tools | план кроків | `orchestrator` |
| Booker (ReAct) | LangGraph | `book_hotel` з HITL | бронювання або відмова | `orchestrator` |
| Крю пошуку | CrewAI, 2 агенти: `searcher`, `ranker` | `search_knowledge`, `get_city_info`, `get_weather` (через MCP) | ранжований список варіантів із джерелами | `crew-agents` |
| Крю верифікації | CrewAI, 4 агенти: `order_checker`, `payment_checker`, `post_booking_checker`, `tracker` | `check_order_status`, `check_payment_status`, `check_post_booking_steps`, `track_booking` (через `partner-mock`); `tracker` пише `verification.step.completed` | `passed`/`failed` по кожному кроку | `crew-agents` |
| Крю оцінки відгуку | CrewAI, 2 агенти: `analyst`, `arbiter` | без tools; `arbiter` перевіряє відгук на маніпуляції (prompt injection) | `quality_score` 1–5 і пояснення | `crew-agents` |

Правила: кожне крю має власний allowlist (розширення AGENTS §11: `crew_search`, `crew_verify`, `crew_quality`). Крю викликаються синхронно через REST. Тайм-аут крю — як у ARCH-10: відповідь без вигаданих даних і `stop_reason=error`. Усі крю обгорнуті в `@traceable` (AD-11). Внутрішні кроки CrewAI перевіряємо в LangSmith у T-401 (RSK-16).

## 6. Сценарії (верифікаційні потоки)

- **S1 Пошук і підбір.** Клієнт → `gateway` → `orchestrator` → супервізор → `researcher` → крю пошуку → `mcp-travel` → `chroma-db`.
- **S2 Бронювання з HITL.** `booker` → `approval_gate` (interrupt) → рішення оператора (approve/edit/reject) → `partner-mock` `POST /v1/bookings` → подія `booking.requested` і `booking.confirmed` → `records-service`.
- **S3 Перевірка після згоди.** Після згоди клієнта `orchestrator` синхронно викликає крю верифікації → `partner-mock` повертає статуси замовлення, оплати і кроків після бронювання → події `payment.status.changed`, `verification.step.completed` → `records-service` зберігає `verification_events`. Відповідь клієнту: перелік перевірених кроків і результат кожного.
- **S4 Оцінка відгуку.** Клієнт → `gateway` → `feedback-service` (зберігає відгук, подія `feedback.submitted`) → крю оцінки через `crew-agents` → `quality_scores` і подія `quality.scored`.

## 7. Дані

**`records-db` (PostgreSQL 16).** Схема `records`: `trips`, `bookings`, `payments`, `verification_events` (JSONB-деталі), `approval_log` (з `approver_id`, SEC-15), `trajectories` (з `agent_name`). Схема `feedback`: `feedback`, `quality_scores`. Ідемпотентність: унікальний ключ `(booking_id, step, provider_event_id)`.

**`chroma-db` (ChromaDB 1.5.9).** Колекція `travel_kb`: 10 англомовних документів, індексація ідемпотентна (T-105).

**SQLite `agent_state.db`.** Лише checkpoint LangGraph (B1.3). Том `agent-state`.

Тільки іменовані томи (AD-10) для всіх даних, включно з `records-db`.

## 8. Події (NATS JetStream)

| Потік | Subjects | Продюсер | Споживач |
|---|---|---|---|
| `TRAVEL` | `booking.requested`, `booking.confirmed`, `payment.status.changed`, `verification.step.completed` | `orchestrator`, `partner-mock`, `crew-agents` (через `orchestrator`) | `records-service` |
| `QUALITY` | `feedback.submitted`, `quality.scored` | `feedback-service` | `records-service` |

Доставка: at-least-once; споживачі з durable consumer і явним `ack`; дедуплікація за `event_id`; повідомлення, що не обробилось після 5 спроб, — у subject `*.dead`.

Вибір шини: **NATS JetStream**. Причини: офіційні клієнти `nats-py` (Python) і `async-nats` (Rust) з підтримкою JetStream; сервер — один бінарник в образі `nats:2.10-alpine`; простий деплой. Альтернатива — **Apache Iggy** (Rust, офіційний Python SDK), якщо потрібна Rust-шина; але це новіший проєкт і в Етапі A немає вимоги до пропускної здатності. Fluvio не оцінювали — даних недостатньо.

## 9. Протоколи

- **REST (JSON, синхронний):** `gateway`↔`orchestrator`; `orchestrator`↔`crew-agents`; `feedback-service`↔`crew-agents`; `orchestrator`↔`partner-mock`; `records-service` і `feedback-service` мають внутрішні REST-ендпоінти для читання.
- **MCP (streamable HTTP):** `orchestrator`↔`mcp-travel`.
- **NATS (асинхронний):** події з §8.
- **SQL:** сервіси ↔ `records-db`; лише через свої сервісні облікові записи.
- **gRPC:** не використовуємо (Q-17). Причина: усі внутрішні виклики короткі, JSON-сумісні, а клієнти MCP і REST вже є. Ще один протокол збільшив би роботу і тести без потреби. Якщо виявиться потреба в бінарних стрімах, додамо в Етапі B.

Деталі контрактів оновлюються в [PROTOCOLS](PROTOCOLS.md) (P-11 NATS, P-12 PostgreSQL, P-13 ChromaDB HTTP) на початку Етапу A.

## 10. Безпека

- Мережі: `edge` (лише `gateway`, порт `127.0.0.1:8000`), `internal` (`internal: true`; усі сервіси, `records-db`, `chroma-db`, `nats`), `egress` (лише `orchestrator` і `crew-agents`: LLM і LangSmith).
- Секрети лише в `.env` (не в git, образах, zip). Внутрішні паролі генеруються локально для кожного розгортання.
- Контейнери: non-root UID 10001, `read_only`, `cap_drop: ALL`, `no-new-privileges`, ліміти пам'яті.
- Скан образів: `kiri scan` для кожного образу (SEC-12).

## 11. Локальне тестування і збірка

- Запуск: `docker compose up -d --build` (або `podman compose`, `kiri compose`) з кореня, один `compose.yaml`.
- Перевірки: `pytest` (Python), `cargo test` (Rust), офлайн; потім smoke сценаріїв S1–S4 через `curl` на `127.0.0.1:8000`; K-VER-01…15 (CONTAINERS §8).
- Стан образів на цій машині: `python:3.13-slim`, `postgres:16-alpine`, `nats:2.10-alpine` — завантажено через Podman. `chromadb/chroma:1.5.9` і `rust:1.100-slim` — не завантажено: закінчилось місце в диску VM Podman (23 ГиБ). Потрібне рішення студента: звільнити місце (видалити невикористані образи, яких ми не створювали) або збільшити диск VM. Без цього збірка Rust і запуск ChromaDB неможливі.
- Docker Desktop не запущено; `kiri compose` працює тільки з плагіном `docker compose` (симлінк створено).

## 12. Критерії продакшну (Q-12)

1. Усі тести зелені: `pytest`, `cargo test`, офлайн-evals без регресій.
2. Реалізована архітектура §3–§9 на всіх підпроєктах.
3. Перевірка вимог на всіх рівнях курсу ([COVERAGE](COVERAGE.md), REQUIREMENTS): кожен пункт ✅ або з обґрунтованим винятком.
4. Вимоги в REQUIREMENTS оновлюються за фактичним станом.
5. Після цього починається окремий етап документації всієї системи.

## 13. Етапи, бюджет, BN2

**Що таке BN2.** Бонусний блок 2 з ТЗ курсу (до 10 балів, не потрібний для оцінки 90): BN2.1 — той самий кейс реалізовано в CrewAI або AutoGen (5 балів); BN2.2 — порівняльна таблиця LOC, хвилини, токени, оцінки 1–5 і аналіз (5 балів). Для «Відмінно» потрібні тільки базовий, просунутий і експертний рівні.

**Етап A.** Задачі з [TASKS](TASKS.md) виконуються кластерами паралельно (сесії або субагенти): інфраструктура, Rust-сервіси, агентне ядро, крю, guardrails/HITL/LangSmith, тести і документи. TASKS.md оновлюємо окремим кроком після затвердження ТЗ. Нові задачі порівняно з початковим планом (19.1 год):

| Нова задача | Додає, год |
|---|---|
| Rust `gateway` замість Python (T-501) | +0.2 |
| `records-service` (Rust, міграції, NATS) | +1.0 |
| `partner-mock` (Rust, сценарії) | +0.6 |
| Інтеграція NATS у `orchestrator` | +0.4 |
| ChromaDB у окремому контейнері | +0.2 |
| Крю верифікації (CrewAI, 4 агенти) | +0.8 |
| **Разом** | **+3.2** |

Етап A ≈ 22.3 год. `feedback-service` і крю оцінки відгуку (≈ +1.2 год) за замовчуванням переносимо в Етап B.

**Щоб вкластися ближче до 20 год** (відсікання, якщо потрібно, у такому порядку):
1. CrewAI в процесі `orchestrator` замість `crew-agents` (−0.3 год, Q-13).
2. Без job `eval-runner` (T-508) (−0.2 год).
3. Evals SC-07 і red-team RT-06 (−0.2 год).
4. `partner-mock` замінити фіксованими відповідями в `mcp-travel` (−0.6 год). Тоді S3 перевіряється лише офлайн, без живого мока.

Після відсікання 1–4 Етап A ≈ 21.0 год. Ціль 20 год без втрати вимог недосяжна. Пропонуємо 21–22 год з паралельними сесіями.

**Етап B.** BN2 (`mas_crewai.py`, порівняння), `feedback-service` і крю оцінки відгуку (якщо не ввійшли в A), порівняльна таблиця.

## 14. Припущення (потребують уточнення студентом)

| # | Припущення | Що зробимо за замовчуванням | Що уточнити |
|---|---|---|---|
| A-01 | `partner-mock` — наш мок, а не реальний провайдер | детерміновані сценарії (успіх, відмова оплати, затримка) | чи потрібен реальний API провайдера (ні за умовами курсу) |
| A-02 | Ембединги для Chroma беремо з Gemini API (той самий ключ) | `gemini-embedding` через `GOOGLE_API_KEY` | назва моделі ембедингів уточнюється в T-105 через Context7 |
| A-03 | Ключ Google з `Practice/01` не працює (HTTP 400) | не використовуємо | оновити ключ, якщо потрібен другий |
| A-04 | Checkpoint LangGraph лишається в SQLite (ТЗ B1.3) | `AsyncSqliteSaver` | чи прийнятний PostgreSQL для checkpoint (відхилено: не потрібно вимогами, зайвий ризик) |
| A-05 | Оцінка відгуку: LLM-крю + правила агрегації в Rust | крю з двома агентами | чи потрібна детермінована шкала окремо від LLM |
| A-06 | `gateway` на Rust замість FastAPI | Rust, `axum` | — |
| A-07 | Шина подій — NATS JetStream | §8 | Iggy як альтернатива, якщо потрібна Rust-шина |
| A-08 | Входи guard-ів (input, PII-output) лишаються в Python-ядрі | `orchestrator` | — |
| A-09 | Місце в VM Podman (23 ГиБ заповнено) | чекаємо рішення | видалити невикористані образи Podman (ваші, не ми створювали) або збільшити диск VM |
| A-10 | Дубль трасувань у `records-service` | ні (трасування — LangSmith) | чи потрібні власні журнали в records поверх LangSmith |

## 15. Ризики

- Оцінка 22.3 год з паралельністю; ризик перевищення (RSK-07). Відсікання §13.
- Місце в VM Podman блокує Rust-збірку і ChromaDB (§11).
- Інтеграція CrewAI з LangSmith (RSK-16) і через LiteLLM заголовок `x-opencode-session` (RSK-11) — перевіряємо в T-220.
- Нові Rust-сервіси без досвіду в проєкті: компіляція і міграції `sqlx` (ризик часу).
