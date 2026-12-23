"""Обгортка Open-Meteo: реальна поточна погода для tool get_weather (ключ API не потрібен).

Сервіс єдиний, хто виходить в інтернет з цього боку системи: мережі internal і egress.
Відповіді кешуються на 15 хвилин. Коли джерело недоступне, повертаємо помилку, а не вигадані дані.
"""

import hmac
import os
import time
from typing import Annotated

import httpx
from fastapi import FastAPI, Header, HTTPException, Query

GEO_URL = "https://geocoding-api.open-meteo.com/v1/search"
FORECAST_URL = "https://api.open-meteo.com/v1/forecast"
TTL_SECONDS = 900
TIMEOUT_SECONDS = 5.0

# Коди погоди WMO, які повертає Open-Meteo, українською.
WMO = {
    0: "ясно", 1: "переважно ясно", 2: "мінлива хмарність", 3: "хмарно", 45: "туман", 48: "туман з інеєм",
    51: "легка морось", 53: "морось", 55: "сильна морось", 61: "невеликий дощ", 63: "дощ", 65: "сильний дощ",
    71: "невеликий сніг", 73: "сніг", 75: "сильний сніг", 80: "невеликі зливи", 81: "зливи", 82: "сильні зливи",
    95: "гроза", 96: "гроза з градом", 99: "сильна гроза з градом",
}

app = FastAPI(title="weather-service")
_cache: dict[str, tuple[float, dict]] = {}
# У тестах сюди підставляють httpx.MockTransport; у контейнері None означає звичайну мережу.
_transport: httpx.AsyncBaseTransport | None = None


def _token() -> str:
    return os.getenv("SERVICE_TOKEN", "")


def _check_bearer(authorization: str | None) -> None:
    expected = _token()
    # Порожній токен означає неналаштовану службу: відхиляємо все, а не пускаємо всіх.
    if not expected or not authorization or not hmac.compare_digest(authorization, f"Bearer {expected}"):
        raise HTTPException(status_code=401, detail={"status": "error", "code": "unauthorized"})


async def _geocode(client: httpx.AsyncClient, city: str) -> dict | None:
    r = await client.get(GEO_URL, params={"name": city, "count": 1, "language": "en", "format": "json"})
    r.raise_for_status()
    results = r.json().get("results") or []
    return results[0] if results else None


async def _current(client: httpx.AsyncClient, lat: float, lon: float) -> dict:
    r = await client.get(FORECAST_URL, params={
        "latitude": lat, "longitude": lon, "timezone": "auto",
        "current": "temperature_2m,weather_code,wind_speed_10m",
    })
    r.raise_for_status()
    return r.json()["current"]


async def fetch_weather(city: str) -> dict:
    key = city.strip().lower()
    now = time.monotonic()
    hit = _cache.get(key)
    if hit and hit[0] > now:
        return {**hit[1], "cached": True}
    try:
        async with httpx.AsyncClient(timeout=TIMEOUT_SECONDS, transport=_transport) as client:
            place = await _geocode(client, city)
            if place is None:
                raise HTTPException(status_code=404, detail={"status": "error", "code": "city_not_found"})
            cur = await _current(client, place["latitude"], place["longitude"])
    except HTTPException:
        raise
    except (httpx.HTTPError, KeyError, ValueError):
        raise HTTPException(status_code=503, detail={"status": "error", "code": "weather_unavailable"})
    data = {
        "city": place["name"],
        "country": place.get("country", ""),
        "temperature_c": cur["temperature_2m"],
        "condition": WMO.get(cur["weather_code"], "невідомо"),
        "wind_kmh": cur["wind_speed_10m"],
        "observed_at": cur["time"],
        "source": "open-meteo",
        "cached": False,
    }
    _cache[key] = (now + TTL_SECONDS, data)
    return data


@app.get("/healthz")
async def healthz() -> dict:
    return {"status": "ok"}


@app.get("/internal/v1/weather")
async def weather(
    city: Annotated[str, Query(min_length=1, max_length=80)],
    authorization: Annotated[str | None, Header()] = None,
) -> dict:
    _check_bearer(authorization)
    if not all(ch.isalpha() or ch in " -'." for ch in city):
        raise HTTPException(status_code=400, detail={"status": "error", "code": "invalid_city"})
    return {"status": "ok", "data": await fetch_weather(city)}
