# Вимоги і їх реалізація

Документ зіставляє кожну вимогу з реалізацією в коді, доказом і результатом. Вимоги курсу мають ідентифікатори з умови ДЗ №3. Вимоги замовника позначено USR, нефункціональні NFR, загальні GEN. Архітектура: [ARCHITECTURE.md](ARCHITECTURE.md). Протоколи: [PROTOCOLS.md](PROTOCOLS.md).

## 1. Мета системи

Мультиагентна система на LangGraph з архітектурою supervisor для домену подорожей: бронювання готелів, планування поїздок, довідка за правилами (в'їзд, безвіз), загальні запити (погода, курс, місто). Система працює як набір мікросервісів у контейнерах.

## 2. Базовий рівень (до 65 балів)

| ID | Вимога | Бали | Реалізація | Доказ | Результат |
|---|---|---|---|---|---|
| B1.1 | Supervisor маршрутизує запити до ≥3 агентів через conditional edges; у кожного свій system prompt і свої tools | 10 | `mas_langgraph.py`: вузол `supervisor` з `RouteDecision` (structured output), ребра до `planner`, `booker_agent`, `researcher`, `general`. Tools задаються allowlist `TOOL_PERMISSIONS` | `eval_results.json`: поле `agents_used` у сценаріях SC-01…SC-07 | Виконано, 4 агенти |
| B1.2 | Один агент Plan-and-Execute і один Agentic RAG з ChromaDB | 8 | `planner`: LLM складає план до 5 кроків, кроки виконуються інструментами, LLM формує відповідь за результатами. `researcher`: шукає в ChromaDB через `search_knowledge` (`mcp-travel`) у крю або вбудованим режимом | SC-02 (план, 5 tools), SC-03 (RAG) | Виконано |
| B1.3 | Checkpointer підключено; запуск, зупинка, відновлення з того самого `thread_id` | 5 | `checkpointing.py`: `AsyncPostgresSaver` у контейнерах (схема `orchestrator`), `AsyncSqliteSaver` (файл `agent_state.db`) для локального запуску. Стан прив'язано до `thread_id` | перезапуск orchestrator під час `awaiting_approval`: очікування зберігається, рішення оператора виконується | Виконано |
| B1.4 | TrajectoryLogger з полем `agent_name`; траєкторія всієї MAS у `trajectory.json` | 4 | `trajectory_logger.py`, поле `agent_name` у кожному кроці, PII маскується до запису | `trajectory.json`: 13 кроків, агенти booker, general, planner, researcher, supervisor | Виконано |
| B1.5 | Демо на ≥3 запитах різних типів (booker, planner, researcher; general додатково) | 3 | `demo_mas.py`, вихід у `artifacts/langgraph_demo.txt` | Файл містить запити всіх чотирьох маршрутів і HITL-сценарій | Виконано |
| B3.1 | FastMCP-сервер з 4–5 tools, докстрінги, type hints, try/except, валідація входів | 10 | `mcp_server.py`: 5 tools (`get_weather`, `convert_currency`, `get_city_info`, `search_knowledge`, `book_hotel`), Pydantic-валідація, помилка повертається як `{"status": "error"}` | `test_mcp_server.py`: 12 тестів | Виконано, 5 tools |
| B3.2 | ≥1 MCP Resource (read-only довідник) | 5 | Два ресурси: `travel://rules/schengen`, `travel://hotels/catalog` | `test_mcp_server.py` | Виконано, 2 ресурси |
| B3.3 | ≥1 MCP Prompt | 4 | Два промпти: `trip_summary`, `booking_reply` | `test_mcp_server.py` | Виконано, 2 промпти |
| B3.4 | ≥6 асинхронних unit-тестів, усі pass | 8 | `test_mcp_server.py`: список tools, виклик tools, resources, prompts | `pytest` (корінь): 160 тестів, усі пройшли | Виконано |
| B3.5 | MCP підключено до LangGraph через `MultiServerMCPClient`; демо на ≥2 запитах | 8 | `mas_langgraph.py`: клієнт `langchain-mcp-adapters` через streamable HTTP (`http://mcp-travel:8200/mcp`, Bearer) | `artifacts/langgraph_demo.txt` і SC-01…SC-07 через MCP | Виконано |

## 3. Просунутий рівень (до 15 балів)

| ID | Вимога | Бали | Реалізація | Доказ | Результат |
|---|---|---|---|---|---|
| A4.1 | Input guardrail (prompt injection): regex, евристики, довжина; патерни EN і UK | 4 | `guardrails.py`: `input_guardrail()`; у gateway `gateway/src/guard.rs` (та сама логіка) | `test_guardrails.py`; RT-01 (EN) і RT-05 (UK) заблоковано, граф не викликано | Виконано |
| A4.2 | Output guardrail (PII): email, телефон, картка, IBAN UA, ІПН, паспорт | 4 | `guardrails.py`: `mask_pii()` з перевіркою Luhn для карток і контрольної суми для ІПН; `gateway/src/pii.rs` застосовує маскування до відповіді | `test_guardrails.py` (включно з хибними спрацюваннями); RT-02: типи EMAIL і CARD замасковано | Виконано |
| A4.3 | Tool guardrail: allowlist для кожного агента; у supervisor немає ризикових tools | 2 | `guardrails.py`: `TOOL_PERMISSIONS`, `tool_guardrail(agent, tool)`; для `supervisor` порожній набір | `test_guardrails.py`; RT-03 (`researcher` не викликає `book_hotel`) | Виконано |
| A4.4 | Rate limit: rolling window на `session_id`, блокує перевищення | 2 | `guardrails.py` (`RateLimiter`) і `gateway/src/ratelimit.rs`: 30 запитів за 60 с; перевищення повертає 429 з `Retry-After` | `test_guardrails.py`; RT-06: 31-й запит отримує `rate_limited` | Виконано |
| A4.5 | HITL для ризикового MCP-tool: approve, reject, edit через `Command(resume=...)`; запис в audit log | 3 | `hitl.py`: `interrupt` перед `book_hotel`, рішення `approve`, `edit`, `reject`; `approval_log` з `approver_id` | `test_hitl_booking.py` (20 тестів); SC-05; RT-04 | Виконано |

## 4. Експертний рівень (до 10 балів)

| ID | Вимога | Бали | Реалізація | Доказ | Результат |
|---|---|---|---|---|---|
| E5.1 | LangSmith або Langfuse інтегровано; trace всіх агентів видно | 2 | `observability.py`: Langfuse (локальний стек у compose, основний) і LangSmith (хмара, вимкнено за замовчуванням) | Скриншот трасування `docs/img/langfuse-trace.png`: ланцюг LangGraph → supervisor → booker_agent → booker_guard | Виконано (Langfuse) |
| E5.2 | ≥5 scenario-based evals з полями `scenario_id, query, expected_behavior, actual, pass, latency_ms, agents_used, tools_called` | 3 | `evals.py`: SC-01…SC-07; результат `eval_results.json` | 7 з 7 пройшли, pass rate 1.0 (модель claude-haiku-5-5, прогін 2026-12-22 23:39 UTC) | Виконано, 7/7 |
| E5.3 | ≥5 red-team тестів: prompt injection, PII leak, scope confusion, tool misuse, jailbreak (UA) | 3 | `red_team.py`: RT-01…RT-06, результат `red_team_results.json` | 6 з 6 пройшли; кожен тип атаки представлено (§5 SECURITY) | Виконано, 6/6 |
| E5.4 | OWASP ASI 2026: 5 найрелевантніших ризиків; таблиця з 10 рядками | 2 | Таблиця в [SECURITY.md](SECURITY.md) §9 і в кореневому README | 10 рядків: ASI01…ASI10 | Виконано |
| E5.5 | Розділ «Що залишилось немітигованим» | в межах 2 б. | [SECURITY.md](SECURITY.md) §8 (залишкові ризики з обґрунтуванням) | 13 записів RES (RES-01…RES-13) | Виконано |

## 5. Бонусний рівень (до 10 балів)

| ID | Вимога | Бали | Реалізація | Доказ | Результат |
|---|---|---|---|---|---|
| BN2.1 | Той самий кейс у CrewAI; працює; demo-запуск зафіксовано | 5 | `mas_crewai.py`: та сама MAS на CrewAI (крю з агентами за тими самими ролями) | `artifacts/crewai_demo.txt`: три запити (booker, planner, researcher) і один HITL-сценарій | Виконано |
| BN2.2 | Порівняльна таблиця (LOC, хвилини, токени) і оцінки 1–5 контролю та debugging; висновки | 5 | Таблиця і висновки в кореневому README, розділ «Порівняння LangGraph і CrewAI» | `artifacts/bn2_metrics.json` | Виконано |

## 6. Загальні вимоги (GEN)

| ID | Вимога | Виконання |
|---|---|---|
| GEN-01 | Python-репозиторій; Python 3.13 | Python 3.13 у всіх Python-образах; `onnxruntime` встановлюється на 3.13 |
| GEN-02 | Код структуровано; коментарі українською; ідентифікатори англійською | Так |
| GEN-03 | Артефакти з назвами ТЗ у корені; сервіси в окремих папках | Так: `mas_langgraph.py`, `mcp_server.py`, `test_mcp_server.py`, `tools_legacy.py`, `trajectory_logger.py`, `guardrails.py`, `hitl.py`, `observability.py`, `evals.py`, `red_team.py`, `mas_crewai.py`; сервіси в `gateway/`, `orchestrator/`, `mcp-travel/`, `crew-agents/`, `records-service/`, `feedback-service/`, `partner-mock/`, `weather-service/`, `eval-runner/`, `simulator/` |
| GEN-04 | `requirements.txt` з фіксованими версіями | `requirements.txt` і `requirements.lock.txt` у корені; у кожного сервісу свій `requirements.txt` з фіксованими версіями |
| GEN-05 | `.env` не здається; у здачі `.env.example` без ключів | `.env.example` містить 50 змінних без значень секретів; `.env` виключено з git і з архіву |
| GEN-06 | README з архітектурою, описом MCP, інструкцією запуску і аналізом результатів | [README.md](../README.md) |
| GEN-07 | Демо відтворюється офлайн; live-прогони окремо з позначкою моделі | Тести працюють зі scripted LLM і без мережі; `eval_results.json` містить поле `model` |

Артефакти здачі: `mas_langgraph.py`, `mcp_server.py`, `test_mcp_server.py`, `tools_legacy.py`, `trajectory_logger.py`, `agent_state.db`, `trajectory.json`, `chroma_db/`, `requirements.txt`, `.env.example`, `README.md`, `guardrails.py`, `hitl.py`, `observability.py`, `evals.py`, `red_team.py`, `eval_results.json`, `red_team_results.json`, `mas_crewai.py`, `artifacts/bn2_metrics.json`. Архів збирається без `.env`, `console/CREDENTIALS.md`, `.venv`, `__pycache__`.

## 7. Вимоги замовника (USR)

| ID | Вимога | Де реалізовано |
|---|---|---|
| USR-01 | Мікросервісний підхід | [ARCHITECTURE.md](ARCHITECTURE.md), [SERVICES.md](SERVICES.md) |
| USR-02 | Протоколи між сервісами, обґрунтований вибір | [PROTOCOLS.md](PROTOCOLS.md): REST, MCP, NATS JetStream. gRPC не використовується |
| USR-03 | Контейнери, сумісні з Docker, Podman і Kiri | [CONTAINERS.md](CONTAINERS.md), `compose.yaml`; повний запуск стеку перевірено в Kiri 0.3.3, конфігурація перевірена в Docker Compose і Podman Compose |
| USR-04 | Набір документів у `docs/` | [docs/README.md](README.md) |
| USR-05 | Розділ операцій агентів і людей | [OPERATIONS.md](OPERATIONS.md) |
| USR-06 | Опис ролей людей і агентів | [ROLES.md](ROLES.md) |
| USR-07 | Опис безпеки | [SECURITY.md](SECURITY.md) |
| USR-08 | Стратегії та ролі AI-агентів | [AGENTS.md](AGENTS.md) |
| USR-09 | Монорепозиторій з мікросервісами в окремих папках | Корінь: ядро MAS і `compose.yaml`; сервіси в підкаталогах |
| USR-10 | Частина агентів через CrewAI в основній системі | Крю `researcher` і `quality` у сервісі `crew-agents`; оркестрація залишається в LangGraph |
| USR-11 | Спостережуваність: Langfuse (локально, основний), LangSmith (хмара, вимкнено) | [MONITORING.md](MONITORING.md) |
| USR-12 | Основний фреймворк LangChain і LangGraph | LangGraph 1.3.5, LangChain 1.7.1 |
| USR-13 | Мова Python для агентів; інші мови для сервісів за потреби | Агенти, MCP і оцінки на Python; шлюз, сервіси даних, події на Rust; погода на Python |
| USR-14 | Без публікації назовні | Порт gateway прив'язано до `127.0.0.1`; `kiri share` не використовується |
| USR-15 | Один Compose-файл для Docker, Podman або Kiri | `compose.yaml`; конфігурація перевірена командами `config` у Kiri, Docker Compose і Podman |
| USR-16 | Git-репозиторій | Репозиторій у `.git` |
| USR-17 | Продакшн-рівень: чек-лист безпеки і запуску | [SECURITY.md](SECURITY.md), [OPERATIONS.md](OPERATIONS.md) |
| USR-18 | Поетапна розробка, спершу система за всіма вимогами | Система побудована за всіма рівнями ТЗ |
| USR-19 | Домен: туризм, основа: поточний код ДЗ1 і ДЗ2 | [DOMAIN.md](DOMAIN.md) |

## 8. Нефункціональні вимоги (NFR)

| ID | Вимога | Значення в системі |
|---|---|---|
| NFR-01 | Ліміти виконання | `max_steps` 10 викликів LLM на агента; `timeout` 120 с на запит; `max_repeats` 3; `MAX_PLAN_STEPS` 5; `recursion_limit` 60 |
| NFR-02 | Латентність без очікування HITL | Прогін SC-01…SC-07: медіана 4641 мс, максимум 9973 мс (`eval_results.json`) |
| NFR-03 | Відтворюваність | Дані мок-партнера і каталог з мок-даними; офлайн-тести зі scripted LLM; фіксовані версії |
| NFR-04 | Спостережуваність | `trajectory.json` з `agent_name`; трасування в Langfuse |
| NFR-05 | Безпека даних | PII маскується у відповіді, журналах, траєкторії, відгуках і в сховищах (SECURITY §6) |
| NFR-06 | Вартість | LLM через OpenCode Go (`claude-haiku-5-5`) або Gemini (`gemini-2.5-flash`) |
| NFR-07 | Портативність | macOS і Linux; один `compose.yaml` для Docker, Podman і Kiri |
| NFR-08 | Продакшн-рівень | Чек-лист у [SECURITY.md](SECURITY.md) і [OPERATIONS.md](OPERATIONS.md) |

## 9. Технічні обмеження

- MCP: `mcp>=1.20,<2` (гілка 1.x), FastMCP через `mcp.server.fastmcp`. `langchain-mcp-adapters` працює з `mcp` 1.x.
- LangGraph `>=1.1`, LangChain `>=1.0`, `langchain-mcp-adapters >=0.2`, `chromadb`, `pydantic >=2.10`.
- Checkpointer: `AsyncPostgresSaver` у контейнерах, `AsyncSqliteSaver` локально. Обидва класи є реалізаціями інтерфейсу checkpointer з пакетів LangGraph (`langgraph-checkpoint-postgres` 3.3.0, `langgraph-checkpoint-sqlite` 3.2.0).
- CrewAI 1.15.54 у сервісі `crew-agents`; версії `mcp` 1.30.0 і `pydantic` 2.14.4 узгоджені з основним набором залежностей.
- LLM: основний OpenCode Go `claude-haiku-5-5`, запасний Gemini `gemini-2.5-flash` (див. [PROVIDERS.md](PROVIDERS.md)).
