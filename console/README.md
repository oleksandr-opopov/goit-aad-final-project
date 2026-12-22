# Travel Automation Console

Веб-консоль (PWA) для операторів, підтримки, адміністраторів і черговості. Дає людині контроль над агентами: погодження дій, моніторинг замовлень, стан сервісів, базу знань, відгуки і аудит.

Документи: [DESIGN.md](DESIGN.md) — архітектура і контракт API. [FORMS.md](FORMS.md) — форми і правила валідації. [LOGIN.md](LOGIN.md) — як увійти під кожною роллю і що побачити. [UI_ROLES.md](UI_ROLES.md) — ролі, процеси і питання для інтерв'ю. [CREDENTIALS.md](CREDENTIALS.md) — тестові облікові записи (лише для розробки).

## Запуск

```bash
npm install
npm run dev        # http://localhost:5173
```

Інші команди:

```bash
npm test           # unit-тести правил входу, ролей і маскування (vitest)
npm run typecheck  # tsc --noEmit
npm run build      # typecheck + vite build з service worker
npm run preview    # перегляд зібраної версії
```

Dev-only: `?as=<роль>` (наприклад, `http://localhost:5173/orders?as=operator`) підставляє тестову сесію для скріншотів. У збірці `import.meta.env.DEV` вимкнено.

## Структура

```
src/
  auth/        ролі й права (roles.ts), доступи користувачів (access.ts), правила входу, AuthContext
  api/         типи домену і мок-API (замість нього буде клієнт до gateway)
  components/  StatusTag, Pii, ReasonDialog, RoleEditorDialog, RefreshRing тощо
  layout/      AdminLayout (сайдбар, хедер з пошуком, валютою, часовим поясом, сповіщеннями)
  lib/         часовий пояс (time.ts), спільне оновлення 5 с (refresh.ts), валюта, аватари
  pages/       сторінки розділів; StatusPage спільна для /status і /status-admin
  App.tsx      маршрути і захист (Guard) за сесією і правами
  main.tsx     точка входу, локаль uk_UA, реєстрація service worker
vite-plugins/  dev-only сховище аватарів у Postgres (працює лише з `vite dev`)
```

## Важливо

- Облікові записи і паролі — лише для локального тестового стенду. Не використовувати в production.
- Мок-API зберігає дані в пам'яті браузера і скидається при перезавантаженні.
- Перевірка прав в UI лише ховає дії. Справжній захист — на сервері (DESIGN.md §4, §8).
