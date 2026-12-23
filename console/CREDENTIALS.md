# Облікові записи тестового стенду — Travel Automation Console

> **Лише для локальної розробки і тестового стенду.** Ці облікові записи, паролі й коди другого фактора створені для демонстрації ролей. Не використовуйте їх у production, не переносьте в реальні системи і не повторюйте паролі в тікетах. Для production потрібні окремі облікові записи, видані через IdP, і MFA на сервері.

Паролі зберігаються в консолі лише як SHA-256 (`src/auth/users.ts`). Коди MFA — тестові значення, які перевіряються в мок-версії.

## Облікові записи

| Роль | Ім'я | Email | Пароль | MFA-код | Другий фактор |
|---|---|---|---|---|---|
| Адміністратор (`admin`) | Олена Ковальчук | `admin@fp.test` | `AxnWFcl9rl2SUZc0` | `482913` | обов'язковий |
| HITL-оператор (`operator`) | Марко Шевченко | `operator@fp.test` | `mVNgfhFEH86MNM5v` | `319275` | обов'язковий |
| Підтримка клієнтів (`support`) | Ірина Бондаренко | `support@fp.test` | `YGm2zofry493ctFu` | — | ні |
| Куратор бази знань (`kb_curator`) | Денис Лисенко | `kb@fp.test` | `KwL36sxSW1AaaeE9` | — | ні |
| Аналітик якості (`analyst`) | Софія Мельник | `analyst@fp.test` | `eHufMTMaH7WUvOrT` | — | ні |
| Чергове (ops) (`ops`) | Андрій Гончар | `ops@fp.test` | `zlDLNOxQeY6mEgAf` | `705518` | обов'язковий |
| Технічна підтримка (`tech_support`) | Павло Ткачук | `tech@fp.test` | `8ZOLnaNyNGtDNU1y` | `332025` | обов'язковий |

Пароль: 16 символів, літери і цифри, відповідає правилам форми (мінімум 12, літера і цифра).

## Права кожної ролі

Базові ролі і їхні права — у `src/auth/roles.ts`. Адміністратор змінює їх і видає окремі права в розділі «Користувачі і ролі» (див. LOGIN.md, розділ 6). Інтерфейс лише ховає недоступні дії; рішення приймає сервер (див. DESIGN.md §4).

| Роль | Права |
|---|---|
| Адміністратор (`admin`) | усі права |
| HITL-оператор (`operator`) | `orders:read`, `approvals:read`, `approvals:decide`, `customers:read`, `customers:pii_reveal`, `alerts:ack` |
| Підтримка клієнтів (`support`) | `orders:read`, `customers:read`, `customers:pii_reveal`, `feedback:read` |
| Куратор бази знань (`kb_curator`) | `kb:read`, `kb:write`, `agents:kb` |
| Аналітик якості (`analyst`) | `agents:read`, `agents:eval`, `feedback:read`, `kb:read`, `analytics:read` |
| Чергове (ops) (`ops`) | `orders:read`, `agents:read`, `status:read`, `alerts:ack`, `audit:read` |
| Технічна підтримка (`tech_support`) | `status:read`, `alerts:ack`, `services:restart`, `kb:reindex_all`, `backups:read`, `backups:create`, `agents:read`, `audit:read` |

`backups:restore` має лише адміністратор.

## Що перевірити вручну

- Вхід з правильним паролем і другим фактором для `operator`, `admin`, `ops`.
- Вхід з хибним паролем 5 разів блокує форму на 5 хвилин (ліміт у `src/auth/validation.ts`).
- Розкриття персональних даних вимагає причини і записується в журнал аудиту (роль `support` або `operator`).
- `analyst` і `kb_curator` не бачать персональних даних клієнтів і не погоджують дії агентів.
- `kb_curator` бачить у розділі «Агенти» лише тих, що працюють з базою знань (`researcher`, `researcher_crew`, `general`).
- `tech_support`: перезапуск сервісу, повна переіндексація, створення бекапу. Кнопку «Відновити» така роль не бачить.

## Пов'язані файли

- `src/auth/users.ts` — тестові користувачі (хеші паролів, коди MFA).
- `src/auth/roles.ts` — ролі і права.
- `src/auth/validation.ts` — правила форми і блокування.

## Додаткові облікові записи (по три на кожну роль)

Створені для тестового стенду: щонайменше три окремі людини на роль. Ті самі правила, що й вище.

| Роль | Ім'я | Email | Пароль | MFA-код | Другий фактор |
|---|---|---|---|---|---|
| Адміністратор (`admin`) | Григорій Литвин | `admin2@fp.test` | `mYLIQt1Rky9oM6l9` | `414482` | обов'язковий |
| Адміністратор (`admin`) | Вікторія Савчук | `admin3@fp.test` | `rIzhVKSNMSjLI3tN` | `813024` | обов'язковий |
| HITL-оператор (`operator`) | Тетяна Олійник | `operator2@fp.test` | `BnhcHTauz2kKgZqC` | `720661` | обов'язковий |
| HITL-оператор (`operator`) | Богдан Кравчук | `operator3@fp.test` | `NpKnyzhuTO7xf2Nk` | `885917` | обов'язковий |
| Підтримка клієнтів (`support`) | Оксана Мороз | `support2@fp.test` | `FiusOU8vQRQCz0Dh` | — | ні |
| Підтримка клієнтів (`support`) | Артем Руденко | `support3@fp.test` | `pDbMreSovVGiIsN1` | — | ні |
| Куратор бази знань (`kb_curator`) | Юлія Сидоренко | `kb2@fp.test` | `N48MQT5pys4FabHC` | — | ні |
| Куратор бази знань (`kb_curator`) | Микола Пономаренко | `kb3@fp.test` | `sfK3BcLc1wQ22YoR` | — | ні |
| Аналітик якості (`analyst`) | Роман Гнатюк | `analyst2@fp.test` | `4zVGRPNcD008uV0N` | — | ні |
| Аналітик якості (`analyst`) | Людмила Зайцева | `analyst3@fp.test` | `DAsBlSinwHyL4awk` | — | ні |
| Чергове (ops) (`ops`) | Катерина Волошин | `ops2@fp.test` | `WTcruJ15e7WOWIZ4` | `556775` | обов'язковий |
| Чергове (ops) (`ops`) | Сергій Дорошенко | `ops3@fp.test` | `eD4Juzmcf0fLxr25` | `643660` | обов'язковий |
| Технічна підтримка (`tech_support`) | Владислав Білий | `tech2@fp.test` | `N4GPcnv4SummyQbf` | `488579` | обов'язковий |
| Технічна підтримка (`tech_support`) | Надія Кравець | `tech3@fp.test` | `90I5WjKgh4sJyeho` | `301554` | обов'язковий |
