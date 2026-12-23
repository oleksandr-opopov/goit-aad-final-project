"""Тести обгортки Open-Meteo: мережі немає, джерело підмінено через httpx.MockTransport."""

import httpx
import pytest
from fastapi.testclient import TestClient

import app as wsapp

TOKEN = "test-token"
AUTH = {"Authorization": f"Bearer {TOKEN}"}


@pytest.fixture
def client(monkeypatch):
    monkeypatch.setenv("SERVICE_TOKEN", TOKEN)
    wsapp._cache.clear()
    calls = {"n": 0}

    def handler(request: httpx.Request) -> httpx.Response:
        calls["n"] += 1
        if request.url.host == "geocoding-api.open-meteo.com":
            name = request.url.params["name"]
            if name == "Rome":
                return httpx.Response(200, json={"results": [
                    {"name": "Rome", "country": "Italy", "latitude": 41.89, "longitude": 12.48}]})
            return httpx.Response(200, json={})
        if request.url.host == "api.open-meteo.com":
            return httpx.Response(200, json={"current": {
                "time": "2026-12-23T10:00", "temperature_2m": 11.4, "weather_code": 3, "wind_speed_10m": 7.2}})
        return httpx.Response(500)

    monkeypatch.setattr(wsapp, "_transport", httpx.MockTransport(handler))
    c = TestClient(wsapp.app)
    c.calls = calls  # type: ignore[attr-defined]
    return c


def test_returns_real_fields_from_upstream(client):
    r = client.get("/internal/v1/weather", params={"city": "Rome"}, headers=AUTH)
    assert r.status_code == 200
    d = r.json()["data"]
    assert d["city"] == "Rome" and d["country"] == "Italy"
    assert d["temperature_c"] == 11.4
    assert d["condition"] == "хмарно"
    assert d["source"] == "open-meteo" and d["cached"] is False


def test_second_call_is_served_from_cache(client):
    client.get("/internal/v1/weather", params={"city": "Rome"}, headers=AUTH)
    upstream_before = client.calls["n"]
    r = client.get("/internal/v1/weather", params={"city": "Rome"}, headers=AUTH)
    assert r.json()["data"]["cached"] is True
    assert client.calls["n"] == upstream_before


def test_unknown_city_is_404_not_fake_data(client):
    r = client.get("/internal/v1/weather", params={"city": "Atlantis"}, headers=AUTH)
    assert r.status_code == 404
    assert r.json()["detail"]["code"] == "city_not_found"


def test_upstream_failure_is_503(client, monkeypatch):
    monkeypatch.setattr(wsapp, "_transport", httpx.MockTransport(lambda req: httpx.Response(500)))
    wsapp._cache.clear()
    r = client.get("/internal/v1/weather", params={"city": "Paris"}, headers=AUTH)
    assert r.status_code == 503
    assert r.json()["detail"]["code"] == "weather_unavailable"


def test_bearer_is_required(client, monkeypatch):
    assert client.get("/internal/v1/weather", params={"city": "Rome"}).status_code == 401
    assert client.get("/internal/v1/weather", params={"city": "Rome"},
                      headers={"Authorization": "Bearer wrong"}).status_code == 401
    monkeypatch.setenv("SERVICE_TOKEN", "")  # неналаштована служба відхиляє все
    assert client.get("/internal/v1/weather", params={"city": "Rome"}, headers={"Authorization": "Bearer "}).status_code == 401


def test_invalid_city_is_400(client):
    r = client.get("/internal/v1/weather", params={"city": "Rome;DROP"}, headers=AUTH)
    assert r.status_code == 400


def test_healthz(client):
    assert client.get("/healthz").json() == {"status": "ok"}
