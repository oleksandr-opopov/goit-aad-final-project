-- Консоль: ролі, права і користувачі зберігаються в records (джерело правди). Раніше жили в localStorage браузера.
-- Засів узято з console/src/auth/roles.ts і users.ts (2026-12-23). Паролі й коди другого фактора — лише SHA-256, без відкритих значень.
CREATE TABLE IF NOT EXISTS console_roles (
  id           text PRIMARY KEY CHECK (id ~ '^[a-z0-9_-]{1,40}$'),
  title        text NOT NULL CHECK (char_length(title) BETWEEN 3 AND 80),
  duties       text NOT NULL CHECK (char_length(duties) BETWEEN 10 AND 1000),
  permissions  text[] NOT NULL DEFAULT '{}',
  mfa          boolean NOT NULL DEFAULT false,
  builtin      boolean NOT NULL DEFAULT false,
  updated_at   timestamptz NOT NULL DEFAULT now(),
  updated_by   text NOT NULL DEFAULT 'system'
);

CREATE TABLE IF NOT EXISTS console_users (
  id              text PRIMARY KEY CHECK (id ~ '^[a-z0-9_-]{1,40}$'),
  name            text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 120),
  email           text NOT NULL UNIQUE CHECK (char_length(email) BETWEEN 3 AND 254),
  role_id         text NOT NULL REFERENCES console_roles(id),
  active          boolean NOT NULL DEFAULT true,
  password_sha256 text NOT NULL CHECK (password_sha256 ~ '^[0-9a-f]{64}$'),
  mfa_sha256      text CHECK (mfa_sha256 IS NULL OR mfa_sha256 ~ '^[0-9a-f]{64}$'),
  grant_add       text[] NOT NULL DEFAULT '{}',
  grant_remove    text[] NOT NULL DEFAULT '{}',
  updated_at      timestamptz NOT NULL DEFAULT now(),
  updated_by      text NOT NULL DEFAULT 'system'
);

INSERT INTO console_roles (id, title, duties, permissions, mfa, builtin) VALUES
  ('admin', $d$Адміністратор$d$, $d$Керує доступами: ролі, права окремих користувачів, призначення. Відновлює бекапи. Останній рівень ескалації в усіх розділах.$d$, ARRAY['orders:read', 'customers:read', 'customers:pii_reveal', 'approvals:read', 'approvals:decide', 'agents:read', 'agents:kb', 'agents:eval', 'feedback:read', 'kb:read', 'kb:write', 'kb:reindex_all', 'status:read', 'alerts:ack', 'services:restart', 'backups:read', 'backups:create', 'backups:restore', 'analytics:read', 'audit:read', 'users:manage']::text[], true, true),
  ('operator', $d$HITL-оператор$d$, $d$Розбирає чергу погоджень: перевіряє аргументи дії, погоджує, змінює або відхиляє з причиною. Персональні дані відкриває лише тоді, коли без них не можна вирішити.$d$, ARRAY['orders:read', 'approvals:read', 'approvals:decide', 'customers:read', 'customers:pii_reveal', 'alerts:ack']::text[], true, true),
  ('support', $d$Підтримка клієнтів$d$, $d$Відповідає клієнтам: знаходить замовлення і клієнта, відкриває персональні дані з причиною, фіксує відгуки. Погодження агентів не бачить.$d$, ARRAY['orders:read', 'customers:read', 'customers:pii_reveal', 'feedback:read']::text[], false, true),
  ('kb_curator', $d$Куратор бази знань$d$, $d$Веде статті бази знань: створює, редагує, переіндексовує окремі статті, перевіряє пошук і поріг 0.72. Бачить лише агентів, які працюють з базою знань.$d$, ARRAY['kb:read', 'kb:write', 'agents:kb']::text[], false, true),
  ('analyst', $d$Аналітик якості$d$, $d$Оцінює якість відповідей агентів за відгуками і невдалими діями, аналізує статистику, запускає серії оцінок. Замовлень і персональних даних клієнтів не бачить.$d$, ARRAY['agents:read', 'agents:eval', 'feedback:read', 'kb:read', 'analytics:read']::text[], false, true),
  ('ops', $d$Чергове (ops)$d$, $d$Стежить за станом сервісів і чергою алертів, підтверджує їх, веде журнал інциденту. Перезапуски і бекапи робить технічна підтримка.$d$, ARRAY['orders:read', 'agents:read', 'status:read', 'alerts:ack', 'audit:read']::text[], true, true),
  ('tech_support', $d$Технічна підтримка$d$, $d$Перезапускає сервіси, переіндексовує всю базу знань, створює бекапи і переглядає їх історію. Відновлення з бекапу робить лише адміністратор. Клієнтів і погоджень не бачить.$d$, ARRAY['status:read', 'alerts:ack', 'services:restart', 'kb:reindex_all', 'backups:read', 'backups:create', 'agents:read', 'audit:read']::text[], true, true)
ON CONFLICT (id) DO NOTHING;

INSERT INTO console_users (id, name, email, role_id, password_sha256, mfa_sha256) VALUES
  ('u-admin', $d$Олена Ковальчук$d$, 'admin@fp.test', 'admin', 'c86332c3e0eb088d51c3d8c35b748b5962900582e90132b024be97520c8375ab', '4a8eec4925826f4b60526d7ac3c0a9b61ef54ac19233bafce2f4a13eb49395d2'),
  ('u-op', $d$Марко Шевченко$d$, 'operator@fp.test', 'operator', 'c6e8a08b7e9a46a0315eb2804bf796d33bc51f59ed490fc481d7c2c9eae885f9', '8672af393aea09abd4702ed588b6dc1b87f962d4aaba1c7ead5141916d3e5271'),
  ('u-sup', $d$Ірина Бондаренко$d$, 'support@fp.test', 'support', '4b38ab31687e4b8eea64fd094fe767a15bb06fccce6f1d85c4dd49fec8a18c38', NULL),
  ('u-kb', $d$Денис Лисенко$d$, 'kb@fp.test', 'kb_curator', '99b66e13f221bfb877af6bad5350f5bcfbcd0f9425c2e24f4e2f5a5471d4a0cd', NULL),
  ('u-an', $d$Софія Мельник$d$, 'analyst@fp.test', 'analyst', '7f2c4b64d77cb68c373656a78fabf064ac689b54d5994d5a8df8172e370f2d3a', NULL),
  ('u-ops', $d$Андрій Гончар$d$, 'ops@fp.test', 'ops', '9a6803e8d8c0aa3c666c481a28d381b4ac79477c0b74b47b6131773cc8461d71', '87abdac1b3125cfbbd83a3b763024c54dda14fe3d5c78f675e8a64c3ce0a83a5'),
  ('u-tech', $d$Павло Ткачук$d$, 'tech@fp.test', 'tech_support', '0204fbffd3d4fa078f3b66574f888d9760195e36d674d6912884c5f432e4ed5e', 'cf27507620c53b5ca0b5fcbcbcc7914a26023ebd7550aa49ff15e9c9a1e0aea5'),
  ('u-admin2', $d$Григорій Литвин$d$, 'admin2@fp.test', 'admin', 'ed6c2465189375889b9ea6cff85460068cda55c7af561b4c961099393a780953', 'c5ac95ea67c8bd2621c06190f9cbd2e3f253d8ec9b40ec607989ce4cdb3cb2c1'),
  ('u-admin3', $d$Вікторія Савчук$d$, 'admin3@fp.test', 'admin', 'be45624486e3741662d432c5a06f645e674e016c53e3534176d762b011934a94', '0910bf8b03f22d848b3f7491b871a01187f4adfcdaeb5501f6620653bc28791a'),
  ('u-op2', $d$Тетяна Олійник$d$, 'operator2@fp.test', 'operator', '755ca36d692f97fd78abdd41789aeaefb41986f630053cd62f6c136f4c49e386', '8415e7a23482416fd4e027a7140c92bc4337b4e14144917d22ef1c421ff56441'),
  ('u-op3', $d$Богдан Кравчук$d$, 'operator3@fp.test', 'operator', '56c0906a228a1e818ccfbe6a4b960a0f5db702992c7ead76468e1d405d736cdf', '97498e3e84180fc4b61c9f2b953d38769f9a54c66b98c210bc9c16900cea0034'),
  ('u-sup2', $d$Оксана Мороз$d$, 'support2@fp.test', 'support', '2aa277790131b7a4ebfc179d567fb7e7ea4a5a5474c70bd61d87dbeb4c750f3b', NULL),
  ('u-sup3', $d$Артем Руденко$d$, 'support3@fp.test', 'support', '0082eedc625de9dd123ce71740b318f42ae3494a4118d20f0e33d462e6137456', NULL),
  ('u-kb2', $d$Юлія Сидоренко$d$, 'kb2@fp.test', 'kb_curator', '23588126c3774c2d89cc5cf3591b7e6d22ec8a944599da7d309bc6c5584ccd44', NULL),
  ('u-kb3', $d$Микола Пономаренко$d$, 'kb3@fp.test', 'kb_curator', 'c346150c923ecf92d44bd4d816b8982928740ad96880eb000bcf3f2cc2b6c3eb', NULL),
  ('u-an2', $d$Роман Гнатюк$d$, 'analyst2@fp.test', 'analyst', 'fa216569bdabdd59763c7bca15f6f81ac90707061e94b340dee3b29e800078e5', NULL),
  ('u-an3', $d$Людмила Зайцева$d$, 'analyst3@fp.test', 'analyst', 'a78b007d911634e286ca16aba6a7fea93587eb61050d6d4096e0d5f465e2fe6e', NULL),
  ('u-ops2', $d$Катерина Волошин$d$, 'ops2@fp.test', 'ops', 'b1bcd84ef11d6bb2a4560b85fa4c38daf8d2abb7ad71e25e90d3d6e458d79437', '82d9f79ebeee6b7f4957cb14a220ca80addae09a65d8113f2a6d9e7b2242e6db'),
  ('u-ops3', $d$Сергій Дорошенко$d$, 'ops3@fp.test', 'ops', '047e6e6babd6adba0f310f3cc7eb6067b9ecfb29d009492db36bd122ff2a65d7', '0232bbc2363aa1582414d470ba175e20020bd8531e1bbb7341ea545bf735a77b'),
  ('u-tech2', $d$Владислав Білий$d$, 'tech2@fp.test', 'tech_support', 'b92dc2e33b7247d4844e5ce33d422336f298a39f2bb119d7fff3969328ae5c70', 'd716597e0b96d2214378103ec828d11a80289c6827ce7756aefa801c68255fc2'),
  ('u-tech3', $d$Надія Кравець$d$, 'tech3@fp.test', 'tech_support', '175ccb9d6300acc9a79898522792ca2ca4cba49198498412af2a5c323ecf9e62', 'b2c25576f9f32a12ed5396ce82375756d55f15de14680483e0ffc568318b7cbb')
ON CONFLICT (id) DO NOTHING;
