# mcp-travel: MCP-сервер travel-planner, streamable HTTP на /mcp (K-03). Копіюємо лише mcp_server.py.
FROM python:3.13-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    MCP_TRANSPORT=streamable-http \
    MCP_HOST=0.0.0.0 \
    MCP_PORT=8200

RUN useradd --create-home --uid 10001 app
WORKDIR /app

COPY mcp-travel/requirements.txt ./requirements.txt
RUN pip install --no-cache-dir -r requirements.txt

COPY mcp_server.py ./

USER 10001
EXPOSE 8200
CMD ["python", "mcp_server.py"]
