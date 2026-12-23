"""Асинхронні тести MCP-сервера (B3.4): list_tools, call_tool, list_resources, list_prompts."""

import json

import pytest
from mcp.shared.memory import create_connected_server_and_client_session

from mcp_server import mcp

pytestmark = pytest.mark.anyio


@pytest.fixture
def anyio_backend():
    return "asyncio"


def _payload(result) -> dict:
    return json.loads(result.content[0].text)


async def test_list_tools_exposes_five_tools():
    async with create_connected_server_and_client_session(mcp._mcp_server) as client:
        tools = await client.list_tools()
    names = {t.name for t in tools.tools}
    assert names == {"get_weather", "convert_currency", "get_city_info", "search_knowledge", "book_hotel"}
    assert all(t.description for t in tools.tools), "кожен tool має докстрінг"


async def test_call_tool_get_weather_ok(monkeypatch):
    import mcp_server

    async def fake_lookup(city):  # звернення до weather-service не відбувається в юніт-тесті
        return 200, {"status": "ok", "data": {"city": "Rome", "temperature_c": 11.4,
                                              "condition": "хмарно", "wind_kmh": 7.2}}

    monkeypatch.setattr(mcp_server, "_weather_lookup", fake_lookup)
    async with create_connected_server_and_client_session(mcp._mcp_server) as client:
        result = await client.call_tool("get_weather", {"city": "Rome"})
    data = _payload(result)
    assert data["status"] == "ok"
    assert "хмарно" in data["data"]["forecast"] and "11.4" in data["data"]["forecast"]


async def test_call_tool_get_weather_unavailable_is_error_not_mock(monkeypatch):
    import mcp_server

    async def down(city):
        return 503, {"status": "error", "code": "weather_unavailable"}

    monkeypatch.setattr(mcp_server, "_weather_lookup", down)
    async with create_connected_server_and_client_session(mcp._mcp_server) as client:
        result = await client.call_tool("get_weather", {"city": "Paris"})
    data = _payload(result)
    assert data["status"] == "error" and "data" not in data


async def test_call_tool_convert_currency_ok():
    async with create_connected_server_and_client_session(mcp._mcp_server) as client:
        result = await client.call_tool(
            "convert_currency", {"amount": 100, "from_code": "EUR", "to_code": "USD"}
        )
    data = _payload(result)
    assert data["status"] == "ok"
    assert data["data"]["currency"] == "USD"
    assert data["data"]["amount"] == round(100 / 0.92, 2)


async def test_call_tool_rejects_invalid_input_without_crash():
    async with create_connected_server_and_client_session(mcp._mcp_server) as client:
        result = await client.call_tool("convert_currency", {"amount": -5, "from_code": "EUR", "to_code": "USD"})
    # Pydantic відхиляє від’ємну суму на рівні схеми: повертається помилка валідації.
    assert result.isError is True


async def test_call_tool_unknown_city_returns_error_status():
    async with create_connected_server_and_client_session(mcp._mcp_server) as client:
        result = await client.call_tool("get_city_info", {"city": "Atlantis"})
    data = _payload(result)
    assert data["status"] == "error"


async def test_search_knowledge_ranks_relevant_doc_first():
    async with create_connected_server_and_client_session(mcp._mcp_server) as client:
        result = await client.call_tool("search_knowledge", {"query": "insurance for schengen", "top_k": 2})
    data = _payload(result)
    assert data["status"] == "ok"
    assert data["data"]["results"][0]["doc_id"] == "insurance"


async def test_book_hotel_confirms_with_consistent_total():
    async with create_connected_server_and_client_session(mcp._mcp_server) as client:
        result = await client.call_tool("book_hotel", {"city": "Paris", "nights": 2, "total_cost_eur": 200})
    data = _payload(result)
    assert data["data"]["state"] == "confirmed"
    assert data["data"]["booking_id"].startswith("BK-")


async def test_book_hotel_rejects_inconsistent_total():
    async with create_connected_server_and_client_session(mcp._mcp_server) as client:
        result = await client.call_tool("book_hotel", {"city": "Paris", "nights": 2, "total_cost_eur": 150})
    assert _payload(result)["status"] == "error"


async def test_list_resources_and_read_schengen_rules():
    async with create_connected_server_and_client_session(mcp._mcp_server) as client:
        resources = await client.list_resources()
        uris = {str(r.uri) for r in resources.resources}
        assert {"travel://rules/schengen", "travel://hotels/catalog"} <= uris
        content = await client.read_resource("travel://rules/schengen")
    assert "90" in content.contents[0].text


async def test_list_prompts_and_get_trip_summary():
    async with create_connected_server_and_client_session(mcp._mcp_server) as client:
        prompts = await client.list_prompts()
        names = {p.name for p in prompts.prompts}
        assert {"trip_summary", "booking_reply"} <= names
        prompt = await client.get_prompt("trip_summary", {"destination": "Berlin", "nights": "3"})
    assert "Berlin" in prompt.messages[0].content.text


def test_kb_failure_reports_code_and_type_and_logs_traceback(monkeypatch, caplog):
    """Раніше відповідь була голим "kb_unavailable" без причини. Тепер: код, тип винятку, traceback у лозі,
    без тексту запиту в логах і без деталей винятку в повідомленні для агента."""
    import logging

    import mcp_server as m

    def boom(query, top_k):
        raise ConnectionError("chroma down")

    monkeypatch.setattr(m, "kb_search", boom)
    with caplog.at_level(logging.ERROR, logger="mcp_server"):
        res = m.search_knowledge("visa rules", 3)
    assert res["status"] == "error"
    assert res["error"] == "kb_unavailable"
    assert res["detail"] == "ConnectionError"
    assert "chroma down" not in res["message"]
    failures = [r for r in caplog.records if "search_knowledge failed" in r.getMessage()]
    assert failures and failures[0].exc_info is not None  # traceback є
    assert "visa rules" not in caplog.text  # текст запиту не логуємо
