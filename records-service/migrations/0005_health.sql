-- Зразки стану компонентів (опитування gateway раз на хвилину). Потрібні для шкали за 60 хв і аптайму за 30 днів.
-- Старші за 31 день зразки видаляються під час запису (HEALTH_PRUNE_SQL).
CREATE TABLE IF NOT EXISTS health_samples (
    ts          timestamptz NOT NULL DEFAULT now(),
    service_id  text NOT NULL,
    status      text NOT NULL CHECK (status IN ('ok', 'degraded', 'down')),
    latency_ms  integer NOT NULL CHECK (latency_ms >= 0),
    PRIMARY KEY (service_id, ts)
);
CREATE INDEX IF NOT EXISTS health_samples_ts_idx ON health_samples (ts);
