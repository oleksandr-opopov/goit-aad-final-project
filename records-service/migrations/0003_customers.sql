-- Картки клієнтів. 500 тестових клієнтів C-0001…C-0500 — це ті самі client_id, якими користується симулятор
-- (simulator/src/runner.rs). Дані вигадані, email — на домені example.test. Міграція ідемпотентна.
CREATE TABLE IF NOT EXISTS customers (
    id          text PRIMARY KEY,
    name        text NOT NULL,
    email       text NOT NULL,
    phone       text NOT NULL,
    city        text NOT NULL,
    segment     text NOT NULL CHECK (segment IN ('new', 'returning', 'vip')),
    notes       text NOT NULL DEFAULT '',
    created_at  timestamptz NOT NULL DEFAULT now()
);

INSERT INTO customers (id, name, email, phone, city, segment, notes)
SELECT
    'C-' || lpad(n::text, 4, '0'),
    (ARRAY['Тарас','Оксана','Павло','Юлія','Іван','Марія','Олег','Наталія','Дмитро','Ганна'])[1 + n % 10]
        || ' ' || (ARRAY['Коваль','Гриценко','Дяченко','Федоренко','Мельник','Бондар','Шевчук','Кравець','Лисенко','Зінченко'])[1 + (n * 7) % 10],
    'client' || lpad(n::text, 4, '0') || '@example.test',
    '+380 ' || (ARRAY['50','63','67','93'])[1 + n % 4] || ' ' || lpad(((n * 7919) % 10000000)::text, 7, '0'),
    (ARRAY['Київ','Львів','Одеса','Харків','Дніпро','Вінниця'])[1 + n % 6],
    CASE WHEN n % 10 = 0 THEN 'vip' WHEN n % 3 = 0 THEN 'new' ELSE 'returning' END,
    ''
FROM generate_series(1, 500) AS n
ON CONFLICT (id) DO NOTHING;

-- Кількість замовлень клієнта рахується з журналу аудиту за client_id.
CREATE INDEX IF NOT EXISTS audit_events_client_idx ON audit_events (client_id);
