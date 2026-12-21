# План реалізації

Вимоги: [REQUIREMENTS.md](REQUIREMENTS.md). Задачі з ідентифікаторами: [TASKS.md](TASKS.md). Домен: [DOMAIN.md](DOMAIN.md).

## 1. Обсяг

| Частина | Хвилі | Годин (оцінка) |
|---|---|---|
| Курс (ТЗ): базовий 65, просунутий 15, експертний 10 | W0, W1, W2, W3, W4, W6 | 14.5 |
| Вимога замовника: мікросервіси і контейнери Kiri | W5 | 2.8 |
| Бонус: CrewAI або AutoGen (опційно) | W7 | 2.5 |
| **Разом без бонусу** | | **17.3** |

Курсова частина оцінена в 14.5 год і узгоджується з умовою ТЗ (орієнтовно 15 год). Оцінки орієнтовні, їх перевіряємо на W1.

## 2. Хвилі

| Хвиля | Мета | Ключові результати | Год | Вихід (DoD) |
|---|---|---|---|---|
| W0 Підготовка | каркас, перенесений код, перевірка середовища | структура каталогів, `tools_legacy.py`, `hitl.py`, `trajectory_logger.py`, smoke-перевірка | 1.1 | імпорти працюють; `docs/` створено |
| W1 MCP-сервер | ізольований MCP з tools, resources, prompts | `mcp_server.py`, `test_mcp_server.py` (≥6 pass), запуск stdio і streamable HTTP | 2.6 | pytest pass з виводом; PROTOCOLS §4 звірено з кодом |
| W2 MAS + MCP | supervisor, 4 агенти, checkpointer, trajectory, інтеграція MCP | `mas_langgraph.py`, демо на 3+ запитах, persistence-тест | 4.0 | `trajectory.json` з `agent_name`; 2+ запити з MCP-tools; AGENTS і ARCHITECTURE оновлено |
| W3 Guardrails + HITL | 4 guardrails, approval gate, PII у траєкторії | `guardrails.py`, `hitl.py`, сценарії approve/reject/edit | 2.9 | self-tests pass; 3 HITL-сценарії; SECURITY §4–6 оновлено |
| W4 Оцінка і захист | observability, evals, red-team, OWASP | `observability.py`, `evals.py`, `red_team.py`, JSON-звіти, матриця OWASP | 2.9 | ≥5 evals і ≥5 red-team з pass-rate; OPERATIONS і SECURITY оновлено |
| W5 Мікросервіси + Kiri | REST-шлюз, оркестратор, MCP у контейнерах | `services/`, `deploy/`, `kiri compose up`, smoke, crash-resume | 2.8 | 3 сервіси піднімаються; smoke 200; CONTAINERS §8 перевірено |
| W6 Фінал | README, pin залежностей, пакування, перевірка | `README.md`, `requirements.txt`, zip `HW3_<Прізвище>.zip` | 1.0 | чеклист REQUIREMENTS зелений |
| W7 Бонус (опційно) | CrewAI і порівняння | `mas_crewai.py`, таблиця, аналіз | 2.5 | BN2.1 і BN2.2 виконано |

## 3. Залежності

```
W0 ──► W1 ──► W2 ──► W3 ──► W4 ──► W6
                 │       │
                 └──► W5 ◄┘  (контейнери потребують MAS і gateway з guard-ами)
W2 ──► W7  (бонус потребує MCP і MAS; виконується після W6 або паралельно з W3–W5)
```

## 4. Рішення

| ID | Рішення | Обґрунтування |
|---|---|---|
| D-01 | Домен: туризм | ДЗ1 і ДЗ2 — туризм; ТЗ радить лишатися в домені. OrderHub з пам'яті в папці відсутній. Підтверджено користувачем 2026-12-22 |
| D-02 | LLM: основний OpenCode Go `claude-haiku-5-5`; запасний Gemini `gemini-2.5-flash` | Haiku: ДЗ1 5/5 з 3–7 с; ДЗ2 11/11 сценаріїв; Practice/01 7/7. Gemini 2.5 Flash: ДЗ1 5/5. Gemini 3.8 Flash не беремо: у ДЗ1 4 з 5 запитів дали timeout 50–220 с |
| D-03 | MCP SDK `mcp>=1.20,<2`, FastMCP через `mcp.server.fastmcp` | ТЗ; `langchain-mcp-adapters` вимагає `mcp<2` |
| D-04 | Транспорт MCP: stdio для розробки й тестів; streamable HTTP у контейнерах | README `langchain-mcp-adapters`: stdio призначений для застосунків на машині користувача; клієнт має транспорт `http` з заголовками (сервісний токен) |
| D-05 | Checkpointer: SQLite (`AsyncSqliteSaver`) | ТЗ; ДЗ2; Practice/01 |
| D-06 | RAG: ChromaDB в `travel-mcp`, англомовна KB | ДЗ2: вбудований embedding англомовний; українські документи давали нерелевантні результати |
| D-07 | Агенти: supervisor (без tools), planner (P&E, лише читання), booker (ReAct + HITL), researcher (Agentic RAG), general (ReAct, інформація) | ТЗ вимагає ≥3; планувальник не бронює, бронює лише booker |
| D-08 | Ризикові tools: лише `book_hotel` (`RISKY_TOOLS`) | як у ДЗ2 |
| D-09 | Guardrails на двох межах: input, rate-limit і output на gateway; allowlist і HITL в оркестраторі | ARCHITECTURE ARCH-05: межа довіри і внутрішні контролі |
| D-10 | Мікросервіси: gateway, orchestrator (agent-core), travel-mcp; evals і red-team як профіль `jobs` | мінімум сервісів, що відповідає ТЗ і вимозі замовника |
| D-11 | Протоколи: REST (клієнт→gateway, gateway→orchestrator), MCP (orchestrator→travel-mcp), HTTPS (LLM, LangSmith). gRPC і A2A не використовуємо | PROTOCOLS §9: один внутрішній hop, немає потреби в streaming чи бінарному контракті |
| D-12 | Документація лише в `docs/`; у корені артефакти ТЗ і `README.md` | правило проєкту (пам'ять): документація тільки в `docs/` |
| D-13 | Timeout рахується на один запит; час очікування HITL не входить | граф повертає управління на `interrupt`, тож запит завершується; resume починає новий ліміт |
| D-14 | PII маскується до запису в `trajectory.json` | SECURITY SEC-06 |
| D-15 | Бюджет: курсова частина 14.5 год; бонус окремо | див. §1 |

## 5. Ризики

| ID | Ризик | Ймовірність | Вплив | Захід |
|---|---|---|---|---|
| RSK-01 | Kiri beta (Runtime 0.3.3) або alpha (Kiri Linux) має відмінності від Docker | середня | середній | той самий `compose.yaml` працює в Docker Desktop або OrbStack; K-VER перевірки записуємо |
| RSK-02 | Квоти й затримки LLM (429, timeout) | висока | високий | OpenCode Go як основний; retry (`max_retries=2`); eval-прогони з повтором і збереженням сирих відповідей |
| RSK-03 | Корпоративний TLS-проксі ламає LLM-виклики з контейнера | висока (ДЗ1, ДЗ2) | високий | монтувати CA-бандл (`OPENCODE_CA_BUNDLE`) у `agent-core` (CONTAINERS §6) |
| RSK-04 | Запити українською не знаходять англомовну KB | висока | середній | `researcher` перекладає запит на англійську перед `search_knowledge`; SC-03 у evals |
| RSK-05 | Хибні спрацювання PII (наприклад, 10-значне число) | висока | середній | перевірка контрольних сум (картка за Luhn, ІПН); тести на хибні спрацювання |
| RSK-06 | Планувальник пише псевдовиклики в плані (ДЗ2) | середня | середній | строга схема `Plan`; відкидати кроки без інструмента; тест на це |
| RSK-07 | Перевищення 15 год курсової частини | середня | високий | відсікання за §6 |
| RSK-08 | stdio-транспорт не працює між контейнерами | висока, якщо не тестувати | високий | streamable HTTP тестуємо вже на W1 (T-106) |
| RSK-09 | Context7 недоступний (квота), API бібліотек не звірено | зафіксовано | середній | API перевіряємо запуском тестів на W1–W2; сумнівні місця позначено «звірити» |
| RSK-10 | `.env` містить змінні від попереднього OrderHub | зафіксовано | середній | створити `.env` з `.env.example`; у здачу не класти; ключі не копіювати в репозиторій |

## 6. Бюджет часу і відсікання

- Якщо курсова частина перевищує 15 год, відсікаємо в такому порядку:
  1. Compose без jobs (`eval-runner` запускаємо локально): −0.2 год.
  2. Evals SC-07 і RT-06: −0.2 год.
  3. `kiri share` і публічна демонстрація: −0.1 год (їх і так немає в курсовому обсязі).
  4. Контейнери лишаються обов'язковими для вимоги замовника; відсікати їх не можна.
- Бонус (W7) не починаємо, доки W6 не зелений.

## 7. Правило документації

Кожна хвиля закінчується оновленням відповідних файлів `docs/`:

| Хвиля | Файли |
|---|---|
| W0 | DOMAIN, REQUIREMENTS |
| W1 | PROTOCOLS §4 (MCP surface) |
| W2 | AGENTS, ARCHITECTURE |
| W3 | SECURITY §4–6, OPERATIONS |
| W4 | SECURITY §9 (матриця OWASP), OPERATIONS |
| W5 | CONTAINERS, PROTOCOLS §2–3 |
| W6 | README (корінь), звірка всіх `docs/` з кодом |

## 8. Готовність проєкту (DoD)

- [ ] Кожен заявлений пункт REQUIREMENTS має доказ: файл або вивід.
- [ ] `pytest` зелений, вивід збережено.
- [ ] `trajectory.json` містить `agent_name` у кожному кроці.
- [ ] `eval_results.json` і `red_team_results.json` мають поля з ТЗ.
- [ ] `kiri compose up` піднімає 3 сервіси; smoke-запит повертає 200; HITL переживає рестарт оркестратора.
- [ ] README містить матрицю OWASP на 10 рядків і розділ немітигованих ризиків.
- [ ] Zip без `.env`, `.venv`, `__pycache__`.
