"""Статистика агентів з траєкторій (trajectory_store): групування запусків, перцентилі, причини, дії."""

from datetime import datetime, timedelta, timezone

from trajectory_store import agent_actions, agent_stats, build_runs

T0 = datetime(2026, 12, 22, 10, 0, 0, tzinfo=timezone.utc)


def at(seconds: float) -> datetime:
    return T0 + timedelta(seconds=seconds)


def test_run_closes_on_final_and_collects_steps():
    rows = [
        (at(0), "t1", "booker", "tool_call", {"tool": "get_city_info"}),
        (at(2), "t1", "booker", "approval_requested", {}),
        (at(5), "t1", "booker", "approval_decided", {"decision": "approve"}),
        (at(6), "t1", "booker", "booking_created", {"booking_id": "BK-1"}),
        (at(7), "t1", "booker", "final", {"stop_reason": "completed"}),
    ]
    [run] = build_runs(rows)
    assert run["agent"] == "booker"
    assert run["outcome"] == "completed"
    assert run["duration_ms"] == 7000
    assert [s["name"] for s in run["steps"]] == ["get_city_info", "approval", "approval", "booking_created"]
    assert run["steps"][0]["ms"] == 0 and run["steps"][1]["ms"] == 2000
    assert all(s["ok"] for s in run["steps"])
    assert "error" not in run


def test_rejected_decision_marks_step_failed_and_outcome_rejected():
    rows = [
        (at(0), "t2", "booker", "approval_requested", {}),
        (at(3), "t2", "booker", "approval_decided", {"decision": "reject"}),
        (at(3), "t2", "booker", "final", {"stop_reason": "rejected"}),
    ]
    [run] = build_runs(rows)
    assert run["outcome"] == "rejected"
    assert run["steps"][1]["ok"] is False
    assert run["error"] == "Причина: rejected"


def test_supervisor_and_unfinished_events_make_no_runs():
    rows = [
        (at(0), "t3", "supervisor", "route", {"route": "booker"}),
        (at(1), "t3", "booker", "tool_call", {"tool": "get_weather"}),
    ]
    assert build_runs(rows) == []


def test_unknown_stop_reason_maps_to_error_and_loop_to_max_steps():
    rows = [
        (at(0), "t4", "general", "final", {"stop_reason": "weird"}),
        (at(1), "t5", "general", "final", {"stop_reason": "loop"}),
    ]
    runs = build_runs(rows)
    assert [r["outcome"] for r in runs] == ["error", "max_steps"]


def test_stats_percentiles_success_and_reasons():
    rows = []
    # 10 запусків з тривалістю 1..10 с; 8 завершені, 1 timeout, 1 rejected
    for i in range(10):
        reason = "completed" if i < 8 else ("timeout" if i == 8 else "rejected")
        rows.append((at(0), f"t{i}", "planner", "tool_call", {"tool": "get_weather"}))
        rows.append((at(i + 1), f"t{i}", "planner", "final", {"stop_reason": reason}))
    [stat] = agent_stats(build_runs(rows))
    assert stat["agent_id"] == "planner"
    assert stat["runs"] == 10
    assert stat["success_rate"] == 0.8
    assert stat["p50_ms"] == 5000  # nearest rank: 5-й з 10
    assert stat["p90_ms"] == 9000  # 9-й з 10
    assert stat["stop_reasons"] == {"completed": 8, "timeout": 1, "rejected": 1}


def test_empty_input_gives_no_stats():
    assert agent_stats([]) == []


def test_actions_are_oldest_first_and_limited():
    rows = []
    for i in range(5):
        rows.append((at(i * 10), f"t{i}", "booker", "final", {"stop_reason": "completed"}))
    runs = build_runs(rows)
    actions = agent_actions(runs, "booker", limit=3)
    assert [a["ts"] for a in actions] == [at(20).isoformat(), at(30).isoformat(), at(40).isoformat()]
    assert agent_actions(runs, "general", limit=3) == []
