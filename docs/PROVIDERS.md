# Зовнішні провайдери і залежності

Документ перелічує зовнішні сервіси, від яких залежить система, їхню роль, налаштування, мережевий доступ і поведінку при недоступності. Мережі: [DATAFLOW.md](DATAFLOW.md) §1. Безпека: [SECURITY.md](SECURITY.md).

## 1. Перелік

| Провайдер | Роль | Хто звертається | Мережа | Ключ |
|---|---|---|---|---|
| OpenCode Go (LLM) | основна мовна модель для всіх агентів і крю | orchestrator, crew-agents, eval-runner | `egress` | `OPENCODE_API_KEY` |
| Google Gemini (LLM) | альтернативний провайдер (`LLM_PROVIDER=gemini`) | orchestrator | `egress` | `GOOGLE_API_KEY` |
| Open-Meteo | дані погоди і геокодування міст | weather-service | `egress` | ключ не потрібен |
| Langfuse (self-hosted) | трасування агентів | orchestrator, crew-agents, mcp-travel, eval-runner | `obs` і `obs-data` | `LANGFUSE_PUBLIC_KEY`, `LANGFUSE_SECRET_KEY` |
| LangSmith | додаткове трасування, вимкнене за замовчуванням | orchestrator | `egress` | `LANGSMITH_API_KEY` |
| ChromaDB | векторна база знань | mcp-travel | `internal` | немає |
| NATS JetStream | шина подій | orchestrator, partner-mock, feedback-service, records-service | `internal` | немає |
| PostgreSQL 16 | основні дані і стан потоків | records-service, feedback-service, orchestrator | `internal` | паролі ролей служб |

Партнер бронювань (partner-mock) є власним компонентом системи, а не зовнішнім сервісом.

## 2. LLM: OpenCode Go

- Endpoint OpenAI-сумісний. Модель задається змінною `OPENCODE_GO_MODEL` (за замовчуванням `claude-haiku-5-5`).
- Вибір моделі виконано за результатами оцінок SC-01…SC-07 і red-team RT-01…RT-06. Усі агенти використовують одну модель.
- Для запитів до OpenCode Go клієнт передає заголовок сесії `x-opencode-session`. Без нього провайдер відповідає помилкою 400.
- Адаптер `OpenCodeLLM` у `crew-agents/opencode_llm.py` виконує виклики інструментів у нативному форматі CrewAI.
- Якщо мережа має корпоративний TLS-проксі, шлях до CA-файлу задається в `OPENCODE_CA_BUNDLE`. Файл монтується в контейнери, яким потрібен доступ до провайдера.

## 3. LLM: Google Gemini

Альтернативний провайдер включається змінною `LLM_PROVIDER=gemini` з моделлю `GEMINI_MODEL` (за замовчуванням `gemini-2.5-flash`). Ключ задається в `GOOGLE_API_KEY`. Основна конфігурація, оцінки і звіти виконані з OpenCode Go.

## 4. Погода: Open-Meteo

weather-service звертається до `geocoding-api.open-meteo.com` для визначення координат міста і до `api.open-meteo.com` для прогнозу. Ключ не потрібен. Відповіді кешуються 15 хвилин. Якщо джерело недоступне, сервіс повертає помилку і не підставляє значення за замовчуванням.

## 5. Мережевий доступ і TLS

- Сервіси `orchestrator`, `crew-agents`, `eval-runner` і `weather-service` підключені до мережі `egress` і мають вихід до HTTPS-провайдерів.
- Живі прогони (LLM) вимагають, щоб TLS-з'єднання з провайдером не перехоплювалося проксі. Якщо на хості увімкнено корпоративний VPN з перехопленням TLS, LLM-виклики завершуються помилкою TLS або статусом `503 orchestrator_unavailable`. У такому разі VPN вимикається перед прогоном.
- Перевірка без LLM (`scripts/healthcheck.py` без `--smoke`) працює незалежно від VPN.

## 6. Поведінка при недоступності

| Провайдер | Поведінка системи |
|---|---|
| LLM | запит завершується з `stop_reason: error` або `timeout`; без вигаданих відповідей |
| Open-Meteo | `get_weather` повертає помилку; агент повідомляє, що дані недоступні |
| Langfuse | трасування пропускається; обробка запитів не зупиняється |
| ChromaDB | `search_knowledge` повертає `kb_unavailable`; researcher відповідає без документів |
| NATS | події лишаються в outbox і доставляються після відновлення |
| PostgreSQL | сервіси не стартують або повертають помилку; стан не втрачається після відновлення |
