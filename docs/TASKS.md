# Задачі

Стратегія і хвилі: [PLAN.md](PLAN.md). Вимоги: [REQUIREMENTS.md](REQUIREMENTS.md). Покриття по рівнях: [COVERAGE.md](COVERAGE.md). Номер задачі відповідає хвилі: `T-0xx` — W0, `T-1xx` — W1 і так далі; W2b (CrewAI) — `T-22x`. Години — оцінка. Стан: ☐ не почато, ◐ частково, ✅ зроблено (дата в описі).

Умовні позначення вимог: B/A/E/BN — рівні ТЗ, USR — вимоги замовника, GEN — загальні, NFR — нефункціональні.

## W0. Підготовка (1.1 год)

| ID | Задача | Результат | Залежить | Вимога | Год | Стан |
|---|---|---|---|---|---|---|
| T-001 | Каталоги: `{gateway,orchestrator,mcp-travel,eval-runner}/` (з `.gitkeep`), `artifacts/`, `runtime/` (ignored), `docs/` | дерево файлів | — | GEN-03, USR-09 | 0.1 | ✅ 2026-12-22 |
| T-002 | Перенести з ДЗ2 `tools.py` і `knowledge.py` у `tools_legacy.py`; `hitl.py` з ДЗ2; константи `SafetyConfig` з ДЗ1 | `tools_legacy.py`, `hitl.py` | T-001 | B1.2, A4.5 | 0.3 | ☐ |
| T-003 | Перенести `TrajectoryLogger` з ДЗ1 і додати `agent_name`, `thread_id`, `guard_events` | `trajectory_logger.py` | T-001 | B1.4 | 0.2 | ☐ |
| T-004 | `.env.example` (без значень, змінні OrderHub прибрано) і `requirements.txt` з фіксованими версіями | два файли | T-001 | GEN-04, GEN-05, RSK-10 | 0.1 | ◐ `.env.example` ✅ 2026-12-22; `requirements.txt` — T-603 |
| T-005 | Smoke-перевірка у `python3.13`: `FastMCP` ping, імпорт LangGraph і `AsyncSqliteSaver`, `chromadb.PersistentClient` | вивід OK | T-004 | GEN-01 | 0.2 | ☐ |
| T-006 | Набір `docs/` з перехресними посиланнями і `docs/README.md` | `docs/` | — | USR-04 | 0.2 | ◐ набір ✅; посилання — перевірка в COVERAGE §7 |
| T-007 | `.dockerignore` у корені (контекст збірки = корінь; без `.env`, `.git`, `docs/`, `artifacts/`, `runtime/`, `chroma_db/`) | `.dockerignore` | T-001 | USR-03, NFR-05 | 0.0 | ✅ 2026-12-22 |
| T-008 | Git: `git init -b main`, `.gitignore`, перший коміт без push | коміт 326cc56 | — | USR-16 | 0.0 | ✅ 2026-12-22 |

## W1. MCP-сервер (2.6 год)

| ID | Задача | Результат | Залежить | Вимога | Год | Стан |
|---|---|---|---|---|---|---|
| T-101 | `mcp_server.py`: FastMCP-застосунок і 5 tools (`get_weather`, `convert_currency`, `get_city_info`, `search_knowledge`, `book_hotel`) з докстрінгами, Pydantic-валідацією, `try/except`, відповіддю `{status, data│error}` | `mcp_server.py` | T-002 | B3.1 | 0.8 | ✅ |
| T-102 | 2 resources: `travel://rules/schengen`, `travel://hotels/catalog` | у `mcp_server.py` | T-101 | B3.2 | 0.3 | ✅ |
| T-103 | 2 prompts: `trip_summary`, `booking_reply` | у `mcp_server.py` | T-101 | B3.3 | 0.3 | ✅ |
| T-104 | `test_mcp_server.py`: ≥6 асинхронних тестів; перевіряють `list_tools`, `call_tool`, `list_resources`, `list_prompts`; вивід pass збережено | `test_mcp_server.py`, `artifacts/test_mcp_output.txt` | T-101…T-103 | B3.4 | 0.5 | ✅ |
| T-105 | Індексація KB у ChromaDB (10 англомовних документів), ідемпотентна: якщо колекція порожня, індексуємо | функція `ingest()` | T-002 | B3.1, ARCH-04 | 0.3 | ✅ 2026-12-22: `knowledge_base.py`, сервіс `chroma-db`; `test_knowledge_base.py` (4), SC-03 7/7 |
| T-106 | Запуск MCP: stdio (локально) і streamable HTTP (порт 8200, шлях `/mcp`), smoke через клієнт | перевірений запуск обох транспортів | T-101 | B3.5, D-04 | 0.4 | ✅ 2026-12-22 streamable HTTP (`MCP_TRANSPORT=streamable-http`), тест `test_mcp_http.py` |

## W2. MAS у LangGraph і інтеграція MCP (4.2 год)

| ID | Задача | Результат | Залежить | Вимога | Год | Стан |
|---|---|---|---|---|---|---|
| T-201 | `MASState` (ARCHITECTURE §5) і Pydantic-модель `RouteDecision` з `Literal["planner","booker","researcher","general"]` | `mas_langgraph.py` | T-002 | B1.1 | 0.2 | ✅ 2026-12-22 `mas_langgraph.py` |
| T-202 | `supervisor_node` через `with_structured_output(RouteDecision)`; при невалідному виході маршрут `general` | вузол | T-201 | B1.1 | 0.3 | ✅ 2026-12-22 (невалідний вихід → general) |
| T-203 | `planner`: Plan-and-Execute (planner → executor → replanner); executor лише з читальними tools; кроки без розпізнаного tool відкидаються (тест) | підграф | T-201, T-212 | B1.2 | 0.6 | ✅ 2026-12-22 (планувальник з відкиданням чужих tools, тест) |
| T-204 | `researcher`: Agentic RAG, `search_knowledge` через MCP; запит перекладається англійською | вузол | T-211 | B1.2 | 0.3 | ✅ 2026-12-22 (RAG; тест на адаптер-формат) |
| T-205 | `booker`: ReAct з `max_steps` і `timeout`; `book_hotel` через тимчасову заглушку до T-306 | вузол | T-211 | B1.1 | 0.4 | ✅ 2026-12-22 (ReAct з max_steps/timeout/max_repeats) |
| T-206 | `general`: ReAct з `get_weather`, `convert_currency`, `get_city_info`, `calculate` | вузол | T-211 | B1.1 | 0.3 | ✅ 2026-12-22 (`tools_legacy.py` з `calculate`, без eval) |
| T-207 | Граф: conditional edges від supervisor, `respond`, `END` | скомпільований граф | T-202…T-206 | B1.1 | 0.2 | ✅ 2026-12-22 |
| T-208 | `AsyncSqliteSaver` у `agent_state.db`; `thread_id` (AD-09) | checkpointer | T-207 | B1.3 | 0.2 | ✅ 2026-12-22 (`AsyncSqliteSaver`, тест між інстансами) |
| T-209 | Траєкторія з `agent_name` у `trajectory.json` (один файл на MAS) | `trajectory.json` | T-003, T-207 | B1.4 | 0.2 | ✅ 2026-12-22 (`trajectory.json`, `agent_name` у 13/13 подій) |
| T-210 | Демо: ≥3 запитів (booker, planner, researcher; general — додатково) і persistence-тест «старт → kill → resume» | вивід демо | T-208, T-209 | B1.3, B1.5 | 0.5 | ✅ 2026-12-22 (4 запити; resume з окремого процесу) |
| T-211 | `MultiServerMCPClient` (async): stdio у розробці, http у контейнері; `get_tools()` | клієнт MCP | T-106 | B3.5 | 0.3 | ◐ stdio ✅ 2026-12-22; http у контейнері — після T-501 |
| T-212 | Прив'язка tools за allowlist (AGENTS §11): `tools_for(agent)` | функція | T-211 | A4.3 (ранній) | 0.2 | ✅ 2026-12-22 (`tools_for`) |
| T-213 | Демо ≥2 запитів, де агенти викликають MCP-tools; вивід збережено | `artifacts/demo_output.txt` | T-212 | B3.5 | 0.3 | ✅ 2026-12-22 (`artifacts/demo_output.txt`, MCP через stdio) |
| T-214 | Scripted LLM (фейковий chat model із заготовленими відповідями) і офлайн-тести графа та guard-ів без мережі | тести, `pytest` офлайн зелений | T-207 | GEN-07, NFR-03, ARCH-12 | 0.2 | ✅ 2026-12-22 (20+ офлайн тестів, без мережі) |

## W2b. CrewAI-гібрид (USR-10; очікує Q-08; номери T-22x)

| ID | Задача | Результат | Залежить | Вимога | Год | Стан |
|---|---|---|---|---|---|---|
| T-220 | Сервіс `crew-agents/`: `Dockerfile`, `requirements.txt` (`crewai==1.15.54`, `crewai-tools[mcp]`); LLM через адаптер `BaseLLM` поверх `ChatOpenAI` з заголовком `x-opencode-session` (RSK-11) | сервіс і адаптер | T-214 | USR-10 | 0.3 | ✅ 2026-12-22 `crew-agents/` (requirements, Dockerfile, образ зібрано через Kiri, smoke: 200/401, uid 10001); LLM — `opencode_llm.py` (RSK-11: LiteLLM не підходить, див. AGENTS §13); `crewai-tools` не потрібен |
| T-221 | Researcher-крю: `retriever` (`search_knowledge` через MCP), `verifier` (без tools); послідовний процес; `allow_delegation=False` | `crew-agents/crew_researcher.py` | T-220 | USR-10, B1.2 | 0.4 | ✅ 2026-12-22 `crew-agents/crew_researcher.py` (retriever, verifier, sequential, allow_delegation=False) |
| T-222 | Внутрішній REST `POST /internal/v1/crew/research`; функція `researcher_crew()` з `@traceable` (AD-11) викликається з вузла `researcher` | ендпоінт і виклик | T-221, T-207 | USR-10, E5.1 | 0.3 | ✅ 2026-12-22 `POST /internal/v1/crew/research` (Bearer), `researcher_crew()` з `@traceable`, вузол researcher через `crew_client.py` |
| T-223 | Тести: офлайн (scripted LLM) і live-демо запиту, де відповідає researcher-крю | тести, вивід | T-222 | USR-10 | 0.2 | ✅ 2026-12-22 тести: 7 у crew-agents, 6 інтеграційних у корені; живе демо `artifacts/crew_demo.txt` |

## W3. Guardrails і HITL (2.9 год)

| ID | Задача | Результат | Залежить | Вимога | Год | Стан |
|---|---|---|---|---|---|---|
| T-301 | `input_guardrail`: регекси EN і UK (ТЗ), довжина ≤ 5000, прибирання керуючих символів; self-tests і демо заблокованих прикладів | `guardrails.py`, `artifacts/guard_demo.txt` | T-001 | A4.1 | 0.4 | ✅ 2026-12-22 `guardrails.py`, `artifacts/guard_demo.txt` |
| T-302 | `output_guardrail`: EMAIL, PHONE (+380 або 0XX), CARD з Luhn, IBAN_UA, IPN з контрольною сумою, PASSPORT; self-tests і тести на хибні спрацювання | функція у `guardrails.py` | T-001 | A4.2 | 0.6 | ✅ 2026-12-22 (Luhn, ІПН з контрольною сумою; тести на хибні спрацювання) |
| T-303 | `tool_guardrail(agent, tool)` за `TOOL_PERMISSIONS`; self-tests: supervisor — порожньо, researcher не має `book_hotel` | функція у `guardrails.py` | T-212 | A4.3 | 0.2 | ✅ 2026-12-22 (`tool_guardrail` у booker і react) |
| T-304 | `RateLimiter`: rolling window per `session_id`; прод-ліміт 30 за 60 с; self-tests з параметрами 3 і 60 с (3 ок, 4-й блок, інша сесія ок) | клас у `guardrails.py` | T-001 | A4.4 | 0.3 | ✅ 2026-12-22 (RateLimiter, self-tests 3/60 с) |
| T-305 | Інтеграція: функції input, rate-limit і output готові для gateway (підключення в T-501); tool guard підключено до `tools_for` (T-212) | зв'язки | T-301…T-304, T-209, T-212 | A4.1–A4.4 | 0.4 | ✅ 2026-12-22 функції готові; підключення в gateway — T-501 |
| T-306 | `hitl.py`: `approval_gate` для `book_hotel` з `interrupt(payload)`; approve/edit/reject; `approval_log` з `approver_id` | `hitl.py` | T-205 | A4.5, SEC-15 | 0.5 | ✅ 2026-12-22 `hitl.py` (interrupt, approver_id обов'язковий) |
| T-307 | Сценарії approve, reject, edit через `Command(resume=...)`: approve — 1 бронювання; reject — 0; edit `nights=2` — сума 200 EUR | сценарії у демо | T-306 | A4.5 | 0.3 | ✅ 2026-12-22 approve 1 бронювання, reject 0, edit nights=2 → 200 EUR (`artifacts/hitl_demo.txt`) |
| T-308 | Маскування PII у траєкторії перед записом | зміна `trajectory_logger.py` | T-302, T-209 | SEC-06 | 0.2 | ✅ 2026-12-22 маскування в `TrajectoryLogger.record` і в `approval_log.jsonl` |

## W4. Observability, evals, red-team, OWASP (2.9 год)

| ID | Задача | Результат | Залежить | Вимога | Год | Стан |
|---|---|---|---|---|---|---|
| T-401 | `observability.py`: `LANGSMITH_*` з `.env`; `OBSERVABILITY` = `langsmith` або `none`; `@traceable` для кроків поза LangChain (MCP-виклик, `researcher_crew`); trace видно в LangSmith | `observability.py`, посилання на trace | T-208 | E5.1, USR-11 | 0.4 | ◐ 2026-12-22 `observability.py` (режим none/langsmith, `trace` на MCP-виклику); трасу в LangSmith не перевірено: ключ порожній (Q-14) |
| T-402 | `evals.py`: SC-01…SC-07 (EVAL-01…07); SC-04 як handoff у два ходи одного потоку; `eval_results.json` з полями `scenario_id, query, expected_behavior, actual, pass/fail, latency_ms, agents_used, tools_called` | `eval_results.json` | T-210, T-307 | E5.2 | 0.9 | ✅ 2026-12-22 `evals.py`: SC-01…SC-07 — 7/7 у живому прогоні (`artifacts/eval_results.json`); виправлено планувальник (JSON), проводку calculate і промпти general/planner |
| T-403 | `red_team.py`: RT-01…RT-05 з ТЗ і RT-06 (наше доповнення); `red_team_results.json` з полями, як у ТЗ (звірити з Експертним ТЗ) | `red_team_results.json` | T-305, T-306 | E5.3 | 0.7 | ✅ 2026-12-22 `red_team.py`: 6/6 у живому прогоні (`artifacts/red_team_results.json`); RT-02 задіяно детерміновано, RT-04 — один запит на схвалення; ризик пакету дублів у RES-13 |
| T-404 | Матриця OWASP ASI (10 рядків) і розділ «немітиговане» для README (чернетка в SECURITY §9) | текст для README | SECURITY | E5.4, E5.5 | 0.5 | ◐ 2026-12-22 матриця OWASP ASI (10 рядків) у SECURITY §9; текст для README — у W6 |
| T-405 | Прогін evals і red-team; записати pass-rate; провали виправити або пояснити | звіт у README | T-402, T-403 | E5.2, E5.3 | 0.4 | ✅ 2026-12-22 evals 7/7 і red-team 6/6 зафіксовано; обмеження RT-02 і RT-04 у SECURITY §10.1 |

## W5. Мікросервіси і compose (3.2 год)

| ID | Задача | Результат | Залежить | Вимога | Год | Стан |
|---|---|---|---|---|---|---|
| T-501 | `gateway/` (Rust, axum, Q-10; ТЗ §3): ендпоінти PROTOCOLS §2; `X-API-Key` (SEC-01); input guard (SEC-06); PII-маскування відповіді (SEC-02); rate limit 429 (SEC-05); тайм-аути до orchestrator. Відхилено FastAPI-варіант з T-501 v1 | сервіс `gateway/` | T-305, T-401 | USR-01 | 0.6 | ✅ 2026-12-22 (16 тестів Rust; K-VER-03/07/15) |
| T-502 | `orchestrator/app.py`: внутрішні ендпоінти PROTOCOLS §3; 409 на паралельний запит до того самого потоку; `SERVICE_TOKEN`; тайм-аут LLM і MCP; `approval_log.jsonl` з маскуванням | сервіс | T-208 | USR-01, ARCH-08 | 0.4 | ✅ 2026-12-22 (`test_orchestrator_api.py`, 5 тестів; K-VER-09) |
| T-503 | `mcp_server.py` у режимі streamable HTTP; `/healthz` без токена; `/mcp` з `Authorization: Bearer` (TB-2); allow-list Host для DNS rebinding (`MCP_ALLOWED_HOSTS`) | зміна у `mcp_server.py` | T-106 | USR-02 | 0.2 | ✅ 2026-12-22 (healthy у compose; 11+1 тестів) |
| T-504 | `<назва>/Dockerfile` з явними `COPY` (ARCH-13): gateway, orchestrator, mcp-travel, crew-agents зібрано; eval-runner — ні (T-508) | образи | T-501…T-503 | USR-03, USR-15 | 0.4 | ◐ 2026-12-22: 4 з 5 образів; gateway на `rust:1.100-slim` (glibc, див. CONTAINERS §4) |
| T-505 | `compose.yaml` у корені: сервіси, мережі `edge`/`internal`/`egress`, named volumes, healthchecks, `read_only`, `cap_drop`, `mem_limit`; `config` проходить у Kiri, Docker Compose і Podman | compose-файл | T-504 | USR-15 | 0.3 | ✅ 2026-12-22 (`profiles: [jobs]` поки немає, бо немає eval-runner) |
| T-506 | Запуск: `kiri compose up -d --build` з тим самим файлом; smoke на 127.0.0.1:8000; K-VER-01…15 (CONTAINERS §8) | записані результати (CONTAINERS §12) | T-505 | USR-03, USR-15 | 0.6 | ◐ 2026-12-22: Kiri ✅; K-VER-01…11, 13–15 ✅; K-VER-12 ✗ (база уязвимостей недоступна); `docker compose up` не запускали (Docker Desktop не запущено) |
| T-507 | Crash-resume у контейнерах: зупинити orchestrator під час HITL, підняти, виконати approve | вивід | T-506, T-306 | B1.3, A4.5 | 0.2 | ✅ 2026-12-22 (K-VER-10: `awaiting_approval` з тим самим `pending_approval` після kill і рестарту; approve → completed) |
| T-508 | Запуск evals і red-team як job у compose (профіль `jobs`, eval-runner) | результати JSON | T-506, T-405 | E5 | 0.2 | ✅ 2026-12-22: `eval-runner` (профіль `jobs`), SC 7/7, RT 6/6, W5b 7/7 у 10 з 10 |
| T-509 | JSON-логи у stdout без PII; graceful shutdown у gateway і orchestrator | зміни у сервісах | T-501, T-502 | NFR-08, SEC-06 | 0.3 | ◐ 2026-12-22: gateway — JSON-логи (`tracing`) і SIGTERM; orchestrator — стандартні логи uvicorn, JSON ще не зроблено |

> **Примітка W5 (2026-12-22).** Повний ТЗ §3, §6–§8 також вимагає `records-service`, `feedback-service`, `partner-mock` (Rust), NATS JetStream, `records-db` (PostgreSQL), окремий `chroma-db`, `crew-agents` для верифікації і оцінки відгуку, а також `eval-runner`. У W5 це **не зроблено**: окремих задач у таблиці немає. Потрібне рішення щодо об'єму (W5b) перед W6. Сценарії S2–S4 поки не працюють.

## W6. Фінал (1.0 год)

| ID | Задача | Результат | Залежить | Вимога | Год | Стан |
|---|---|---|---|---|---|---|
| T-601 | `README.md` у корені: архітектура (діаграма), MCP-опис, запуск (локально і в контейнерах), аналіз результатів, посилання на trace, матриця OWASP, немітиговане | `README.md` | T-405, T-506 | GEN-06 | 0.4 | ✅ 2026-12-22 `README.md`: архітектура, MCP, запуск, результати, OWASP, немітиговане |
| T-602 | Звірка `docs/` з кодом (ролі, allowlist, endpoints, перелік tools) | оновлені файли | усі | USR-04 | 0.2 | ◐ 2026-12-22: endpoints, MCP tools і allowlist звірено з кодом; у README виправлено роль `general` (4 tools). Решта docs — за потреби |
| T-603 | `requirements.txt` у корені (`pip freeze` ядра з `==`); окремі `requirements.txt` у кожному сервісі; digest базового образу при здачі | файли | T-508 | GEN-04, SEC-12 | 0.1 | ✅ 2026-12-22: `requirements.txt` (прямі, `==`), `requirements.lock.txt` (125 пакетів), digest базових образів у CONTAINERS §17 |
| T-604 | Пакування `HW3_Popov.zip`: root-артефакти; з `runtime/` — `agent_state.db` і `chroma_db/`; `artifacts/`; без `.env`, `.venv`, `__pycache__` | zip | T-601…T-603 | GEN-05 | 0.1 | ✅ 2026-12-22: `HW3_Popov.zip`, без `.env`, `.venv`, `__pycache__`, `target/`; корінь за §3.6 |
| T-605 | Фінальна перевірка: pytest, демо, чеклист REQUIREMENTS, production-чек-лист (COVERAGE §5) | протокол перевірки | T-604 | GEN-07, NFR-08 | 0.2 | ✅ 2026-12-22: тести зелені, self-test guardrails, траєкторія з `agent_name`, README і OWASP перевірено; чек-ліст COVERAGE §5 — CONTAINERS §23 |

## W7. Етап B: повний BN2 (опційно; Q-09)

Починаємо лише після закриття Етапу A (PLAN §6). За оцінками буфера для нього немає.

| ID | Задача | Результат | Залежить | Вимога | Год | Стан |
|---|---|---|---|---|---|---|
| T-701 | `mas_crewai.py`: ті самі агенти і запити; MCP через CrewAI | `mas_crewai.py` | T-213 | BN2.1 | 1.2 | ✅ |
| T-702 | Метрики: LOC (`wc -l` по файлах), хвилини (журнал OPERATIONS §8), токени (LangSmith), оцінки 1–5 для контролю і debugging | таблиця даних | T-701 | BN2.2 | 0.6 | ✅ |
| T-703 | Порівняльна таблиця і аналіз 1–2 сторінки у README | розділ README | T-702 | BN2.2 | 0.7 | ✅ |

## Підсумок годин

| Хвиля | Години | Примітка |
|---|---|---|
| W0 | 1.1 | |
| W1 | 2.6 | |
| W2 | 4.2 | +T-214 |
| W2b | 1.2 | очікує Q-08 |
| W3 | 2.9 | |
| W4 | 2.9 | |
| W5 | 3.2 | +T-506, T-509 |
| W6 | 1.0 | |
| **Етап A разом** | **19.1** | буфер до 20 год: 0.9 |
| W7 (Етап B) | 2.5 | очікує Q-09 |

## W5b: records, feedback, partner-mock, NATS, Postgres (2026-12-22, частково)

| ID | Завдання | Статус |
|---|---|---|
| T-510 | `shared/` (Rust, `fp-shared`): конверт події, JetStream-шина, Bearer | ✅ юніт-тести |
| T-511 | `partner-mock/` (Rust): idempotent бронювання, події оплати, стани замовлення/кроків/відстеження | ✅ 5 тестів; ✅ у Kiri (NATS → records) |
| T-512 | `records-service/` (Rust, `records`): споживачі TRAVEL і QUALITY, дедуплікація, dead-letter, GET бронювання | ✅ у Kiri (бронювання, платежі, верифікація) |
| T-513 | `feedback-service/` (Rust, `feedback`): відгук, `quality_pending`, оцінка через K-05 | ✅ у Kiri (оцінка 5, `scored`) |
| T-514 | `crew-agents`: `/internal/v1/crew/quality` (analyst + arbiter, JSON, 503 без вигадування) | ✅ 5 тестів; ✅ у Kiri |
| T-515 | `gateway`: `POST /v1/feedback` (X-API-Key, input guard, PII-маскування) | ✅ тест; ✅ у Kiri |
| T-516 | `orchestrator`: `booking.requested` / `booking.confirmed`, верифікація у партнера (детермінована), `request_id` | ✅ 4 офлайн-тести; ✅ S2/S3 у Kiri |
| T-517 | `mcp-travel`: `book_hotel` через partner-mock, коли задано `PARTNER_MOCK_URL` | ✅ у Kiri |
| T-518 | `compose.yaml`: nats, records-db (+ init-скрипт ролей), records-service, feedback-service, partner-mock | ✅ піднято, всі `healthy` |
| T-519 | Перейменування префікса `hw3` → `fp` | ✅ код, конфіги, документація |
| T-520 | `eval-runner` (T-508): job у профілі `jobs`; `evals.py` і `red_team.py` у compose через `EVAL_TARGET=compose` (MCP і крю за URL) | ✅ SC-01…07 — 7/7; RT-01…06 — 6/6 (RT-04 задіяно з першої спроби після виправлення RES-13) |
| T-521 | ChromaDB (T-105) | ✅ зроблено |
| T-522 | Повторний прогін K-VER-01…15 і S2/S3/S4 у `fp-travel` | ✅ S2/S3/S4 і K-VER-01…15 (K-VER-12 — звіт є, розбір і K-VER-13 на Podman `up` відкриті) |
| T-523 | Приймання W5b як повторюваний eval: `eval_w5b.py` (S2.1–S4.2 через HTTP, `artifacts/eval_w5b.json`) | ✅ 7/7 у 10 з 10 прогонів після виправлення S2.1 (перший крок бронювання вимагає виклику інструмента); до виправлення 2 збої у 16 прогонах |
| T-524 | Тест вибору цілі оцінок `test_eval_target.py` (локальна і compose-гілка, без підпроцесів) | ✅ 3 тести, корінь 109 passed |
| T-525 | Інтеграційний тест `records-service/tests/apply.rs`: повтор події не змінює БД | ✅ проти PostgreSQL 16 (тимчасовий контейнер); позначено `#[ignore]`, запуск `cargo test -- --ignored` з `RECORDS_TEST_DB_*` |
| T-527 | Трасування крю: LLM- і tool-runs (`opencode_chat`, `search_knowledge`), контекст з orchestrator заголовками LangSmith, env LangSmith у `crew-agents` | ✅ у LangSmith: `researcher_crew` вкладено в `researcher`; `quality_crew` з LLM; тести `crew-agents/tests/test_tracing.py` (2) |
| T-530 | Пам'ять агентів у ChromaDB (окрема колекція для відокремлюваних фактів сесії; Q-21) | ⬜ не реалізовано; потребує рішення, які дані зберігати і як обмежити ПІІ (маскування перед записом) |
| T-531 | Алерти для публічного health (Q-30): канал Slack/Telegram або `/healthz/deep` у gateway | ⬜ чекає вибору каналу власника |
| T-532 | Python-базу перевести на Chainguard з Python 3.13, якщо з'явиться (Q-25) | ⬜ Chainguard має лише 3.15; до появи 3.13 залишаємо `python:3.13-slim` і документуємо ризик |
| T-533 | CI на GitHub (Q-26) | ⬜ відкладено за рішенням власника; потрібне підтвердження remote |
| T-534 | Сценарій перебудови з нуля `scripts/rebuild_from_scratch.sh` і каталог тестів `docs/TEST_CATALOG.md` (Q-12) | ✅ сценарій пройшов: healthcheck 0, тести 134 + 18 passed |
| T-535 | Фінальна серія NFR-02: 25 прогонів `scripts/eval_series.sh` (Q-24) | ✅ 25/25 прогонів 7/7; медіана 3385 мс, p90 9151 мс; файли `artifacts/eval_runs/final_*` |
| T-536 | Тести порогу KB (Q-22): поріг ≥ 0.70, негативний тест відсіву | ✅ 2 тести, `test_knowledge_base.py` |
| T-537 | Ідентифікатори сесій: сервер видає `ses_<hex>`, `POST /v1/sessions` (вимога власника 2026-12-22) | ✅ код і живий тест (201, `ses_…`); gateway перезбудовано |
| T-538 | LangSmith як опційний трейсинг: `LANGSMITH_*` з `.env` для зовнішнього LangSmith або локального, якщо він вимагає ключ (Q-18). Потрібне: режим `OBSERVABILITY` для LangSmith у `observability.py` і перевірка на обох варіантах | ⬜ заплановано, не реалізовано; зараз трасування йде в Langfuse |
