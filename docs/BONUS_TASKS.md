# Бонус BN2: CrewAI-варіант і порівняння (задачі)

Статус: **виконано 2026-12-22** (результати і числа в README §9). Дата старту: 2026-12-22. Основа: Q-09 (варіант b: виконуємо Етап B) і рішення користувача. Вимоги — [REQUIREMENTS](REQUIREMENTS.md) §3.4: BN2.1 (5 балів) і BN2.2 (5 балів). Бонус не впливає на базовий, просунутий і експертний рівні.

**Принцип.** Усі числа — виміряні, не оцінені. Якщо виміряти неможливо, у таблиці стоїть «н/д» з причиною. Жодних вигаданих цифр.

## Критерії приймання

| ID | Вимога | Критерій приймання |
|---|---|---|
| BN2.1 | Той самий кейс у CrewAI; працює; demo-запуск зафіксовано | `mas_crewai.py` запускається, у `artifacts/crewai_demo.txt` вивід трьох запитів (booker, planner, researcher) і одного з HITL |
| BN2.2 | Таблиця LOC, хвилин, токенів, оцінок 1–5 і аналіз | Розділ README §9: таблиця з виміряними числами, рубрика оцінок, аналіз 1–2 сторінки |

## Задачі

| ID | Задача | Дія (що саме зробити) | Результат | Залежить від | Оцінка |
|---|---|---|---|---|---|
| BN2-T1 | Журнал часу (OP-H14) | Записувати в [OPERATIONS](OPERATIONS.md) §8 фактичний час кожного кроку цього бонусу, у хвилинах. Базовий час LangGraph — з git-історії `mas_langgraph.py` (перший і останній коміт) і позначається як оцінка за історією, не як заміряний | рядки журналу, позначка «заміряно» / «з історії» | — | 0.1 год |
| BN2-T2 | Дизайн паритету | Скласти відповідність: вузол LangGraph ↔ крок CrewAI Flow ↔ агент ↔ набір tools ↔ правило allowlist. Той самий набір запитів, що в SC-01…SC-07 і W5b (S2 — бронювання з HITL) | таблиця відповідності в `docs/BONUS_TASKS.md` (розділ «Паритет») | T1 | 0.2 год |
| BN2-T3 | Залежності CrewAI | Встановити `crewai==1.15.54` (та сама версія, що в `crew-agents/requirements.txt`) у корінь `.venv`; додати в `requirements.txt` з `==`; оновити `requirements.lock.txt` | `import crewai` працює в корені; lock оновлено | T1 | 0.1 год |
| BN2-T4 | Реалізація `mas_crewai.py` | Flow з `@router` для supervisor; окремий `Agent`+`Task` (або `Crew`) на кожного агента з власним allowlist; MCP-tools через `mcp` клієнт (streamable-http або stdio, як у `load_all_tools`), обгорнуті в CrewAI-tools; HITL для `book_hotel`: дія не виконується до рішення оператора (approve/edit/reject); `TrajectoryLogger` з `agent_name` (паритет з B1.4); LangSmith-проєкт `fp-travel-crewai` | `mas_crewai.py` | T2, T3 | 1.5 год |
| BN2-T5 | Офлайн-тести | `test_mas_crewai.py`: маршрутизація на scripted LLM, allowlist (відмова для чужого tool), HITL approve / reject / edit. Без мережі (GEN-07) | тести зелені | T4 | 0.4 год |
| BN2-T6 | Демо і live-прогони | Офлайн-демо: три запити (booker, planner, researcher) і один HITL. Live-прогон SC-01…SC-07 з LLM, позначка моделі | `artifacts/crewai_demo.txt`, `artifacts/crewai_eval_results.json` (формат як `eval_results.json`) | T5 | 0.4 год |
| BN2-T7 | Метрики | LOC: `wc -l` для `mas_langgraph.py` і `mas_crewai.py` (код оркестрації кейсу, без тестів і без спільних модулів MCP/guardrails). Хвилини: журнал T1. Токени: сума `total_tokens` LangSmith по корневих запусках SC-01…SC-07 для обох проєктів (`fp-travel-mas` і `fp-travel-crewai`). Оцінки 1–5 за рубрикою нижче | `artifacts/bn2_metrics.json` | T6, T1 | 0.5 год |
| BN2-T8 | Таблиця і аналіз у README | Розділ «9. Бонус BN2: CrewAI і порівняння»: таблиця з числами, рубрика, висновки, обмеження вимірювання (1–2 сторінки) | розділ README §9 | T7 | 0.7 год |
| BN2-T9 | Статуси і архів | Оновити COVERAGE (BN2.1, BN2.2), TASKS (T-701…T-703), Status.md, ASSESSMENT; додати `mas_crewai.py` і `artifacts/bn2_metrics.json` до архіву `HW3_Popov.zip` | статуси і архів | T8 | 0.2 год |

## Рубрика оцінок 1–5 (BN2.2)

Оцінює автор; кожна оцінка має обґрунтування однією фразою.

| Критерій | Що перевіряємо |
|---|---|
| Контроль | наскільки явно керується маршрутизація, стан, зупинка і HITL; чи можна передбачити крок без запуску |
| Debugging | чи видно, який крок і який tool спрацював, чи відтворюється запуск за `thread_id` або за журналом, наскільки зрозумілі помилки |

## Паритет (заповнюється в T2)

| Вузол / крок LangGraph | Крок CrewAI Flow | Агент | Tools | Allowlist |
|---|---|---|---|---|
| `supervisor` (`with_structured_output`) | `@router` з виходом `RouteDecision` | — | — | порожній |
| `planner` | Crew з `Plan` (P&E) | `planner` | `get_weather`, `convert_currency`, `get_city_info`, `calculate`, `search_knowledge` | за `TOOL_PERMISSIONS` |
| `researcher` | Crew з RAG | `researcher` | `search_knowledge` | за `TOOL_PERMISSIONS` |
| `booker` + `booker_gate` | Crew + HITL-шлюз перед `book_hotel` | `booker` | `book_hotel`, `get_city_info`, `search_knowledge` | за `TOOL_PERMISSIONS` |
| `general` | Crew без ризикових tools | `general` | за `TOOL_PERMISSIONS` | за `TOOL_PERMISSIONS` |
| `respond` | фінальний крок Flow | — | — | — |

Усі дозволи беруться з `guardrails.TOOL_PERMISSIONS` без змін: паритет має бути однаковим, інакше порівняння некоректне.
