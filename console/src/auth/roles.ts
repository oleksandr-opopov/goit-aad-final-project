// Права і ролі консолі. Каталог прав описує, що саме дозволяє кожне право; ролі — набір прав і обов'язки.
// Перевірка в UI лише ховає дії. Реальне рішення приймає сервер (DESIGN.md §4).

export const PERMISSION_CATALOG = [
  { id: "orders:read", group: "Замовлення і клієнти", allows: "бачити замовлення, їхні статуси і хронологію" },
  { id: "customers:read", group: "Замовлення і клієнти", allows: "бачити картки клієнтів з маскованими email і телефоном" },
  { id: "customers:pii_reveal", group: "Замовлення і клієнти", allows: "відкрити повні персональні дані з обов'язковою причиною (записується в аудит)" },
  { id: "approvals:read", group: "Погодження агентів", allows: "бачити чергу погоджень і аргументи дій агентів" },
  { id: "approvals:decide", group: "Погодження агентів", allows: "погоджувати, змінювати або відхиляти дії агентів з причиною" },
  { id: "agents:read", group: "Агенти і якість", allows: "бачити всіх агентів: запуски, успішність, невдалі дії" },
  { id: "agents:kb", group: "Агенти і якість", allows: "бачити лише агентів, які працюють з базою знань" },
  { id: "agents:eval", group: "Агенти і якість", allows: "запускати серії оцінок якості (екрана для цього ще немає)" },
  { id: "feedback:read", group: "Агенти і якість", allows: "бачити відгуки і оцінки (текст маскований)" },
  { id: "kb:read", group: "База знань", allows: "читати статті і перевіряти пошук" },
  { id: "kb:write", group: "База знань", allows: "створювати, редагувати, видаляти статті і переіндексувати одну статтю" },
  { id: "kb:reindex_all", group: "База знань", allows: "переіндексувати всю базу знань (ChromaDB)" },
  { id: "status:read", group: "Сервіси і обслуговування", allows: "бачити стан сервісів, інциденти і здоров'я компонентів" },
  { id: "alerts:ack", group: "Сервіси і обслуговування", allows: "підтверджувати алерти" },
  { id: "services:restart", group: "Сервіси і обслуговування", allows: "перезапускати сервіс з обов'язковою причиною" },
  { id: "backups:read", group: "Сервіси і обслуговування", allows: "бачити історію бекапів" },
  { id: "backups:create", group: "Сервіси і обслуговування", allows: "створювати бекап бази або стану агентів" },
  { id: "backups:restore", group: "Сервіси і обслуговування", allows: "відновлювати бекап (руйнівна дія, лише адміністратор)" },
  { id: "analytics:read", group: "Аналітика і аудит", allows: "бачити статистику: LLM, канали, географію, базу знань" },
  { id: "audit:read", group: "Аналітика і аудит", allows: "читати журнал аудиту" },
  { id: "users:manage", group: "Адміністрування", allows: "створювати ролі, призначати ролі й окремі права користувачам (з аудитом)" },
] as const;

export type Permission = (typeof PERMISSION_CATALOG)[number]["id"];
export const PERMISSIONS = PERMISSION_CATALOG.map((p) => p.id) as Permission[];
export const PERMISSION_GROUPS = [...new Set(PERMISSION_CATALOG.map((p) => p.group))];
export const permissionInfo = (id: Permission) => PERMISSION_CATALOG.find((p) => p.id === id)!;

export type RoleId = string;

export interface RoleDef {
  id: RoleId;
  title: string;
  duties: string; // що роль має робити
  permissions: Permission[];
  mfa: boolean; // другий фактор на вході
  builtIn: boolean; // базові ролі не видаляються; власні створює адміністратор
}

// Адміністратор завжди має всі права: його роль не редагується, щоб не втратити доступ до системи.
export const LOCKED_ROLE: RoleId = "admin";

export const BASE_ROLES: RoleDef[] = [
  {
    id: "admin",
    title: "Адміністратор",
    duties: "Керує доступами: ролі, права окремих користувачів, призначення. Відновлює бекапи. Останній рівень ескалації в усіх розділах.",
    permissions: PERMISSIONS,
    mfa: true,
    builtIn: true,
  },
  {
    id: "operator",
    title: "HITL-оператор",
    duties: "Розбирає чергу погоджень: перевіряє аргументи дії, погоджує, змінює або відхиляє з причиною. Персональні дані відкриває лише тоді, коли без них не можна вирішити.",
    permissions: ["orders:read", "approvals:read", "approvals:decide", "customers:read", "customers:pii_reveal", "alerts:ack"],
    mfa: true,
    builtIn: true,
  },
  {
    id: "support",
    title: "Підтримка клієнтів",
    duties: "Відповідає клієнтам: знаходить замовлення і клієнта, відкриває персональні дані з причиною, фіксує відгуки. Погодження агентів не бачить.",
    permissions: ["orders:read", "customers:read", "customers:pii_reveal", "feedback:read"],
    mfa: false,
    builtIn: true,
  },
  {
    id: "kb_curator",
    title: "Куратор бази знань",
    duties: "Веде статті бази знань: створює, редагує, переіндексовує окремі статті, перевіряє пошук і поріг 0.72. Бачить лише агентів, які працюють з базою знань.",
    permissions: ["kb:read", "kb:write", "agents:kb"],
    mfa: false,
    builtIn: true,
  },
  {
    id: "analyst",
    title: "Аналітик якості",
    duties: "Оцінює якість відповідей агентів за відгуками і невдалими діями, аналізує статистику, запускає серії оцінок. Замовлень і персональних даних клієнтів не бачить.",
    permissions: ["agents:read", "agents:eval", "feedback:read", "kb:read", "analytics:read"],
    mfa: false,
    builtIn: true,
  },
  {
    id: "ops",
    title: "Чергове (ops)",
    duties: "Стежить за станом сервісів і чергою алертів, підтверджує їх, веде журнал інциденту. Перезапуски і бекапи робить технічна підтримка.",
    permissions: ["orders:read", "agents:read", "status:read", "alerts:ack", "audit:read"],
    mfa: true,
    builtIn: true,
  },
  {
    id: "tech_support",
    title: "Технічна підтримка",
    duties: "Перезапускає сервіси, переіндексовує всю базу знань, створює бекапи і переглядає їх історію. Відновлення з бекапу робить лише адміністратор. Клієнтів і погоджень не бачить.",
    permissions: ["status:read", "alerts:ack", "services:restart", "kb:reindex_all", "backups:read", "backups:create", "agents:read", "audit:read"],
    mfa: true,
    builtIn: true,
  },
];

// Чиста перевірка за базовою роллю (без збережених змін). Для тестів і довідки; інтерфейс бере права зі сховища.
export function can(role: RoleId | undefined, permission: Permission): boolean {
  return !!role && BASE_ROLES.find((r) => r.id === role)?.permissions.includes(permission) === true;
}
