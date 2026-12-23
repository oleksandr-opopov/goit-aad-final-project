import type { KbCategory, KbStats, Range, SearchHit, Summary, TrendPoint, ActionOutcome, Agent, AgentAction, AgentStatus, Approval, ApprovalDecision, ApprovalStatus, AuditEntry, BookingState, Feedback, FeedbackStatus, HealthLevel, Order, PaymentStatus, ServiceEvent, ServiceGroup, ServiceHealth, ServiceWindow, TimelineEvent } from "./types";

// Живі адміністративні дані з бекенду (через dev-проксі /api/admin, див. vite-plugins/adminProxy.ts):
// журнал аудиту, бронювання, погодження. Порожня або недоступна відповідь показується як помилка, а не як порожній список.

export interface AuditRow {
  id: number;
  event_id: string;
  ts: string;
  actor_type: "client" | "agent" | "approver" | "console_user" | "system";
  actor_id: string;
  session_id: string | null;
  client_id: string | null;
  action: string;
  booking_id: string | null;
  details: Record<string, unknown>;
}

export interface LiveBooking {
  request_id: string;
  booking_id: string | null;
  city: string;
  nights: number;
  total_cost_eur: string;
  status: string;
  updated_at: string;
}

export interface CustomerRow {
  id: string;
  name: string;
  email: string;
  phone: string;
  city: string;
  segment: "new" | "returning" | "vip";
  notes: string;
  orders_count: number;
  revealed?: boolean;
}

export interface ApprovalRow {
  id: number;
  session_id: string;
  client_id: string | null;
  requested_at: string;
  tool: string | null;
  args: Record<string, string | number>;
  decision: ApprovalDecision | null;
  decided_by: string | null;
  reason: string | null;
  decided_at: string | null;
}

export interface AuditQuery {
  limit?: number;
  offset?: number;
  booking_id?: string;
  actor_id?: string;
  session_id?: string;
  action?: string;
}

// Імена користувачів консолі з records; заповнює сховище доступів після завантаження.
const knownUserNames = new Map<string, string>();

/** Ім'я користувача консолі за ідентифікатором; невідомий ідентифікатор лишається як є. */
export function userName(id: string): string {
  return knownUserNames.get(id) ?? id;
}

export function registerUserNames(users: { id: string; name: string }[]): void {
  knownUserNames.clear();
  for (const u of users) knownUserNames.set(u.id, u.name);
}

async function getJson<T>(path: string): Promise<T> {
  const res = await fetch(path, { headers: { accept: "application/json" } });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}) as { error?: string; message?: string; code?: string });
    throw Object.assign(new Error(body.message ?? body.error ?? `HTTP ${res.status}`), { code: body.code, status: res.status });
  }
  return (await res.json()) as T;
}

function withQuery(path: string, params: Record<string, string | number | undefined>): string {
  const qs = Object.entries(params)
    .filter(([, v]) => v !== undefined && v !== "")
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
    .join("&");
  return qs ? `${path}?${qs}` : path;
}

export async function fetchAuditRows(query: AuditQuery = {}): Promise<AuditRow[]> {
  const data = await getJson<{ items: AuditRow[] }>(withQuery("/api/admin/audit", { limit: 200, ...query }));
  return data.items;
}

export async function fetchBookings(status?: string): Promise<LiveBooking[]> {
  const data = await getJson<{ items: LiveBooking[] }>(withQuery("/api/admin/bookings", { limit: 200, status }));
  return data.items;
}

/** Рядок аудиту у формі журналу консолі. Користувач консолі (погоджувач, оператор) показується іменем; об'єкт — бронювання, інакше сесія чи клієнт. */
export function toAuditEntry(r: AuditRow): AuditEntry {
  const reason = typeof r.details.reason === "string" && r.details.reason ? r.details.reason : undefined;
  return {
    id: String(r.id),
    ts: r.ts,
    actor: r.actor_type === "approver" || r.actor_type === "console_user" ? userName(r.actor_id) : r.actor_id,
    action: r.action,
    target: r.booking_id ?? r.session_id ?? r.client_id ?? "",
    reason,
  };
}

const STATUS_OF: Record<ApprovalDecision, ApprovalStatus> = { approve: "approved", edit: "edited", reject: "rejected" };

/** Погодження у формі сторінки. Ідентифікатор — номер запису аудиту; рішення вимагає session_id. */
export function toApproval(r: ApprovalRow): Approval {
  const city = r.args.city ?? "—";
  const nights = r.args.nights ?? "?";
  const total = r.args.total_cost_eur;
  return {
    id: `AP-${r.id}`,
    sessionId: r.session_id,
    agent: "booker",
    action: r.tool === "book_hotel" ? "booking.create" : (r.tool ?? "—"),
    summary: r.tool === "book_hotel" ? `Створити бронювання: ${city}, ${nights} ночі${total !== undefined ? `, ${total} EUR` : ""}` : (r.tool ?? "—"),
    args: r.args,
    status: r.decision ? STATUS_OF[r.decision] : "pending_approval",
    requestedAt: r.requested_at,
    decidedBy: r.decided_by ? userName(r.decided_by) : undefined,
    reason: r.reason ?? undefined,
  };
}

/** Список клієнтів з маскованими персональними даними. Пошук q: ID, ім'я, email, місто. */
export async function fetchCustomers(q = ""): Promise<CustomerRow[]> {
  const data = await getJson<{ items: CustomerRow[] }>(withQuery("/api/admin/customers", { limit: 200, q: q || undefined }));
  return data.items;
}

/** Картка клієнта з маскованими даними. Для неіснуючого ID кидає помилку «клієнта не знайдено». */
export async function fetchCustomer(id: string): Promise<CustomerRow> {
  return getJson<CustomerRow>(`/api/admin/customers/${encodeURIComponent(id)}`);
}

/** Розкриття персональних даних. Бекенд спершу пише аудит з причиною і логіном; без запису дані не віддаються. */
export async function revealCustomer(id: string, actorId: string, reason: string): Promise<CustomerRow> {
  const res = await fetch(`/api/admin/customers/${encodeURIComponent(id)}/reveal`, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify({ actor_id: actorId, reason }),
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}) as { error?: string; message?: string });
    throw new Error(body.message ?? body.error ?? `HTTP ${res.status}`);
  }
  return (await res.json()) as CustomerRow;
}

export async function fetchApprovals(status: "pending" | "all"): Promise<Approval[]> {
  const data = await getJson<{ items: ApprovalRow[] }>(withQuery("/api/admin/approvals", { status, limit: 200 }));
  return data.items.map(toApproval);
}

/** Рішення оператора через gateway. approverId — ідентифікатор користувача з сесії консолі. */
export async function decideApproval(sessionId: string, decision: ApprovalDecision, approverId: string, reason: string): Promise<void> {
  const res = await fetch(`/api/admin/sessions/${encodeURIComponent(sessionId)}/approval`, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify({ decision, approver_id: approverId, reason }),
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}) as { error?: string; message?: string });
    throw new Error(body.message ?? body.error ?? `HTTP ${res.status}`);
  }
}

// ---- Замовлення і відгуки з records-service та feedback-service ----

/** Рядок списку бронювань (GET /admin/v1/bookings). */
export interface LiveOrderRow {
  request_id: string;
  booking_id: string | null;
  city: string;
  nights: number;
  total_cost_eur: string;
  status: string;
  updated_at: string;
  client_id: string | null;
  payment_status: string | null;
  post_booking_done: boolean;
}

/** Картка бронювання (GET /admin/v1/bookings/{id}): платежі і перевірки з часом надходження. */
export interface LiveOrderDetail {
  request_id: string;
  booking_id: string | null;
  city: string;
  nights: number;
  total_cost_eur: string;
  status: string;
  client_id: string | null;
  payments: { status: string; provider_event_id: string; received_at: string }[];
  verifications: { step: string; status: string; provider_event_id: string; received_at: string }[];
}

export interface LiveFeedbackRow {
  id: string;
  text: string;
  status: string;
  quality: number | null;
  created_at: string;
}

const STEP_LABEL: Record<string, string> = {
  order: "Замовлення",
  payment: "Оплата",
  post_booking: "Післябронювальні кроки",
  tracking: "Відстеження",
};

const PAYMENT_LABEL: Record<string, string> = { paid: "Оплату отримано", pending: "Очікує оплати", failed: "Оплату відхилено", cancelled: "Оплату скасовано" };

function toPaymentStatus(s: string | null): PaymentStatus {
  return s === "paid" || s === "failed" || s === "cancelled" ? s : "pending";
}

function toBookingState(s: string): BookingState {
  return s === "confirmed" || s === "failed" ? s : "pending";
}

/** Замовлення зі списку. Назви готелю в базі немає, тому hotel порожній; клієнт — лише для бронювань з аудитом booking.created. */
export function toOrder(r: LiveOrderRow): Order {
  const cancelled = r.status === "cancelled";
  return {
    id: r.booking_id ?? r.request_id,
    currency: "EUR",
    customerId: r.client_id ?? "",
    requestId: r.request_id,
    city: r.city,
    hotel: "",
    nights: r.nights,
    totalEur: Number(r.total_cost_eur),
    order: cancelled ? "cancelled" : "confirmed",
    payment: toPaymentStatus(r.payment_status),
    steps: cancelled ? "cancelled" : r.post_booking_done ? "done" : "scheduled",
    tracking: cancelled ? "cancelled" : "active",
    state: toBookingState(r.status),
    createdAt: r.updated_at,
    updatedAt: r.updated_at,
    timeline: [],
  };
}

/** Картка замовлення. Хронологія — платежі і кроки перевірки за часом надходження, від старіших до новіших. */
export function toOrderDetail(d: LiveOrderDetail): Order {
  const events: TimelineEvent[] = [
    ...d.payments.map((p) => ({ ts: p.received_at, text: PAYMENT_LABEL[p.status] ?? `Платіж: ${p.status}` })),
    ...d.verifications.map((v) => ({ ts: v.received_at, text: `${STEP_LABEL[v.step] ?? v.step}: ${v.status === "ok" ? "виконано" : v.status}` })),
  ].sort((a, b) => a.ts.localeCompare(b.ts));
  const last = d.payments.length ? d.payments[d.payments.length - 1] : undefined;
  const base = toOrder({
    request_id: d.request_id,
    booking_id: d.booking_id,
    city: d.city,
    nights: d.nights,
    total_cost_eur: d.total_cost_eur,
    status: d.status,
    updated_at: events.length ? events[events.length - 1].ts : "",
    client_id: d.client_id,
    payment_status: last?.status ?? null,
    post_booking_done: d.verifications.some((v) => v.step === "post_booking" && v.status === "ok"),
  });
  return { ...base, createdAt: events.length ? events[0].ts : "", timeline: events };
}

const FEEDBACK_STATUSES: FeedbackStatus[] = ["event_pending", "quality_pending", "scored"];

/** Відгук у формі сторінки. Текст уже замаскований при збереженні. */
export function toFeedback(r: LiveFeedbackRow): Feedback {
  const status = FEEDBACK_STATUSES.find((s) => s === r.status) ?? "event_pending";
  return { id: r.id, textMasked: r.text, status, quality: r.quality ?? undefined, createdAt: r.created_at };
}

/** Замовлення з бекенду. Фільтр статусу іде на сервер; пошук q — за номером, містом і клієнтом. */
export async function fetchOrders(q = "", status?: string): Promise<Order[]> {
  const data = await getJson<{ items: LiveOrderRow[] }>(withQuery("/api/admin/bookings", { limit: 200, status }));
  const needle = q.trim().toLowerCase();
  return data.items
    .filter((r) => r.booking_id)
    .map(toOrder)
    .filter((o) => !needle || [o.id, o.city, o.customerId].some((f) => f.toLowerCase().includes(needle)));
}

/** Картка замовлення; для неіснуючого номера повертає null (сторінка покаже «не знайдено»). */
export async function fetchOrder(id: string): Promise<Order | null> {
  const res = await fetch(`/api/admin/bookings/${encodeURIComponent(id)}`, { headers: { accept: "application/json" } });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return toOrderDetail((await res.json()) as LiveOrderDetail);
}

/** Відгуки з бекенду, від новіших до старіших. */
export async function fetchFeedback(): Promise<Feedback[]> {
  const data = await getJson<{ items: LiveFeedbackRow[] }>(withQuery("/api/admin/feedback", { limit: 200 }));
  return data.items.map(toFeedback);
}

// ---- Стан компонентів і агенти: gateway (/admin/v1/health, /admin/v1/agents) ----

type LiveLevel = HealthLevel;
export interface LiveHealthMinute {
  ts: string;
  level: LiveLevel;
  latency_ms: number;
}
export interface LiveHealthService {
  service_id: string;
  status: AgentStatus;
  latency_ms: number;
  last_ts: string;
  uptime30d: number;
  samples30d: number;
  minutes: LiveHealthMinute[];
}
export interface LiveAgentStat {
  agent_id: string;
  runs: number;
  success_rate: number;
  p50_ms: number;
  p90_ms: number;
  stop_reasons: Record<string, number>;
  last_ts: string;
}
export interface LiveAgentStep {
  name: string;
  ms: number;
  ok: boolean;
  note?: string | null;
}
export interface LiveAgentAction {
  id: string;
  ts: string;
  outcome: ActionOutcome;
  duration_ms: number;
  steps: LiveAgentStep[];
  error?: string;
}

/** Назва і група компонента в консолі. Невідомий компонент показується під своїм ідентифікатором. */
const SERVICE_META: Record<string, { title: string; group: ServiceGroup }> = {
  gateway: { title: "Gateway (Rust)", group: "gateway" },
  orchestrator: { title: "Orchestrator (LangGraph)", group: "agents" },
  "crew-agents": { title: "Crew agents (CrewAI)", group: "agents" },
  "mcp-travel": { title: "MCP travel (інструменти)", group: "agents" },
  "records-service": { title: "Records (Rust)", group: "data" },
  "feedback-service": { title: "Feedback (Rust)", group: "data" },
  nats: { title: "NATS JetStream (події)", group: "data" },
  "chroma-db": { title: "ChromaDB (база знань)", group: "data" },
  "partner-mock": { title: "Партнер (partner-mock)", group: "external" },
};

const LEVEL_TEXT: Record<LiveLevel, string> = { ok: "Працює", degraded: "Деградація", down: "Недоступний", nodata: "Немає даних" };
const LEVEL_RANK: Record<LiveLevel, number> = { nodata: 0, ok: 1, degraded: 2, down: 3 };

/** Компонент у формі сторінки стану. Поточний стан подається як інцидент, поки компонент не ok. */
export function toServiceHealth(s: LiveHealthService): ServiceHealth {
  const meta = SERVICE_META[s.service_id] ?? { title: s.service_id, group: "data" as ServiceGroup };
  return {
    id: s.service_id,
    title: meta.title,
    group: meta.group,
    status: s.status,
    latencyMs: s.latency_ms,
    uptime30d: s.uptime30d,
    lastCheck: s.last_ts,
    incident: s.status === "ok" ? undefined : `Стан: ${LEVEL_TEXT[s.status]}, затримка ${s.latency_ms} мс`,
  };
}

/** Шкала за 60 хвилин і стабільність: частка виміряних хвилин без деградації. Без жодного виміру — 100. */
export function toServiceWindow(s: LiveHealthService): ServiceWindow {
  const measured = s.minutes.filter((m) => m.level !== "nodata");
  const okCount = measured.filter((m) => m.level === "ok").length;
  return {
    serviceId: s.service_id,
    minutes: s.minutes.map((m) => ({ ts: m.ts, level: m.level, latencyMs: m.latency_ms })),
    stability: measured.length ? Math.round((okCount * 1000) / measured.length) / 10 : 100,
  };
}

/** Найгірший рівень групи для кожної хвилини; якщо в хвилині немає жодного виміру — nodata. */
export function groupLevels(services: LiveHealthService[]): HealthLevel[] {
  const count = Math.max(0, ...services.map((s) => s.minutes.length));
  return Array.from({ length: count }, (_, i) =>
    services.reduce<LiveLevel>((worst, s) => {
      const level = s.minutes[i]?.level ?? "nodata";
      return LEVEL_RANK[level] > LEVEL_RANK[worst] ? level : worst;
    }, "nodata"),
  );
}

/** Зміни стану за виміряні хвилини, найновіші першими. Зміна на ok — інформаційна подія. */
export function serviceTransitions(s: LiveHealthService): ServiceEvent[] {
  const measured = s.minutes.filter((m) => m.level !== "nodata");
  const events: ServiceEvent[] = [];
  for (let i = 1; i < measured.length; i++) {
    const prev = measured[i - 1].level;
    const cur = measured[i].level;
    if (prev === cur) continue;
    events.push({
      id: `${s.service_id}-${measured[i].ts}`,
      ts: measured[i].ts,
      severity: cur === "down" ? "critical" : cur === "degraded" ? "warning" : "info",
      message: `Стан змінився: ${LEVEL_TEXT[prev]} → ${LEVEL_TEXT[cur]}`,
    });
  }
  return events.reverse();
}

/** Агенти консолі. Статистика — з траєкторій оркестратора; статус — стан сервісу, якому належить агент. */
const AGENT_META: Record<Agent["id"], { framework: Agent["framework"]; owner: string; usesKb: boolean }> = {
  planner: { framework: "langgraph", owner: "orchestrator", usesKb: true },
  researcher: { framework: "langgraph", owner: "orchestrator", usesKb: true },
  booker: { framework: "langgraph", owner: "orchestrator", usesKb: true },
  general: { framework: "langgraph", owner: "orchestrator", usesKb: false },
  quality_crew: { framework: "crewai", owner: "crew-agents", usesKb: false },
  researcher_crew: { framework: "crewai", owner: "crew-agents", usesKb: true },
};

export function toAgents(stats: LiveAgentStat[], services: LiveHealthService[]): Agent[] {
  const health = Object.fromEntries(services.map((s) => [s.service_id, s.status]));
  return (Object.keys(AGENT_META) as Agent["id"][]).map((id) => {
    const meta = AGENT_META[id];
    const st = stats.find((s) => s.agent_id === id);
    return {
      id,
      framework: meta.framework,
      status: health[meta.owner] ?? "degraded",
      runs24h: st?.runs ?? 0,
      successRate: st?.success_rate ?? 0,
      p50Ms: st?.p50_ms ?? 0,
      p90Ms: st?.p90_ms ?? 0,
      stopReasons: st?.stop_reasons ?? {},
      usesKb: meta.usesKb,
    };
  });
}

/** Дія агента у формі сторінки. Текст запиту в журналі траєкторій не зберігається, тож вхід — пояснення. */
export function toAgentAction(a: LiveAgentAction, agentId: Agent["id"]): AgentAction {
  return {
    id: a.id,
    agentId,
    ts: a.ts,
    outcome: a.outcome,
    durationMs: a.duration_ms,
    input: "Текст запиту в журналі траєкторій не зберігається",
    steps: a.steps.map((s) => ({ name: s.name, ms: s.ms, ok: s.ok, note: s.note ?? undefined })),
    error: a.error,
  };
}

// Опитування стану оновлюється кожні 5 с у кількох місцях сторінки: один запит на 2 с, а не на кожен виклик.
let healthCache: { at: number; data: Promise<LiveHealthService[]> } | null = null;

async function healthServices(): Promise<LiveHealthService[]> {
  const now = Date.now();
  if (!healthCache || now - healthCache.at > 2000) {
    healthCache = { at: now, data: getJson<{ services: LiveHealthService[] }>("/api/admin/health").then((d) => d.services) };
  }
  return healthCache.data;
}

export async function fetchServices(): Promise<ServiceHealth[]> {
  return (await healthServices()).map(toServiceHealth);
}

export async function fetchServiceWindow(id: string): Promise<ServiceWindow> {
  const s = (await healthServices()).find((x) => x.service_id === id);
  return s ? toServiceWindow(s) : { serviceId: id, minutes: [], stability: 100 };
}

export async function fetchGroupWindow(ids: string[]): Promise<HealthLevel[]> {
  return groupLevels((await healthServices()).filter((s) => ids.includes(s.service_id)));
}

export async function fetchServiceEvents(id: string): Promise<ServiceEvent[]> {
  const s = (await healthServices()).find((x) => x.service_id === id);
  return s ? serviceTransitions(s) : [];
}

export async function fetchAgents(): Promise<Agent[]> {
  const [stats, services] = await Promise.all([
    getJson<{ agents: LiveAgentStat[] }>("/api/admin/agents"),
    healthServices(),
  ]);
  return toAgents(stats.agents, services);
}

export async function fetchAgentActions(agentId: string): Promise<AgentAction[]> {
  const data = await getJson<{ items: LiveAgentAction[] }>(`/api/admin/agents/${encodeURIComponent(agentId)}/actions?limit=60`);
  return data.items.map((a) => toAgentAction(a, agentId as Agent["id"]));
}

// ---- Статистика замовлень: gateway (/admin/v1/stats/orders). Решта статистики — демо, див. StatsPage ----

export interface LiveOrderStatsPoint {
  bucket: string; // початок точки, UTC, ISO
  orders: number;
  confirmed: number;
  budget_eur: number;
}
export interface LiveOrderStats {
  range: Range;
  orders: number;
  confirmed: number;
  budget_eur: number;
  trend: LiveOrderStatsPoint[];
}

const UA_WEEKDAY = ["Нд", "Пн", "Вт", "Ср", "Чт", "Пт", "Сб"];
const UA_MONTH = ["січ", "лют", "бер", "квіт", "трав", "черв", "лип", "серп", "вер", "жовт", "лист", "груд"];

/** Підпис точки тренду так, як його показує мок: година, день тижня або «дд міс». */
export function trendLabel(bucket: string, range: Range): string {
  const d = new Date(bucket);
  if (range === "day") return `${String(d.getUTCHours()).padStart(2, "0")}:00`;
  if (range === "week") return UA_WEEKDAY[d.getUTCDay()];
  return `${d.getUTCDate()} ${UA_MONTH[d.getUTCMonth()]}`;
}

/** Точки тренду в формі консолі. partners не рахується (немає даних); на огляді це поле не показується. */
export function toOrderTrend(stats: LiveOrderStats): TrendPoint[] {
  return stats.trend.map((p) => ({
    label: trendLabel(p.bucket, stats.range),
    orders: p.orders,
    confirmed: p.confirmed,
    budgetEur: p.budget_eur,
    partners: 0,
  }));
}

/** Живі замовлення поверх демо-зведення. Партнери, клієнти і нерозбиті валюти лишаються демо. */
export function withOrderStats(demo: Summary, live: LiveOrderStats): Summary {
  const budget = live.budget_eur;
  return {
    ...demo,
    orders: live.orders,
    confirmed: live.confirmed,
    budgetEur: budget,
    avgCheckEur: Math.round(budget / Math.max(1, live.confirmed)),
    // Усі бронювання зберігаються в євро (total_cost_eur), тому інші валюти не рахуються.
    budgetByCurrency: [{ currency: "EUR", share: budget > 0 ? 1 : 0, budgetEur: Math.round(budget) }],
    trend: toOrderTrend(live),
  };
}

export async function fetchOrderStats(range: Range): Promise<LiveOrderStats> {
  return getJson<LiveOrderStats>(`/api/admin/stats/orders?range=${range}`);
}

/** Тижнева серія для огляду: створено і підтверджено за день. */
export async function fetchOrderSeries(): Promise<{ day: string; created: number; confirmed: number }[]> {
  const s = await fetchOrderStats("week");
  return s.trend.map((p) => ({ day: trendLabel(p.bucket, "week"), created: p.orders, confirmed: p.confirmed }));
}

// ---- База знань (лише читання): документи ChromaDB через gateway /admin/v1/kb/* ----

export interface LiveKbDocs {
  collection: string;
  max_distance: number;
  embedding: string;
  documents: { id: string; text: string }[];
}
export interface LiveKbHit {
  doc_id: string;
  text: string;
  distance: number;
}

// У ChromaDB зберігаються лише ідентифікатор і текст (англійською). Назву дає ідентифікатор, категорії й версії немає.
export interface KbLibraryDoc {
  id: string;
  title: string;
  text: string;
}
export interface KbLibrary {
  collection: string;
  maxDistance: number;
  embedding: string;
  docs: KbLibraryDoc[];
}
export interface KbHit {
  doc: string;
  title: string;
  distance: number;
}

export function toKbLibrary(d: LiveKbDocs): KbLibrary {
  return {
    collection: d.collection,
    maxDistance: d.max_distance,
    embedding: d.embedding,
    docs: d.documents.map((x) => ({ id: x.id, title: x.id, text: x.text })),
  };
}

export function toKbHits(results: LiveKbHit[]): KbHit[] {
  return results.map((r) => ({ doc: r.doc_id, title: r.doc_id, distance: r.distance }));
}

export async function fetchKbLibrary(): Promise<KbLibrary> {
  return toKbLibrary(await getJson<LiveKbDocs>("/api/admin/kb/documents"));
}

export async function fetchKbDoc(id: string): Promise<KbLibraryDoc | null> {
  const lib = await fetchKbLibrary();
  return lib.docs.find((d) => d.id === id) ?? null;
}

/** Пошук з порогом релевантності на сервері. Запит англійською: модель ембедингів англомовна. */
export async function fetchKbSearch(q: string): Promise<KbHit[]> {
  const data = await getJson<{ results: LiveKbHit[] }>(`/api/admin/kb/search?q=${encodeURIComponent(q)}&top_k=3`);
  return toKbHits(data.results);
}

// ---- База знань: статті в records (джерело правди). Записи йдуть через gateway; ChromaDB — лише при переіндексації ----

export interface LiveKbArticle {
  id: string;
  title: string;
  category: KbCategory;
  body: string;
  version: number;
  indexed_version: number;
  indexed_at: string | null;
  updated_at: string;
  updated_by: string;
}
export interface KbArticle {
  id: string;
  title: string;
  category: KbCategory;
  body: string;
  version: number;
  indexedVersion: number;
  indexedAt: string | null;
  updatedAt: string;
  updatedBy: string;
}
export interface KbArticleInput {
  title: string;
  category: KbCategory;
  body: string;
}
/** never — ще не в індексі; changed — індекс має стару версію; indexed — індекс відповідає тексту статті. */
export type KbIndexState = "never" | "changed" | "indexed";

export function toKbArticle(a: LiveKbArticle): KbArticle {
  return {
    id: a.id,
    title: a.title,
    category: a.category,
    body: a.body,
    version: a.version,
    indexedVersion: a.indexed_version,
    indexedAt: a.indexed_at,
    updatedAt: a.updated_at,
    updatedBy: a.updated_by,
  };
}

export function kbIndexState(a: Pick<KbArticle, "version" | "indexedVersion">): KbIndexState {
  if (a.indexedVersion === 0) return "never";
  return a.indexedVersion < a.version ? "changed" : "indexed";
}

async function writeJson<T>(method: string, path: string, body: unknown): Promise<T> {
  const res = await fetch(path, {
    method,
    headers: { accept: "application/json", "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}) as { error?: string; code?: string });
    throw Object.assign(new Error(err.error ?? err.code ?? `HTTP ${res.status}`), { code: err.code, status: res.status });
  }
  return (await res.json()) as T;
}

export async function fetchKbArticles(): Promise<KbArticle[]> {
  const data = await getJson<{ articles: LiveKbArticle[] }>("/api/admin/kb/articles");
  return data.articles.map(toKbArticle);
}

/** Статті за id; відсутня — null. */
export async function fetchKbArticle(id: string): Promise<KbArticle | null> {
  try {
    return toKbArticle(await getJson<LiveKbArticle>(`/api/admin/kb/articles/${encodeURIComponent(id)}`));
  } catch (e) {
    if (e instanceof Error && /не знайдено/.test(e.message)) return null;
    throw e;
  }
}

/** Ідентифікатор актора — user id з сесії (токен); причина йде в аудит. */
export async function createKbArticle(input: KbArticleInput, actorId: string, reason: string): Promise<KbArticle> {
  return toKbArticle(await writeJson<LiveKbArticle>("POST", "/api/admin/kb/articles", { ...input, actor_id: actorId, reason }));
}

export async function updateKbArticle(id: string, input: KbArticleInput, expectedVersion: number, actorId: string, reason: string): Promise<KbArticle> {
  return toKbArticle(
    await writeJson<LiveKbArticle>("PUT", `/api/admin/kb/articles/${encodeURIComponent(id)}`, {
      ...input,
      expected_version: expectedVersion,
      actor_id: actorId,
      reason,
    }),
  );
}

export async function deleteKbArticle(id: string, actorId: string, reason: string): Promise<void> {
  await writeJson("POST", `/api/admin/kb/articles/${encodeURIComponent(id)}/delete`, { actor_id: actorId, reason });
}

export async function reindexKbArticle(id: string, actorId: string, reason: string): Promise<void> {
  await writeJson("POST", `/api/admin/kb/articles/${encodeURIComponent(id)}/reindex`, { actor_id: actorId, reason });
}

export async function reindexAllKbArticles(actorId: string, reason: string): Promise<{ marked: number; requested: number }> {
  return writeJson("POST", "/api/admin/kb/reindex-all", { actor_id: actorId, reason });
}

// ---- Ролі, права і користувачі консолі (records — джерело правди; див. auth/access.ts) ----

export interface ConsoleRole {
  id: string;
  title: string;
  duties: string;
  permissions: string[];
  mfa: boolean;
  builtin: boolean;
  updated_at: string;
  updated_by: string;
}

export interface ConsoleUser {
  id: string;
  name: string;
  email: string;
  role_id: string;
  role_title: string;
  role_mfa: boolean;
  active: boolean;
  has_mfa: boolean;
  grants: { add: string[]; remove: string[] };
  permissions: string[];
  updated_at: string;
  updated_by: string;
}

export interface ConsoleRoleInput {
  id?: string;
  title: string;
  duties: string;
  permissions: string[];
  mfa: boolean;
}

/** Код помилки з відповіді records (наприклад, invalid_credentials, mfa_required, last_manager). */
export function errorCode(e: unknown): string | undefined {
  return (e as { code?: string })?.code;
}

export async function fetchConsoleRoles(): Promise<ConsoleRole[]> {
  return (await getJson<{ roles: ConsoleRole[] }>("/api/admin/console/roles")).roles;
}

export async function fetchConsoleUsers(): Promise<ConsoleUser[]> {
  return (await getJson<{ users: ConsoleUser[] }>("/api/admin/console/users")).users;
}

export async function fetchConsoleUser(id: string): Promise<ConsoleUser | null> {
  try {
    return await getJson<ConsoleUser>(`/api/admin/console/users/${encodeURIComponent(id)}`);
  } catch (e) {
    if ((e as { status?: number }).status === 404) return null;
    throw e;
  }
}

/** Вхід: пароль і код другого фактора передаються лише як SHA-256. Помилка містить код (errorCode). */
export async function consoleLogin(email: string, passwordSha256: string, mfaSha256?: string): Promise<ConsoleUser> {
  return writeJson<ConsoleUser>("POST", "/api/admin/auth/login", {
    email,
    password_sha256: passwordSha256,
    ...(mfaSha256 ? { mfa_sha256: mfaSha256 } : {}),
  });
}

export async function changeConsolePassword(userId: string, currentSha256: string, nextSha256: string): Promise<void> {
  await writeJson("POST", `/api/admin/console/users/${encodeURIComponent(userId)}/password`, {
    current_sha256: currentSha256,
    next_sha256: nextSha256,
  });
}

export async function saveConsoleRole(input: ConsoleRoleInput, actorId: string, reason: string): Promise<ConsoleRole> {
  const body = { actor_id: actorId, reason, title: input.title, duties: input.duties, permissions: input.permissions, mfa: input.mfa };
  if (input.id) return writeJson<ConsoleRole>("PUT", `/api/admin/console/roles/${encodeURIComponent(input.id)}`, body);
  return writeJson<ConsoleRole>("POST", "/api/admin/console/roles", body);
}

export async function deleteConsoleRole(id: string, actorId: string, reason: string): Promise<void> {
  await writeJson("POST", `/api/admin/console/roles/${encodeURIComponent(id)}/delete`, { actor_id: actorId, reason });
}

export async function setConsoleUserAccess(
  userId: string,
  access: { roleId: string; add: string[]; remove: string[] },
  actorId: string,
  reason: string,
): Promise<ConsoleUser> {
  return writeJson<ConsoleUser>("POST", `/api/admin/console/users/${encodeURIComponent(userId)}/access`, {
    actor_id: actorId,
    reason,
    role_id: access.roleId,
    add: access.add,
    remove: access.remove,
  });
}

// ---- Статистика бази знань і глобальний пошук: живі з records і ChromaDB через gateway ----

interface LiveKbStats {
  calls: number;
  answered: number;
  unanswered: number;
  answered_share: number;
  avg_distance: number;
  docs_used: number;
  docs_total: number;
  top_docs: { doc_id: string; title: string; hits: number; share: number; avg_distance: number }[];
  top_queries: { query: string; count: number; answered: boolean; doc_id: string | null; doc_title: string | null }[];
  hourly: { hour: string; calls: number }[];
}

/** Перетворює відповідь records у форму, яку малює вкладка «База знань». Поріг 0.72 рахує records, тут не змінюється. */
export function toKbStats(s: LiveKbStats): KbStats {
  return {
    calls: s.calls,
    answeredShare: s.answered_share,
    avgDistance: s.avg_distance,
    docsUsed: s.docs_used,
    docsTotal: s.docs_total,
    unansweredQueries: s.unanswered,
    topDocs: s.top_docs.map((d) => ({ docId: d.doc_id, title: d.title, hits: d.hits, share: d.share, avgDistance: d.avg_distance })),
    topQueries: s.top_queries.map((q) => ({ query: q.query, count: q.count, docId: q.doc_id, docTitle: q.doc_title, answered: q.answered })),
    hourly: s.hourly,
  };
}

export async function fetchKbStats(range: Range): Promise<KbStats> {
  return toKbStats(await getJson<LiveKbStats>(`/api/admin/kb/stats?range=${range}`));
}

/** Глобальний пошук у шапці: замовлення і клієнти з records, статті з ChromaDB. Порожній запит — порожній список. */
export async function fetchGlobalSearch(q: string): Promise<SearchHit[]> {
  const term = q.trim();
  if (term.length < 2) return [];
  const data = await getJson<{ hits: SearchHit[] }>(`/api/admin/search?q=${encodeURIComponent(term)}`);
  return data.hits;
}
