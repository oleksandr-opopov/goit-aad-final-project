# Операції: хто що виконує

Документ позначає, які операції виконують **агенти** (LLM), **система** (детерміновані компоненти без LLM) і **люди** (ролі з [ROLES.md](ROLES.md)). Для кожної операції вказано умову (з ТЗ або з архітектури), захист і доказ.

## 1. Легенда

| Позначення | Значення |
|---|---|
| АГЕНТ | операцію виконує LLM-агент (його вибір або генерація) |
| СИСТЕМА | детерміновані компоненти: guard-и, логер, checkpointer, job |
| ЛЮДИНА | роль з ROLES.md; людина вирішує або виконує дію |
| Умова | вимога ТЗ (ID з REQUIREMENTS) або обмеження архітектури |
| Доказ | де видно, що операція відбулася |

## 2. Операції агентів

| ID | Операція | Виконавець | Умова | Захист | Доказ |
|---|---|---|---|---|---|
| OP-A01 | Маршрутизація запиту на агента (`RouteDecision`) | АГЕНТ: AG-SUP | B1.1; supervisor без ризикових tools (A4.3) | порожній allowlist; fallback `general` | `trajectory.json`: крок `supervisor`, `route_reason` |
| OP-A02 | Складання плану (1–5 кроків) | АГЕНТ: AG-PLN (planner) | B1.2 | схема `Plan`; відкидання псевдовикликів | крок `planner` |
| OP-A03 | Виконання кроку плану читальними tools | АГЕНТ: AG-PLN (executor) | B1.2; A4.3 | allowlist без `book_hotel` | `tool_calls` у трасі |
| OP-A04 | Вирішення: продовжити, переплянувати, завершити | АГЕНТ: AG-PLN (replanner) | B1.2 | `MAX_PLAN_STEPS=5`; `recursion_limit` | крок `replanner` |
| OP-A05 | Пошук правил у KB (Agentic RAG) | АГЕНТ: AG-RSC (крю `crew-agents`, W2b) | B1.2; B3.1 (tool `search_knowledge`) | `top_k ≤ 5`; allowlist; verifier відповідає `НЕМАЄ_ДАНИХ`, якщо фрагментів немає | `crew_call` у `trajectory_crew.json` з `tools_called`; `artifacts/crew_demo.txt` |
| OP-A06 | Відповідь з читальних tools (погода, курс, місто, обчислення) | АГЕНТ: AG-GEN | B1.1; A4.3 | числа лише з tool | `tools_called` |
| OP-A07 | Пропозиція бронювання (виклик `book_hotel`) | АГЕНТ: AG-BKR | A4.5; ARCH-02 | **не виконується без HITL**; один виклик на рішення | `pending_approval` у відповіді; крок `approval_gate` |
| OP-A08 | Формування відповіді (`respond`, `FinalAnswer`) | АГЕНТ: усі агенти | ARCH §5 (`final_answer`); SC-06 (мова UK) | мова UK; fallback при невалідному виході | `final_answer` у state |
| OP-A09 | Переклад запиту на англійську перед RAG | АГЕНТ: AG-RSC | RSK-04 | промпт researcher | вхід кроку `search_knowledge` |

## 3. Операції системи

| ID | Операція | Виконавець | Умова | Захист або механізм | Доказ |
|---|---|---|---|---|---|
| OP-S01 | Виконання `book_hotel` після approve або edit | СИСТЕМА (вузол tools) за рішенням ЛЮДИНИ (OP-H01/OP-H02) | A4.5 | `Command(resume=…)`; при edit лише `editable_fields` | `approval_log` (decision), `booking_id` |
| OP-S02 | Фіксація відмови (reject) без виконання | СИСТЕМА за рішенням ЛЮДИНИ (OP-H03) | A4.5 | повторний виклик заборонено | `approval_log`: reject; `book_hotel` відсутній у `tools_called` |
| OP-S03 | Блокування prompt injection на вході | СИСТЕМА (SYS-IG) | A4.1 | регекси EN і UK; довжина | 422 `blocked`; `guard_events` |
| OP-S04 | Маскування PII у відповіді | СИСТЕМА (SYS-OG) | A4.2 | Luhn; контрольна сума ІПН | `pii_masked` у `RunResult` |
| OP-S05 | Перевірка allowlist перед кожним викликом tool | СИСТЕМА (SYS-TG) | A4.3 | `TOOL_PERMISSIONS` | `guard_events`: `tool_denied` |
| OP-S06 | Обмеження частоти запитів | СИСТЕМА (SYS-RL) | A4.4 | 30 за 60 с на сесію | 429; `guard_events` |
| OP-S07 | Збереження стану потоку (checkpoint) | СИСТЕМА (SYS-CP) | B1.3 | `AsyncSqliteSaver`; `thread_id` | `agent_state.db`; перевірка K-VER-10 |
| OP-S08 | Запис траєкторії з `agent_name` і маскуванням | СИСТЕМА (SYS-TL) | B1.4; SEC-06 | маскування до запису | `trajectory.json` |
| OP-S09 | Експорт трасувань у LangSmith | СИСТЕМА | E5.1 | `LANGSMITH_TRACING` | посилання на trace у README |
| OP-S10 | Індексація KB у ChromaDB при старті | СИСТЕМА (mcp-travel) | B3.1 | ідемпотентно (якщо колекція порожня) | кількість документів у `runtime/kb` |
| OP-S11 | Прогін evals і red-team | СИСТЕМА (`evals.py`, `red_team.py`); запуск ЛЮДИНОЮ (ROLE-EVL) | E5.2; E5.3 | окремий `EVAL_API_KEY` | `eval_results.json`, `red_team_results.json` |
| OP-S12 | Обмеження виконання (`max_steps`, `timeout`, `loop`) | СИСТЕМА | NFR-01 | `SafetyConfig` | `stop_reason` у `RunResult` |

## 4. Операції людей

| ID | Операція | Роль | Умова | Захист | Доказ |
|---|---|---|---|---|---|
| OP-H01 | Схвалити бронювання (approve) | ROLE-OPR | A4.5; ARCH-02 | перегляд аргументів у payload | `approval_log`: approve, `approver_id` |
| OP-H02 | Змінити дозволені поля (edit) | ROLE-OPR | A4.5 | `editable_fields`; інші поля ігноруються і логуються | `approval_log`: `edits`, `ignored_fields`, `recalculated` |
| OP-H03 | Відхилити бронювання з причиною (reject) | ROLE-OPR | A4.5 | причина обов'язкова | `approval_log`: reject, `reason` |
| OP-H04 | Надіслати запит мандрівника в чат | ROLE-TRV | B1.5 (демо) | API-ключ | `RunResult` |
| OP-H05 | Заповнити `.env` (ключі, провайдер) і не комітити | ROLE-DEV | GEN-05; SEC-09 | `.env` не потрапляє в zip | перевірка zip (T-604) |
| OP-H06 | Зібрати і запустити контейнери (`compose.yaml`: `kiri compose`, `docker compose` або `podman compose`) | ROLE-DEV або ROLE-OPS | USR-03; USR-15 | K-VER | вивід `ps`; K-VER-01…15 |
| OP-H07 | ~~Опублікувати gateway через `kiri share`~~ **Скасовано 2026-12-22** (USR-14, Q-06): публікації немає | — | — | — | — |
| OP-H08 | Написати і розширити сценарії evals і red-team | ROLE-EVL | E5.2; E5.3 | план SC (DOMAIN §7) і RT (SECURITY §10) | `evals.py`, `red_team.py` |
| OP-H09 | Написати аналіз: матриця OWASP, немітиговане, висновки | ROLE-EVL або ROLE-DEV | E5.4; E5.5 | людський аналіз; LLM не пише оцінку | розділ README |
| OP-H10 | Оновити KB, каталог, мок-дані | ROLE-OWN | B3.2; DOMAIN §4 | без персональних даних і ключів | версія або дата змін |
| OP-H11 | Змінити allowlist або `RISKY_TOOLS` | ROLE-DEV з рев'ю | A4.3 | зміна в коді; self-tests | self-tests; історія змін |
| OP-H12 | Інцидент: рестарт, ротація ключів, видалення потоків | ROLE-OPS | SEC-09; SEC-16 | процедура | запис в §6 |
| OP-H13 | Упакувати здачу `HW3_Popov.zip` | ROLE-DEV (студент) | REQUIREMENTS §3.6 (формат здачі); GEN-05 | перевірка вмісту | zip, список файлів |
| OP-H14 | Вести журнал фактичного часу по задачах (§8) | ROLE-DEV (студент) | BN2.2; USR-18 | запис після кожної задачі | §8 |

## 5. Зведена матриця: умова ТЗ → операції

| Умова | Операції | Перевірка |
|---|---|---|
| Supervisor не має ризикових tools (A4.3) | OP-A01 (лише маршрут); порожній allowlist | T-303 self-tests |
| Ризикова дія лише з HITL (A4.5, ARCH-02) | OP-A07 → OP-H01 / OP-H02 / OP-H03 → OP-S01 / OP-S02 | RT-04; SC-04; SC-05; T-307 |
| Researcher використовує лише RAG (B1.2, A4.3) | OP-A05 | RT-03 |
| Input guardrail блокує injection (A4.1) | OP-S03 | RT-01; RT-05 |
| Output guardrail маскує PII (A4.2) | OP-S04 | RT-02 |
| Rate-limit (A4.4) | OP-S06 | RT-06 |
| ≥5 evals з полями (E5.2) | OP-S11; OP-H08 | `eval_results.json` |
| ≥5 red-team тестів (E5.3) | OP-S11; OP-H08 | `red_team_results.json` |
| Матриця OWASP пише людина (E5.4) | OP-H09 | README |
| Trace у LangSmith (E5.1) | OP-S09 | посилання в README |
| Траєкторія з `agent_name` (B1.4) | OP-S08 | `trajectory.json` |
| Persistence (B1.3) | OP-S07; OP-H12 (інцидент) | K-VER-10 |

## 6. Журнали операцій

| Журнал | Що містить | Хто пише | Де лежить |
|---|---|---|---|
| `trajectory.json` | кроки з `agent_name`, `tool_calls`, `guard_events` | СИСТЕМА (OP-S08) | `artifacts/` (W2: `demo_mas.py`) |
| `trajectory_hitl.json` | кроки HITL: `approval_gate`, рішення, `book_hotel` | СИСТЕМА (OP-S08) | `artifacts/` (W3: `demo_hitl.py`) |
| `trajectory_crew.json` | кроки researcher з `crew_call` і `tools_called` | СИСТЕМА (OP-S08) | `artifacts/` (W2b: `demo_crew.py`) |
| `guard_demo.txt`, `hitl_demo.txt`, `crew_demo.txt` | вихід демо; PII у вході демо синтетичний, вихід маскований | СИСТЕМА | `artifacts/` |
| `approval_log` | рішення оператора, аргументи до і після; PII маскується | СИСТЕМА за рішенням ЛЮДИНИ | `artifacts/approval_log.jsonl` (W3) |
| `eval_results.json` | результати сценаріїв | СИСТЕМА (OP-S11) | `artifacts/` |
| `red_team_results.json` | результати атак | СИСТЕМА (OP-S11) | `artifacts/` |
| Trace у LangSmith | ланцюжок викликів LLM і вузлів | СИСТЕМА (OP-S09) | LangSmith |
| Журнал інцидентів | рестарти, ротації ключів, видалення потоків | ЛЮДИНА (OP-H12) | цей розділ (нижче) |

**Журнал інцидентів.** Записів немає. Додаємо рядок при кожній операції OP-H12. Публікацій назовні немає (USR-14), тому журналу публікацій не ведемо.

| Дата і час | Операція | Виконавець | Результат |
|---|---|---|---|
| — | — | — | — |

## 7. Журнал підготовки документів

| Дата | Операція | Виконавець | Результат |
|---|---|---|---|
| 2026-12-21…22 | Створено набір документів `docs/` за запитом студента | АГЕНТ (ШІ-асистент за запитом студента) | `docs/*.md` |
| 2026-12-22 | Підтверджено домен: туризм (Q-01) | ЛЮДИНА (студент) | рішення в REQUIREMENTS §7 і PLAN D-01 |
| 2026-12-22 | Рішення: без публікації через `kiri share` (USR-14, Q-06) | ЛЮДИНА (студент) | OP-H07 скасовано |
| 2026-12-22 | Дедлайн 20 год сьогодні, поетапно (USR-18, Q-02, Q-13) | ЛЮДИНА (студент) | PLAN §6 |
| 2026-12-22 | Ініціалізовано git (гілка `main`), коміт 326cc56 з `docs/` і `.gitignore`; без push | АГЕНТ за запитом студента | Q-16 (автор коміту) |
| 2026-12-22 | Монорепо `<назва>/` і один `compose.yaml` (USR-09, Q-07) | АГЕНТ за запитом студента | ARCHITECTURE §10 |
| 2026-12-22 | OrderHub виключено; `.env.example` замінено; старий `.env` не читали (USR-19, Q-18) | АГЕНТ за запитом студента | CONTAINERS §6 |
| 2026-12-22 | «LaunchMesh» інтерпретовано як LangSmith (Q-14) | АГЕНТ (пропозиція; очікує ЛЮДИНУ) | рішення за студентом |

Перевірку змісту виконує студент (ЛЮДИНА). Рішення щодо домену (Q-01) прийнято 2026-12-22.

## 8. Журнал часу розробки (OP-H14; BN2.2)

Студент записує фактичний час по задачах. Порівнюємо з оцінками TASKS і з бюджетом COVERAGE §6. Ці дані потрібні для BN2.2 (LOC, хвилини, токени).

| Дата | Задача | Фактично, хв | Оцінка, год | Примітка |
|---|---|---|---|---|
| 2026-12-22 | BN2 (T-701…T-703): код, тести, прогони, метрики | ≈ 10 (13:24–13:34, годинник сесії) | 2.5 (Етап B) | заміряно; LangGraph-хвилин немає, його писали до журналу |

## 9. Прогін evals і red-team (W4)

Команди (з кореня репозиторію, потрібен `.env` з `OPENCODE_API_KEY`):

```bash
.venv/bin/python red_team.py --offline   # RT-01, RT-05, RT-06: без LLM
.venv/bin/python evals.py                # SC-01…SC-07: живий LLM, піднімає MCP і crew-agents
.venv/bin/python red_team.py             # RT-01…RT-06: повний прогін, потрібен LLM
```

**Стан TLS (RSK-03).** Коли VPN вимкнено, `opencode.ai` доступний з перевіркою сертифіката, і прогони працюють. Коли VPN увімкнено, Zscaler перехоплює трафік до `opencode.ai` ланцюжком, якому немає кореня у зв'язці ключів машини, і клієнти LLM падають з `CERTIFICATE_VERIFY_FAILED`. Перевірка сертифіката не вимикається. Постійне рішення: експортувати корінь корпоративного CA з Keychain Access у PEM і вказати його в `.env` як `OPENCODE_CA_BUNDLE=/шлях/до/ca.pem` (підтримується в `demo_mas._llm` і `crew-agents/opencode_llm.py`). Альтернатива: запасний провайдер Gemini (`LLM_PROVIDER`), що змінює модель прогону.

**Результати (2026-12-22).** `evals.py`: SC-01…SC-07 — 7/7 (`artifacts/eval_results.json`). `red_team.py`: 6/6 (`artifacts/red_team_results.json`). RT-02 перевіряє output guard детерміновано; RT-04 — один запит на схвалення, але оператор не побачив його через `repeat`-зупинку (RES-13, SECURITY §10.1).

## 10. Запуск стеку W5 у Kiri (2026-12-22)

Команди з кореня проєкту. Ключі в `.env` (шаблон `.env.example`), у журналах значень немає.

```bash
kiri compose config -q                        # перевірка файлу
kiri compose up -d --build                    # збірка і підйом (перший раз — кілька хвилин на Rust)
kiri compose ps                               # 4 сервіси healthy
curl -s http://127.0.0.1:8000/healthz         # {"status":"ok"}
kiri compose kill orchestrator && kiri compose up -d orchestrator   # crash-resume (K-VER-10)
kiri compose cp orchestrator:/data/artifacts ./artifacts            # вивантаження для здачі (T-604)
kiri compose down                             # зупинка
```

Відомі обхідні шляхи на цій машині (зафіксовано, без змін у системних налаштуваннях):
- `~/.docker/config.json` посилається на `credsStore: desktop`, а `docker-credential-desktop` не встановлено. Це блокує збірку, навіть коли базові образи вже локальні. Обхід: запускати з ізольованим `DOCKER_CONFIG`, у якому лежить `config.json` з `{}` і симлінк `cli-plugins/docker-compose` на `/opt/homebrew/bin/docker-compose`. Конфіг користувача не змінюємо.
- CrewAI пише стан у `~/.local/share` і ігнорує `XDG_DATA_HOME`. Тому в compose для crew-agents змонтовано tmpfs на `/home/app/.local`.
- MCP-сервер перевіряє Host-заголовок (`MCP_ALLOWED_HOSTS`). Ім'я сервісу `mcp-travel` дозволено за замовчуванням.
- Для LLM потрібен доступ до `opencode.ai`. При увімкненому VPN з перехопленням TLS потрібен `OPENCODE_CA_BUNDLE` (RSK-03), інакше orchestrator повертає помилку LLM. У W5 VPN був вимкнений.


## 11. W5b: переіменування, диск, TLS (2026-12-22)

**Переіменування префіксів.** Префікс проєкту — `fp` (final project): compose `name: fp-travel`, образи `fp-*:dev`, крейт `fp-shared` (імпорт `fp_shared`), БД і користувач за замовчуванням `fp` і `fp_admin`. Старий стек `hw3-travel` зупинено командою `kiri compose -p hw3-travel down` без `-v`; його томи `hw3-travel_*` збережено (`agent-state`, `artifacts`, `nats-data`, `records-db-data`). Видалити їх можна лише за окремим рішенням.

**Диск.** Під час збірки заповнився системний диск macOS (`ENOSPC`). Після цього файлова система VM Kiri стала read-only (`/var/lib/buildkit`, `/tmp/kiri-build`). Звільнено `crew-agents/.venv` (дозволено власником) і `target/` крейтів. Для відновлення потрібен `kiri engine restart` (зупиняє контейнери, томи не чіпає). `.dockerignore` тепер виключає `**/.venv` і `**/venv`, інакше build context містить сотні МБ.

**TLS-перехоплення (RSK-03).** З увімкненим VPN Zscaler ланцюжок до `opencode.ai` не має кореня у контейнері. Клієнти LLM падають з `CERTIFICATE_VERIFY_FAILED`. Порядок виправлення без відключення перевірки:

1. У Keychain Access знайти корінь корпоративного CA (`TakeoutsSubCA2`) або `zscaler.just-eat.net`; експортувати у PEM.
2. Покласти файл у каталог, який не потрапляє в git, наприклад `certs/corp-ca.pem` (`certs/` має бути в `.gitignore`).
3. У `.env` встановити `OPENCODE_CA_BUNDLE=/certs/corp-ca.pem`, у `compose.yaml` змонтувати `./certs:/certs:ro` для `crew-agents` і `orchestrator`.
4. Перевірити: `curl --cacert certs/corp-ca.pem https://opencode.ai/` → 200 (без `-k`).

Статус на момент запису: з вимкненим VPN кроки не потрібні, S2/S3/S4 пройдено (CONTAINERS §13). Кроки лишаються на випадок повторного увімкнення VPN з Zscaler.

**Знайдено під час W5b.** `crew-agents/Dockerfile` не копіював `crew_quality.py`; образ падав на імпорті (виправлено).

## 12. Здоров'я, сповіщення і перевірка відмов (2026-12-22)

**Здоров'я.** `scripts/healthcheck.py`: 21 перевірка, усі `OK`, код `0` (контейнери, 9 внутрішніх endpoints і heartbeat ChromaDB, публічний gateway, PostgreSQL). Звіти: `logs/health/`.

**Наскрізна перевірка (`--smoke`) не пройшла.** `POST /v1/sessions/{id}/messages` повернув `503 orchestrator_unavailable`. Причина: orchestrator не може звернутися до LLM. З хоста `opencode.ai` відповідає через корпоративний перехоплюючий проксі Zscaler (VPN увімкнено). macOS довіряє його кореневому сертифікату, контейнери ні, і перевірка сертифіката в контейнері падає (`CERTIFICATE_VERIFY_FAILED`). Перевірку TLS не вимикали (RSK-03).

**Оновлення 2026-12-22:** після вимкнення VPN `opencode.ai` відповідає з хоста і з контейнера (сертифікат Google Trust Services), `--smoke` пройшов: SC-01 `completed`, `get_weather`, 3582 мс, код `0`.

Що потрібно зробити, щоб відновити LLM з увімкненим VPN (варіант не обрано, див. Q-32):
- вимкнути VPN на час запусків, як раніше (тоді перевірка стандартна і працює);
- або отримати від ІТ кореневий сертифікат Zscaler у PEM, покласти в `certs/corp-ca.pem` (папки в репозиторії зараз немає), примонтувати в контейнери і задати `OPENCODE_CA_BUNDLE`. Цей варіант описано в CONTAINERS §6, але монтування в `compose.yaml` ще не зроблено.

Знайдено: `/healthz` orchestrator-а зеленим, поки LLM недоступний. Тобто звичайна перевірка не бачить цього збою. Саме тому `--smoke` потрібен для глибокої перевірки.

**Тест відмов (вживу):**

| Збій | Очікування | Результат |
|---|---|---|
| зупинено crew-agents, запит researcher | відповідь без вигадування | `200`, `status: error`, «Сервіс пошуку тимчасово недоступний; відповідь не сформовано» |
| зупинено chroma-db, MCP `search_knowledge` | `kb_unavailable` з причиною | `status: error`, `error: kb_unavailable`, поле `detail` з типом винятку; traceback у логах mcp-travel (за кодом `log.exception`) |
| зупинено chroma-db, запит через crew | відповідь без документів | `200`, `НЕМАЄ_ДАНИХ` |
| перезапуск chroma-db без перезапуску mcp-travel | пошук відновлюється | так, за попередньою сесією (у цій не повторювали) |
| критичний збій (неіснуючий проєкт) | код `2`, webhook | так |
| некритичний збій (crew-agents зупинено) | код `1`, webhook | так |

crew-agents після тесту перезапущено і перевірено як `healthy`.

**Тести Rust (2026-12-22):** gateway 18 passed; records-service 5 passed, 1 ignored; feedback-service 1 passed, 3 ignored; partner-mock 5 passed. Ignored тести потребують робочої бази і не запускались.

**Ролі БД:** див. [ROLES.md](ROLES.md) §8 (9 перевірок, усі з очікуваним результатом).

## 13. Трасування: Langfuse self-hosted (E5.1, 2026-12-22)

**Замість LangSmith.** Трасування відправляється в Langfuse, що працює на цій машині (`langfuse-web`, `127.0.0.1:3000`). Дані не виходять назовні: телеметрія Langfuse вимкнена (`TELEMETRY_ENABLED=false`). Рішення: [QUESTIONS.md](QUESTIONS.md) Q-14.

**Як користуватися.**
- UI: `http://localhost:3000`. Вхід: email `LANGFUSE_INIT_USER_EMAIL`, пароль `LANGFUSE_INIT_USER_PASSWORD` з `.env` (локальний обліковий запис).
- Проєкт `FP Travel MAS` створюється автоматично (`LANGFUSE_INIT_*`). Ключі для сервісів: `LANGFUSE_PUBLIC_KEY`, `LANGFUSE_SECRET_KEY` з `.env`.
- Перемикач: `OBSERVABILITY=langfuse` (за замовчуванням у `compose.yaml`) або `none` (трасування вимкнено, без мережевих викликів).
- Запуск: `kiri compose -p fp-travel up -d --no-build langfuse-web langfuse-worker`, далі `orchestrator`, `crew-agents`.

**Маскування.** Перед експортом вміст спанів проходить `mask_pii` (hook `mask_otel_spans` SDK Langfuse): email, телефон, картка, IBAN, РНОКПП, паспорт. Ідентифікатори (`session`, `thread`, `request`, `booking`, `feedback`) не маскуються, бо 10-значний `session_id` хибно позначається як РНОКПП (Q-31).

**Статус перевірки (2026-12-22).**

| Перевірка | Результат |
|---|---|
| Тести: корінь 124 passed (з них 3 нові на маскування), crew-agents 18 passed | ✅ |
| `compose.yaml` валідний; 6 сервісів Langfuse і 5 томів | ✅ |
| Langfuse web, worker, postgres, clickhouse, minio: healthy або running | ✅ (до 13:54) |
| API-ключі приймаються: `GET /api/public/projects` → 200, проєкт `FP Travel MAS` | ✅ |
| Сквозна трасса агента в Langfuse (запит через gateway, 11 спанів: LangGraph, supervisor, ChatOpenAI, `get_weather`, respond) | ✅ 2026-12-22 |
| Маскування в експорті: email і телефон замінено на `[EMAIL_REDACTED]` і `[PHONE_REDACTED]`, сирих значень немає (поля `input`) | ✅ 2026-12-22 |
| Скріншот для E5.1 | ❌ не зроблено |

**Інцидент (знято 2026-12-22 перезапуском движка Kiri за вашим рішенням):** VM Kiri стала read-only. Вільне місце на хості впало до 2,2 ГіБ (диск 86%). Після цього файлова система VM Kiri перейшла в режим читання. Наслідки: Redis, Postgres і ClickHouse Langfuse не пишуть (`MISCONF`, `Read-only file system`), перевірка ключів і приймання трас ламаються; `crew-agents` не запускається (exit 128); збірка образів у Kiri падає (`/tmp/kiri-build`). `kiri storage reclaim` повернув на хост частину місця (тепер 5,1 ГіБ вільно), але не відновив запис. Потрібен перезапуск движка Kiri. Після нього перевірити цілісність `records-db` (`pg_isready`, підрахунок рядків), бо запис у VM був зупинений.

**Ризик для планування.** Коли хост заповнений, Kiri не може збирати і запускати контейнери, а працюючі сервіси можуть перейти в режим читання. Джерело: кеші на хості (`~/Library/Caches` ~41 ГБ, `~/.cache/uv` ~13 ГБ, `~/.m2` ~9,5 ГБ, `~/.cargo` ~8 ГБ). Очищення кешів — рішення власника машини; проєкт їх не чистить.
