-- Схема records (TZ §7). Власник — роль records_svc; search_path задає сервіс.
CREATE TABLE IF NOT EXISTS events_seen (
    event_id     uuid PRIMARY KEY,
    subject      text NOT NULL,
    processed_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS bookings (
    request_id     text PRIMARY KEY,
    booking_id     text UNIQUE,
    city           text NOT NULL,
    nights         integer NOT NULL CHECK (nights BETWEEN 1 AND 30),
    total_cost_eur numeric(10,2) NOT NULL,
    status         text NOT NULL,
    updated_at     timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS payments (
    id                bigserial PRIMARY KEY,
    booking_id        text NOT NULL,
    provider_event_id text NOT NULL,
    status            text NOT NULL,
    order_status      text,
    received_at       timestamptz NOT NULL DEFAULT now(),
    UNIQUE (booking_id, provider_event_id)
);

CREATE TABLE IF NOT EXISTS verification_events (
    id                bigserial PRIMARY KEY,
    booking_id        text NOT NULL,
    step              text NOT NULL,
    provider_event_id text NOT NULL,
    status            text NOT NULL,
    details           jsonb NOT NULL DEFAULT '{}'::jsonb,
    received_at       timestamptz NOT NULL DEFAULT now(),
    UNIQUE (booking_id, step, provider_event_id)
);

CREATE TABLE IF NOT EXISTS quality_events (
    event_id    uuid PRIMARY KEY,
    event_type  text NOT NULL,
    feedback_id text NOT NULL,
    payload     jsonb NOT NULL,
    received_at timestamptz NOT NULL DEFAULT now()
);
