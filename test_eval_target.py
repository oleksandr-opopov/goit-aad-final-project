"""Вибір цілі оцінок (T-508): compose (EVAL_TARGET=compose) — MCP і крю за URL; локально — stdio і підпроцеси."""

import services


def test_local_target_uses_stdio_mcp(monkeypatch):
    monkeypatch.delenv("EVAL_TARGET", raising=False)
    assert services.eval_mcp_url() is None


def test_compose_target_uses_mcp_url(monkeypatch):
    monkeypatch.setenv("EVAL_TARGET", "compose")
    monkeypatch.delenv("MCP_TRAVEL_URL", raising=False)
    assert services.eval_mcp_url() == "http://mcp-travel:8200/mcp"
    monkeypatch.setenv("MCP_TRAVEL_URL", "http://example:1/mcp")
    assert services.eval_mcp_url() == "http://example:1/mcp"


def test_compose_eval_stack_has_no_local_processes(monkeypatch):
    # У compose не має стартувати підпроцес crew: research_fn будується з URL і не запускає нічого локально.
    monkeypatch.setenv("EVAL_TARGET", "compose")
    monkeypatch.setenv("CREW_AGENTS_URL", "http://crew-agents:8300")
    monkeypatch.setenv("SERVICE_TOKEN", "test-token")
    monkeypatch.setattr(services, "crew_stack", lambda: (_ for _ in ()).throw(AssertionError("crew_stack не мав викликатись")))
    with services.eval_stack() as (research, mcp_url):
        assert callable(research)
        assert mcp_url == "http://mcp-travel:8200/mcp"
