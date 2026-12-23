"""MCP-сервер планування подорожей (B3.1–B3.3).

Tools повертають словник {"status": "ok", "data": ...} або {"status": "error", "error": ...}.
Дані — детерміновані заглушки; справжні партнерські API з'являться з partner-mock (W5).
"""

import asyncio
import hmac
import logging
import os
import re
import uuid
from typing import Annotated

import httpx
from mcp.server.fastmcp import FastMCP
from pydantic import Field

from guardrails import mask_pii
from knowledge_base import COLLECTION, DOCS, MAX_DISTANCE, list_documents as kb_list_documents, search as kb_search, sync as kb_sync
from observability import configure as configure_observability, trace

# Логи йдуть у stderr: у режимі stdio stdout зайнятий протоколом MCP, тож туди не пишемо.
log = logging.getLogger("mcp_server")
_SAFE_ID = re.compile(r"[A-Za-z0-9_.-]{1,64}")

# Код помилки "kb_unavailable": клієнт tool бачить його в полі "error" (поле "status" = "error").
KB_UNAVAILABLE = "kb_unavailable"

mcp = FastMCP("travel-planner")

RATES_TO_EUR = {"EUR": 1.0, "USD": 0.92, "GBP": 1.17, "UAH": 0.023, "PLN": 0.23}
# weather-service (обгортка Open-Meteo) у внутрішній мережі; реальні дані, без заглушок.
WEATHER_URL = os.getenv("WEATHER_URL", "http://weather-service:8700")
WEATHER_UNAVAILABLE = "погода тимчасово недоступна"
RECORDS_URL = os.getenv("RECORDS_SERVICE_URL", "http://records-service:8500")
CITY_INFO = {
    "paris": "Столиця Франції; ціла зона Шенгену.",
    "rome": "Столиця Італії; ціла зона Шенгену.",
    "berlin": "Столиця Німеччини; ціла зона Шенгену.",
}


def _log_search(query: str, results: list[dict], source: str) -> None:
    """Журнал пошуків бази знань у records: звідси статистика. Текст запиту маскуємо; збій журналу не ламає пошук."""
    masked, _ = mask_pii(query)
    distances = [r["distance"] for r in results]
    payload = {
        "query": masked,
        "hits": len(results),
        "top_distance": min(distances) if distances else None,
        "doc_ids": [r["doc_id"] for r in results][:10],
        "source": source,
    }
    try:
        httpx.post(f"{RECORDS_URL}/internal/v1/kb/searches", json=payload,
                   headers={"Authorization": f"Bearer {os.getenv('SERVICE_TOKEN', '')}"}, timeout=1.5)
    except httpx.HTTPError:
        log.warning("журнал пошуку не записано: records недоступний")


def _clean_city(city: str) -> str:
    value = city.strip().lower()
    if not value or len(value) > 80:
        raise ValueError("місто має бути непорожнім рядком до 80 символів")
    return value


async def _weather_lookup(city: str) -> tuple[int, dict]:
    """Запит до weather-service з Bearer SERVICE_TOKEN. Окремою функцією, щоб її можна було підмінити в тестах."""
    token = os.getenv("SERVICE_TOKEN", "")
    async with httpx.AsyncClient(timeout=6.0) as client:
        r = await client.get(f"{WEATHER_URL}/internal/v1/weather", params={"city": city},
                             headers={"Authorization": f"Bearer {token}"})
    return r.status_code, r.json()


@mcp.tool()
@trace("mcp.get_weather", "tool")
async def get_weather(
    city: Annotated[str, Field(description="Назва міста англійською")],
) -> dict:
    """Повертає поточну погоду для міста: реальні дані Open-Meteo через weather-service."""
    try:
        _clean_city(city)
    except ValueError as exc:
        return {"status": "error", "error": str(exc)}
    try:
        status, body = await _weather_lookup(city.strip())
    except (httpx.HTTPError, ValueError):
        return {"status": "error", "error": WEATHER_UNAVAILABLE}
    if status == 200:
        d = body["data"]
        forecast = f"{d['condition']}, {d['temperature_c']}°C, вітер {d['wind_kmh']} км/год"
        return {"status": "ok", "data": {**d, "forecast": forecast}}
    if status == 404:
        return {"status": "error", "error": f"немає даних про погоду для {city}"}
    return {"status": "error", "error": WEATHER_UNAVAILABLE}


@mcp.tool()
@trace("mcp.convert_currency", "tool")
def convert_currency(
    amount: Annotated[float, Field(gt=0, description="Сума, більша за нуль")],
    from_code: Annotated[str, Field(min_length=3, max_length=3, description="Код валюти, напр. USD")],
    to_code: Annotated[str, Field(min_length=3, max_length=3, description="Код валюти, напр. EUR")],
) -> dict:
    """Конвертує суму між валютами за орієнтовним курсом через EUR."""
    try:
        src, dst = from_code.upper(), to_code.upper()
        if src not in RATES_TO_EUR or dst not in RATES_TO_EUR:
            return {"status": "error", "error": "непідтримувана валюта"}
        converted = amount * RATES_TO_EUR[src] / RATES_TO_EUR[dst]
        return {"status": "ok", "data": {"amount": round(converted, 2), "currency": dst}}
    except (TypeError, ValueError) as exc:
        return {"status": "error", "error": str(exc)}


@mcp.tool()
@trace("mcp.get_city_info", "tool")
def get_city_info(
    city: Annotated[str, Field(description="Назва міста англійською")],
) -> dict:
    """Повертає коротку довідку про місто та його статус у Шенгені."""
    try:
        key = _clean_city(city)
        if key not in CITY_INFO:
            return {"status": "error", "error": f"немає довідки про {city}"}
        return {"status": "ok", "data": {"city": city, "info": CITY_INFO[key]}}
    except ValueError as exc:
        return {"status": "error", "error": str(exc)}


@mcp.tool()
@trace("mcp.search_knowledge", "tool")
def search_knowledge(
    query: Annotated[str, Field(min_length=2, max_length=300, description="Запит англійською")],
    top_k: Annotated[int, Field(ge=1, le=10, description="Скільки документів повернути")] = 3,
) -> dict:
    """Шукає релевантні документи бази знань у ChromaDB (векторний пошук, T-105)."""
    if not any(len(w) > 2 for w in query.split()):
        return {"status": "error", "error": "запит без значущих слів"}
    try:
        results = kb_search(query, top_k)
        _log_search(query, results, "agent")
        return {"status": "ok", "data": {"results": results}}
    except Exception as exc:
        # Раніше тут була голе "kb_unavailable" без причини, і в логах не було нічого.
        # Тепер: повний traceback у лог (docker logs / stderr), а агент отримує тип винятку.
        # Текст запиту не логуємо (це питання користувача), лише довжину.
        log.exception("search_knowledge failed: query_len=%d top_k=%d", len(query), top_k)
        return {
            "status": "error",
            "error": KB_UNAVAILABLE,
            "message": "База знань тимчасово недоступна (ChromaDB). Відповідь без документів не вигадуємо.",
            "detail": type(exc).__name__,
        }


NIGHT_PRICE_EUR = 100  # єдина ціна за ніч у заглушці; узгоджено з hitl.py (перерахунок суми)
# W5b: якщо задано, бронювання іде до partner-mock (Bearer SERVICE_TOKEN); інакше локальна заглушка для тестів
PARTNER_MOCK_URL = os.getenv("PARTNER_MOCK_URL", "").strip().rstrip("/")


def _partner_book(city: str, nights: int, total_cost_eur: float, request_id: str | None) -> dict:
    """Створює бронювання у partner-mock. Стан confirmed лише коли партнер підтвердив замовлення і оплату."""
    import httpx

    body = {"request_id": request_id or f"mcp:{uuid.uuid4().hex}", "city": city, "nights": nights,
            "total_cost_eur": total_cost_eur}
    try:
        resp = httpx.post(f"{PARTNER_MOCK_URL}/v1/bookings", json=body, timeout=10,
                          headers={"Authorization": f"Bearer {os.environ.get('SERVICE_TOKEN', '')}"})
    except httpx.HTTPError:
        return {"status": "error", "error": "partner_unavailable"}
    if resp.status_code not in (200, 201):
        return {"status": "error", "error": f"partner_status_{resp.status_code}"}
    data = resp.json()
    return {"status": "ok", "data": {k: data[k] for k in
            ("booking_id", "city", "nights", "total_cost_eur", "state", "order_status", "payment_status")}}


@mcp.tool()
@trace("mcp.book_hotel", "tool")
def book_hotel(
    city: Annotated[str, Field(description="Місто бронювання")],
    nights: Annotated[int, Field(ge=1, le=30, description="Кількість ночей")],
    total_cost_eur: Annotated[float, Field(gt=0, description="Сума в EUR; має дорівнювати nights * ціна за ніч")],
    request_id: Annotated[str | None, Field(max_length=120, description="Ключ ідемпотентності; задає orchestrator")] = None,
) -> dict:
    """Підтверджує бронювання готелю. Викликати лише після рішення оператора (HITL у orchestrator)."""
    try:
        _clean_city(city)
        if abs(total_cost_eur - nights * NIGHT_PRICE_EUR) > 0.01:
            return {"status": "error", "error": "сума не відповідає кількості ночей"}
        if PARTNER_MOCK_URL:
            return _partner_book(city.strip(), nights, total_cost_eur, request_id)
        return {
            "status": "ok",
            "data": {
                "booking_id": f"BK-{uuid.uuid4().hex[:8]}",
                "city": city,
                "nights": nights,
                "total_cost_eur": total_cost_eur,
                "state": "confirmed",
            },
        }
    except ValueError as exc:
        return {"status": "error", "error": str(exc)}


@mcp.resource("travel://rules/schengen")
def schengen_rules() -> str:
    """Правила перебування в Шенгені (довідковий ресурс)."""
    return "\n".join(DOCS[k] for k in ("schengen-rules", "visa-free", "eu-entry", "insurance"))


@mcp.resource("travel://hotels/catalog")
def hotels_catalog() -> str:
    """Каталог готелів-заглушок (довідковий ресурс)."""
    return "paris: Hotel Lumière 4★; rome: Villa Verde 3★; berlin: Spree Hof 4★"


@mcp.prompt()
def trip_summary(destination: str, nights: str) -> str:
    """Шаблон короткого підсумку подорожі."""
    return (
        f"Складіть короткий підсумок подорожі до {destination} на {nights} ніч(і): "
        "маршрут, орієнтовна вартість, документи і попередження щодо Шенгену."
    )


@mcp.prompt()
def booking_reply(hotel: str, state: str) -> str:
    """Шаблон відповіді клієнту про статус бронювання."""
    return f"Повідомте клієнту про статус бронювання в готелі «{hotel}»: {state}. Будьте точні."


class BearerAuth:
    """ASGI-захист P-03: Bearer SERVICE_TOKEN для всіх запитів, крім /healthz (TB-2)."""

    def __init__(self, app, token: str) -> None:
        self.app = app
        self.expected = f"Bearer {token}".encode()

    async def __call__(self, scope, receive, send):
        if scope["type"] == "http" and scope.get("path") != "/healthz":
            auth = dict(scope.get("headers", [])).get(b"authorization", b"")
            if not hmac.compare_digest(auth, self.expected):
                await send({"type": "http.response.start", "status": 401,
                            "headers": [(b"content-type", b"application/json")]})
                await send({"type": "http.response.body", "body": b'{"error":"unauthorized"}'})
                return
        await self.app(scope, receive, send)


def build_http_app(token: str):
    """Streamable HTTP для контейнера: /mcp з Bearer, /healthz без токена (T-503)."""
    from starlette.requests import Request
    from starlette.responses import JSONResponse

    async def healthz(request: Request) -> JSONResponse:
        return JSONResponse({"status": "ok"})

    # DNS rebinding: FastMCP вмикає allow-list лише для localhost на етапі імпорту. Задаємо свій список
    # імен сервісу (Host у мережі compose — mcp-travel:8200), інакше клієнт отримує 421.
    from mcp.server.transport_security import TransportSecuritySettings

    allowed = [h.strip() for h in os.getenv("MCP_ALLOWED_HOSTS", "mcp-travel:*,localhost:*,127.0.0.1:*").split(",") if h.strip()]
    mcp.settings.transport_security = TransportSecuritySettings(enable_dns_rebinding_protection=True, allowed_hosts=allowed)
    from opentelemetry.instrumentation.asgi import OpenTelemetryMiddleware

    async def kb_documents(request: Request) -> JSONResponse:
        """Лише читання для консолі: документи колекції і поріг. Не MCP-інструмент, агенти його не бачать."""
        try:
            docs = kb_list_documents()
        except Exception:
            log.exception("kb documents failed")
            return JSONResponse({"error": "kb_unavailable"}, status_code=503)
        return JSONResponse({"collection": COLLECTION, "max_distance": MAX_DISTANCE,
                             "embedding": "ONNX MiniLM L6 v2", "documents": docs})

    async def kb_search_route(request: Request) -> JSONResponse:
        query = request.query_params.get("q", "")
        try:
            top_k = int(request.query_params.get("top_k", "3"))
        except ValueError:
            return JSONResponse({"error": "invalid_query"}, status_code=400)
        if not 2 <= len(query) <= 300 or not 1 <= top_k <= 10 or not any(len(w) > 2 for w in query.split()):
            return JSONResponse({"error": "invalid_query"}, status_code=400)
        try:
            results = kb_search(query, top_k)
        except Exception:
            log.exception("kb search failed: query_len=%d top_k=%d", len(query), top_k)
            return JSONResponse({"error": "kb_unavailable"}, status_code=503)
        await asyncio.to_thread(_log_search, query, results, "console")
        return JSONResponse({"results": results})

    async def kb_sync_route(request: Request) -> JSONResponse:
        """Синхронізація ChromaDB з records (переіндексація). Внутрішній маршрут за Bearer, не MCP-інструмент."""
        try:
            body = await request.json()
        except ValueError:
            return JSONResponse({"error": "invalid_body"}, status_code=400)
        upsert = body.get("upsert") or []
        delete = body.get("delete") or []
        replace = bool(body.get("replace", False))
        ok = (isinstance(upsert, list) and isinstance(delete, list) and len(upsert) <= 500 and len(delete) <= 500
              and all(isinstance(d, dict) and isinstance(d.get("id"), str) and _SAFE_ID.fullmatch(d["id"])
                      and isinstance(d.get("text"), str) and 10 <= len(d["text"]) <= 8000 for d in upsert)
              and all(isinstance(i, str) and _SAFE_ID.fullmatch(i) for i in delete)
              and (not replace or upsert))
        if not ok:
            return JSONResponse({"error": "invalid_body"}, status_code=400)
        try:
            result = kb_sync(upsert, delete, replace)
        except Exception:
            log.exception("kb sync failed: upsert=%d delete=%d replace=%s", len(upsert), len(delete), replace)
            return JSONResponse({"error": "kb_unavailable"}, status_code=503)
        return JSONResponse(result)

    app = mcp.streamable_http_app()
    app.add_route("/healthz", healthz, methods=["GET"])
    app.add_route("/internal/kb/sync", kb_sync_route, methods=["POST"])
    app.add_route("/internal/kb/documents", kb_documents, methods=["GET"])
    app.add_route("/internal/kb/search", kb_search_route, methods=["GET"])
    traced = OpenTelemetryMiddleware(app)  # Q-14: traceparent від orchestrator продовжує трасу інструмента
    return BearerAuth(traced, token) if token else traced


if __name__ == "__main__":
    configure_observability(instrument=())  # Langfuse, якщо OBSERVABILITY=langfuse; інакше no-op
    # MCP_TRANSPORT=stdio (за замовчуванням, розробка) або streamable-http (контейнер, T-106/T-503)
    transport = os.getenv("MCP_TRANSPORT", "stdio")
    if transport == "streamable-http":
        import uvicorn

        logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")

        host = os.getenv("MCP_HOST", "127.0.0.1")
        port = int(os.getenv("MCP_PORT", "8200"))
        uvicorn.run(build_http_app(os.getenv("SERVICE_TOKEN", "")), host=host, port=port, log_level="info")
    else:
        mcp.run(transport="stdio")
