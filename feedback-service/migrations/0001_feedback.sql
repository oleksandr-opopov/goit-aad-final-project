-- Схема feedback (TZ §7). Власник — роль feedback_svc; search_path задає сервіс.
CREATE TABLE IF NOT EXISTS feedback (
    id          uuid PRIMARY KEY,
    session_id  text,
    text        text NOT NULL,
    status      text NOT NULL,
    created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS quality_scores (
    feedback_id          uuid PRIMARY KEY REFERENCES feedback(id),
    score                smallint NOT NULL CHECK (score BETWEEN 1 AND 5),
    explanation          text NOT NULL,
    injection_suspected  boolean NOT NULL DEFAULT false,
    scored_at            timestamptz NOT NULL DEFAULT now()
);
