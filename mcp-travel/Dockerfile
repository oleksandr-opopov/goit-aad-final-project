# mcp-travel: MCP-сервер travel-planner, streamable HTTP на /mcp (K-03). Копіюємо лише потрібні файли.
# RAG (T-105): клієнт ChromaDB ходить до сервісу chroma-db; ONNX-модель ембедингів запікаємо в образ,
# бо контейнер read-only і завантаження під час роботи непередбачуване.
FROM python:3.13-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    MCP_TRANSPORT=streamable-http \
    MCP_HOST=0.0.0.0 \
    MCP_PORT=8200 \
    ANONYMIZED_TELEMETRY=False

RUN useradd --create-home --uid 10001 app
WORKDIR /app

COPY mcp-travel/requirements.txt ./requirements.txt
RUN pip install --no-cache-dir -r requirements.txt

COPY mcp_server.py knowledge_base.py observability.py guardrails.py ./

USER 10001
RUN python -c "from chromadb.utils.embedding_functions import ONNXMiniLM_L6_V2; ONNXMiniLM_L6_V2()(['warmup'])"
EXPOSE 8200
CMD ["python", "mcp_server.py"]
