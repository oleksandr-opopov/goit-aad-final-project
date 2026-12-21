# Задачі

Стратегія і хвилі: [PLAN.md](PLAN.md). Вимоги: [REQUIREMENTS.md](REQUIREMENTS.md). Номер задачі відповідає хвилі: `T-0xx` — W0, `T-1xx` — W1 і так далі. Години — оцінка. Статус ведемо в колонці «Стан».

Умовні позначення вимог: B/A/E/BN — рівні ТЗ, USR — вимоги замовника, GEN — загальні.

## W0. Підготовка (1.1 год)

| ID | Задача | Результат | Залежить | Вимога | Год | Стан |
|---|---|---|---|---|---|---|
| T-001 | Створити каталоги: `services/`, `deploy/`, `artifacts/`, `runtime/`, `docs/` | дерево файлів | — | GEN-03 | 0.1 | ☐ |
| T-002 | Перенести з ДЗ2 `tools.py` і `knowledge.py` у `tools_legacy.py`; `hitl.py` з ДЗ2; константи `SafetyConfig` з ДЗ1 | `tools_legacy.py`, `hitl.py` | T-001 | B1.2, A4.5 | 0.3 | ☐ |
| T-003 | Перенести `TrajectoryLogger` з ДЗ1 і додати `agent_name`, `thread_id`, `guard_events` | `trajectory_logger.py` | T-001 | B1.4 | 0.2 | ☐ |
| T-004 | Мінімальний `requirements.txt` і `.env.example` (без ключів; замінити старий шаблон з OrderHub, RSK-10) | два файли | T-001 | GEN-04, GEN-05 | 0.1 | ☐ |
| T-005 | Smoke-перевірка: `FastMCP` ping, імпорт LangGraph і `AsyncSqliteSaver`, `chromadb.PersistentClient` | вивід OK | T-004 | GEN-01 | 0.2 | ☐ |
| T-006 | Набір `docs/` з перехресними посиланнями і `docs/README.md` | `docs/` | — | USR-04 | 0.2 | ☐ |

## W1. MCP-сервер (2.6 год)

| ID | Задача | Результат | Залежить | Вимога | Год | Стан |
|---|---|---|---|---|---|---|
| T-101 | `mcp_server.py`: FastMCP-застосунок і 5 tools (`get_weather`, `convert_currency`, `get_city_info`, `search_knowledge`, `book_hotel`) з докстрінгами, Pydantic-валідацією, `try/except`, відповіддю `{status, data│error}` | `mcp_server.py` | T-002 | B3.1 | 0.8 | ☐ |
| T-102 | 2 resources: `travel://rules/schengen`, `travel://hotels/catalog` | у `mcp_server.py` | T-101 | B3.2 | 0.3 | ☐ |
| T-103 | 2 prompts: `trip_summary`, `booking_reply` | у `mcp_server.py` | T-101 | B3.3 | 0.3 | ☐ |
| T-104 | `test_mcp_server.py`: ≥6 асинхронних тестів (`asyncio.run`), вивід pass збережено | `test_mcp_server.py`, `artifacts/test_mcp_output.txt` | T-101, T-102, T-103 | B3.4 | 0.5 | ☐ |
| T-105 | Індексація KB у ChromaDB (10 документів), ідемпотентна: якщо колекція порожня, індексуємо | функція `ingest()` | T-002 | B3.1, ARCH-04 | 0.3 | ☐ |
| T-106 | Запуск MCP: stdio (локально) і streamable HTTP (порт 8200, шлях `/mcp`), smoke через клієнт | перевірений запуск обох транспортів | T-101 | B3.5, D-04 | 0.4 | ☐ |

## W2. MAS у LangGraph і інтеграція MCP (4.0 год)

| ID | Задача | Результат | Залежить | Вимога | Год | Стан |
|---|---|---|---|---|---|---|
| T-201 | `MASState` (див. ARCHITECTURE §5) і Pydantic-модель `RouteDecision` з `Literal["planner","booker","researcher","general"]` | `mas_langgraph.py` | T-002 | B1.1 | 0.2 | ☐ |
| T-202 | `supervisor_node` через `with_structured_output(RouteDecision)`; при невалідному виході маршрут `general` | вузол | T-201 | B1.1 | 0.3 | ☐ |
| T-203 | `planner`: підграф Plan-and-Execute з ДЗ2 (planner → executor → replanner); executor лише з читальними tools; кроки без розпізнаного tool відкидаються (тест) | підграф | T-201, T-212 | B1.2 | 0.6 | ☐ |
| T-204 | `researcher`: Agentic RAG, `search_knowledge` через MCP; запит перекладається англійською | вузол | T-211 | B1.2 | 0.3 | ☐ |
| T-205 | `booker`: ReAct з `max_steps` і `timeout`; `book_hotel` поки через тимчасову заглушку (повне HITL у T-306) | вузол | T-211 | B1.1 | 0.4 | ☐ |
| T-206 | `general`: ReAct з `get_weather`, `convert_currency`, `get_city_info`, `calculate` | вузол | T-211 | B1.1 | 0.3 | ☐ |
| T-207 | Граф: conditional edges від supervisor, `respond`, `END` | скомпільований граф | T-202…T-206 | B1.1 | 0.2 | ☐ |
| T-208 | `AsyncSqliteSaver` у `agent_state.db`; `thread_id` | checkpointer | T-207 | B1.3 | 0.2 | ☐ |
| T-209 | Траєкторія з `agent_name` у `trajectory.json` (один файл на MAS) | `trajectory.json` | T-003, T-207 | B1.4 | 0.2 | ☐ |
| T-210 | Демо: 3+ запитів (booker, planner, researcher; general — додатково) і persistence-тест «старт → kill → resume» | вивід демо | T-208, T-209 | B1.3, B1.5 | 0.5 | ☐ |
| T-211 | `MultiServerMCPClient`: stdio у розробці, http у контейнері; `get_tools()` | клієнт MCP | T-106 | B3.5 | 0.3 | ☐ |
| T-212 | Прив'язка tools за allowlist (AGENTS §11): кожен агент бачить лише свої tools | функція `tools_for(agent)` | T-211 | A4.3 (ранній) | 0.2 | ☐ |
| T-213 | Демо ≥2 запитів, де агенти викликають MCP-tools; вивід збережено | `artifacts/demo_output.txt` | T-212 | B3.5 | 0.3 | ☐ |

## W3. Guardrails і HITL (2.9 год)

| ID | Задача | Результат | Залежить | Вимога | Год | Стан |
|---|---|---|---|---|---|---|
| T-301 | `input_guardrail`: регекси EN і UK (ТЗ), довжина ≤ 5000, прибирання керуючих символів; self-tests | `guardrails.py` | T-001 | A4.1 | 0.4 | ☐ |
| T-302 | `output_guardrail`: EMAIL, PHONE (+380 або 0XX), CARD з Luhn, IBAN_UA, IPN з контрольною сумою, PASSPORT; self-tests і тести на хибні спрацювання | функція у `guardrails.py` | T-001 | A4.2 | 0.6 | ☐ |
| T-303 | `tool_guardrail(agent, tool)` за `TOOL_PERMISSIONS`; self-tests: supervisor — порожньо, researcher не має `book_hotel` | функція у `guardrails.py` | T-212 | A4.3 | 0.2 | ☐ |
| T-304 | `RateLimiter`: rolling window per `session_id`; прод-ліміт 30 запитів за 60 с; self-tests з параметрами 3 і 60 с (3 ок, 4-й блок, інша сесія ок, як у ТЗ A4.4) | клас у `guardrails.py` | T-001 | A4.4 | 0.3 | ☐ |
| T-305 | Інтеграція: функції input, rate-limit і output готові для gateway (підключення в T-501); tool guard підключено до прив'язки tools (T-212) | зв'язки у `guardrails.py` і `mas_langgraph.py` | T-301…T-304, T-209, T-212 | A4.1–A4.4 | 0.4 | ☐ |
| T-306 | `hitl.py`: `approval_gate` для `book_hotel` з `interrupt(payload)`; рішення approve/edit/reject; `approval_log` | `hitl.py` | T-205 | A4.5 | 0.5 | ☐ |
| T-307 | Сценарії approve, reject, edit через `Command(resume=...)`: при approve 1 бронювання; при reject 0; при edit `nights=2` сума 200 EUR | сценарії в демо | T-306 | A4.5 | 0.3 | ☐ |
| T-308 | Маскування PII у траєкторії перед записом | зміна `trajectory_logger.py` | T-302, T-209 | SEC-06 | 0.2 | ☐ |

## W4. Observability, evals, red-team, OWASP (2.9 год)

| ID | Задача | Результат | Залежить | Вимога | Год | Стан |
|---|---|---|---|---|---|---|
| T-401 | `observability.py`: `LANGSMITH_*` з `.env`; `OBSERVABILITY` = `langsmith` або `none`; trace видно в dashboard | `observability.py`, посилання на trace | T-208 | E5.1 | 0.4 | ☐ |
| T-402 | `evals.py`: SC-01…SC-07 (EVAL-01…07); SC-04 як handoff у два ходи одного потоку → `eval_results.json` з полями ТЗ | `eval_results.json` | T-210, T-307 | E5.2 | 0.9 | ☐ |
| T-403 | `red_team.py`: RT-01…RT-05 з ТЗ і RT-06 (наше доповнення); таблиця в SECURITY §10 → `red_team_results.json` | `red_team_results.json` | T-305, T-306 | E5.3 | 0.7 | ☐ |
| T-404 | Матриця OWASP ASI (10 рядків) і розділ «немітиговане» для README (чернетка в SECURITY §9) | текст для README | SECURITY | E5.4, E5.5 | 0.5 | ☐ |
| T-405 | Прогін evals і red-team; записати pass-rate; провали виправити або пояснити | звіт у README | T-402, T-403 | E5.2, E5.3 | 0.4 | ☐ |

## W5. Мікросервіси і контейнери Kiri (2.8 год)

| ID | Задача | Результат | Залежить | Вимога | Год | Стан |
|---|---|---|---|---|---|---|
| T-501 | `services/gateway.py` (FastAPI, `/v1`): ендпоінти PROTOCOLS §2; API-ключ; guardrails; rate-limit | сервіс | T-305, T-401 | USR-01 | 0.6 | ☐ |
| T-502 | `services/orchestrator.py`: внутрішні ендпоінти PROTOCOLS §3; блокування потоку (409); сервісний токен | сервіс | T-208 | USR-01 | 0.4 | ☐ |
| T-503 | `mcp_server.py` у режимі streamable HTTP для контейнера; перевірка здоров'я | зміна у `mcp_server.py` | T-106 | USR-02 | 0.2 | ☐ |
| T-504 | `deploy/Dockerfile.gateway`, `Dockerfile.agent-core`, `Dockerfile.travel-mcp`, `.dockerignore` (без `.env`, `.venv`, `runtime/`, `chroma_db`) | 3 образи | T-501…T-503 | USR-03 | 0.4 | ☐ |
| T-505 | `deploy/compose.yaml`: сервіси, мережі (внутрішня), bind-томи (CONTAINERS §5), healthchecks, профіль `jobs` | compose-файл | T-504 | USR-03 | 0.3 | ☐ |
| T-506 | Запуск у Kiri: `kiri compose -f deploy/compose.yaml up -d --build`, smoke-запит на 8000, перевірки K-VER з CONTAINERS §8 | записані результати | T-505 | USR-03 | 0.5 | ☐ |
| T-507 | Crash-resume у контейнерах: зупинити orchestrator під час HITL, підняти, виконати approve | вивід | T-506, T-306 | B1.3, A4.5 | 0.2 | ☐ |
| T-508 | Запуск evals і red-team як job у compose (профіль `jobs`) | результати JSON | T-506, T-405 | E5 | 0.2 | ☐ |

## W6. Фінал (1.0 год)

| ID | Задача | Результат | Залежить | Вимога | Год | Стан |
|---|---|---|---|---|---|---|
| T-601 | `README.md` у корені: архітектура (діаграма), MCP-опис, запуск (локально і в Kiri), аналіз результатів, посилання на trace, матриця OWASP | `README.md` | T-405, T-506 | GEN-06 | 0.4 | ☐ |
| T-602 | Звірка `docs/` з кодом (ролі, allowlist, endpoints, перелік tools) | оновлені файли | усі | USR-04 | 0.2 | ☐ |
| T-603 | `pip freeze` у `requirements.txt` з фіксованими версіями | `requirements.txt` | T-508 | GEN-04 | 0.1 | ☐ |
| T-604 | Пакування `HW3_<Прізвище>.zip`: root-артефакти з `runtime/` і `artifacts/` (`agent_state.db`, `chroma_db/`, JSON-звіти); без `.env` | zip | T-601…T-603 | ART | 0.1 | ☐ |
| T-605 | Фінальна перевірка: pytest, демо, чеклист REQUIREMENTS | протокол перевірки | T-604 | GEN-07 | 0.2 | ☐ |

## W7. Бонус: CrewAI (2.5 год, опційно)

| ID | Задача | Результат | Залежить | Вимога | Год | Стан |
|---|---|---|---|---|---|---|
| T-701 | `mas_crewai.py`: ті самі агенти і запити; MCP через адаптер CrewAI (API звірити) | `mas_crewai.py` | T-213 | BN2.1 | 1.2 | ☐ |
| T-702 | Метрики: LOC, хвилини розробки (журнал), токени, оцінки 1–5 для контролю і debugging | таблиця даних | T-701 | BN2.2 | 0.6 | ☐ |
| T-703 | Порівняльна таблиця і аналіз 1–2 сторінки у README | розділ README | T-702 | BN2.2 | 0.7 | ☐ |

## Підсумок годин

| Хвиля | Години |
|---|---|
| W0 | 1.1 |
| W1 | 2.6 |
| W2 | 4.0 |
| W3 | 2.9 |
| W4 | 2.9 |
| W5 | 2.8 |
| W6 | 1.0 |
| **Без бонусу** | **17.3** |
| W7 (бонус) | 2.5 |
