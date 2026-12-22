-- Реєстр аватарів консолі. Файли лежать у public/assets/avatars/<sha256>.jpg; тут — метаінформація.
-- Окрема схема, щоб не змішуватися з таблицями records, feedback, orchestrator.
CREATE SCHEMA IF NOT EXISTS console;

-- Один рядок на файл. Ім'я файлу = sha256 вмісту, тож однакові завантаження не дублюються.
CREATE TABLE IF NOT EXISTS console.avatar_assets (
  sha256          char(64) PRIMARY KEY CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  file_name       text        NOT NULL,
  bytes           integer     NOT NULL CHECK (bytes > 0),
  width           smallint    NOT NULL CHECK (width > 0),
  height          smallint    NOT NULL CHECK (height > 0),
  mime            text        NOT NULL DEFAULT 'image/jpeg',
  created_at      timestamptz NOT NULL DEFAULT now(),
  last_checked_at timestamptz NOT NULL DEFAULT now()
);

-- Зв'язок користувача з файлом: історія аватарів і поточний вибір.
CREATE TABLE IF NOT EXISTS console.user_avatars (
  id         bigserial   PRIMARY KEY,
  user_id    text        NOT NULL CHECK (user_id ~ '^[A-Za-z0-9_-]{1,64}$'),
  sha256     char(64)    NOT NULL REFERENCES console.avatar_assets (sha256),
  source     text        NOT NULL CHECK (source IN ('pool', 'upload')),
  is_current boolean     NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, sha256)
);

-- Не більше одного поточного аватара на користувача.
CREATE UNIQUE INDEX IF NOT EXISTS user_avatars_one_current
  ON console.user_avatars (user_id) WHERE is_current;
CREATE INDEX IF NOT EXISTS user_avatars_history
  ON console.user_avatars (user_id, created_at DESC);
