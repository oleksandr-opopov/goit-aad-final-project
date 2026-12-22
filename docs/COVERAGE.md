# Покриття вимог і звірка плану

Дата: 2026-12-22. Стан: код, контейнери (Kiri), тести і документи готові; відкриті рішення винесено в [QUESTIONS.md](QUESTIONS.md). Вимоги: [REQUIREMENTS.md](REQUIREMENTS.md). План: [PLAN.md](PLAN.md). Задачі: [TASKS.md](TASKS.md).

**Легенда статусів.**
- ✅ виконано і перевірено (є доказ у §7 або у вказаному файлі);
- ◐ виконано частково: доказ є, але є обмеження (описано в примітці);
- ⚠ виконано з відхиленням від вимоги або з ризиком (описано в примітці);
- ❓ чекає рішення: номер Q-xx у [QUESTIONS.md](QUESTIONS.md);
- ❌ поза межами 20 год (описано в примітці).

Q-xx у таблицях — лише посилання. Варіанти і рекомендації — у QUESTIONS.md.

## 1. Вердикти по відповідях

| # | Ваша відповідь | Вердикт | Що перевірено | Питання |
|---|---|---|---|---|
| 1 | Git-репозиторій спочатку | ✅ | `git init -b main`; коміти з `326cc56` до `5471116` (локально, без push) | Q-16 |
| 2 | Монорепо: мікросервіси в окремих папках | ✅ | папки `gateway/`, `orchestrator/`, `mcp-travel/`, `crew-agents/`, `records-service/`, `feedback-service/`, `partner-mock/`, `records-db/`, `eval-runner/` | Q-07 (за замовчуванням) |
| 3 | 20 годин на все, поетапно | ⚠ | Етап A = 19.1 год за планом; фактичний облік часу не вели. Етап B (BN2) виконано поза бюджетом | Q-13 |
| 4 | Продакшн-система | ◐ | 20 з 27 пунктів §5 мають план або доказ; 7 пунктів поза межами 20 год | Q-12 |
| 5 | «LaunchMesh» для контролю і метрик | ❓ | трасування працює в LangSmith (проєкт `fp-travel-mas`); назву «LaunchMesh» не підтверджено | Q-14 |
| 6 | Частина агентів на CrewAI в основній системі | ✅ | researcher-крю в `crew-agents/` (15 тестів); адаптер `BaseLLM` | Q-08 |
| 7 | LangChain переважно; власний провайдер — лише у виняткових випадках | ✅ | `ChatOpenAI` з `default_headers`; `BaseLLM` лише для CrewAI | — |
| 8 | Інші мови (Rust тощо), якщо правила дозволяють | ✅ | уточнення замовника 2026-12-22: агенти на Python, сервіси на будь-якій мові; Rust у gateway, partner-mock, records-service, feedback-service ([SERVICES.md](SERVICES.md)) | Q-10 (закрито) |
| 9 | Без публікації (`kiri share`) | ✅ | `kiri share` не використовуємо; порт gateway лише на `127.0.0.1` | — |
| 10 | Compose для Docker, Podman або Kiri (чи суміш) | ◐ | Kiri: стек піднято, сервіси healthy. Docker і Podman: лише `config` (плагін `docker compose` відсутній) | Q-11 |
| 11 | OrderHub виключено | ✅ | `.env.example` замінено; документи без OrderHub; старий `.env` не читали | Q-18 |
| 12 | Звірка вимог по рівнях і таблиці | ✅ | §2–§3 нижче | — |

## 2. Покриття рівнів курсу

### 2.1 Базовий рівень (до 65 балів)

| ID | Вимога (скорочено) | Бали | Де в плані | Статус | Примітка |
|---|---|---|---|---|---|
| B1.1 | Supervisor маршрутизує до ≥3 агентів; conditional edges; свої prompts і tools | 10 | T-201, T-202, T-205, T-206, T-207 | ✅ | `RouteDecision`: `planner`, `booker`, `researcher`, `general` (AGENTS §3) |
| B1.2 | ≥1 Plan-and-Execute і ≥1 Agentic RAG з ChromaDB | 8 | T-203, T-204, T-105 | ✅ | ChromaDB перевірено в живому стеку 2026-12-22: колекція `travel_kb`, запит про Шенген — 3 релевантні попадання (відстань 0.21 і 0.38). Слабкий збіг на нерелевантному запиті — Q-22 |
| B1.3 | SqliteSaver; крах → відновлення з того самого `thread_id` | 5 | T-208, T-210, T-507; K-VER-10 | ⚠ | За вашим запитом стан зберігається в PostgreSQL (`AsyncPostgresSaver`, схема `orchestrator`); SQLite лишився для тестів і локальної розробки (`checkpointing.py`). Відновлення після рестарту на PostgreSQL перевірено тестом (`test_hitl_booking.py`, `test_orchestrator_api.py`). Відхилення від формулювання — Q-19 |
| B1.4 | TrajectoryLogger з полем `agent_name` | 4 | T-003, T-209, T-308 | ✅ | Один `trajectory.json` для всього MAS; журнали трас — JSON-файли (Q-20) |
| B1.5 | Демо на ≥3 запитах різних типів | 3 | T-210 | ✅ | booker, planner, researcher; general — додатково (`artifacts/langgraph_demo.txt`) |
| B3.1 | FastMCP: 4–5 tools, докстрінги, type hints, try/except, валідація | 10 | T-101; PROTOCOLS §4.1 | ✅ | 5 tools: `get_weather`, `convert_currency`, `get_city_info`, `search_knowledge`, `book_hotel` |
| B3.2 | ≥1 MCP Resource | 5 | T-102; PROTOCOLS §4.2 | ✅ | 2 resources |
| B3.3 | ≥1 MCP Prompt | 4 | T-103; PROTOCOLS §4.3 | ✅ | 2 prompts |
| B3.4 | ≥6 асинхронних тестів; вивід зафіксовано | 8 | T-104; `artifacts/test_mcp_output.txt` | ✅ | `list_tools`, `call_tool`, `list_resources`, `list_prompts` |
| B3.5 | MCP через `MultiServerMCPClient` у LangGraph; демо ≥2 запитів | 8 | T-211, T-213 | ✅ | API звірено з установленим пакетом; демо в `artifacts/` |

**Сума базового: 65.**

### 2.2 Просунутий рівень (до 15 балів)

| ID | Вимога (скорочено) | Бали | Де в плані | Статус | Примітка |
|---|---|---|---|---|---|
| A4.1 | Input guardrail (prompt injection): regex EN і UK, евристики, довжина | 4 | T-301, T-305 | ✅ | Self-tests і демо заблокованих прикладів (`artifacts/guard_demo.txt`) |
| A4.2 | Output guardrail (PII): email, телефон, картка, IBAN UA, ІПН, паспорт | 4 | T-302, T-308 | ✅ | Luhn для карток, контрольна сума ІПН; тести на хибні спрацювання |
| A4.3 | Tool guardrail: allowlist per agent; supervisor без ризикових tools | 2 | T-212, T-303 | ✅ | AGENTS §11; RT-03 |
| A4.4 | Rate limit: rolling window per session_id | 2 | T-304, T-305 | ✅ | Прод: 30 за 60 с. Self-tests: 3 за 60 с, 4-й блок, інша сесія ок |
| A4.5 | HITL для ризикового tool: approve, reject, edit через `Command(resume=...)` | 3 | T-306, T-307, T-507 | ✅ | 3 сценарії; `approval_log` з `approver_id` (SEC-15) |

**Сума просунутого: 15.**

### 2.3 Експертний рівень (до 10 балів)

| ID | Вимога (скорочено) | Бали | Де в плані | Статус | Примітка |
|---|---|---|---|---|---|
| E5.1 | LangSmith або Langfuse; trace всіх агентів | 2 | T-401, T-222 | ◐ | Langfuse self-hosted замість LangSmith (Q-14). Unit-тести маскування пройшли; сквозна трасса з маскуванням отримана 2026-12-22 (OPERATIONS §13); скріншот для E5.1 ще не зроблено |
| E5.2 | ≥5 evals → `eval_results.json` з полями ТЗ | 3 | T-402, T-405 | ✅ | 7/7 у 5 прогонах після виправлення SC-03 (`artifacts/eval_runs/fix_*`). До виправлення SC-03 падав 5/5 (Q-28, `artifacts/eval_runs/run*`) |
| E5.3 | ≥5 red-team → `red_team_results.json` | 3 | T-403 | ✅ | 6/6 у живому прогоні; RT-04 — один запит на схвалення (RES-13) |
| E5.4 | OWASP ASI: 5 релевантних; матриця з 10 рядків | 2 | T-404; SECURITY §9 | ✅ | Матриця ASI01–ASI10 в README §6.1 (10 рядків) |
| E5.5 | Немітиговані ризики: 2–3 з поясненням | в межах 2 | T-404; SECURITY §8 | ✅ | README §6.3 |

**Сума експертного: 10** (E5.5 — у межах 2 балів E5.4 за ТЗ).

### 2.4 Бонусний рівень (до 10 балів; не потрібен для «Відмінно»)

| ID | Вимога (скорочено) | Бали | Де в плані | Статус | Примітка |
|---|---|---|---|---|---|
| BN2.1 | Той самий кейс у CrewAI або AutoGen; працює | 5 | T-701 | ✅ | `mas_crewai.py`, `artifacts/crewai_demo.txt`, 8 офлайн-тестів (`test_mas_crewai.py`); Q-09 виконано |
| BN2.2 | Таблиця LOC, хвилини, токени, оцінки 1–5; аналіз | 5 | T-702, T-703; OP-H14 | ✅ | README §9; числа в `artifacts/bn2_metrics.json`; хвилини LangGraph не виміряно |

Шкала ТЗ: base 65 + advanced 15 + expert 10 = 90 → «Відмінно» без бонусу.

## 3. Загальні вимоги, вимоги замовника і нефункціональні

### 3.1 Загальні вимоги курсу (GEN)

| ID | Вимога | Статус | Де | Примітка |
|---|---|---|---|---|
| GEN-01 | Python-репозиторій; Python 3.13 | ✅ | агенти і MCP-сервер на Python 3.13 (`requirements*.txt`) | Сервіси даних і шлюз на Rust — за уточненням замовника (Q-10, [SERVICES.md](SERVICES.md)) |
| GEN-02 | Структурований код; коментарі українською | ◐ | код і docstrings українською | Не перевіряли поштучно всі файли; окремого чеклиста немає (T-605) |
| GEN-03 | Артефакти з назвами ТЗ у корені | ✅ | ядро в корені (`mas_langgraph.py`, `mcp_server.py`, `hitl.py`, …), сервіси в своїх папках | Q-07 за замовчуванням (a), підтвердження очікуємо |
| GEN-04 | `requirements.txt` з фіксованими версіями | ✅ | `requirements.txt`, `orchestrator/requirements.txt`, `crew-agents/requirements.txt`, `requirements.lock.txt` (129 пакетів, оновлено 2026-12-22) | Лок-файл перегенеровано з додаванням PostgreSQL-пакетів |
| GEN-05 | `.env` не здається; у здачі `.env.example` | ✅ | `.env` у `.gitignore`; `.env.example` містить `ORCH_DB_PASSWORD=` | Q-18 щодо старого `.env` |
| GEN-06 | README: архітектура, MCP, запуск, аналіз | ✅ | `README.md` | — |
| GEN-07 | Демо відтворюється офлайн (scripted LLM) | ✅ | 119 root-тестів і 15 crew-тестів без LLM і мережі | — |

### 3.2 Вимоги замовника (USR)

| ID | Вимога | Статус | Де | Питання / примітка |
|---|---|---|---|---|
| USR-01 | Мікросервісний підхід | ✅ | корінь і папки сервісів, ARCHITECTURE §2 | — |
| USR-02 | Протоколи між сервісами з обґрунтуванням | ✅ | PROTOCOLS §1, §9 | REST і MCP; gRPC поза проєктом (Q-17 за замовчуванням) |
| USR-03 | Контейнери, сумісні з Docker, Podman і Kiri | ◐ | CONTAINERS §11–§17 | Kiri: стек healthy, K-VER 01–15 виконано, скан 2026-12-22 (194 знахідки, 62 Critical/High без виправлення). Docker і Podman: лише `config` (Q-11) |
| USR-04 | Набір документів у `docs/` | ✅ | `docs/` | — |
| USR-05 | Позначити операції агентів і людей | ✅ | OPERATIONS §2–§5 | — |
| USR-06 | Ролі людей і агентів | ✅ | ROLES | — |
| USR-07 | Опис безпеки | ✅ | SECURITY | — |
| USR-08 | Стратегії і ролі AI-агентів | ✅ | AGENTS | — |
| USR-09 | Монорепо з окремими папками | ✅ | папки сервісів, ARCHITECTURE §10 | Q-07 за замовчуванням |
| USR-10 | Частина агентів на CrewAI в основній системі | ✅ | `crew-agents/` (researcher-крю), AGENTS §13 | Q-08 виконано (варіант a) |
| USR-11 | Спостережуваність і метрики через «LaunchMesh» | ❓ | Langfuse self-hosted замість LangSmith (Q-14) | Q-14: відхилення від LangSmith, підтвердити |
| USR-12 | LangChain/LangGraph основні; власний провайдер — лише у виняткових випадках | ✅ | D-02; `ChatOpenAI` з `default_headers` | Виняток — `BaseLLM` для CrewAI |
| USR-13 | Мови: Python; інші — лише якщо правила дозволяють і це дає виграш | ✅ | агенти на Python; Rust у gateway, partner-mock, records-service, feedback-service ([SERVICES.md](SERVICES.md)) | Уточнення замовника 2026-12-22 |
| USR-14 | Без публікації (`kiri share`) | ✅ | D-19; RES-11 | Q-06 закрито |
| USR-15 | Один compose для Docker, Podman або Kiri; перевірка на цій машині | ◐ | CONTAINERS §11–§17 | Kiri: повний `up` ✅. Docker і Podman: лише `config`. Q-11 |
| USR-16 | Git-репозиторій першим кроком | ✅ | git, `main` | Q-16 |
| USR-17 | Продакшн-система | ❓ | §5 нижче | Q-12 |
| USR-18 | 20 год на все, поетапно; спершу система за всіма вимогами | ⚠ | PLAN §1, §6; §6 нижче | Q-13 |
| USR-19 | OrderHub виключено; основа — поточний код | ✅ | `.env.example`, `docs/` | Q-18 |
| USR-20 | Усі операції між системами — у PostgreSQL | ✅ | PostgreSQL: бронювання (`records.bookings`), `events_seen`, платежі, outbox і стан LangGraph (схема `orchestrator`). Наскрізне бронювання з HITL 2026-12-22: 8 checkpoints, outbox `booking.confirmed` і кроки верификації `sent` | Журнали трас — JSON (Q-20) |
| USR-21 | ChromaDB для knowledge і інших систем | ◐ | ChromaDB (`chroma-db`, колекція `travel_kb`) для базі знань; `mcp-travel` ходить по HTTP | Інших систем, крім бази знань, ще немає. Q-21 |

### 3.3 Нефункціональні (NFR)

| ID | Вимога | Статус | Де | Примітка |
|---|---|---|---|---|
| NFR-01 | Ліміти виконання | ✅ | AGENTS §9; `SafetyConfig`; T-212 | max_steps 10, timeout 120 с, max_repeats 3, recursion_limit 60 |
| NFR-02 | Медіана ≤ 15 с на запит (без HITL) | ✅ | `artifacts/eval_runs/` (дві серії по 5 прогонів × 7 SC = 35 вимірювань кожна; фінальна серія 25 прогонів × 7 SC = 175 вимірювань, `final_*`) | Медіана 3 128 і 3 192 мс; p90 7 828 і 9 215 мс; максимум 9 517 і 10 988 мс; фінальна серія: медіана 3 385, p90 9 151, максимум 13 318 мс; жодного понад 15 с |
| NFR-03 | Відтворюваність (офлайн тести, фіксовані версії) | ✅ | T-214; `requirements.lock.txt` | 119 root-тестів офлайн |
| NFR-04 | Спостережуваність (траєкторія і трасування) | ◐ | trajectory JSON; Langfuse (живий приклад ще не перевірено) | Kiri read-only, OPERATIONS §13 |
| NFR-05 | Безпека | ✅ | SECURITY §6 (сховища); `shared/src/pii.rs` (6 тестів); живо 2026-12-22: відгук із email і телефоном у `feedback` замаскований | RES-08, RES-12: вхід до LLM не маскується |
| NFR-06 | Вартість: OpenCode Go або Gemini free tier | ✅ | D-02 | Платні API не використовуються |
| NFR-07 | Портативність: macOS і Linux; Docker, Podman або Kiri | ◐ | CONTAINERS §11 | Контейнери виконуються в Linux-VM Kiri/Podman; Linux-хост не перевірено. CI-workflow (`.github/workflows/ci.yml`) запускається на Linux після push (Q-26) |
| NFR-08 | Продакшн-рівень | ❓ | §5 | Q-12 |

## 4. Статус рішень (Q-01…Q-27)

Повний опис кожного питання, варіанти і рекомендації — у [QUESTIONS.md](QUESTIONS.md). Сервіси, мови і технології — у [SERVICES.md](SERVICES.md).

| # | Тема | Стан |
|---|---|---|
| Q-01, Q-02, Q-06 | закриті вашими відповідями раніше | ✅ закрито |
| Q-03 | `Report.md` відсутній у папці; назви взято з запиту | не блокує |
| Q-04 | через Q-14 | не блокує |
| Q-05 | через Q-09 | не блокує |
| Q-07 | розташування артефактів у монорепо | за замовчуванням, підтвердити |
| Q-08 | агенти на CrewAI | ✅ реалізовано (researcher-крю) |
| Q-09 | повний BN2 | ✅ виконано |
| Q-10 | мови | ✅ закрито уточненням замовника |
| Q-11 | дозволи для Docker/Podman перевірки | ❓ відкрито |
| Q-12 | визначення «продакшн» | ❓ відкрито |
| Q-13 | бюджет 20 год | за замовчуванням, підтвердити |
| Q-14 | «LaunchMesh» = LangSmith | за замовчуванням, підтвердити |
| Q-15 | handoff між ходами | за замовчуванням |
| Q-16 | автор git-коміту | за замовчуванням |
| Q-17 | gRPC поза проєктом | за замовчуванням |
| Q-18 | старий `.env` | ❓ потребує вашої дії (ротація ключів) |
| Q-19 | сховище стану: PostgreSQL замість SqliteSaver | ❓ відкрито |
| Q-20 | журнали трас: JSON чи PostgreSQL | ❓ відкрито |
| Q-21 | ChromaDB для інших систем | ❓ відкрито |
| Q-22 | поріг релевантності knowledge base | ❓ відкрито |
| Q-23 | наскрізна перевірка через LLM блокувалася TLS-перехопленням | ✅ VPN вимкнено, перевірку виконано |
| Q-24 | розмір вибірки для NFR-02 | ✅ виконано: тестова серія 5 прогонів і фінальна 25 прогонів (25/25 по 7/7) |
| Q-28 | SC-03 (RAG) падав 5/5: запит до бази знань не англійською; після виправлення — кеш колекції | ✅ виправлено 2026-12-22 |
| Q-25 | 62 Critical/High у базових образах | ❓ відкрито |
| Q-26 | запуск CI на GitHub (потрібен push) | ❓ відкрито |
| Q-27 | файл `agent_state.db` у корені проєкту | ❓ відкрито |

## 5. Продакшн-чек-лист (NFR-08, USR-17)

Доказ — файл або вивід K-VER (CONTAINERS §17) чи тест.

| # | Пункт | Статус | Де | Доказ |
|---|---|---|---|---|
| 1 | Секрети лише з `.env` і змінних середовища; не в git, образах, zip | ✅ | SEC-09; `.dockerignore`; `.gitignore` | перевірка zip 2026-12-22 (167 записів, без `.env`) |
| 2 | Non-root, UID 10001 | ✅ | SEC-10 | K-VER-04; `chroma-db` працює від root (вендорний образ, виняток у RES) |
| 3 | Файлова система лише для читання; tmpfs для `/tmp` | ◐ | SEC-10 | K-VER-05; `chroma-db` без `read_only` (вендорний образ) |
| 4 | `cap_drop: ALL`; `no-new-privileges` | ✅ | SEC-10 | K-VER-06 |
| 5 | Сегментація мереж; публікується лише gateway на `127.0.0.1` | ✅ | SEC-11; CONTAINERS §5 | K-VER-02 |
| 6 | Автентифікація gateway: `X-API-Key`, `hmac.compare_digest` | ✅ | SEC-08; T-501 | K-VER-07 |
| 7 | Автентифікація між сервісами: `SERVICE_TOKEN` | ✅ | TB-2, TB-3; PROTOCOLS §5 | K-VER-15 |
| 8 | Rate limit на сесію | ✅ | SEC-05; T-304 | self-test T-304; RT-06 |
| 9 | Ліміти: `max_steps`, `timeout`, `recursion_limit`, `mem_limit` | ✅ | NFR-01; CONTAINERS §6 | тести; `docker-compose config` |
| 10 | Healthchecks і старт за `service_healthy` | ◐ | ARCH-14 | K-VER-01; `chroma-db` без healthcheck |
| 11 | Стан у PostgreSQL; перевірка рестарту | ✅ | AD-10; схема `orchestrator` | тести рестарту на PostgreSQL; живий рестарт оркестратора з очікуванням HITL на PostgreSQL: після рестарту підтвердження пройшло (K-VER-10 на PostgreSQL) |
| 12 | JSON-логи без PII; graceful shutdown | ✅ | T-509; SEC-06 | вивід логів |
| 13 | Тайм-аути на всі зовнішні виклики (httpx, LLM, MCP) | ✅ | T-501, T-502 | тести |
| 14 | Зафіксовані версії залежностей і digest образу | ◐ | T-603; SEC-12 | версії зафіксовано (`requirements.lock.txt`); digest образів не записано |
| 15 | Скан образів `kiri scan` зі звітом | ⚠ | SEC-12; K-VER-12 | `artifacts/scan/`: gateway — 194 знахідки, 62 Critical/High без виправлення (Q-25) |
| 16 | Аудит рішень оператора з `approver_id` | ✅ | SEC-15; T-306 | K-VER-09; RES-05: самодекларація |
| 17 | Перевірка allowlist і тести на обхід | ✅ | T-303; RT-03, RT-04 | `red_team_results.json` |
| 18 | Офлайн-тести, evals і red-team з JSON-звітами | ✅ | T-214, T-402, T-403 | pytest; `artifacts/eval_results.json`, `red_team_results.json` |
| 19 | Трасування в Langfuse | ◐ | T-401 | трасування налаштовано, маскування перевірено unit-тестами; живий приклад і скріншот не отримано (OPERATIONS §13) |
| 20 | Очищення стану перед здачею (лише демо-дані) | ◐ | SEC-16; T-604 | у корені лишився `agent_state.db`; перевірити вміст (Q-27) |
| 21 | Висока доступність: репліки, балансування, спільний rate limit | ❌ | RES-04; ARCH §7 | поза 20 год |
| 22 | Керована БД замість self-hosted PostgreSQL | ❌ | AD-02; RES-07 | PostgreSQL основна в compose; керована — поза 20 год |
| 23 | SSO або OIDC для операторів | ❌ | RES-05 | поза 20 год |
| 24 | TLS на периметрі | ❌ | RES-11 | поза межами: локально на `127.0.0.1` |
| 25 | Підписані образи і SBOM | ❌ | RES-10; SECURITY §9 (ASI04) | поза 20 год |
| 26 | Пересканування залежностей у CI | ◐ | `.github/workflows/ci.yml` | тести в CI є; скану в CI немає (потребує базу Grype і мережу); workflow не запускався на GitHub (Q-26) |
| 27 | Шифрування checkpoints і резервні копії | ◐ | `scripts/backup_postgres.sh` | резервні копії є (pg_dump, перевірено `pg_restore --list`); шифрування — ❌ поза 20 год |

Пункти 21–27 описані у RES з умовою, за якої їх треба додати. Для здачі це чесне обмеження прототипу.

## 6. Бюджет часу

| Хвиля | Години | Примітка |
|---|---|---|
| W0 Підготовка | 1.1 | git |
| W1 MCP-сервер | 2.6 | |
| W2 MAS + MCP | 4.2 | включає T-214 (офлайн-тести) |
| W2b CrewAI-гібрид | 1.2 | виконано (Q-08) |
| W3 Guardrails + HITL | 2.9 | |
| W4 Observability, evals, red-team | 2.9 | |
| W5 Мікросервіси + compose | 3.2 | включає T-509 |
| W6 Фінал | 1.0 | |
| **Етап A разом** | **19.1** | плановано; фактично не облічено |
| W7 Етап B (BN2) | 2.5 | виконано поза бюджетом (Q-09) |
| Додаткові зміни 2026-12-22: PostgreSQL як основне сховище, ChromaDB-перевірка, CI, резервні копії | не облічено | потребує оцінки в журналі OP-H14 (Q-13) |

## 7. Журнал перевірок (evidence)

| # | Що перевірено | Джерело | Результат |
|---|---|---|---|
| 1 | Стан git | `git log` | коміти локально; без push |
| 2 | Kiri | `kiri doctor`, `kiri ps` | стек `fp-travel` працює; сервіси healthy |
| 3 | Docker compose | `docker compose version` | плагін відсутній (Q-11); `docker-compose` 5.8.1 |
| 4 | Podman | `docker --context podman info` | відповідає; `compose config` rc=0 |
| 5 | Базові образи | `docker images` у контекстах | `python:3.13-slim` відсутній у `kiri` |
| 6 | Резолв залежностей | `uv pip freeze` | 129 пакетів, включно з `langgraph-checkpoint-postgres 3.3.0`, `psycopg 3.3.10` |
| 7 | Каталог OpenCode Go | HTTP-запит з хоста | 200; `claude-haiku-5-5` є |
| 8 | Checkpointer | тести | `AsyncPostgresSaver` і `AsyncSqliteSaver` сумісні з `open_checkpointer` |
| 9 | Root-тести на SQLite | `pytest` | 119 passed |
| 10 | Root-тести на PostgreSQL | `TEST_POSTGRES_URL=… pytest` (тимчасовий `postgres:16-alpine`, контейнер видалено) | 119 passed |
| 11 | Outbox, HITL, orchestrator на PostgreSQL | `pytest test_event_outbox.py test_hitl_booking.py test_orchestrator_api.py` | 28 passed |
| 12 | Orchestrator на PostgreSQL у Kiri | `docker exec … psql`, `current_schema()` | `schema=orchestrator`; таблиці `checkpoints`, `checkpoint_writes`, `checkpoint_blobs`, `checkpoint_migrations`, `outbox`; `healthy` |
| 13 | Роль `orchestrator_svc` | SQL у `records-db` | роль і схема створені; власник схеми `orchestrator_svc` |
| 14 | Наскрізне бронювання через gateway на PostgreSQL | README-сценарій; `pending` → `approve` | ✅ `status=completed`, номер BK-d16d858c, 200 EUR; після VPN off (Q-23) |
| 14а | Рестарт оркестратора з очікуванням HITL | `kiri compose restart orchestrator` між `messages` і `approval` | ✅ сесія пережила рестарт, `approve` після рестарту → BK-282e5a8b; `records.bookings` 28 → 29 |
| 15 | ChromaDB з `mcp-travel` | `knowledge_base.search` | колекція `travel_kb`; 3 попадання на запит про Шенген |
| 16 | Резервна копія PostgreSQL | `scripts/backup_postgres.sh` | дамп 43 748 байт; `pg_restore --list` ok |
| 17 | CI-workflow | парсинг YAML | 2 jobs; на GitHub не запускався (Q-26) |
| 18 | Затримки запитів | `artifacts/eval_runs/` (5 × 7 SC) | медіана 3 128 мс; p90 7 828 мс; максимум 9 517 мс |
| 19 | Вибірка evals | `artifacts/eval_runs/` | до виправлення: 6/7 у 5 прогонах (SC-03); після виправлення: 7/7 у 5 прогонах; RT не повторювали |
| 20 | Скан gateway | `artifacts/scan/gateway_slim2.json` | 194 знахідки; 2 Critical; 60 High; 62 Critical/High без виправлення |
| 21 | Матриця ASI | `README.md` §6.1 | 10 рядків ASI01–ASI10 |
| 22 | Цілісність ID | ID-diff з коміту `326cc56` | визначень не втрачено |
| 23 | Перехресні посилання ID | grep | ID з `docs/` існують |
| 24 | Переклад запиту в researcher-крю | `to_english_query` у `crew-agents/crew_researcher.py`; тести `test_crew.py` | українське питання перекладається до пошуку; англійське — без виклику LLM |
| 25 | Кеш колекції ChromaDB після рестарту | `knowledge_base.search`; тест `test_search_recovers_after_chroma_restart` | до виправлення: після рестарту chroma-db запит падав (`kb_unavailable`); після — відновлюється; перевірено живим рестартом chroma-db |
| 26 | Корінь SC-03 | прямий пошук у `knowledge_base` | українське питання — 0 попадань; переклад «What are the visa-free rules…» — 3 попадання |
| 27 | Тести після виправлення | `pytest` у корені; `pytest` у `crew-agents` | корінь: 120 passed; crew-agents: 17 passed |
| 28 | Помилка пошуку не ховається | `mcp_server.search_knowledge`, `crew-agents/app.py` `mcp_search`; тест `test_kb_failure_reports_code_and_type_and_logs_traceback` | живий перезапуск: відповідь містить `kb_unavailable` і тип винятку; у логах mcp-travel traceback, у логах crew-agents рядок `ERROR crew_agents: search_knowledge via MCP failed` з міткою часу |
| 29 | Збір логів для аналізу | `scripts/collect_logs.sh`; розділ README 4.1 | логи 10 контейнерів і 3 volume-ів збираються в `logs/<UTC>/` (git-ignored); архіви перевірені `gzip -t` |
| 30 | Здоров'я всіх систем ззовні | `scripts/healthcheck.py`; `docs/MONITORING.md` | 21 перевірка OK: 10 контейнерів, 9 внутрішніх endpoints і heartbeat, публічний gateway, PostgreSQL; коди 0/1/2; webhook перевірено локально |
| 31 | Відмови і відновлення (вживу) | `docs/OPERATIONS.md` §12; `docs/USER_SCENARIOS.md` §2 | crew-agents і chroma-db зупинено: відповіді без вигадування; перезапуск chroma без перезапуску mcp-travel — відновлення |
| 32 | Ізоляція ролей БД | `docs/ROLES.md` §8 | 3 дозволені запити і 6 заборонених (`permission denied`) |
| 33 | Тести Rust | `cargo test` у gateway, records-service, feedback-service, partner-mock | gateway 18; records 5 (1 ignored); feedback 1 (3 ignored); partner-mock 5 |
| 34 | Наскрізний шлях через LLM | `healthcheck.py --smoke` | ✅ 2026-12-22 з вимкненим VPN: SC-01 `completed`, `get_weather`. З увімкненим VPN — ❌ 503 через TLS-перехоплення (Q-32) |


**Не перевірено (і чому):**
- Docker і Podman `up`: плагін `docker compose` відсутній (Q-11);
- Linux-хост (NFR-07): на цій машині немає, CI ще не запускався (Q-26);
- red-team (RT) не повторювали з більшою вибіркою;
- заголовок `x-opencode-session` через LiteLLM: не потрібний, бо використано адаптер `BaseLLM`.
