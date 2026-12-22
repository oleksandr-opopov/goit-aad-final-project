"""Q-20: події траєкторії йдуть у сховище з полем model і замаскованими даними; збій сховища не зупиняє запис у JSON."""

from trajectory_logger import TrajectoryLogger


class _ListStore:
    def __init__(self) -> None:
        self.rows: list[dict] = []

    def write(self, event: dict) -> None:
        self.rows.append(event)


class _BrokenStore:
    def write(self, event: dict) -> None:
        raise RuntimeError("db down")


def test_events_carry_model_and_masked_data(tmp_path):
    store = _ListStore()
    log = TrajectoryLogger(tmp_path / "t.json", store=store, model="claude-haiku-5-5")
    log.record("supervisor", "t-1", "route", route="general", text="мій email ivan@example.com")
    assert store.rows[0]["model"] == "claude-haiku-5-5"
    assert store.rows[0]["text"] == "мій email [EMAIL_REDACTED]"
    assert log.events[0]["model"] == "claude-haiku-5-5"


def test_store_failure_does_not_stop_json_trail(tmp_path):
    log = TrajectoryLogger(tmp_path / "t.json", store=_BrokenStore(), model="m")
    log.record("planner", "t-2", "tool_call", tool="get_weather")
    assert len(log.events) == 1
    log.save()
    assert (tmp_path / "t.json").exists()
