# Моніторинг здоров'я і сповіщення

Документ описує, як дізнатися, що якийсь сервіс не працює: які endpoints і контейнери перевіряються, як це запускати, які коди виходу, як налаштувати сповіщення і що поки не покрито. Стан перевірено 2026-12-22 на запущеному стеку.

Пов'язані документи: [DATAFLOW.md](DATAFLOW.md) (§5 матриця відмов), [OPERATIONS.md](OPERATIONS.md), [LOGGING.md](LOGGING.md), [CONTAINERS.md](CONTAINERS.md) (healthcheck контейнерів).

---

## 1. Що є зараз

| Механізм | Де | Що дає | Обмеження |
|---|---|---|---|
| Docker `healthcheck` | `compose.yaml`, у 9 з 10 контейнерів | статус `healthy` / `unhealthy` у `docker ps` | немає у `chroma-db`; не видно ззовні без Docker; сповіщень немає |
| Restart-політика | `restart: unless-stopped` | автоматичний перезапуск упалого контейнера | не повідомляє людину |
| `scripts/healthcheck.py` | проєкт | єдина перевірка всіх систем, JSON, коди виходу, файли звітів, опційний webhook | запускається вручну або з розкладу; сповіщення лише через webhook |
| `GET /healthz` | кожен HTTP-сервіс | `{"status": "ok"}` | відповідає, що процес живий, але не перевіряє залежності |

**Сповіщень як окремої системи немає.** Є скрипт, який повертає ненульовий код і (опційно) надсилає webhook при збої. Вибір каналу сповіщень (Telegram, email, PagerDuty тощо) не зроблено, див. Q-30 у [QUESTIONS.md](QUESTIONS.md).

---

## 2. Endpoints і контейнери, що перевіряються

| # | Компонент | Перевірка | Де доступно | Автентифікація | Критичний |
|---|---|---|---|---|---|
| 1 | gateway (публічно) | `GET http://127.0.0.1:8000/healthz` | хост | немає | так |
| 2 | gateway (внутрішньо) | `GET http://gateway:8000/healthz` | мережа `internal` | немає | так |
| 3 | orchestrator | `GET http://orchestrator:8100/healthz` | `internal` | немає | так |
| 4 | mcp-travel | `GET http://mcp-travel:8200/healthz` | `internal` | немає (`/mcp` вимагає токен) | так |
| 5 | crew-agents | `GET http://crew-agents:8300/healthz` | `internal` | немає | ні |
| 6 | partner-mock | `GET http://partner-mock:8400/healthz` | `internal` | немає | ні |
| 7 | records-service | `GET http://records-service:8500/healthz` | `internal` | немає | ні |
| 8 | feedback-service | `GET http://feedback-service:8600/healthz` | `internal` | немає | ні |
| 9 | NATS | `GET http://nats:8222/healthz` | `internal` | немає | так |
| 10 | ChromaDB | `GET http://chroma-db:8000/api/v2/heartbeat` | `internal` | немає | так |
| 11 | PostgreSQL | `pg_isready` у `records-db` | `docker exec` | логін з `.env` (лише в контейнері) | так |
| 12 | контейнери (усі 10) | `docker inspect`: стан і health | хост, Docker | — | за таблицею |
| 13 | наскрізний шлях (SC-01) | `POST /v1/sessions/{id}/messages` через gateway | хост, `X-API-Key` з `.env` | ключ клієнта | так (лише з `--smoke`) |

Перевірки 2–10 виконуються в одноразовому контейнері з образу `fp-mcp-travel:dev` у мережі `internal`. Порти внутрішніх сервісів на хості не відкриваються, тож не треба публікувати їх назовні. Перевірка 1 робиться з хоста, бо тільки gateway має порт `127.0.0.1:8000`.

Порти 8100, 8200, 8300, 8400, 8500, 8600, 8222 **не** опубліковані на хост. Звідси з хоста їх перевірити можна лише через `docker exec` або probe-контейнер.

---

## 3. Запуск

```bash
# звичайна перевірка (без LLM), текстовий звіт
python3 scripts/healthcheck.py

# лише JSON у stdout (для розбору іншими інструментами)
python3 scripts/healthcheck.py --json

# з наскрізним запитом через gateway (викликає LLM, кілька секунд)
python3 scripts/healthcheck.py --smoke
```

Приклад звіту (скорочено):

```text
status: ok (exit 0), checked 2026-12-22T13:19:04+00:00
  OK   fp-travel-gateway-1 container  critical  state=running, health=healthy, restarts=0
  OK   fp-travel-chroma-db-1 container  critical  state=running, health=none, restarts=0
  OK   orchestrator       endpoint   critical  http=200
  OK   postgres           database   critical  127.0.0.1:5432 - accepting connections
```

### Коди виходу

| Код | Значення | Що робити |
|---|---|---|
| `0` | усі перевірки пройшли | нічого |
| `1` | збій некритичного компонента (crew-agents, feedback-service, records-service, partner-mock) | перевірити компонент; система частково працює |
| `2` | збій критичного шляху (gateway, orchestrator, mcp-travel, NATS, ChromaDB, PostgreSQL) | негайно перевірити; запити клієнтів не обробляються |

### Файли звітів

- `logs/health/<UTC-мітка>.json` — звіт кожного запуску;
- `logs/health/latest.json` — останній звіт (для зовнішнього читання).

Звіт містить лише статуси, без токенів і ключів.

---

## 4. Сповіщення

### 4.1. Що відбувається при збої

1. Скрипт завершується з кодом `1` або `2`.
2. Якщо задано `ALERT_WEBHOOK_URL` (в оточенні або в `.env`), надсилається `POST` з JSON:

```json
{"project": "fp-travel", "status": "degraded", "checked_at": "2026-12-22T13:19:18+00:00",
 "failed": ["fp-travel-crew-agents-1", "crew-agents"]}
```

3. У `latest.json` додається поле `alert` зі статусом доставки: `sent http=204`, `failed <тип помилки>` або `not_configured`.

Перевірено: при неіснуючому проєкті (усі критичні збої) і при зупинці crew-agents (некритичний збій) приймач отримав відповідні JSON. Вихідні дані без секретів.

### 4.2. Розклад

Скрипт сам не працює у фоні. Варіанти:

**macOS, cron** (кожні 5 хвилин, лише фіксація у файлі звіту):

```bash
*/5 * * * * cd "/Users/oleksandr.popov/Personal/Neoversity/Autonomous Agent Design/FinalProject" && /usr/bin/python3 scripts/healthcheck.py --json >/dev/null 2>&1
```

**Ручна перевірка з вимогою статусу:**

```bash
python3 scripts/healthcheck.py --json | python3 -c "import sys,json; d=json.load(sys.stdin); print(d['status'])"
```

### 4.3. Канал сповіщень

Поки що підтримується лише webhook. Для продуктивного використання треба вибрати канал (Q-30). Будь-який сервіс, який приймає JSON POST, підходить.

---

## 5. Спостереження ззовні

Мета: бачити здоров'я всіх endpoints із зовнішнього середовища, не заходячи в контейнери.

| Варіант | Статус | Що дає | Що потрібно |
|---|---|---|---|
| Скрипт з хоста за розкладом | працює | повний звіт по всьому стеку | Docker на тому самому хості |
| Публічний `GET /healthz` gateway | працює | живість gateway | нічого; але не перевіряє залежності |
| «Глибокий» `GET /healthz/deep` у gateway (агрегує статуси сервісів) | не реалізовано | один endpoint для зовнішнього моніторингу з повним статусом | зміна Rust-коду gateway і його перевірка; потрібне рішення щодо автентифікації (Q-30) |
| Публікація портів `/healthz` сервісів на `127.0.0.1` | не реалізовано | прямі перевірки кожного сервісу з хоста | зміна `compose.yaml` (додаткові порти); не рекомендовано без рішення щодо мережі |
| Зовнішній uptime-сервіс | не налаштовано | перевірка з інтернету | публічний endpoint (поки немає; див. Q-30) |

---

## 6. Прогалини

| # | Прогалина | Наслідок | Пропозиція |
|---|---|---|---|
| M1 | немає healthcheck у `chroma-db` | Docker не знає стан ChromaDB; скрипт перевіряє heartbeat | додати healthcheck через зовнішній probe або образ з `curl` (образ вендорний, див. CONTAINERS §7) |
| M2 | немає сповіщень за замовчуванням | збій помічають лише при ручному запуску | вибрати канал (Q-30) і налаштувати розклад |
| M3 | немає метрик (latency, помилки за часом) | не видно тенденцій, лише стан зараз | Prometheus-подібний збір або експорт з `trajectory.json` (Q-30) |
| M4 | `--smoke` викликає LLM | має вартість і час (~5 с) | запускати рідко, не з розкладу кожні 5 хв |
| M5 | скрипт потребує Docker CLI і образ `fp-mcp-travel:dev` | на машині без образу внутрішні перевірки не пройдуть | зібрати образ або задати `PROBE_IMAGE` |
| M6 | немає перевірки глибини: `/healthz` не знає, чи працює LLM чи база знань | «ok» не гарантує, що агенти відповідають | покрити це `--smoke` (вже є) або окремим тестовим запитом до `search_knowledge` |
| M7 | немає моніторингу черги NATS (невідправлені події в outbox, dead-letter) | тихий збій доставки подій | додати перевірку `count('pending')` в outbox і `*.dead` у NATS |

---

## 7. Перевірка самого моніторингу

| Сценарій | Очікуваний код | Перевірено |
|---|---|---|
| усе працює | 0 | так, 2026-12-22 |
| зупинено crew-agents (некритичний) | 1, `status: degraded` | так, webhook отримав звіт |
| неіснуючий проєкт (критичні збої) | 2, `status: critical` | так, webhook отримав звіт |
| `--smoke` з робочим стеком (VPN вимкнено) | 0 | так, 2026-12-22: SC-01 `completed`, `get_weather`, 3582 мс |
| `--smoke` з увімкненим VPN | 2 | так, 2026-12-22: `503 orchestrator_unavailable` через TLS-перехоплення; див. OPERATIONS §12 і Q-32 |
