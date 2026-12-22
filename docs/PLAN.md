# План реалізації

Вимоги: [REQUIREMENTS.md](REQUIREMENTS.md). Задачі з ідентифікаторами: [TASKS.md](TASKS.md). Домен: [DOMAIN.md](DOMAIN.md). Покриття вимог по рівнях і відкриті питання: [COVERAGE.md](COVERAGE.md).

## 1. Обсяг

| Частина | Хвилі | Годин (оцінка) |
|---|---|---|
| Курс (ТЗ): базовий 65, просунутий 15, експертний 10 | W0, W1, W2, W3, W4, W6 | 14.7 |
| Вимога замовника: мікросервіси і portable compose (Docker, Podman, Kiri) | W5 | 3.2 |
| Вимога замовника: CrewAI-агенти в основній системі (гібрид; очікує Q-08) | W2b | 1.2 |
| **Етап A разом (обов'язковий)** | | **19.1** |
| Бонус BN2: повний CrewAI-варіант і порівняння (опційно; Q-09) | W7 (Етап B) | 2.5 |

Дедлайн: сьогодні, 20 год на все (USR-18, 2026-12-22). Етап A займає 19.1 год і лишає буфер 0.9 год. Етап B разом з A не вкладається в 20 год, тому починаємо його лише після закриття A (§6). Оцінки перевіряємо на W1; фактичний час записуємо в OPERATIONS §8 (OP-H14). Деталі бюджету — [COVERAGE.md](COVERAGE.md) §6.

## 2. Хвилі

| Хвиля | Мета | Ключові результати | Год | Вихід (DoD) |
|---|---|---|---|---|
| W0 Підготовка | каркас монорепо, перенесений код, перевірка середовища, git | структура каталогів, `tools_legacy.py`, `hitl.py`, `trajectory_logger.py`, smoke-перевірка, `.env.example`, `.dockerignore`, git | 1.1 | імпорти працюють; `docs/` створено; git-репозиторій ініціалізовано |
| W1 MCP-сервер | ізольований MCP з tools, resources, prompts | `mcp_server.py`, `test_mcp_server.py` (≥6 pass), запуск stdio і streamable HTTP | 2.6 | pytest pass з виводом; PROTOCOLS §4 звірено з кодом |
| W2 MAS + MCP | supervisor, 4 агенти, checkpointer, trajectory, інтеграція MCP, офлайн-тести | `mas_langgraph.py`, демо на 3+ запитах, persistence-тест, scripted LLM | 4.2 | `trajectory.json` з `agent_name`; 2+ запити з MCP-tools; офлайн-тести зелені; AGENTS і ARCHITECTURE оновлено |
| W2b CrewAI-гібрид (USR-10; Q-08) | researcher-крю (retriever, verifier) у `crew-agents/`; виклик з вузла `researcher` | сервіс, адаптер `BaseLLM`, `researcher_crew()` з `@traceable` | 1.2 | researcher викликає крю; трасування в LangSmith; тести офлайн |
| W3 Guardrails + HITL | 4 guardrails, approval gate, PII у траєкторії | `guardrails.py`, `hitl.py`, сценарії approve/reject/edit | 2.9 | self-tests pass; 3 HITL-сценарії; SECURITY §4–6 оновлено |
| W4 Оцінка і захист | observability, evals, red-team, OWASP | `observability.py`, `evals.py`, `red_team.py`, JSON-звіти, матриця OWASP | 2.9 | ≥5 evals і ≥5 red-team з pass-rate; OPERATIONS і SECURITY оновлено |
| W5 Мікросервіси + compose | gateway (Rust), orchestrator, MCP, crew-agents у контейнерах; один `compose.yaml` | `<назва>/`, `compose.yaml`, smoke, crash-resume, K-VER | 3.2 | ◐ 2026-12-22: 4 сервіси healthy у Kiri; smoke 200; crash-resume ✅; K-VER-01…11, 13–15 ✅, K-VER-12 ✗ (мережа). Не входить: records/feedback/partner-mock/NATS/chroma/eval-runner (TASKS, примітка W5) |
| W6 Фінал | README, pin залежностей, пакування, перевірка | `README.md`, `requirements.txt`, zip `HW3_<Прізвище>.zip`, COVERAGE §5 | 1.0 | чеклист REQUIREMENTS зелений; production-чек-лист виконано або пояснено |
| W7 Етап B: бонус (опційно; Q-09) | повний CrewAI-варіант і порівняння | `mas_crewai.py`, таблиця, аналіз | 2.5 | BN2.1 і BN2.2 виконано |

## 3. Залежності

```
W0 ──► W1 ──► W2 ──┬──► W2b (CrewAI-гібрид) ──┐
                   │                          ├──► W5 ──► W6 ──► W7 (лише після закриття A)
                   └──► W3 ──► W4 ────────────┘
```

## 4. Рішення

| ID | Рішення | Обґрунтування |
|---|---|---|
| D-01 | Домен: туризм | ДЗ1 і ДЗ2 — туризм; ТЗ радить лишатися в домені. OrderHub з пам'яті в папці відсутній. Підтверджено користувачем 2026-12-22 |
| D-02 | LLM: основний OpenCode Go `claude-haiku-5-5`; запасний Gemini `gemini-2.5-flash` | Haiku: ДЗ1 5/5 з 3–7 с; ДЗ2 11/11 сценаріїв; Practice/01 7/7. Gemini 2.5 Flash: ДЗ1 5/5. Gemini 3.8 Flash не беремо: у ДЗ1 4 з 5 запитів дали timeout 50–220 с (`Homeworks/01/README.md`) |
| D-03 | MCP SDK `mcp>=1.20,<2`, FastMCP через `mcp.server.fastmcp` | ТЗ; `langchain-mcp-adapters` вимагає `mcp<2`; резолв дає `mcp 1.30.0` |
| D-04 | Транспорт MCP: stdio для розробки й тестів; streamable HTTP у контейнерах | README `langchain-mcp-adapters`: stdio призначений для застосунків на машині користувача; клієнт має транспорт `http` з заголовками (сервісний токен) |
| D-05 | Checkpointer: SQLite, клас `AsyncSqliteSaver` (ТЗ називає `SqliteSaver`) | Граф з MCP-інструментами виконується асинхронно. Синхронний `SqliteSaver` не підтримує async-методи (LangGraph docs, перевірено 2026-12-22). Формат checkpoint однаковий. AD-09 |
| D-06 | RAG: ChromaDB в `mcp-travel`, англомовна KB | ДЗ2: вбудований embedding англомовний; українські документи давали нерелевантні результати |
| D-07 | Агенти: supervisor (без tools), planner (P&E, лише читання), booker (ReAct + HITL), researcher (Agentic RAG; W2b — крю), general (ReAct, інформація) | ТЗ вимагає ≥3; планувальник не бронює, бронює лише booker |
| D-08 | Ризикові tools: лише `book_hotel` (`RISKY_TOOLS`) | як у ДЗ2 |
| D-09 | Guardrails на двох межах: input, rate-limit і output на gateway; allowlist і HITL в оркестраторі | ARCH-05: межа довіри і внутрішні контролі |
| D-10 | Мікросервіси: gateway, orchestrator, mcp-travel; eval-runner (профіль `jobs`); crew-agents — після Q-08 | мінімум сервісів, що відповідає ТЗ і вимозі замовника; розташування `<назва>/` (AD-08) |
| D-11 | Протоколи: REST (клієнт → gateway, gateway → orchestrator, orchestrator → crew-agents), MCP (orchestrator → mcp-travel), HTTPS (LLM, LangSmith). gRPC і A2A не використовуємо | PROTOCOLS §9: один внутрішній hop, немає потреби в streaming чи бінарному контракті |
| D-12 | Документація лише в `docs/`; у корені артефакти ТЗ і `README.md` | правило проєкту (пам'ять): документація тільки в `docs/` |
| D-13 | Timeout рахується на один запит; час очікування HITL не входить | граф повертає управління на `interrupt`, тож запит завершується; resume починає новий ліміт |
| D-14 | PII маскується до запису в `trajectory.json` | SECURITY SEC-06 |
| D-15 | Бюджет: Етап A — 19.1 год (буфер 0.9 год до 20 год); Етап B — 2.5 год окремо | §1, §6; COVERAGE §6 |
| D-16 | Монорепо: ядро ТЗ у корені; сервіси в `<назва>/` з власним Dockerfile і requirements; один `compose.yaml` у корені | USR-09; GEN-03; AD-08; Q-07 (за замовчуванням) |
| D-17 | Portable compose: спільна підмножина стандарту Compose; один файл для Docker, Podman і Kiri | USR-15; CONTAINERS §1; чернетку перевірено `config` у двох рушіях |
| D-18 | Іменовані томи для стану, KB і артефактів; bind-монти не використовуємо | однакова поведінка в трьох рушіях; UID 10001 (RSK-13); AD-10 |
| D-19 | `kiri share` не використовуємо; порт gateway лише на `127.0.0.1` | USR-14; Q-06 закрито 2026-12-22 |
| D-20 | LangSmith як «LaunchMesh» (USR-11): інтерпретація, підтвердити (Q-14) | E5.1; AD-11 |
| D-21 | CrewAI-гібрид: researcher-крю (retriever + verifier); HITL і P&E лишаються в LangGraph; повний BN2 окремо | USR-10; AD-12; Q-08, Q-09 |
| D-22 | Мова: Python; інші мови не використовуємо | USR-13; ТЗ вимагає Python-репозиторій (GEN-01); Rust-шлюз додає 3–4 год (Q-10) |

## 5. Ризики

| ID | Ризик | Ймовірність | Вплив | Захід |
|---|---|---|---|---|
| RSK-01 | Kiri Runtime 0.3.3 (beta) має відмінності від Docker і Podman | середня | середній | один `compose.yaml`; K-VER-13 на кожному рушії; відмінності в CONTAINERS §11 |
| RSK-02 | Квоти й затримки LLM (429, timeout) | висока | високий | OpenCode Go як основний; retry (`max_retries=2`); eval-прогони з повтором і збереженням сирих відповідей |
| RSK-03 | Корпоративний TLS-проксі ламає LLM-виклики з контейнера | середня (ДЗ1 має `OPENCODE_CA_BUNDLE`) | високий | CA-файл монтуємо лише для читання; `OPENCODE_CA_BUNDLE` для orchestrator і crew-agents (CONTAINERS §6) |
| RSK-04 | Запити українською не знаходять англомовну KB | висока | середній | `researcher` перекладає запит на англійську перед `search_knowledge`; SC-03 у evals |
| RSK-05 | Хибні спрацювання PII (наприклад, 10-значне число) | висока | середній | перевірка контрольних сум (картка за Luhn, ІПН); тести на хибні спрацювання |
| RSK-06 | Планувальник пише псевдовиклики в плані (ДЗ2) | середня | середній | строга схема `Plan`; відкидати кроки без інструмента; тест на це |
| RSK-07 | Перевищення 20 год | висока | високий | Етап A — 19.1 год; Етап B не починаємо до закриття A; відсікання §6 |
| RSK-08 | stdio-транспорт не працює між контейнерами | висока, якщо не тестувати | високий | streamable HTTP тестуємо вже на W1 (T-106) |
| RSK-09 | Context7 недоступний (квота), API бібліотек не звірено | зафіксовано | середній | API перевіряємо запуском тестів на W1–W2; сумнівні місця позначено «звірити» |
| RSK-10 | `.env` у корені містить змінні від попереднього OrderHub | зафіксовано | середній | `.env` не читаємо і не комітимо; створити новий з `.env.example`; Q-18 |
| RSK-11 | CrewAI через LiteLLM не передає заголовок `x-opencode-session` (OpenCode Go його вимагає) | середня | високий | адаптер `BaseLLM` поверх `ChatOpenAI` з `default_headers` (документований шлях CrewAI); перевірка в T-220 |
| RSK-12 | `kiri compose` і `docker compose` без плагіна не працюють на цій машині | висока | середній | Q-11 (симлінк плагіна); план Б — `podman compose` |
| RSK-13 | Bind-монти з UID 10001 дають різні права в Docker, Podman rootless і Kiri | висока | високий | іменовані томи (D-18, AD-10) |
| RSK-14 | Етап A = 19.1 год при 20 год: буфер 0.9 год | висока | високий | Q-13: CrewAI в процесі orchestrator (−0.3 год); відсікання §6 |
| RSK-15 | Базовий образ `python:3.13-slim` не завантажено; збірку не перевірено | висока | середній | Q-11 (дозвіл на завантаження); `kiri scan` після збірки |
| RSK-16 | Кроки CrewAI не трасуються в LangSmith автоматично | висока | низький | `researcher_crew()` як `@traceable` (AD-11); внутрішні кроки крю — звірити, чи їх підхоплює SDK (T-401) |

## 6. Етапи, бюджет часу і відсікання

**Етап A (обов'язковий): 19.1 год.** Курс (14.7) + контейнери (3.2) + CrewAI-гібрид (1.2). Вихід: вимоги рівнів B, A і E покриті; контейнери запущені щонайменше в одному рушії; trace у LangSmith; CrewAI-гібрид працює; production-чек-лист виконано або пояснено.

**Етап B (опційний): 2.5 год.** Повний BN2 (`mas_crewai.py` і порівняння). Починаємо лише після закриття A і лише якщо буфер дозволяє. За оцінками буфера для нього немає.

**Етап C (не плануємо).** Rust-шлюз, інші мови, розширення понад ТЗ (Q-10).

Відсікання, якщо оцінка перевищує 20 год (у такому порядку):

1. CrewAI в процесі orchestrator замість окремого сервісу `crew-agents`: −0.3 год (Q-13).
2. Compose без профілю `jobs` (`eval-runner` запускаємо локально): −0.2 год.
3. Evals SC-07 і red-team RT-06: −0.2 год.
4. Не відсікаємо: контейнери (вимога замовника), CrewAI-гібрид (USR-10), вимоги рівнів курсу A і E, production-мінімум COVERAGE §5.

Бонус (W7) не починаємо, доки W6 не зелений.

## 7. Правило документації

Кожна хвиля закінчується оновленням відповідних файлів `docs/`:

| Хвиля | Файли |
|---|---|
| W0 | DOMAIN, REQUIREMENTS, CONTAINERS (план образів) |
| W1 | PROTOCOLS §4 (MCP surface) |
| W2 | AGENTS, ARCHITECTURE |
| W2b | AGENTS §13, ARCHITECTURE (C-CRW), PROTOCOLS §3.1 (внутрішній ендпоінт крю) |
| W3 | SECURITY §4–6, OPERATIONS |
| W4 | SECURITY §9 (матриця OWASP), OPERATIONS |
| W5 | CONTAINERS, PROTOCOLS §2–3 |
| W6 | README (корінь), звірка всіх `docs/` з кодом, COVERAGE |
| W7 | COVERAGE, README (аналіз BN2.2) |

## 8. Готовність проєкту (DoD)

- [ ] Кожен заявлений пункт REQUIREMENTS має доказ: файл або вивід.
- [ ] `pytest` зелений, вивід збережено (офлайн, scripted LLM).
- [ ] `trajectory.json` містить `agent_name` у кожному кроці.
- [ ] `eval_results.json` і `red_team_results.json` мають поля з ТЗ.
- [ ] `compose.yaml` піднімає сервіси щонайменше в одному рушії; K-VER записано для кожного рушія, де перевірено.
- [ ] Smoke-запит повертає 200; HITL переживає рестарт orchestrator.
- [ ] `kiri scan` для кожного образу; звіт у `artifacts/scan/`.
- [ ] README містить матрицю OWASP на 10 рядків і розділ немітигованих ризиків.
- [ ] Продакшн-чек-лист (COVERAGE §5) виконано або пояснено.
- [ ] Zip без `.env`, `.venv`, `__pycache__`.
