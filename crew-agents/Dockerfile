# crew-agents: внутрішній REST для researcher-крю (C-CRW, P-10). Non-root, без секретів в образі.
FROM python:3.13-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1

RUN useradd --create-home --uid 10001 app
WORKDIR /srv

COPY crew-agents/requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt

COPY crew-agents/app.py crew-agents/crew_researcher.py crew-agents/crew_quality.py crew-agents/opencode_llm.py ./
COPY observability.py guardrails.py ./

USER app
EXPOSE 8300
CMD ["uvicorn", "app:app", "--host", "0.0.0.0", "--port", "8300"]
