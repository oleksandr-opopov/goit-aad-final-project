# Status: HW3 мультиагентна система (подорожі, Шенген)

Дата звіту: 2026-12-22. Стан перевірено у репозиторії та в Kiri, а не з пам'яті.

## 1. Підсумок

- Локальний стек `fp-travel` (Kiri) піднятий: 9 сервісів, усі `healthy`.
- Приймання W5b пройдено: S2 (бронювання з погодженням), S3 (верифікація у партнера), S4 (оцінка відгуку, блокування ін'єкції).
- K-VER-01…15 перевірено. Дві перевірки з уточненнями: K-VER-12 (розібрано, §17 і §20) і K-VER-13 (`up` на Podman не виконано: диск VM заповнений, §21).
- Усі зміни закомічено локально, без push. Робоче дерево чисте.

## 2. Що зроблено і результат

| Блок | Що зроблено | Результат | Доказ |
|---|---|---|---|
| Перейменування | Префікс `hw3` → `fp`: compose `fp-travel`, образи `fp-*:dev`, крейт `fp-shared`, БД `fp`, LangSmith `fp-travel-mas` | ✅ код і конфіги очищені; Rust-крейти збираються з `--locked` | `git show 3186a5f` |
| `shared/` (Rust) | Конверт події, JetStream-шина, Bearer | ✅ 2 тести | `cargo test` |
| `partner-mock/` (Rust) | Idempotent бронювання, події оплати, стани замовлення/кроків/відстеження | ✅ 5 тестів; ✅ у Kiri | `cargo test`, S2 |
| `records-service/` (Rust) | Споживачі TRAVEL/QUALITY, дедуплікація, dead-letter, GET бронювання | ✅ у Kiri (бронювання, платежі, верифікація); ✅ інтеграційний тест ідемпотентності проти PostgreSQL | S2, `records.payments`, `tests/apply.rs` |
| `feedback-service/` (Rust) | Відгук, `quality_pending`, оцінка через crew | ✅ 1 тест; ✅ у Kiri (оцінка 5) | S4 |
| `crew-agents` | `/internal/v1/crew/quality` (analyst + arbiter, JSON, 503 без вигадування) | ✅ 5 тестів (на момент запуску); ✅ у Kiri | S4 |
| `gateway` | `POST /v1/feedback` (X-API-Key, input guard, PII) | ✅ 17 тестів (9 unit + 8 integration); ✅ у Kiri | S4, інʼєкція → 422 |
| `orchestrator` | `booking.requested`/`confirmed`, детермінована верифікація, `request_id` | ✅ 4 офлайн-тести; ✅ у Kiri | S2, S3 |
| `mcp-travel` | `book_hotel` через partner-mock (`PARTNER_MOCK_URL`) | ✅ у Kiri | S2 |
| ChromaDB (`chroma-db`, T-105) | RAG через ChromaDB, 10 англомовних документів, ідемпотентний ingest, поріг 0.72 | ✅ у Kiri; SC 7/7 | `test_knowledge_base.py`, CONTAINERS §15 |
| `compose.yaml` | nats, records-db (init-скрипт ролей), records, feedback, partner-mock | ✅ піднято, `healthy` | `kiri ps` |
| NATS → records | Подія оплати від partner-mock доходить до `records.payments` | ✅ | `BK-…:payment:1`, `paid` |
| S2 | Бронювання: `awaiting_approval` → approve → `completed`, відповідь з підсумком верифікації | ✅ | `w5b_flows.sh` |
| S3 | Верифікація: 4 кроки `ok` у `records.verification_events`; статус `active` у partner-mock | ✅ | S2, `GET tracking` |
| S4 | Відгук оцінено (5), ін'єкція заблокована (422) | ✅ | `POST /v1/feedback` |
| K-VER-01…05, 07, 15 | Health, internal ports закриті, read-only, Bearer, API-ключ | ✅ | `CONTAINERS.md` §13 |
| K-VER-06 | `CapEff: 0` у gateway | ✅ | `grep Cap /proc/1/status` |
| K-VER-08 | Погода, `agent_state.db` у томі | ✅ | HTTP 200, `get_weather` |
| K-VER-09 | HITL approve, запис у `approval_log` | ✅ | `approver_id: kver-ops` |
| K-VER-10 | kill/restart orchestrator, `pending_approval` той самий | ✅ | порівняно побайтно |
| K-VER-11 | gateway без Python, orchestrator без chromadb | ✅ | `pip list` |
| K-VER-12 | Скан образу `fp-gateway:dev` | ✅ 1046 → 194 після рантайму на debian:trixie-slim | `artifacts/scan/gateway.json`, `gateway_slim2.json` |
| K-VER-13 | `config` на Kiri і Podman; `up` на Podman | ◐ `config` rc=0; `up` заблоковано місцем на диску VM | §21 |
| K-VER-14 | Запис у `/data/state` (UID 10001), `kiri compose cp` | ✅ | копія `agent_state.db` |
| Діагностика | `crew-agents/Dockerfile` не копіював `crew_quality.py` | ✅ виправлено | `3186a5f` |
| Діагностика | `.dockerignore` не виключав `crew-agents/.venv` (195 МБ у build context) | ✅ виправлено | `3186a5f` |
| Діагностика | Заповнений диск macOS і read-only VM Kiri | ✅ відновлено `kiri engine restart` | `OPERATIONS.md` §11 |
| Діагностика | Zscaler TLS блокував LLM з контейнерів | ✅ не потрібен при вимкненому VPN; порядок CA задокументовано | `OPERATIONS.md` §11 |

## 3. Тести

| Набір | Результат | Примітка |
|---|---|---|
| Корінь (`pytest`) | 113 passed | 4 тести booking-інтеграцій, 3 тести вибору цілі оцінок, 4 тести ChromaDB |
| `shared` (Rust) | 2 passed | |
| `gateway` (Rust) | 17 passed | 9 unit + 8 integration |
| `partner-mock` (Rust) | 5 passed | |
| `feedback-service` (Rust) | 1 passed | |
| `records-service` (Rust) | 1 інтеграційний (`--ignored`, потрібна PostgreSQL) | повтор події не змінює БД; пройдено проти PostgreSQL 16 |
| `crew-agents` (Python) | 13 passed (останній запуск до видалення venv) | venv `crew-agents/.venv` видалено за дозволом; для повторного запуску потрібно відновити venv через `uv` |

## 4. Коміти (локально, без push)

| Хеш | Зміст |
|---|---|
| `dd47199` | W4 red-team (попередній стан) |
| `b8b7d50` | W5: результати K-VER у Kiri, рішення щодо gateway |
| `bf6a282` | W5: мікросервіси в compose |
| `3186a5f` | W5b частково: records, feedback, partner-mock, NATS, Postgres; префікс `fp` |
| `92b0f70` | docs: W5b перевірено у Kiri з вимкненим VPN |
| `f7d5e1d` | docs: K-VER-01…15 у fp-travel; `artifacts/scan/` в `.gitignore` |

## 5. Відхилення від TZ

- Верифікація в orchestrator детермінована, без крю CrewAI (TZ §5).
- `approval_log`, trips і trajectories не переносяться в records.
- Gateway і Rust-сервіси: базовий образ `rust:1.100-slim` замість bookworm (glibc).
- ChromaDB не входить у W5b (див. §6). `eval-runner` додано пізніше (K-12, див. CONTAINERS §14).
- Імена префіксів: `fp` замість `hw3`. Слово «HW3» у назві роботи, README і `HW3_<Прізвище>.zip` лишилось, бо це назва, а не префікс.

## 6. Залишилось

**Зроблено 2026-12-22 (доробки після W5b):**
- RES-13 / RT-04: повтор ризикового виклику в одній відповіді блокується до repeat-зупинки; тест і живий RT-04 (з першої спроби).
- S2.1 флейк: перший крок бронювання вимагає виклику інструмента (`tool_choice=required`). Після змін W5b 10 з 10 прогонів 7/7; до змін 2 збої S2.1 у 16 прогонах.
- Outbox для подій бронювання (`event_outbox.py`) з релеєм; релей відгуків у feedback-service для `event_pending` і `quality_pending`.
- records-service: 5 unit-тестів без БД; feedback-релей: 3 інтеграційні тести на тимчасовій PostgreSQL 16.
- K-VER-12: скан розібрано (CONTAINERS §17, §20). Рантайм gateway на debian:trixie-slim з ca-certificates; healthcheck вбудований; 1046 → 194 знахідки, компіляторів немає.
- T-603: lock-файл кореня (125 пакетів), digest базових образів, виправлено дрейф venv (anyio/trio) у тесті MCP.
- Red-team 6/6; eval SC 7/7; W5b 7/7.
- Gateway на debian:trixie-slim з ca-certificates: 1046 → 194 знахідки, компіляторів немає (CONTAINERS §20).

**Потребує вашого рішення або дозволу:**
1. **K-VER-13 на Podman.** Образи `debian:trixie-slim` і `nats:2.10-alpine` уже є в Podman. `rust:1.100-slim` і `chromadb/chroma:1.5.9` не завантажуються: диск VM `podman-machine-applehv` заповнений (383 МБ вільно з 23 ГБ). Варіанти: видалити чужі образи або контейнери (зокрема 15+ зупинених з інших проектів, §21 CONTAINERS) або збільшити диск VM (`podman machine set --disk-size`, потребує зупинки VM). Потрібне рішення.
2. **T-604: пакування `HW3_<Прізвище>.zip`.** Потрібне прізвище.
3. Тестова сесія `kver10-…` у `awaiting_approval`: закрити відхиленням чи залишити.
4. Старі томи `hw3-travel_*`: видалити можна після вашого рішення (деструктивна дія).
5. Обидва ключі LangSmith були в чаті: варто перевипустити.

**Відкладено / обмеження:**
- BN2 (бонус: `mas_crewai.py`, порівняння метрик) — не виконано, T-701…T-703 лишаються відкритими.
- Повтор після збою між публікацією і записом статусу може дати дубль події з новим `event_id` (RES-14).
- NATS без автентифікації на рівні шини (лише мережева ізоляція).
- Немає CI: тести запускаються вручну; інтеграційні тести records і feedback потребують PostgreSQL.
- T-602 (звірка docs з кодом) і T-605 (фінальна перевірка) лишаються відкритими.

## 7. Стан інфраструктури

- Стек `fp-travel`: 9 контейнерів `healthy`, запущені.
- Тома: `hw3-travel_*` (старі) і `fp-travel_*` (поточні).
- Скан: `artifacts/scan/gateway.json` (не комітиться).
- `.env` містить згенеровані `RECORDS_DB_PASSWORD` і `FEEDBACK_DB_PASSWORD`; значення не виводились і не комітяться.
