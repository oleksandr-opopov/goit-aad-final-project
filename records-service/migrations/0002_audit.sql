-- Аудит дій: хто (клієнт, агент, погоджувач) що зробив у якій сесії. Заповнюється з подій NATS AUDIT.
CREATE TABLE IF NOT EXISTS audit_events (
    id          bigserial PRIMARY KEY,
    event_id    uuid NOT NULL UNIQUE,
    ts          timestamptz NOT NULL,
    actor_type  text NOT NULL,
    actor_id    text NOT NULL,
    session_id  text,
    client_id   text,
    action      text NOT NULL,
    booking_id  text,
    details     jsonb NOT NULL DEFAULT '{}'::jsonb,
    received_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS audit_events_ts_idx ON audit_events (ts DESC);
CREATE INDEX IF NOT EXISTS audit_events_session_idx ON audit_events (session_id);
CREATE INDEX IF NOT EXISTS audit_events_booking_idx ON audit_events (booking_id);
CREATE INDEX IF NOT EXISTS audit_events_actor_idx ON audit_events (actor_id);
