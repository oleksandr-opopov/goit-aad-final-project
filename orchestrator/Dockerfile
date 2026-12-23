# orchestrator: LangGraph MAS і внутрішній REST (K-02). Контекст — корінь; копіюємо лише потрібні файли (ARCH-13).
FROM python:3.13-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PYTHONPATH=/app

RUN useradd --create-home --uid 10001 app \
    && mkdir -p /data/state /data/artifacts \
    && chown -R 10001:10001 /data
WORKDIR /app

COPY orchestrator/requirements.txt ./requirements.txt
RUN pip install --no-cache-dir -r requirements.txt

COPY orchestrator/app.py ./orchestrator/app.py
COPY mas_langgraph.py hitl.py guardrails.py trajectory_logger.py observability.py \
     tools_legacy.py gateway_pipeline.py crew_client.py tls.py booking_integrations.py event_outbox.py audit_sink.py checkpointing.py trajectory_store.py ./

USER 10001
EXPOSE 8100
CMD ["uvicorn", "--factory", "orchestrator.app:create_app_from_env", "--host", "0.0.0.0", "--port", "8100"]
