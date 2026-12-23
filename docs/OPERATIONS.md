# Експлуатація: операції агентів, системи і людей

Документ перелічує операції системи з ідентифікатором, виконавцем і контролем. Операції поділено на три групи: дії агентів, дії системних компонентів і дії людей. Ролі: [ROLES.md](ROLES.md). Агенти: [AGENTS.md](AGENTS.md). Безпека: [SECURITY.md](SECURITY.md).

## 1. Операції агентів

| ID | Операція | Виконавець | Контроль |
|---|---|---|---|
| OP-A01 | вибір маршруту для запиту | AG-SUP | структурований вихід `RouteDecision`; інструментів немає |
| OP-A02 | складання плану з до 5 кроків | AG-PLN | `MAX_PLAN_STEPS=5`; кроки з недозволеними інструментами відкидаються |
| OP-A03 | виконання читальних інструментів | AG-PLN, AG-GEN, AG-BKR | таблиця дозволів; `MAX_REPEATS=3` |
| OP-A04 | пошук у базі знань | AG-RSC (крю або вбудований режим), AG-PLN, AG-BKR | `top_k` від 1 до 10; без документів відповідь не вигадується |
| OP-A05 | пропозиція бронювання (виклик `book_hotel`) | AG-BKR | виконання лише після погодження; один ризикований виклик на відповідь |
| OP-A06 | формування відповіді українською | усі агенти | числа з інструментів; перевірка літер |

## 2. Операції системи

| ID | Операція | Виконавець | Контроль |
|---|---|---|---|
| OP-S01 | вхідна перевірка тексту | gateway | довжина, патерни ін'єкцій, керуючі символи |
| OP-S02 | обмеження частоти | gateway | 30 запитів за 60 секунд на `session_id` |
| OP-S03 | маскування персональних даних у відповіді | gateway | `pii_masked` |
| OP-S04 | перевірка дозволу інструмента | orchestrator (`tool_guardrail`) | таблиця дозволів |
| OP-S05 | зупинка графа перед бронюванням | orchestrator (`interrupt`) | стан `pending_approval` у checkpointer |
| OP-S06 | виконання бронювання після погодження | orchestrator і MCP | партнер підтверджує замовлення |
| OP-S07 | публікація події через outbox | orchestrator | доставка з повтором; `booking.requested`, `booking.confirmed`, `audit.event` |
| OP-S08 | запис траєкторії і журналу погоджень | orchestrator | маскування до запису |
| OP-S09 | збереження стану потоку | orchestrator (checkpointer) | PostgreSQL у контейнерах |
| OP-S10 | оцінка якості відгуку | feedback-service і crew-agents | числова оцінка від 1 до 5 |
| OP-S11 | обробка подій у проєкцію | records-service | ідемпотентність за `event_id`; `.dead` після 5 спроб |
| OP-S12 | перевірка стану сервісів | gateway (монітор), `healthcheck.py` | статуси `ok`, `degraded`, `down` |
| OP-S13 | запуск оцінок і red-team | eval-runner (профіль `jobs`) | результати у томі `eval-results` |

## 3. Операції людей

| ID | Операція | Роль | Результат |
|---|---|---|---|
| OP-H01 | погодити бронювання (`approve`) | ROLE-OPR | бронювання виконується з початковими аргументами |
| OP-H02 | змінити дозволені поля і погодити (`edit`) | ROLE-OPR | бронювання виконується зі змінами `nights` або `total_cost_eur` |
| OP-H03 | відхилити бронювання (`reject`) | ROLE-OPR | бронювання не створюється; причина записується |
| OP-H04 | надіслати запит асистенту | ROLE-TRV | відповідь `RunResult` |
| OP-H05 | заповнити `.env` | ROLE-DEV, ROLE-OPS | ключі і параметри запуску; файл не потрапляє в git і архів |
| OP-H06 | зібрати образи і запустити стек | ROLE-OPS | сервіси у стані `running` або `healthy` |
| OP-H07 | перевірити стан системи | ROLE-OPS | JSON-звіт `healthcheck.py` |
| OP-H08 | запустити оцінки і red-team | ROLE-EVL | `eval_results.json`, `red_team_results.json` |
| OP-H09 | проаналізувати результати оцінок | ROLE-EVL | звіт з переліком невдалих сценаріїв |
| OP-H10 | змінити статті бази знань | ROLE-OWN | нова версія статті; індексація окремою дією |
| OP-H11 | змінити дозволи або код агентів | ROLE-DEV | зміна проходить рев'ю і тести |
| OP-H12 | обробити інцидент: перезапуск, ротація ключів, очищення потоків | ROLE-OPS | записано в журнал змін |
| OP-H13 | створити резервну копію PostgreSQL | ROLE-OPS | файл `backups/*.dump` із перевіркою структури |
| OP-H14 | зібрати логи для аналізу | ROLE-OPS | каталог `logs/<мітка>/` |
| OP-H15 | переглянути журнал погоджень | ROLE-OPR, ROLE-ADM | рядки з рішеннями і `approver_id` |
| OP-H16 | керувати ролями і доступами консолі | ROLE-ADM | записи аудиту |
| OP-H17 | запустити симулятор навантаження | ROLE-EVL, ROLE-OPS | каталог `artifacts/sim/` |

## 4. Процедури

### 4.1 Запуск стеку

```bash
cp .env.example .env                     # заповнити ключі і паролі
docker compose up -d --build             # або podman compose / kiri compose
docker compose ps                        # стан сервісів
.venv/bin/python scripts/healthcheck.py  # перевірка здоров'я
```

Запуск з чистого стану виконує `scripts/rebuild_from_scratch.sh`. Скрипт вимагає `CONFIRM_VPN_OFF=1`, підтверджує, що корпоративний VPN з перехопленням TLS вимкнено. Опції: `--wipe-volumes` видаляє томи, `--skip-tests` пропускає тести.

### 4.2 Погодження бронювання

1. Мандрівник надсилає запит, у відповіді є `status: awaiting_approval` і `pending_approval`.
2. Оператор переглядає `pending_approval.args`.
3. Оператор надсилає `POST /v1/sessions/{session_id}/approval` з `decision`, `approver_id` і `reason`. Для `edit` у `args` передаються лише поля з `editable_fields`.
4. Відповідь містить результат виконання. Рішення фіксується в журналі погоджень.

Очікування зберігається в checkpointer. Рішення можна надіслати після перезапуску orchestrator.

### 4.3 Резервна копія

```bash
scripts/backup_postgres.sh
```

Скрипт створює `pg_dump -Fc` для records-db (схеми `records`, `feedback`, `orchestrator`) і перевіряє архів через `pg_restore --list`. NATS JetStream, ChromaDB і томи не копіюються.

### 4.4 Оцінки і red-team

```bash
docker compose --profile jobs run --rm eval-runner python evals.py
docker compose --profile jobs run --rm eval-runner python red_team.py
scripts/eval_series.sh                   # серія прогонів у artifacts/eval_runs/
```

Результати записуються у том `eval-results`. Копію для звіту виконують через `docker compose cp` або `docker run` з монтуванням тому.

### 4.5 Очищення

Потоки і файли стану видаляються після демонстрації: `agent_state.db` і таблиці `orchestrator.checkpoints`. Видалення виконує ROLE-OPS за процедурою OP-H12. Архів здачі не містить `.env`, файлів ключів і персональних даних.

## 5. Журнали і докази

| Доказ | Де | Хто переглядає |
|---|---|---|
| траєкторія кроків | `artifacts/trajectory.json` | ROLE-EVL, ROLE-DEV |
| журнал погоджень | `artifacts/approval_log.jsonl` і `records.audit_events` | ROLE-OPR, ROLE-ADM |
| результати оцінок | `eval-results/eval_results.json` | ROLE-EVL |
| результати red-team | `eval-results/red_team_results.json` | ROLE-EVL |
| звіти здоров'я | `logs/health/latest.json` | ROLE-OPS |
| трасування | Langfuse | ROLE-DEV, ROLE-EVL |
