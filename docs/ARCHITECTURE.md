# Архітектура

Вимоги до архітектури (ARCH-xx), компоненти, вид контейнерів, граф LangGraph, стан, потоки, якість, рішення і обмеження. Протоколи: [PROTOCOLS.md](PROTOCOLS.md). Контейнери: [CONTAINERS.md](CONTAINERS.md). Безпека: [SECURITY.md](SECURITY.md).

## 1. Вимоги до архітектури

| ID | Вимога | Походження |
|---|---|---|
| ARCH-01 | MAS — LangGraph `StateGraph` із supervisor і ≥3 агентами (у плані 4) | B1.1 |
| ARCH-02 | Кожна ризикова дія проходить через `approval_gate` з `interrupt` | A4.5, OP-A07 |
| ARCH-03 | Стан потоку зберігається в SQLite за `thread_id`; відновлюється після рестарту | B1.3 |
| ARCH-04 | Доменні дані й дії доступні агентам тільки через MCP-сервер (включно з RAG) | B3.5 |
| ARCH-05 | Guardrails на двох межах: вхід у систему (gateway) і всередині графа (orchestrator) | A4.1–A4.4 |
| ARCH-06 | Кожен крок у трасі має `agent_name`; PII маскується до запису | B1.4, SEC-06 |
| ARCH-07 | Ліміти на агента і на запит | NFR-01 |
| ARCH-08 | Один екземпляр оркестратора на один SQLite-файл; паралельний запит до того самого потоку відхиляється (409) | обмеження SQLite |
| ARCH-09 | Контейнери non-root, файлова система лише для читання, оркестратор і MCP у внутрішній мережі | USR-03, SEC-10, SEC-11 |
| ARCH-10 | Відмова MCP не дає вигаданих даних: агент повідомляє про недоступність | AGENTS §9 |
| ARCH-11 | Спостережуваність: trace у LangSmith і `trajectory.json` | E5.1, NFR-04 |
| ARCH-12 | Тести офлайн: scripted LLM і мок MCP, без мережі | NFR-03 |
| ARCH-13 | Образи мають явні списки файлів (`COPY`) і окремі залежності, щоб зменшити поверхню атаки | SEC-12 |

## 2. Компоненти

| ID | Компонент | Тип | Відповідальність | Залежить від |
|---|---|---|---|---|
| C-GW | gateway (`services/gateway.py`) | REST-сервіс, FastAPI | API-ключ, input guard, rate limit, output guard, проксі до оркестратора | C-ORC |
| C-ORC | orchestrator (`services/orchestrator.py`, `mas_langgraph.py`) | REST-сервіс + LangGraph | MAS, checkpointer, HITL, tool guard, trajectory | C-MCP, C-LLM, C-LS, C-SQL |
| C-MCP | travel-mcp (`mcp_server.py`, `tools_legacy.py`) | MCP-сервер, streamable HTTP | tools, resources, prompts, RAG | C-CHR |
| C-EVL | eval-runner (`evals.py`, `red_team.py`) | задача (job) | прогони сценаріїв і атак проти C-GW | C-GW |
| C-LLM | LLM-провайдер (OpenCode Go, Gemini) | зовнішній | генерація, structured output | — |
| C-LS | LangSmith | зовнішній | трасування | — |
| C-SQL | `agent_state.db` | сховище | checkpoints потоків | — |
| C-CHR | `chroma_db/` | сховище | векторний індекс KB | — |
| C-ART | `artifacts/` | сховище | `trajectory.json`, `approval_log`, звіти | — |

## 3. Вид контейнерів

```
  Клієнт (curl / CLI)
        │  REST /v1, X-API-Key                              межа TB-1
        ▼
  ┌──────────── мережа edge ─────────────────────────────┐
  │ gateway :8000   input guard · rate limit · output    │
  └──────────────┬───────────────────────────────────────┘
                 │  REST /internal, Bearer SERVICE_TOKEN       межа TB-2
  ┌──────────────┴──────── мережа internal (ізольована) ────────┐
  │ orchestrator :8100   LangGraph MAS · HITL · tool guard      │──► LLM (HTTPS)      TB-4
  │        │             trajectory                            │──► LangSmith (HTTPS) TB-4
  │        │ volume agent-state (agent_state.db)              │
  │        │  MCP streamable HTTP /mcp, Bearer                 межа TB-3
  │        ▼                                                  │
  │ travel-mcp :8200   tools · resources · prompts            │
  │        │ volume kb-data (chroma_db)                       │
  │ eval-runner (job, профіль jobs) ──► gateway              │
  └───────────────────────────────────────────────────────────┘
```

Порти публікує лише gateway (8000). Оркестратор і MCP доступні тільки з внутрішньої мережі.

## 4. Граф LangGraph

```
START ─► supervisor ──┬──► planner ──► executor ──┬─(tool_calls)──► guard ──► tools ──► replanner ──┬─(continue/replan)──► executor
                      │                           │                                                └─(finish / кроки вичерпано)──► respond ─► END
                      │                           └─(без tool_calls)──────────────────────────────────────────────────────► replanner
                      │
                      ├──► booker ──► agent ──┬─(tool_calls)──► guard ──┬─(book_hotel)──► approval_gate ──► tools ──► agent
                      │                       │                         └─(інші)────────────────────────────► tools ──► agent
                      │                       └─(без tool_calls)──► respond ─► END
                      │
                      ├──► researcher ──► agent ⇄ (guard → tools) ──► respond ─► END
                      │
                      └──► general ──► agent ⇄ (guard → tools) ──► respond ─► END
```

**Умовні ребра.**
- `supervisor` → один із чотирьох вузлів за `RouteDecision.action`.
- `agent` → `guard` (якщо є tool_calls) або `respond`.
- `guard` → `approval_gate` (лише для `RISKY_TOOLS`) або `tools`.
- `replanner` → `executor` (`continue`, `replan`) або `respond` (`finish`, або план вичерпано).

**Обмеження виконання.** `recursion_limit=60`. Ліміти `max_steps`, `timeout`, `max_repeats` — у `SafetyConfig` (ДЗ1).

## 5. Стан (MASState)

| Поле | Тип | Хто оновлює | Призначення |
|---|---|---|---|
| `messages` | list (reducer `add_messages`) | всі агенти | історія розмови, оновлення за ID |
| `user_input` | str | вхід | текст запиту, очищений input guard |
| `thread_id` | str | вхід | ключ потоку |
| `current_agent` | str | supervisor | агент, що обробляє запит |
| `route_reason` | str | supervisor | причина маршруту (трасування) |
| `plan` | list[str] | planner, replanner | кроки плану, до 5 |
| `current_step` | int | executor | індекс поточного кроку |
| `results` | list[str] | executor | результати кроків |
| `pending_calls` | list[dict] | guard | tool calls, що чекають виконання або рішення |
| `pending_approval` | bool | approval_gate | очікування оператора |
| `approval_log` | list[dict] (`operator.add`) | approval_gate | аудит рішень оператора |
| `step_count` | int | кожен виклик LLM | ліміт `max_steps` |
| `trajectory` | list[dict] (`operator.add`) | кожен вузол | журнал кроків з `agent_name` |
| `guard_events` | list[dict] (`operator.add`) | guard-и | блокування, маскування, відмови |
| `final_answer` | dict \| None | respond | `FinalAnswer` |
| `completed` | bool | respond | завершення запиту |

Тип: `TypedDict` з анотаціями reducer-ів (як у ДЗ1 і ДЗ2).

## 6. Потоки

### 6.1 Звичайний запит (SC-01: погода)
1. Клієнт → `POST /v1/sessions/{id}/messages`.
2. gateway: перевірка `X-API-Key`, rate limit (SYS-RL), input guard (SYS-IG).
3. gateway → оркестратор `POST /internal/v1/threads/{id}/messages`.
4. `supervisor` → `general`.
5. `general`: LLM викликає `get_weather` через MCP. Guard дозволяє (allowlist).
6. `respond` формує відповідь. Оркестратор повертає `completed`.
7. gateway: output guard маскує PII, відповідь клієнту.
8. `trajectory.json` містить кроки з `agent_name`.

### 6.2 HITL: approve, edit, reject (SC-05)
1. `booker` пропонує `book_hotel`. Guard: інструмент дозволений `booker`.
2. `approval_gate`: `interrupt(payload)`. Граф зупинено, checkpoint записано.
3. Оркестратор повертає `awaiting_approval` з `pending_approval` (tool, args, editable_fields).
4. Оператор: `POST /v1/sessions/{id}/approval` з рішенням і `approver_id`.
5. gateway → оркестратор `POST …/resume` → `Command(resume=decision)`.
6. Рішення:
   - **approve:** `tools` виконує `book_hotel` з початковими аргументами.
   - **edit:** лише поля з `editable_fields` (`check_in`, `nights`, `total_cost`). Якщо змінено `nights` без `total_cost`, сума перераховується за ціною за ніч (ДЗ2, `recalculated`).
   - **reject:** інструмент не виконується; у результат пишеться відмова; повторного виклику немає.
7. Запис у `approval_log` (timestamp, approver_id, decision, args_before, args_after, ignored_fields).
8. `respond` → `completed`.

### 6.3 Рестарт оркестратора під час очікування (B1.3, T-507)
1. Потік у стані `awaiting_approval`. Checkpoint у volume `agent-state`.
2. Оркестратор зупинено і піднято знову.
3. `GET /internal/v1/threads/{id}` повертає `awaiting_approval` з тим самим payload.
4. Оператор надсилає рішення; виконання продовжується з checkpoint.

### 6.4 Відмова MCP
1. Виклик tool → транспорт недоступний.
2. Адаптер `langchain-mcp-adapters` піднімає виняток для транспортних помилок (README: лише помилки виконання tool повертаються моделі як `ToolMessage`).
3. Вузол `tools` перехоплює виняток і повертає `ToolMessage` з текстом «інструмент тимчасово недоступний».
4. Агент відповідає про недоступність і не вигадує дані (ARCH-10).

## 7. Якість і ліміти

| Атрибут | Ціль | Спосіб |
|---|---|---|
| Латентність | медіана ≤ 15 с без HITL (NFR-02) | Haiku; короткі промпти; мінімум зайвих викликів LLM |
| Відновлюваність | pending approval переживає рестарт контейнера | checkpoint у volume (ARCH-03) |
| Безпека | див. SECURITY.md | guards, allowlist, HITL, мережі, non-root |
| Масштабування | один екземпляр оркестратора | SQLite і локальний rate limiter (RES-04); перехід на PostgreSQL і спільний лічильник — розширення |
| Спостережуваність | trace і `trajectory.json` | LangSmith; JSON з `agent_name` |
| Тестованість | офлайн | scripted LLM, мок MCP (ARCH-12) |

## 8. Рішення архітектури

| ID | Рішення | Альтернатива | Чому |
|---|---|---|---|
| AD-01 | LangGraph з supervisor | окремі процеси-агенти з чергами | ТЗ; простіше відлагоджувати; один граф і один checkpoint |
| AD-02 | Checkpoint у SQLite | PostgreSQL | ТЗ; один оркестратор; немає зайвого сервісу |
| AD-03 | MCP для доменних tools | REST-інструменти напряму | ТЗ; стандартний контракт; ізоляція залежностей (ASI04) |
| AD-04 | Guardrails на gateway і в оркестраторі | один шар | gateway захищає від зовнішнього вводу; оркестратор від рішень LLM |
| AD-05 | HITL через `interrupt` | окремий сервіс погодження | ДЗ2; жодна дія не виконується без resume |
| AD-06 | Chroma всередині travel-mcp | окремий Chroma-сервер | менше сервісів; індекс малий |
| AD-07 | Оркестратор і агенти в одному сервісі | окремий сервіс на агента | агенти мають спільний граф і state; розбиття дало б накладні виклики без вигоди на обсязі ТЗ |

## 9. Обмеження

- Один оркестратор і один SQLite-файл (ARCH-08).
- Rate limiter у пам'яті gateway: скидається при рестарті і не спільний між репліками (RES-04).
- Handoff лише між ходами одного потоку (AGENTS §12); всередині ходу його немає.
- Дані бронювань у пам'яті `travel-mcp`: скидаються при рестарті контейнера.
- Повторні спроби MCP-запитів — лише те, що підтримує клієнт адаптера (звірити при T-211).
