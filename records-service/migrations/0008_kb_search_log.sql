-- Журнал пошуків бази знань: звідси рахується статистика (звернення агентів, відповіді в межах порогу, прогалини).
-- Пишеться з mcp-travel (source = agent — інструмент search_knowledge; console — пошук з консолі через оркестратор).
CREATE TABLE IF NOT EXISTS kb_search_log (
  id           bigserial PRIMARY KEY,
  searched_at  timestamptz NOT NULL DEFAULT now(),
  query        text NOT NULL CHECK (char_length(query) BETWEEN 2 AND 300),
  hits         integer NOT NULL CHECK (hits BETWEEN 0 AND 10),
  top_distance double precision,
  doc_ids      text[] NOT NULL DEFAULT '{}',
  source       text NOT NULL CHECK (source IN ('agent', 'console'))
);
CREATE INDEX IF NOT EXISTS kb_search_log_time_idx ON kb_search_log (searched_at DESC);
