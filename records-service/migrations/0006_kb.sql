-- База знань: статті є джерелом правди (records), ChromaDB — похідний індекс (переіндексація копіює текст).
-- Початкові статті — тексти з knowledge_base.DOCS, без змін, щоб векторний індекс не змінився після міграції.
CREATE TABLE IF NOT EXISTS kb_articles (
  id               text PRIMARY KEY CHECK (id ~ '^[A-Za-z0-9_.-]{1,64}$'),
  title            text NOT NULL CHECK (char_length(title) BETWEEN 3 AND 120),
  category         text NOT NULL CHECK (category IN ('visa', 'booking', 'money', 'travel', 'health', 'transport')),
  body             text NOT NULL CHECK (char_length(body) BETWEEN 10 AND 8000),
  version          integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  indexed_version  integer NOT NULL DEFAULT 0,
  indexed_at       timestamptz,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  updated_by       text NOT NULL DEFAULT 'system'
);

INSERT INTO kb_articles (id, title, category, body) VALUES
  ('schengen-rules', $t$Правила Шенгену: 90 днів з 180$t$, 'visa', $b$Short stays: up to 90 days within any 180-day period in the Schengen Area.$b$),
  ('visa-free', $t$Безвізовий в'їзд до Шенгену$t$, 'visa', $b$Citizens of certain countries can enter the Schengen Area without a visa for up to 90 days.$b$),
  ('hotel-booking', $t$Підтвердження готельного бронювання$t$, 'booking', $b$A hotel booking needs operator confirmation before it is final.$b$),
  ('currency', $t$Курси валют і комісії банку$t$, 'money', $b$Exchange rates are indicative and do not include bank commissions.$b$),
  ('tourist-tax', $t$Туристичний збір$t$, 'money', $b$Some cities charge a tourist tax separately from the hotel price.$b$),
  ('insurance', $t$Медичне страхування для Шенгену$t$, 'health', $b$Schengen entry requires medical insurance with coverage of at least 30,000 EUR.$b$),
  ('airport-transfer', $t$Трансфер з аеропорту$t$, 'transport', $b$Airport transfers should be booked in advance.$b$),
  ('eu-entry', $t$Строк дії паспорта$t$, 'visa', $b$Check that the passport is valid for at least 3 months after the planned departure.$b$),
  ('weather-guide', $t$Погода перед поїздкою$t$, 'travel', $b$Weather changes with the season; check the forecast 3 days before the trip.$b$),
  ('city-transit', $t$Громадський транспорт у містах$t$, 'transport', $b$Public transport in most cities is paid with tickets or contactless cards.$b$)
ON CONFLICT (id) DO NOTHING;
