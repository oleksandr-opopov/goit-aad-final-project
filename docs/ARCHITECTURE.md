# Архітектура

Документ описує компоненти системи, їх взаємодію, граф агентів, стан, межі довіри і основні рішення. Каталог сервісів: [SERVICES.md](SERVICES.md). Протоколи: [PROTOCOLS.md](PROTOCOLS.md). Потоки запитів: [DATAFLOW.md](DATAFLOW.md). Контейнери: [CONTAINERS.md](CONTAINERS.md).

## 1. Принцип побудови

Система складається з трьох шарів:

1. **Вхідний шар (gateway).** Приймає запити клієнтів, перевіряє ключ доступу, обмежує частоту, фільтрує вхід і маскує PII у відповіді.
2. **Агентний шар (orchestrator, mcp-travel, crew-agents).** Виконує мультиагентний граф LangGraph, викликає інструменти через MCP і CrewAI-крю, зупиняє граф перед ризиковими діями і чекає рішення оператора.
3. **Шар даних і подій (records-service, feedback-service, partner-mock, NATS, PostgreSQL, ChromaDB).** Зберігає бронювання, платежі, відгуки, журнал аудиту, базу знань і стан потоків. Події між сервісами йдуть через NATS JetStream.

Окремо працюють сервіс погоди (weather-service), симулятор навантаження (поза стеком) і job оцінок (eval-runner).

## 2. Компоненти

| Компонент | Тип | Відповідальність |
|---|---|---|
| gateway | REST-сервіс (Rust) | ключ доступу `X-API-Key`, input guard, rate limit, output guard, проксі до orchestrator, адміністративний API для консолі |
| orchestrator | REST-сервіс (Python, FastAPI) і граф LangGraph | супервізор, агенти planner, booker, researcher, general; HITL через `interrupt`; checkpointer; outbox подій; трасування |
| mcp-travel | MCP-сервер (Python, FastMCP) | 5 tools, 2 resources, 2 prompts; клієнт ChromaDB для пошуку по базі знань |
| crew-agents | REST-сервіс (Python, CrewAI) | крю `researcher` (retriever і verifier) і крю `quality` (analyst і arbiter) |
| records-service | REST-сервіс і споживач подій (Rust) | проєкція бронювань, платежів, аудиту, клієнтів, бази знань, журналу пошуку |
| feedback-service | REST-сервіс (Rust) | відгуки, оцінка якості через крю, публікація подій `feedback.submitted` і `quality.scored` |
| partner-mock | REST-сервіс (Rust) | імітація партнера бронювань: бронювання, оплата, верифікація, відстеження |
| weather-service | REST-сервіс (Python, FastAPI) | прогноз погоди через Open-Meteo з кешем 15 хвилин |
| eval-runner | одноразове завдання (job) | прогони сценаріїв SC-01…SC-07 і атак RT-01…RT-06 |
| simulator | консольна програма (Rust), поза стеком | навантаження: клієнти онлайн і замовлення за хвилину |
| shared | бібліотека (Rust) | типи конверта подій, клієнт NATS, маскування PII, авторизація, перевірка здоров'я |

## 3. Вид контейнерів

```
  Клієнт (API)
      │  REST /v1, X-API-Key
      ▼
  ┌── мережа edge ─────────────────────────────────────────────────────┐
  │ gateway :8000 (лише 127.0.0.1)                                     │
  └──────┬─────────────────────────────────────────────────────────────┘
         │  REST /internal/v1, Bearer SERVICE_TOKEN
  ┌──────┴────────── мережа internal (без виходу назовні) ─────────────┐
  │ orchestrator :8100 ──MCP /mcp, Bearer──► mcp-travel :8200 ──► chroma-db
  │      │                                       ▲
  │      ├──REST──► crew-agents :8300 ──────────┘ (MCP)
  │      ├──REST──► partner-mock :8400
  │      ├──NATS──► nats :4222 (через outbox)
  │      └──SQL──► records-db :5432 (схеми orchestrator)
  │ records-service :8500 ◄── NATS TRAVEL, QUALITY
  │ feedback-service :8600 ──► crew-agents (quality)
  │ weather-service :8700 (також мережа egress)
  │ eval-runner (профіль jobs) ──► gateway
  └──────┬─────────────────────────────────────────────────────────────┘
         │ мережа egress: orchestrator, crew-agents, eval-runner, weather-service
         ├──► LLM-провайдер (HTTPS)
         ├──► Open-Meteo (HTTPS)
         └──► LangSmith (HTTPS, якщо увімкнено)
```

Мережа `obs` з'єднує агентні сервіси (orchestrator, crew-agents, mcp-travel, eval-runner) з Langfuse. Мережа `obs-data` внутрішня і поєднує Langfuse з його сховищами. Опис мереж: [CONTAINERS.md](CONTAINERS.md) §5.

## 4. Граф LangGraph

```
START ─► supervisor ──┬─► planner ─► respond ─► END
                      │
                      ├─► booker_agent ──┬─(є виклики tools)─► booker_guard ──┬─(book_hotel)─► booker_gate ─┐
                      │                  │                                    │                              │
                      │                  │                                    └─(інші tools)───────────────┤
                      │                  │                                                                 ▼
                      │                  │                                                           booker_tools ─┬─► booker_agent
                      │                  │                                                                         └─► respond
                      │                  └─(без викликів)─► respond ─► END
                      │
                      ├─► researcher ─► respond ─► END
                      │
                      └─► general ─► respond ─► END
```

Вузли:

| Вузол | Що робить |
|---|---|
| `supervisor` | вибирає маршрут з `RouteDecision` (structured output): `planner`, `booker`, `researcher`, `general` |
| `planner` | Plan-and-Execute: створює план (до 5 кроків), виконує кроки, перепланує за потреби |
| `booker_agent` | ReAct-цикл з LLM і tools бронювання |
| `booker_guard` | перевіряє allowlist, відкидає дублікати викликів у одній відповіді |
| `booker_gate` | `interrupt` перед `book_hotel`, очікує рішення оператора |
| `booker_tools` | виконує tools після рішення або для дозволених tools |
| `researcher` | Agentic RAG: сам вирішує, викликати `search_knowledge` чи ні, і формує відповідь з документів |
| `general` | ReAct з tools погоди, курсу, міста і калькулятора |
| `respond` | формує відповідь, записує репліку в історію потоку |

Умовні ребра визначають вузли `pick`, `after_agent`, `after_guard`, `after_gate`, `after_tools` у `mas_langgraph.py`. Агент `planner` і `researcher` і `general` завершуються вузлом `respond`.

## 5. Стан графа

Тип `MASState` (`mas_langgraph.py`):

| Поле | Призначення |
|---|---|
| `query` | текст запиту після input guard |
| `thread_id` | ключ потоку в checkpointer |
| `route` | маршрут, вибраний supervisor |
| `agent` | агент, що зараз працює |
| `messages` | історія потоку з reducer `add_messages` |
| `plan`, `step_results` | план planner і результати кроків |
| `steps`, `repeats`, `started` | лічильники для лімітів `max_steps`, `max_repeats` і `timeout` |
| `pending_approval` | ризикова дія, що чекає рішення оператора |
| `ready_calls` | виклики tools, дозволені до виконання |
| `booking` | результат бронювання |
| `approval_log` | журнал рішень оператора (reducer `operator.add`) |
| `answer`, `stop_reason` | відповідь і причина завершення |

Checkpointer зберігає стан після кожного вузла. Тому потік відновлюється з того самого `thread_id` після перезапуску.

## 6. Межі довіри

| Межа | Контроль |
|---|---|
| клієнт → gateway | `X-API-Key` (порівняння сталим часом), порт опубліковано лише на `127.0.0.1` |
| gateway → orchestrator | `Bearer SERVICE_TOKEN`, мережа `internal` |
| orchestrator → mcp-travel | `Bearer SERVICE_TOKEN`, список дозволених хостів `MCP_ALLOWED_HOSTS` |
| сервіси → зовнішні API | HTTPS, ключі з `.env`, вихід лише з мереж `egress` |
| хост → контейнери | UID 10001, `read_only`, `cap_drop: ALL`, `no-new-privileges`, без `docker.sock` |

Повний перелік контролів: [SECURITY.md](SECURITY.md).

## 7. Гарантії і обмеження виконання

| Властивість | Значення | Джерело |
|---|---|---|
| Максимум викликів LLM на агента | 10 (`MAX_STEPS`) | `.env` |
| Ліміт часу на запит | 120 с (`TIMEOUT_SEC`) | `.env` |
| Повтори однакового виклику | 3 (`MAX_REPEATS`) | `.env` |
| Кроки плану | 5 (`MAX_PLAN_STEPS`) | `.env` |
| Ліміт кроків графа | 60 (`RECURSION_LIMIT`) | `.env` |
| Частота запитів | 30 за 60 с на `session_id` | gateway |
| Розмір вхідного тексту | 5000 символів | gateway |
| Ліміт очікування відповіді gateway | 150 с (`UPSTREAM_TIMEOUT_SEC`) | gateway |

## 8. Ключові рішення

| Рішення | Обґрунтування |
|---|---|
| Оркестрація на LangGraph з supervisor | граф з умовними ребрами, HITL через `interrupt` і вбудований checkpointer |
| Checkpointer PostgreSQL у контейнерах | та сама СУБД, що й для інших сервісів, з окремою схемою `orchestrator`; локально той самий граф працює з файлом SQLite |
| Доменні дії лише через MCP | один контракт для tools, ізоляція залежностей, журнал викликів |
| HITL перед `book_hotel` | фінансова дія не виконується без рішення людини |
| Guardrails на gateway і в orchestrator | gateway фільтрує зовнішній вхід, orchestrator контролює виклики, які створює LLM |
| CrewAI як окремий сервіс `crew-agents` | ізоляція залежностей CrewAI, крю викликаються через REST |
| Події через NATS JetStream з outbox | подія не втрачається, якщо брокер тимчасово недоступний; споживачі ідемпотентні |
| Іменовані томи замість bind-монтів | однакова поведінка в Docker, Podman і Kiri |
| Мікросервіси на Rust, агенти на Python | Rust для шлюзу і сервісів даних, Python для LangGraph, MCP, CrewAI і оцінок |

## 9. Структура репозиторію

```
FinalProject/
├── README.md                     головний опис системи
├── compose.yaml                  запуск усіх сервісів (Docker, Podman, Kiri)
├── .env.example                  шаблон змінних без значень
├── mas_langgraph.py              граф MAS (supervisor, агенти, respond)
├── mcp_server.py                 MCP-сервер: tools, resources, prompts
├── test_mcp_server.py            тести MCP-сервера
├── tools_legacy.py               LangChain-інструменти в процесі orchestrator (калькулятор `calculate`)
├── trajectory_logger.py          журнал кроків з agent_name
├── guardrails.py                 input, output, tool guard, rate limit
├── hitl.py                       погодження бронювань
├── observability.py              трасування Langfuse і LangSmith
├── evals.py, red_team.py         сценарії оцінки і атаки
├── mas_crewai.py                 та сама MAS на CrewAI (бонус)
├── gateway/, orchestrator/, mcp-travel/, crew-agents/, eval-runner/
├── records-service/, feedback-service/, partner-mock/, weather-service/
├── shared/                       спільні типи і клієнт NATS
├── simulator/                    симулятор навантаження
├── scripts/                      перевірка здоров'я, резервні копії, журнали
├── artifacts/                    результати прогонів і демо
└── docs/                         документація
```
