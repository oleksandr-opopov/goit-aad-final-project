"""Трасування крю (RSK-16, E5.1): батьківський run передається заголовками й відновлюється в crew-agents."""

from langsmith.run_trees import RunTree
from starlette.requests import Request

import app as crew_app


def _request(headers: dict[str, str]) -> Request:
    raw = [(k.lower().encode(), v.encode()) for k, v in headers.items()]
    return Request({"type": "http", "headers": raw})


def test_parent_trace_is_none_without_headers():
    assert crew_app._parent_trace(_request({})) is None


def test_parent_trace_restores_orchestrator_run():
    parent = RunTree(name="researcher", run_type="chain", inputs={"query": "x"})
    child = crew_app._parent_trace(_request(parent.to_headers()))
    assert child is not None
    assert child.trace_id == parent.trace_id
