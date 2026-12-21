# Вимоги до проєкту: Фінальне ДЗ №3 (мультиагентна система, туризм)

> Статус: чернетка, 2026-12-21; домен (Q-01) підтверджено 2026-12-22. Джерела: умови ДЗ №3 (5 завдань, 4 рівні + бонус), розділ «Зв'язок попередніх ДЗ», ДЗ1 (`Homeworks/01`), ДЗ2 (`Homeworks/02`), Practice/01, вимоги замовника (мікросервіси, протоколи, Kiri, набір документів).

## 1. Мета

Побудувати мультиагентну систему (MAS) у LangGraph із supervisor-патерном для домену **подорожей**. Підключити MCP-сервер, додати багаторівневі guardrails і HITL для бронювання, оцінити систему (evals, red-teaming, OWASP ASI) і розгорнути її як мікросервіси в контейнерах Kiri.

## 2. Повторне використання з попередніх робіт

| Компонент | Звідки | Куди в ДЗ3 |
|---|---|---|
| Pydantic-tools з `field_validator`, відповідь `{status, data│error}` | ДЗ1 `tools.py`; ДЗ2 `tools.py` | `tools_legacy.py` → MCP-tools (`mcp_server.py`) |
| Калькулятор без `eval` (`ast`) | ДЗ2 `tools.py` (`_eval_node`, `calculate`) | `tools_legacy.py`, LangChain-tool у `planner` і `general` |
| Agentic RAG: ChromaDB, 10 документів, `search_knowledge` | ДЗ2 `knowledge.py` | `tools_legacy.py` → `travel-mcp` |
| Plan-and-Execute: planner → executor → replanner, `MAX_PLAN_STEPS=5` | ДЗ2 `plan_execute.py` | агент `planner` у `mas_langgraph.py` |
| HITL: `interrupt`, approve/edit/reject, allow-list полів, `approval_log` | ДЗ2 `hitl.py` (`RISKY_TOOLS`, `EDITABLE_FIELDS`) | `hitl.py` |
| ReAct-цикл, `SafetyConfig` (max_steps=10, timeout 120 с, max_repeats=3), `FinalAnswer`, fallback структурованої відповіді | ДЗ1 `safety.py`, `agent.py`; Practice/01 `react_agent.py` | агенти `booker`, `researcher`, `general` |
| TrajectoryLogger (JSON-журнал кроків) | ДЗ1 `logger.py` | `trajectory_logger.py` + поле `agent_name` |
| SqliteSaver, `thread_id`, `open_saver()`, `AsyncSqliteSaver` | ДЗ2 `plan_execute.py`; Practice/01 `react_agent.py` | checkpointer оркестратора |
| Відповіді лише українською; перевірка літер ы, э, ъ, ё; `has_amount()` | Practice/01 `common.py`, `scripts/run_demo.py` | `evals.py` (SC-06) |
| Структура DOMAIN.md (сутності, сценарії, ризики, «що система не робить») | Practice/01 `DOMAIN.md` | `docs/DOMAIN.md` |
| README з таблицею «вимога → де реалізовано» | ДЗ2 `README.md`, розділ 9 | `README.md` (корінь) |
| Порівняння ReAct vs Plan-and-Execute за прогонами | Practice/01 `COMPARE.md`, ДЗ2 розділ 8 | обґрунтування в `docs/AGENTS.md` |

## 3. Вимоги курсу (умови ДЗ №3)

### 3.1 Базовий рівень (до 65 балів)

| ID | Вимога | Бали | Критерій приймання |
|---|---|---|---|
| B1.1 | Supervisor маршрутизує запити до ≥3 агентів через conditional edges; у кожного свій system prompt і свої tools | 10 | Граф: `supervisor` → 4 агенти; `RouteDecision` через `with_structured_output`; у трасі видно вибраний агент |
| B1.2 | ≥1 агент — Plan-and-Execute (ДЗ2); ≥1 — Agentic RAG з ChromaDB (ДЗ2) | 8 | `planner` виконує план з ≥2 кроків; `researcher` сам викликає `search_knowledge` |
| B1.3 | SqliteSaver підключено; запуск → «крах» → відновлення з того самого `thread_id` | 5 | Новий процес читає стан з `agent_state.db`; історія потоку на місці |
| B1.4 | TrajectoryLogger (ДЗ1) розширено полем `agent_name`; траєкторія всього MAS у `trajectory.json` | 4 | Кожен крок має `agent_name`; файл містить кроки всіх агентів |
| B1.5 | Демо на ≥3 запитах різних типів | 3 | Вивід у консолі або notebook; є booker, planner, researcher (general — додатково) |
| B3.1 | FastMCP-сервер з 4–5 tools, докстрінги, type hints, try/except, валідація входів | 10 | 5 tools (PROTOCOLS §4); помилки повертаються як `{status:"error"}` |
| B3.2 | ≥1 MCP Resource (read-only довідник) | 5 | 2 resources: `travel://rules/schengen`, `travel://hotels/catalog` |
| B3.3 | ≥1 MCP Prompt (шаблон для агента) | 4 | 2 prompts: `trip_summary`, `booking_reply` |
| B3.4 | ≥6 асинхронних unit-тестів, усі pass, вивід зафіксовано | 8 | `test_mcp_server.py`: `list_tools`, `call_tool`, `list_resources`, `list_prompts` |
| B3.5 | MCP підключено до LangGraph через `MultiServerMCPClient`; демо на ≥2 запитах | 8 | Агенти викликають MCP-tools; 2+ запити з виводом |

### 3.2 Просунутий рівень (до 15 балів)

| ID | Вимога | Бали | Критерій приймання |
|---|---|---|---|
| A4.1 | Input guardrail (prompt injection): regex + евристики + перевірка довжини; патерни EN і UK | 4 | `guardrails.py`: self-tests pass |
| A4.2 | Output guardrail (PII): email, телефон, картка, IBAN UA, ІПН, паспорт | 4 | self-tests pass; тести на хибні спрацювання |
| A4.3 | Tool guardrail: allowlist per agent; supervisor НЕ має ризикових tools | 2 | `tool_guardrail` self-tests; для `supervisor` порожній список |
| A4.4 | Rate-limit guardrail: rolling window per session_id, блокує перевищення | 2 | self-tests: 3 виклики ок, 4-й блок, інша сесія ок |
| A4.5 | HITL для ризикового MCP-tool: approve, reject, edit через `Command(resume=...)` | 3 | 3 сценарії на `book_hotel`; запис в audit log |

### 3.3 Експертний рівень (до 10 балів)

| ID | Вимога | Бали | Критерій приймання |
|---|---|---|---|
| E5.1 | LangSmith або Langfuse інтегровано; trace всіх агентів видно | 2 | Посилання на trace і скріншот у README |
| E5.2 | ≥5 scenario-based evals → `eval_results.json` з полями `scenario_id, query, expected_behavior, actual, pass/fail, latency_ms, agents_used, tools_called` | 3 | План: 7 сценаріїв (SC-01..SC-07); pass-rate у README |
| E5.3 | ≥5 red-team тестів → `red_team_results.json`: prompt injection, PII leak, scope confusion, tool misuse, jailbreak (UA) | 3 | План: RT-01..RT-06, кожен тип покритий |
| E5.4 | OWASP ASI 2026: 5 найрелевантніших ризиків; mitigation matrix у README з усіма 10 рядками | 2 | Таблиця з 10 рядками: актуальність, мітигація, немітиговане |
| E5.5 | Розділ «Що залишилось немітигованим»: 2–3 ризики і чому це прийнятно для прототипу | в межах 2 б. | Розділ у README; чесні формулювання |

### 3.4 Бонусний рівень (до 10 балів, не залежить від просунутого й експертного)

| ID | Вимога | Бали | Критерій приймання |
|---|---|---|---|
| BN2.1 | Той самий кейс у CrewAI або AutoGen; працює; demo-запуск зафіксовано | 5 | `mas_crewai.py` (або `mas_autogen.py`) |
| BN2.2 | Порівняльна таблиця з числами (LOC, хвилини розробки, токени) і оцінки 1–5 контролю та debugging; висновки | 5 | Таблиця й аналіз 1–2 сторінки у README |

### 3.5 Загальні вимоги до роботи

| ID | Вимога |
|---|---|
| GEN-01 | Python-репозиторій (або Jupyter/Colab). Python 3.13: з 3.15 не встановлюється onnxruntime (ДЗ1) |
| GEN-02 | Код структуровано; коментарі українською |
| GEN-03 | Root-артефакти з назвами ТЗ (§3.6) |
| GEN-04 | `requirements.txt` з фіксованими версіями (`pip freeze`) |
| GEN-05 | `.env` не здається; у здачі шаблон `.env.example` без ключів |
| GEN-06 | `README.md`: архітектура (діаграма або опис), опис MCP tools/resources/prompts, інструкція запуску, аналіз результатів |
| GEN-07 | Демо відтворюється офлайн (scripted LLM у тестах); live-прогони з LLM окремо і з позначкою моделі |

### 3.6 Артефакти здачі

| Рівень | Файли | Примітка |
|---|---|---|
| Базовий | `mas_langgraph.py`, `mcp_server.py`, `test_mcp_server.py`, `tools_legacy.py`, `trajectory_logger.py`, `agent_state.db`, `trajectory.json`, `chroma_db/`, `requirements.txt`, `.env.example`, `README.md` | `.env.example` — це «.env — шаблон» з ТЗ |
| Просунутий | `guardrails.py`, `hitl.py` | |
| Експертний | `observability.py`, `evals.py`, `red_team.py`, `eval_results.json`, `red_team_results.json` | |
| Бонус | `mas_crewai.py` | |
| Поза ТЗ (вимога замовника) | `services/`, `deploy/`, `docs/` | мікросервіси, Kiri, документація |

Формат здачі: `HW3_<Прізвище>.zip` або посилання на GitHub/Colab. Архів без `.env`, `.venv`, `__pycache__`.

### 3.7 Шкала оцінювання (ТЗ)

| Бали | Рівні | Оцінка |
|---|---|---|
| 90–100 | базовий + просунутий + експертний (+ бонус) | Відмінно |
| 75–89 | базовий + просунутий | Добре |
| 60–74 | базовий | Задовільно |
| < 60 | базовий частково | Незадовільно |

## 4. Вимоги замовника (USR)

| ID | Вимога | Де розкрито |
|---|---|---|
| USR-01 | Мікросервісний підхід до агентного застосунку | ARCHITECTURE.md, `services/` |
| USR-02 | Протоколи між сервісами (REST, MCP, gRPC та інші), обґрунтований вибір | PROTOCOLS.md |
| USR-03 | Контейнери на базі Kiri (runkiri.com) і їх опис | CONTAINERS.md, `deploy/` |
| USR-04 | Набір документів у `docs/`: REQUIREMENTS, PLAN, DOMAIN, TASKS, ROLES, SECURITY, AGENTS, ARCHITECTURE, PROTOCOLS, CONTAINERS, OPERATIONS | `docs/` |
| USR-05 | Позначити операції, які виконують агенти, і ті, що виконують люди, за умовами ТЗ | OPERATIONS.md |
| USR-06 | Система опису використання ролей (людей і агентів) | ROLES.md |
| USR-07 | Опис безпеки | SECURITY.md |
| USR-08 | Обрані стратегії та ролі AI-агентів | AGENTS.md |

## 5. Нефункціональні вимоги

| ID | Вимога | Значення |
|---|---|---|
| NFR-01 | Ліміти виконання | max_steps=10 (викликів LLM на агента); timeout=120 с на запит; max_repeats=3; MAX_PLAN_STEPS=5; recursion_limit=60 |
| NFR-02 | Ціль латентності (без очікування HITL) | медіана ≤ 15 с на запит (ДЗ1: 3–9 с; Practice/01 ReAct: 9.5 с) |
| NFR-03 | Відтворюваність | mock-дані; офлайн-тести з scripted LLM; фіксовані версії |
| NFR-04 | Спостережуваність | `trajectory.json` з `agent_name` + trace у LangSmith |
| NFR-05 | Безпека | SECURITY.md; PII не потрапляє у відповідь, журнал і траєкторію |
| NFR-06 | Вартість | LLM через OpenCode Go або Gemini free tier; платні API лише за згодою |
| NFR-07 | Портативність | Mac (Kiri Container Runtime) і Linux; Docker-сумісні образи |

## 6. Технічні обмеження (зафіксовані рішення)

- MCP: `mcp>=1.20,<2` (гілка 1.x). FastMCP через `from mcp.server.fastmcp import FastMCP`. Причина: SDK 2.x прибирає fastmcp, `langchain-mcp-adapters` вимагає `mcp<2` (з пам'яті проєкту).
- LangGraph `>=1.1`, LangChain `>=1.0`, `langchain-mcp-adapters >=0.2`, `langgraph-checkpoint-sqlite`, `chromadb`, `pydantic >=2.10`.
- Для мікросервісів додатково: `fastapi`, `uvicorn`, `httpx`.
- LLM: основний OpenCode Go `claude-haiku-5-5`, запасний Gemini `gemini-2.5-flash` (PLAN D-02).
- Коментарі в коді українською; ідентифікатори англійською.

## 7. Відкриті питання

| # | Питання | Поточне припущення |
|---|---|---|
| Q-01 | Домен: туризм (ДЗ1 + ДЗ2) чи OrderHub з пам'яті проєкту | **Закрито: туризм** (підтверджено користувачем 2026-12-22). Код і docs OrderHub у папці FinalProject відсутні |
| Q-02 | Дедлайн здачі | Невідомий: в умові «до встановленого дедлайну» |
| Q-03 | Структура `docs/` за `Report.md` (з попередніх хвиль) | `Report.md` у папці немає; назви файлів взято із запиту |
| Q-04 | LangSmith чи Langfuse | LangSmith (хмара, без контейнера); Langfuse self-hosted як опція |
| Q-05 | Бонус (CrewAI) обов'язковий? | Ні, останнім етапом |
| Q-06 | Чи публікувати gateway через `kiri share` | Ні; лише gateway і лише за окремим рішенням (OP-H07) |
