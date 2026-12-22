# eval-runner: одноразовий job оцінок (T-508) — SC-01…SC-07 і red-team RT-01…RT-06 через MCP і crew за HTTP.
# Запуск: `kiri compose -p fp-travel --profile jobs run --rm eval-runner` (за замовчуванням evals.py);
# red-team: `... run --rm eval-runner python red_team.py`. Контекст — корінь; лише потрібні файли (ARCH-13).
FROM python:3.13-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PYTHONPATH=/app \
    EVAL_TARGET=compose

RUN useradd --create-home --uid 10001 app \
    && mkdir -p /app/artifacts \
    && chown -R 10001:10001 /app/artifacts
WORKDIR /app

COPY eval-runner/requirements.txt ./requirements.txt
RUN pip install --no-cache-dir -r requirements.txt

COPY evals.py red_team.py demo_mas.py gateway_pipeline.py services.py mas_langgraph.py hitl.py \
     guardrails.py observability.py tls.py trajectory_logger.py tools_legacy.py crew_client.py eval_w5b.py ./

USER 10001
CMD ["python", "evals.py"]
