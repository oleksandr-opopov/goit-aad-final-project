import type {
  Agent, Alert, Approval, ApprovalDecision, AuditEntry, Backup, BackupTarget, Customer, Feedback, KbDoc, KbInput, Order, Range, SearchHit, ServiceHealth,
} from "./types";
import { deleteRole, listRoles, saveRole, setUserGrants, setUserRole, type RoleInput } from "../auth/access";
import type { Permission } from "../auth/roles";
import { agentActions, channelStats, geoTree, groupWindow, kbStats, llmStats, serviceEvents, serviceWindow, summary } from "./analytics";
import { KB_SEED } from "./kbArticles";

// Мок-бекенд консолі. Тестові дані, без реальних персональних даних. Інтерфейс збігається з майбутнім клієнтом
// до gateway/records/feedback/orchestrator (DESIGN.md §6). Стан зберігається в пам'яті процесу.

const T0 = Date.parse("2026-12-22T09:00:00Z");
const at = (min: number) => new Date(T0 + min * 60_000).toISOString();
const delay = <T,>(value: T, ms = 180): Promise<T> => new Promise((r) => setTimeout(() => r(structuredClone(value)), ms));

export function maskEmail(email: string): string {
  const [user, domain] = email.split("@");
  return `${user.slice(0, 1)}***@${domain}`;
}
// Лишаємо перші 3 цифри (код країни) і останні дві; решту цифр приховуємо.
export function maskPhone(phone: string): string {
  const positions = [...phone].flatMap((ch, i) => (/\d/.test(ch) ? [i] : []));
  const keep = new Set([...positions.slice(0, 3), ...positions.slice(-2)]);
  return [...phone].map((ch, i) => (/\d/.test(ch) && !keep.has(i) ? "•" : ch)).join("");
}

const customers: Customer[] = [
  { id: "C-1001", name: "Тарас Коваль", email: "taras.koval@example.test", phone: "+380 67 111 22 33", city: "Київ", segment: "returning", notes: "Просить номери з видом на місто", orderIds: ["BK-7F3A21C0", "BK-9B2D44E1"], feedbackIds: ["FB-201"] },
  { id: "C-1002", name: "Оксана Гриценко", email: "oksana.h@example.test", phone: "+380 50 444 55 66", city: "Львів", segment: "vip", notes: "Оплата лише карткою", orderIds: ["BK-3C9E0B77"], feedbackIds: ["FB-202", "FB-205"] },
  { id: "C-1003", name: "Павло Дяченко", email: "p.diachenko@example.test", phone: "+380 93 777 88 99", city: "Одеса", segment: "new", notes: "", orderIds: ["BK-5A1F6D20"], feedbackIds: [] },
  { id: "C-1004", name: "Юлія Федоренко", email: "yulia.f@example.test", phone: "+380 63 200 30 40", city: "Харків", segment: "returning", notes: "Чутлива до сум у EUR", orderIds: ["BK-8E4B2A93", "BK-1D7C5F06"], feedbackIds: ["FB-203"] },
];

const orders: Order[] = [
  { id: "BK-7F3A21C0", customerId: "C-1001", requestId: "req_a1", city: "Париж", hotel: "Hotel Lutetia", nights: 3, totalEur: 900, currency: "UAH", order: "confirmed", payment: "paid", steps: "done", tracking: "active", state: "confirmed", createdAt: at(0), updatedAt: at(12), timeline: [
    { ts: at(0), text: "Запит прийнято (planner → booker)" }, { ts: at(3), text: "Погодження оператором: approve" }, { ts: at(6), text: "Замовлення підтверджено партнером" }, { ts: at(9), text: "Оплата отримана" }, { ts: at(12), text: "Післябронювальні кроки виконано" }] },
  { id: "BK-9B2D44E1", customerId: "C-1001", requestId: "req_a2", city: "Відень", hotel: "Hotel Sacher", nights: 2, totalEur: 640, currency: "UAH", order: "confirmed", payment: "pending", steps: "scheduled", tracking: "active", state: "pending", createdAt: at(40), updatedAt: at(41), timeline: [
    { ts: at(40), text: "Запит прийнято (booker)" }, { ts: at(41), text: "Погоджено оператором, очікує оплати (payment_pending)" }] },
  { id: "BK-3C9E0B77", customerId: "C-1002", requestId: "req_b1", city: "Мадрид", hotel: "Hotel Villa Real", nights: 4, totalEur: 1280, currency: "USD", order: "cancelled", payment: "failed", steps: "cancelled", tracking: "cancelled", state: "failed", createdAt: at(20), updatedAt: at(25), timeline: [
    { ts: at(20), text: "Запит прийнято (booker)" }, { ts: at(22), text: "Оплата відхилена банком" }, { ts: at(25), text: "Замовлення скасовано (payment_failed)" }] },
  { id: "BK-5A1F6D20", customerId: "C-1003", requestId: "req_c1", city: "Прага", hotel: "Hotel Yellow", nights: 2, totalEur: 380, currency: "PLN", order: "confirmed", payment: "pending", steps: "scheduled", tracking: "active", state: "pending", createdAt: at(55), updatedAt: at(56), timeline: [
    { ts: at(55), text: "Запит прийнято (booker)" }, { ts: at(56), text: "Погоджено оператором, очікує оплати (payment_pending)" }] },
  { id: "BK-8E4B2A93", customerId: "C-1004", requestId: "req_d1", city: "Берлін", hotel: "Hotel Adlon", nights: 2, totalEur: 720, currency: "EUR", order: "confirmed", payment: "paid", steps: "scheduled", tracking: "active", state: "confirmed", createdAt: at(70), updatedAt: at(72), timeline: [
    { ts: at(70), text: "Запит прийнято (booker)" }, { ts: at(72), text: "Оплата отримана, чекаємо трансфер" }] },
  { id: "BK-1D7C5F06", customerId: "C-1004", requestId: "req_d2", city: "Рим", hotel: "Hotel Raphael", nights: 3, totalEur: 1050, currency: "GBP", order: "confirmed", payment: "paid", steps: "done", tracking: "active", state: "confirmed", createdAt: at(90), updatedAt: at(95), timeline: [
    { ts: at(90), text: "Запит прийнято (booker)" }, { ts: at(95), text: "Виконано усі кроки" }] },
];

const approvals: Approval[] = [
  { id: "AP-3301", sessionId: "ses_3f9a0c1b", agent: "booker", action: "booking.create", summary: "Створити бронювання: Відень, 2 ночі, 640 EUR", args: { city: "Відень", hotel: "Hotel Sacher", nights: 2, total_eur: 640 }, status: "pending_approval", requestedAt: at(38), deadlineAt: at(38 + 30) },
  { id: "AP-3302", sessionId: "ses_77de12aa", agent: "booker", action: "booking.create", summary: "Створити бронювання: Прага, 2 ночі, 380 EUR", args: { city: "Прага", hotel: "Hotel Yellow", nights: 2, total_eur: 380 }, status: "pending_approval", requestedAt: at(54), deadlineAt: at(54 + 30) },
  { id: "AP-3299", sessionId: "ses_0c4e8d55", agent: "booker", action: "refund.issue", summary: "Повернення 320 EUR за скасованим бронюванням", args: { booking_id: "BK-3C9E0B77", amount_eur: 320 }, status: "approved", requestedAt: at(30), deadlineAt: at(60), decidedBy: "Марко Шевченко", reason: "Підтверджено скасування клієнтом" },
];

const agents: Agent[] = [
  { id: "planner", framework: "langgraph", status: "ok", runs24h: 412, successRate: 0.97, p50Ms: 2100, p90Ms: 6400, stopReasons: { completed: 401, error: 6, timeout: 5 }, usesKb: false },
  { id: "researcher", framework: "langgraph", status: "ok", runs24h: 633, successRate: 0.93, p50Ms: 3100, p90Ms: 7800, stopReasons: { completed: 589, no_documents: 31, error: 13 }, usesKb: true },
  { id: "booker", framework: "langgraph", status: "degraded", runs24h: 190, successRate: 0.82, p50Ms: 4800, p90Ms: 14200, stopReasons: { completed: 156, rejected: 22, timeout: 9, max_steps: 3 }, usesKb: false },
  { id: "general", framework: "langgraph", status: "ok", runs24h: 521, successRate: 0.99, p50Ms: 1900, p90Ms: 4300, stopReasons: { completed: 516, content_filtered: 5 }, usesKb: true },
  { id: "quality_crew", framework: "crewai", status: "ok", runs24h: 418, successRate: 0.98, p50Ms: 5200, p90Ms: 9100, stopReasons: { completed: 410, error: 8 }, usesKb: false },
  { id: "researcher_crew", framework: "crewai", status: "ok", runs24h: 96, successRate: 0.94, p50Ms: 6100, p90Ms: 11800, stopReasons: { completed: 90, no_documents: 6 }, usesKb: true },
];

// Фрагменти: блоки тексту по два в один фрагмент для пошуку (як у записі ChromaDB). Мінімум один.
export function chunkCount(body: string): number {
  const blocks = body.split(/\n\s*\n/).filter((b) => b.trim());
  return Math.max(1, Math.ceil(blocks.length / 2));
}

const kb: KbDoc[] = KB_SEED.map((s) => ({
  id: s.id, title: s.title, category: s.category, body: s.body, chunks: chunkCount(s.body), indexedAt: at(-600),
  updatedAt: at(-600), updatedBy: "Денис Лисенко", version: 1, maxDistance: 0.72,
}));

const feedback: Feedback[] = [
  { id: "FB-201", textMasked: "Дуже зручно, номер чудовий. Контакт: [EMAIL_REDACTED]", status: "scored", quality: 5, createdAt: at(15), customerId: "C-1001" },
  { id: "FB-202", textMasked: "Оплата пройшла з другої спроби", status: "scored", quality: 3, createdAt: at(26), customerId: "C-1002" },
  { id: "FB-203", textMasked: "Агент не знайшов відповідь про трансфер", status: "quality_pending", createdAt: at(72), customerId: "C-1004" },
  { id: "FB-204", textMasked: "Перевірте, будь ласка, курс у звіті", status: "event_pending", createdAt: at(80) },
  { id: "FB-205", textMasked: "Потрібен інший готель у тому ж районі", status: "scored", quality: 4, createdAt: at(31), customerId: "C-1002" },
];

const services: ServiceHealth[] = [
  { id: "gateway", title: "Gateway (Rust)", group: "gateway", status: "ok", latencyMs: 12, uptime30d: 99.98, lastCheck: at(0) },
  { id: "orchestrator", title: "Orchestrator (LangGraph)", group: "agents", status: "ok", latencyMs: 18, uptime30d: 99.91, lastCheck: at(0) },
  { id: "crew-agents", title: "Crew agents (CrewAI)", group: "agents", status: "ok", latencyMs: 22, uptime30d: 99.87, lastCheck: at(0) },
  { id: "mcp-travel", title: "MCP travel (інструменти)", group: "agents", status: "ok", latencyMs: 9, uptime30d: 99.95, lastCheck: at(0) },
  { id: "records-service", title: "Records (Rust)", group: "data", status: "ok", latencyMs: 6, uptime30d: 99.99, lastCheck: at(0) },
  { id: "feedback-service", title: "Feedback (Rust)", group: "data", status: "ok", latencyMs: 7, uptime30d: 99.96, lastCheck: at(0) },
  { id: "records-db", title: "PostgreSQL (records, feedback, orchestrator)", group: "data", status: "ok", latencyMs: 3, uptime30d: 100, lastCheck: at(0) },
  { id: "chroma-db", title: "ChromaDB (база знань)", group: "data", status: "degraded", latencyMs: 180, uptime30d: 99.2, lastCheck: at(0), incident: "Повільні запити пошуку, 2 хв" },
  { id: "nats", title: "NATS JetStream (події)", group: "data", status: "ok", latencyMs: 2, uptime30d: 99.99, lastCheck: at(0) },
  { id: "partner-mock", title: "Партнер (partner-mock)", group: "external", status: "ok", latencyMs: 41, uptime30d: 99.7, lastCheck: at(0) },
  { id: "llm-provider", title: "LLM-провайдер (OpenCode Go)", group: "external", status: "ok", latencyMs: 820, uptime30d: 99.4, lastCheck: at(0) },
  { id: "langfuse-web", title: "Langfuse (трасування)", group: "observability", status: "ok", latencyMs: 25, uptime30d: 99.9, lastCheck: at(0) },
];

let alerts: Alert[] = [
  { id: "AL-901", ts: at(56), severity: "warning", source: "booker", message: "Погодження AP-3302 очікує оператора понад 15 хв", acked: false, link: "/approvals" },
  { id: "AL-902", ts: at(41), severity: "info", source: "partner-mock", message: "Оплата BK-9B2D44E1 ще не отримана", acked: false, link: "/orders/BK-9B2D44E1" },
  { id: "AL-903", ts: at(25), severity: "warning", source: "chroma-db", message: "Пошук у базі знань повільніший за норму", acked: false, link: "/status" },
  { id: "AL-904", ts: at(22), severity: "critical", source: "orders", message: "Оплата BK-3C9E0B77 відхилена, замовлення скасовано", acked: true, link: "/orders/BK-3C9E0B77" },
];

// Запис в журнал аудиту для дій, які змінюють систему або доступи.
const record = (actor: string, action: string, target: string, reason?: string) => {
  audit.unshift({ id: `AU-${audit.length + 1}`, ts: new Date().toISOString(), actor, action, target, reason });
};

const BACKUP_TARGETS: Record<BackupTarget, { title: string; sizeGb: number; durationSec: number }> = {
  "records-db": { title: "PostgreSQL: records, feedback, orchestrator, console", sizeGb: 2.4, durationSec: 96 },
  "chroma-db": { title: "ChromaDB: база знань", sizeGb: 0.6, durationSec: 31 },
  "agent-state": { title: "Стан агентів (SQLite)", sizeGb: 0.2, durationSec: 9 },
};
export { BACKUP_TARGETS };

// Бекапи: щодня о 03:00 UTC за останні чотири дні для кожної цілі, плюс ручні за сьогодні.
const backups: Backup[] = (() => {
  const list: Backup[] = [];
  let n = 1;
  for (let day = 1; day <= 4; day++) {
    for (const target of Object.keys(BACKUP_TARGETS) as BackupTarget[]) {
      const t = BACKUP_TARGETS[target];
      list.push({
        id: `BKP-${String(n++).padStart(4, "0")}`, target, status: "ok", trigger: "auto", initiatedBy: "планувальник",
        createdAt: new Date(Date.parse("2026-12-22T03:00:00Z") - day * 86_400_000).toISOString(),
        sizeGb: +(t.sizeGb * (0.97 + (day % 3) * 0.02)).toFixed(2), durationSec: t.durationSec + day,
      });
    }
  }
  list.push({ id: `BKP-${String(n++).padStart(4, "0")}`, target: "records-db", status: "ok", trigger: "manual", initiatedBy: "Павло Ткачук", reason: "Перед оновленням схеми console", createdAt: at(-80), sizeGb: 2.41, durationSec: 98 });
  list.push({ id: `BKP-${String(n++).padStart(4, "0")}`, target: "chroma-db", status: "failed", trigger: "manual", initiatedBy: "Павло Ткачук", reason: "Перед повною переіндексацією", createdAt: at(-38), sizeGb: 0, durationSec: 60, error: "ChromaDB не відповів за 60 с, бекап перервано" });
  return list.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
})();

const audit: AuditEntry[] = [
  { id: "AU-1", ts: at(3), actor: "Марко Шевченко", action: "approval.approve", target: "AP-3301", reason: "Перевірив ціну й наявність" },
  { id: "AU-2", ts: at(33), actor: "Ірина Бондаренко", action: "customer.pii_reveal", target: "C-1001", reason: "Звернення клієнта за дзвінком" },
  { id: "AU-3", ts: at(60), actor: "Марко Шевченко", action: "approval.approve", target: "AP-3299", reason: "Підтверджено скасування клієнтом" },
  { id: "AU-4", ts: at(61), actor: "Олена Ковальчук", action: "user.role_change", target: "u-sup", reason: "Новий співробітник підтримки" },
];

export const WEEK_SERIES = [
  { day: "Пн", created: 18, confirmed: 14 },
  { day: "Вт", created: 24, confirmed: 19 },
  { day: "Ср", created: 21, confirmed: 17 },
  { day: "Чт", created: 30, confirmed: 24 },
  { day: "Пт", created: 27, confirmed: 23 },
  { day: "Сб", created: 36, confirmed: 31 },
  { day: "Нд", created: 33, confirmed: 28 },
];

const bySearch = (q: string, ...fields: (string | undefined)[]) =>
  fields.some((f) => (f ?? "").toLowerCase().includes(q.trim().toLowerCase()));

// Клієнт API. Усі методи асинхронні, як у реальному HTTP-клієнті.
export const api = {
  listOrders: (q = "", status?: string) =>
    delay(orders.filter((o) => (!status || o.state === status) && (!q || bySearch(q, o.id, o.hotel, o.city, customerName(o.customerId)))).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))),
  getOrder: (id: string) => delay(orders.find((o) => o.id === id) ?? null),
  listApprovals: (status?: string) => delay(approvals.filter((a) => !status || a.status === status)),
  decideApproval: (id: string, decision: ApprovalDecision, actor: string, reason: string) => {
    if (!reason.trim()) return Promise.reject(new Error("Причина обов'язкова"));
    const a = approvals.find((x) => x.id === id);
    if (!a || a.status !== "pending_approval") return Promise.reject(new Error("Погодження вже закрите"));
    a.status = decision === "approve" ? "approved" : decision === "edit" ? "edited" : "rejected";
    a.decidedBy = actor;
    a.reason = reason;
    audit.unshift({ id: `AU-${audit.length + 1}`, ts: new Date().toISOString(), actor, action: `approval.${decision}`, target: id, reason });
    return delay(a);
  },
  listCustomers: (q = "") => delay(customers.filter((c) => !q || bySearch(q, c.name, c.email, c.phone, c.city, c.id))),
  getCustomer: (id: string, reveal = false, actor = "", reason = "") => {
    const c = customers.find((x) => x.id === id);
    if (!c) return delay(null);
    if (reveal) {
      if (!reason.trim()) return Promise.reject(new Error("Вкажіть причину відкриття персональних даних"));
      audit.unshift({ id: `AU-${audit.length + 1}`, ts: new Date().toISOString(), actor, action: "customer.pii_reveal", target: id, reason });
      return delay({ ...c });
    }
    return delay({ ...c, name: `${c.name.split(" ")[0]} ••••`, email: maskEmail(c.email), phone: maskPhone(c.phone), notes: c.notes ? "••••" : "" });
  },
  listAgents: () => delay(agents),
  // Права і ролі. Кожна зміна проходить перевірку на блокування і пишеться в аудит.
  listRoles: () => delay(listRoles()),
  saveRole: (input: RoleInput, actor: string, reason: string) => {
    const r = saveRole(input);
    if (!r.ok) return Promise.reject(new Error(r.error));
    record(actor, input.id ? "role.update" : "role.create", r.id ?? "", reason);
    return delay(r.id);
  },
  deleteRole: (id: string, actor: string, reason: string) => {
    const r = deleteRole(id);
    if (!r.ok) return Promise.reject(new Error(r.error));
    record(actor, "role.delete", id, reason);
    return delay(true);
  },
  setUserRole: (userId: string, roleId: string, actor: string, reason: string) => {
    const r = setUserRole(userId, roleId);
    if (!r.ok) return Promise.reject(new Error(r.error));
    record(actor, "user.role_change", userId, `${reason} → ${roleId}`);
    return delay(true);
  },
  setUserGrants: (userId: string, add: Permission[], remove: Permission[], actor: string, reason: string) => {
    const r = setUserGrants(userId, add, remove);
    if (!r.ok) return Promise.reject(new Error(r.error));
    record(actor, "user.grants_change", userId, reason);
    return delay(true);
  },
  // Обслуговування: перезапуск сервісу. Сервіс на час перезапуску — деградація, потім знову працює.
  restartService: (id: string, actor: string, reason: string) => new Promise<void>((resolve, reject) => {
    const svc = services.find((x) => x.id === id);
    if (!svc) return reject(new Error("Сервіс не знайдено"));
    record(actor, "service.restart", id, reason);
    svc.status = "degraded";
    svc.incident = "Перезапуск: очікуємо готовності";
    setTimeout(() => {
      svc.status = "ok";
      svc.incident = undefined;
      svc.lastCheck = new Date().toISOString();
      resolve();
    }, 2000);
  }),
  // Повна переіндексація бази знань: усі статті, нові фрагменти. Результат — кількість статей і фрагментів.
  reindexAllKb: (actor: string, reason: string) => new Promise<{ docs: number; chunks: number }>((resolve) => {
    record(actor, "kb.reindex_all", "knowledge_base", reason);
    setTimeout(() => {
      const now = new Date().toISOString();
      kb.forEach((d) => { d.chunks = chunkCount(d.body); d.indexedAt = now; });
      resolve({ docs: kb.length, chunks: kb.reduce((n, d) => n + d.chunks, 0) });
    }, 2500);
  }),
  listBackups: () => delay(backups),
  createBackup: (target: BackupTarget, actor: string, reason: string) => new Promise<Backup>((resolve) => {
    const t = BACKUP_TARGETS[target];
    const item: Backup = {
      id: `BKP-${String(backups.length + 1).padStart(4, "0")}`, target, status: "running", trigger: "manual", initiatedBy: actor,
      reason, createdAt: new Date().toISOString(), sizeGb: 0, durationSec: 0,
    };
    backups.unshift(item);
    record(actor, "backup.create", target, reason);
    setTimeout(() => {
      item.status = "ok";
      item.sizeGb = t.sizeGb;
      item.durationSec = t.durationSec;
      resolve({ ...item });
    }, 2500);
  }),
  restoreBackup: (id: string, actor: string, reason: string) => new Promise<void>((resolve, reject) => {
    const b = backups.find((x) => x.id === id);
    if (!b || b.status !== "ok") return reject(new Error("Відновити можна лише успішний бекап"));
    record(actor, "backup.restore", id, reason);
    setTimeout(resolve, 3000);
  }),
  // Останні 60 запусків агента, від найстарішого до найновішого.
  listAgentActions: (id: string) => delay(agentActions(agents.find((a) => a.id === id) ?? agents[0])),
  listKb: () => delay(kb),
  getKb: (id: string) => delay(kb.find((d) => d.id === id) ?? null),
  // Створення і редагування пишуть текст одразу, але фрагменти оновлюються лише після переіндексації.
  createKb: (input: KbInput, actor: string) => {
    const now = new Date().toISOString();
    const doc: KbDoc = { id: `kb-${Date.now().toString(36)}`, ...input, chunks: 0, indexedAt: "", updatedAt: now, updatedBy: actor, version: 1, maxDistance: 0.72 };
    kb.unshift(doc);
    audit.unshift({ id: `AU-${audit.length + 1}`, ts: now, actor, action: "kb.create", target: doc.id, reason: doc.title });
    return delay(doc);
  },
  updateKb: (id: string, input: KbInput, actor: string) => {
    const doc = kb.find((d) => d.id === id);
    if (!doc) return Promise.reject(new Error("Документ не знайдено"));
    const now = new Date().toISOString();
    Object.assign(doc, input, { version: doc.version + 1, updatedAt: now, updatedBy: actor });
    audit.unshift({ id: `AU-${audit.length + 1}`, ts: now, actor, action: "kb.update", target: id, reason: `версія ${doc.version}` });
    return delay(doc);
  },
  deleteKb: (id: string, actor: string) => {
    const i = kb.findIndex((d) => d.id === id);
    if (i < 0) return Promise.reject(new Error("Документ не знайдено"));
    const [removed] = kb.splice(i, 1);
    audit.unshift({ id: `AU-${audit.length + 1}`, ts: new Date().toISOString(), actor, action: "kb.delete", target: id, reason: removed.title });
    return delay(true);
  },
  // Переіндексація: ~2 с, як у реальному воркері ChromaDB. Результат — кількість фрагментів.
  reindexKb: (id: string, actor: string) => new Promise<{ chunks: number; seconds: number }>((resolve, reject) => {
    if (!kb.some((d) => d.id === id)) return reject(new Error("Документ не знайдено"));
    setTimeout(() => {
      const doc = kb.find((d) => d.id === id);
      if (!doc) return reject(new Error("Документ видалено під час індексації"));
      doc.chunks = chunkCount(doc.body);
      doc.indexedAt = new Date().toISOString();
      audit.unshift({ id: `AU-${audit.length + 1}`, ts: doc.indexedAt, actor, action: "kb.reindex", target: id, reason: `${doc.chunks} фрагм.` });
      resolve({ chunks: doc.chunks, seconds: 2 });
    }, 1800);
  }),
  searchKb: (q: string) => delay(kb.filter((d) => d.indexedAt && bySearch(q, d.id, d.title)).map((d, i) => ({ doc: d.id, title: d.title, distance: +(0.31 + i * 0.07).toFixed(2) })).filter((h) => h.distance <= 0.72)),
  // Статистика звернень агентів до бази знань за період.
  kbUsage: (range: Range) => delay(kbStats(range, kb.map((d) => ({ id: d.id, title: d.title })))),
  listFeedback: () => delay(feedback),
  listServices: () => delay(services),
  listAlerts: () => delay(alerts),
  ackAlert: (id: string, actor: string) => {
    alerts = alerts.map((a) => (a.id === id ? { ...a, acked: true } : a));
    audit.unshift({ id: `AU-${audit.length + 1}`, ts: new Date().toISOString(), actor, action: "alert.ack", target: id });
    return delay(true);
  },
  // Ряд за 7 днів для графіка на огляді: створені і підтверджені замовлення.
  ordersSeries: () => delay(WEEK_SERIES),
  // Моніторинг: 60 хвилин стану, хронологія подій, агрегат групи для публічної сторінки.
  serviceWindow: (id: string) => delay(serviceWindow(id)),
  serviceEvents: (id: string) => delay(serviceEvents(id)),
  groupWindow: (ids: string[]) => delay(groupWindow(ids)),
  // Статистика за період: день, тиждень, місяць.
  summary: (range: Range) => delay(summary(range)),
  llmStats: (range: Range) => delay(llmStats(range)),
  channelStats: (range: Range) => delay(channelStats(range)),
  geoTree: (range: Range) => delay(geoTree(range)),
  listAudit: () => delay(audit),
  search: (q: string): Promise<SearchHit[]> => {
    if (!q.trim()) return delay([]);
    const hits: SearchHit[] = [
      ...orders.filter((o) => bySearch(q, o.id, o.hotel, o.city)).map((o) => ({ kind: "order" as const, id: o.id, title: `${o.id} · ${o.hotel}`, subtitle: `${o.city}, оплата: ${o.payment}`, link: `/orders/${o.id}` })),
      ...customers.filter((c) => bySearch(q, c.name, c.id)).map((c) => ({ kind: "customer" as const, id: c.id, title: `${c.id} · ${c.name.split(" ")[0]} ••••`, subtitle: c.city, link: `/customers/${c.id}` })),
      ...agents.filter((a) => bySearch(q, a.id, a.framework)).map((a) => ({ kind: "agent" as const, id: a.id, title: a.id, subtitle: `${a.framework}, статус ${a.status}`, link: "/agents" })),
      ...kb.filter((d) => bySearch(q, d.id, d.title)).map((d) => ({ kind: "kb" as const, id: d.id, title: d.title, subtitle: "База знань", link: `/kb/${d.id}` })),
      ...approvals.filter((a) => bySearch(q, a.id, a.summary)).map((a) => ({ kind: "approval" as const, id: a.id, title: a.id, subtitle: a.summary, link: "/approvals" })),
    ];
    return delay(hits.slice(0, 12));
  },
};

function customerName(id: string): string {
  return customers.find((c) => c.id === id)?.name ?? "";
}

// Події для сповіщень у шапці. Запускається один раз на сесію; у проді це SSE/WebSocket з gateway.
type Listener = (alert: Alert) => void;
const listeners = new Set<Listener>();
export function subscribeAlerts(fn: Listener): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
let started = false;
export function startSimulation(): void {
  if (started) return;
  started = true;
  let n = 905;
  const script: Omit<Alert, "id" | "ts" | "acked">[] = [
    { severity: "info", source: "planner", message: "Новий запит: 3 ночі, Берлін" },
    { severity: "warning", source: "booker", message: "Таймаут агента booker (30 с), запит повторено" },
    { severity: "info", source: "feedback", message: "Новий відгук FB-206 перевірено" },
    { severity: "critical", source: "records-service", message: "Подія booking.confirmed не доставлена, 3 спроби" },
  ];
  let i = 0;
  setInterval(() => {
    const base = script[i++ % script.length];
    const alert: Alert = { ...base, id: `AL-${n++}`, ts: new Date().toISOString(), acked: false };
    alerts = [alert, ...alerts].slice(0, 50);
    listeners.forEach((l) => l(alert));
  }, 25_000);
}
