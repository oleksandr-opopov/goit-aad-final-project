# Вимоги до проєкту: Фінальне ДЗ №3 (мультиагентна система, туризм)

> Статус: чернетка, 2026-12-21; оновлено 2026-12-22. Домен (Q-01) підтверджено. Дедлайн (Q-02) і публікація (Q-06) — відповіді користувача. Нові вимоги користувача — USR-09…USR-19. Звірка покриття по рівнях і питання: [COVERAGE.md](COVERAGE.md). Джерела: умови ДЗ №3 (5 завдань, 4 рівні + бонус), розділ «Зв'язок попередніх ДЗ», ДЗ1 (`Homeworks/01`), ДЗ2 (`Homeworks/02`), Practice/01, вимоги замовника.

## 1. Мета

Побудувати мультиагентну систему (MAS) у LangGraph із supervisor-патерном для домену **подорожей**. Підключити MCP-сервер, додати багаторівневі guardrails і HITL для бронювання, оцінити систему (evals, red-teaming, OWASP ASI) і розгорнути її як мікросервіси в контейнерах (Docker, Podman або Kiri).

## 2. Повторне використання з попередніх робіт

| Компонент | Звідки | Куди в ДЗ3 |
|---|---|---|
| Pydantic-tools з `field_validator`, відповідь `{status, data│error}` | ДЗ1 `tools.py`; ДЗ2 `tools.py` | `tools_legacy.py` → MCP-tools (`mcp_server.py`) |
| Калькулятор без `eval` (`ast`) | ДЗ2 `tools.py` (`_eval_node`, `calculate`) | `tools_legacy.py`, LangChain-tool у `planner` і `general` |
| Agentic RAG: ChromaDB, 10 документів, `search_knowledge` | ДЗ2 `knowledge.py` | `tools_legacy.py` → `mcp-travel` |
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
| GEN-03 | Root-артефакти з назвами ТЗ (§3.6). Розміщення в монорепо — Q-07 (за замовчуванням: ядро в корені, сервіси у ``) |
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
| Поза ТЗ (вимога замовника) | ``, `compose.yaml`, `docs/` | мікросервіси, контейнери, документація |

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
| USR-01 | Мікросервісний підхід до агентного застосунку | ARCHITECTURE.md, `` |
| USR-02 | Протоколи між сервісами (REST, MCP, gRPC та інші), обґрунтований вибір | PROTOCOLS.md; gRPC — Q-17 |
| USR-03 | Контейнери, сумісні з Docker, Podman і Kiri, і їх опис | CONTAINERS.md, `compose.yaml` |
| USR-04 | Набір документів у `docs/`: REQUIREMENTS, PLAN, DOMAIN, TASKS, ROLES, SECURITY, AGENTS, ARCHITECTURE, PROTOCOLS, CONTAINERS, OPERATIONS | `docs/` |
| USR-05 | Позначити операції, які виконують агенти, і ті, що виконують люди, за умовами ТЗ | OPERATIONS.md |
| USR-06 | Система опису використання ролей (людей і агентів) | ROLES.md |
| USR-07 | Опис безпеки | SECURITY.md |
| USR-08 | Обрані стратегії та ролі AI-агентів | AGENTS.md |
| USR-09 | Монорепозиторій: головний проєкт із мікросервісами, кожен у своїй папці | `<назва>/`, ARCHITECTURE §10, AD-08 |
| USR-10 | Частина агентів реалізована через CrewAI в основній системі (гібрид) | W2b (T-220…T-223), AGENTS §13, AD-12; Q-08 |
| USR-11 | Спостережуваність і метрики через LangSmith («LaunchMesh», Q-14) для всіх дій | observability.py, OPERATIONS OP-S09, AD-11 |
| USR-12 | Основний фреймворк — LangChain / LangGraph; власний провайдер LLM лише у виняткових випадках | PLAN D-02; COVERAGE §2 |
| USR-13 | Мови: Python; інші мови лише якщо правила дозволяють і є виграш (Q-10) | PLAN D-22 |
| USR-14 | Без публікації: `kiri share` не використовуємо, усе на власній машині | CONTAINERS §10; OPERATIONS OP-H07 (скасовано) |
| USR-15 | Один Compose-файл для Docker, Podman або Kiri; перевірка на цій машині | CONTAINERS §1, §11; `compose.yaml` |
| USR-16 | Git-репозиторій — перший крок | `.git` (коміт 326cc56); Q-16 |
| USR-17 | Продакшн-система: чек-лист COVERAGE §5 (Q-12) | COVERAGE §5, SECURITY |
| USR-18 | Дедлайн: 20 год сьогодні, поетапно; спершу система за всіма вимогами | PLAN §6; COVERAGE §6 |
| USR-19 | OrderHub виключено; основа — поточний код (ДЗ1, ДЗ2, Practice/01) | `.env.example`, `docs/`; старий `.env` — Q-18 |

## 5. Нефункціональні вимоги

| ID | Вимога | Значення |
|---|---|---|
| NFR-01 | Ліміти виконання | max_steps=10 (викликів LLM на агента); timeout=120 с на запит; max_repeats=3; MAX_PLAN_STEPS=5; recursion_limit=60 |
| NFR-02 | Ціль латентності (без очікування HITL) | медіана ≤ 15 с на запит (ДЗ1: 3–9 с; Practice/01 ReAct: 9.5 с) |
| NFR-03 | Відтворюваність | mock-дані; офлайн-тести з scripted LLM; фіксовані версії |
| NFR-04 | Спостережуваність | `trajectory.json` з `agent_name` + trace у LangSmith |
| NFR-05 | Безпека | SECURITY.md; PII не потрапляє у відповідь, журнал і траєкторію |
| NFR-06 | Вартість | LLM через OpenCode Go або Gemini free tier; платні API лише за згодою |
| NFR-07 | Портативність | macOS і Linux; Docker, Podman або Kiri; один `compose.yaml` (D-17) |
| NFR-08 | Продакшн-рівень (новий) | чек-лист COVERAGE §5; частину пунктів винесено за межі курсу з описом у RES (SECURITY §8) |

## 6. Технічні обмеження (зафіксовані рішення)

- MCP: `mcp>=1.20,<2` (гілка 1.x). FastMCP через `from mcp.server.fastmcp import FastMCP`. Причина: SDK 2.x прибирає fastmcp, `langchain-mcp-adapters` вимагає `mcp<2`.
- LangGraph `>=1.1`, LangChain `>=1.0`, `langchain-mcp-adapters >=0.2`, `langgraph-checkpoint-sqlite`, `chromadb`, `pydantic >=2.10`.
- Checkpointer: клас `AsyncSqliteSaver` (сімейство SqliteSaver з B1.3); причина в ARCHITECTURE AD-09.
- LLM-пакети: `langchain-openai` (OpenCode Go через `ChatOpenAI`), `langchain-google-genai` (Gemini), `aiosqlite` (для `AsyncSqliteSaver`). Імена пакетів і змінних перевірено у ДЗ1 і ДЗ2.
- Для мікросервісів додатково: `fastapi`, `uvicorn`, `httpx`.
- CrewAI (W2b): `crewai==1.15.54`, `crewai-tools[mcp]`; резолв сумісний з ядром (`mcp 1.30.0`, `pydantic 2.14.4`).
- LLM: основний OpenCode Go `claude-haiku-5-5`, запасний Gemini `gemini-2.5-flash` (PLAN D-02).
- Коментарі в коді українською; ідентифікатори англійською.

## 7. Відкриті питання

| # | Питання | Поточне припущення |
|---|---|---|
| Q-01 | Домен: туризм (ДЗ1 + ДЗ2) чи OrderHub з пам'яті проєкту | **Закрито: туризм** (підтверджено користувачем 2026-12-22). Код і docs OrderHub у папці FinalProject відсутні |
| Q-02 | Дедлайн здачі | **Закрито:** сьогодні, 20 год на все, поетапно (відповідь користувача 2026-12-22); етапи — PLAN §6 |
| Q-03 | Структура `docs/` за `Report.md` (з попередніх хвиль) | `Report.md` у папці немає; назви файлів взято із запиту. Не блокує |
| Q-04 | LangSmith чи Langfuse | **LangSmith** (відповідь користувача «LaunchMesh», інтерпретовано так). Підтвердити: Q-14 |
| Q-05 | Бонус (CrewAI) обов'язковий? | Бонус BN2 — опційний (Етап B, Q-09). CrewAI-агенти в основній системі — вимога USR-10 (Q-08) |
| Q-06 | Чи публікувати gateway через `kiri share` | **Закрито: ні** (відповідь користувача 2026-12-22). OP-H07 скасовано |
| Q-07 | Розміщення ТЗ-артефактів у монорепо (GEN-03, USR-09) | **Закрито 2026-12-22:** підпроєкти в корені, ТЗ-еталон у корені. [TZ §1, §3](TZ.md) |
| Q-08 | Які агенти на CrewAI (USR-10) | **Закрито:** кілька крю CrewAI (пошук, верифікація, оцінка відгуку); оркестрація в LangGraph. [TZ §5](TZ.md) |
| Q-09 | Повний BN2 (`mas_crewai.py`) — робити чи ні | **Закрито:** BN2 після Етапу A і верифікації. [TZ §13](TZ.md) |
| Q-10 | Мови: лише Python чи Rust-шлюз (USR-13) | **Закрито:** Python — ядро; Rust — мікросервіси; PostgreSQL — записи; ChromaDB — векторний пошук в окремому інстансі. [TZ §3](TZ.md) |
| Q-11 | Дозволи для перевірки контейнерів на цій машині (симлінк плагіна compose; завантаження `python:3.13-slim`) | **Закрито (дозволено):** плагін compose підключено; завантажено python, postgres, nats; chromadb і rust не завантажено — місце у VM Podman. [TZ §11](TZ.md) |
| Q-12 | Визначення «продакшн» (NFR-08) | **Закрито:** продакшн = тести + архітектура + перевірка вимог; документація окремим етапом. [TZ §12](TZ.md) |
| Q-13 | Бюджет 20 год: Етап A = 19.1 год, буфер 0.9 год | **Закрито:** Етап A з паралельними кластерами; jobs і профілювання відкладено; LangSmith обов'язковий. [TZ §13](TZ.md) |
| Q-14 | «LaunchMesh» = LangSmith? Акаунт і ключ створює користувач | **Закрито:** LangSmith за документацією скрізь; API-ключ студент додасть пізніше. [TZ §1](TZ.md) |
| Q-15 | Handoff для EVAL-04: між ходами одного потоку чи всередині ходу | **Закрито:** handoff між ходами одного thread (SC-04). [TZ §1](TZ.md) |
| Q-16 | Git: автор коміту 326cc56 (глобальна робоча адреса) і гілка | **Закрито:** локальні коміти, без push; автор без змін. |
| Q-17 | gRPC поза проєктом (USR-02) | **Закрито:** gRPC не використовуємо; події через NATS JetStream. [TZ §8–§9](TZ.md) |
| Q-18 | Старий `.env` у корені з OrderHub (не читали) | **Закрито:** `.env` пересоздано; ключі OpenCode і Google з `Homeworks/02` перевірено (HTTP 200); старий `.env` вилучено з проєкту. [TZ §1](TZ.md) |

Варіанти і рекомендації для Q-07…Q-18 — у [COVERAGE.md](COVERAGE.md) §4.
