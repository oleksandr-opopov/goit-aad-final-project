// Доменні типи консолі. Значення статусів взято з коду сервісів (див. DESIGN.md §5).

export type OrderStatus = "confirmed" | "cancelled"; // partner-mock order-status
export type PaymentStatus = "pending" | "paid" | "failed" | "cancelled"; // payment-status
export type StepStatus = "scheduled" | "done" | "cancelled"; // post-booking-steps
export type TrackingStatus = "active" | "cancelled"; // tracking
export type BookingState = "pending" | "confirmed" | "failed"; // partner-mock booking_state (клієнтський)

export interface TimelineEvent {
  ts: string;
  text: string;
}

// Валюти стандарту проєкту (RATES_TO_EUR, mcp_server.py). Базова для сум у даних — EUR.
export type Currency = "EUR" | "USD" | "GBP" | "UAH" | "PLN";

export interface Order {
  id: string; // BK-xxxxxxxx (records-service bookings.booking_id)
  currency: Currency; // валюта платежу клієнта
  customerId: string;
  requestId: string;
  city: string;
  hotel: string;
  nights: number;
  totalEur: number;
  order: OrderStatus;
  payment: PaymentStatus;
  steps: StepStatus;
  tracking: TrackingStatus;
  state: BookingState;
  approvalId?: string;
  createdAt: string;
  updatedAt: string;
  timeline: TimelineEvent[];
}

export type ApprovalDecision = "approve" | "edit" | "reject";
export type ApprovalStatus = "pending_approval" | "approved" | "edited" | "rejected" | "expired";

export interface Approval {
  id: string;
  sessionId: string;
  agent: "booker" | "researcher" | "planner" | "general";
  action: string; // "booking.create" | "booking.cancel" | "refund.issue" у моку; з бекенду — назва інструмента або дії
  summary: string;
  args: Record<string, string | number>;
  status: ApprovalStatus;
  requestedAt: string;
  deadlineAt?: string; // бекенд дедлайнів не має: показується як «—»
  decidedBy?: string;
  reason?: string;
}

export interface Customer {
  id: string;
  name: string;
  email: string;
  phone: string;
  city: string;
  segment: "new" | "returning" | "vip";
  notes: string;
  orderIds: string[];
  feedbackIds: string[];
}

export type AgentStatus = "ok" | "degraded" | "down";
export interface Agent {
  id: "planner" | "researcher" | "booker" | "general" | "quality_crew" | "researcher_crew";
  framework: "langgraph" | "crewai";
  status: AgentStatus;
  runs24h: number;
  successRate: number; // 0..1
  p50Ms: number;
  p90Ms: number;
  stopReasons: Record<string, number>; // completed, no_documents, timeout, max_steps, error, rejected...
  usesKb: boolean; // агент звертається до бази знань (його бачить куратор KB)
}

// Одна дія агента (один запуск). Останні 60 дій показуються рисками; невдалі — окремим списком.
export type ActionOutcome = "completed" | "error" | "timeout" | "max_steps" | "no_documents" | "rejected" | "content_filtered";
export interface AgentStep {
  name: string;
  ms: number;
  ok: boolean;
  note?: string; // що сталося на кроці, якщо не ок
}
export interface AgentAction {
  id: string;
  agentId: Agent["id"];
  ts: string;
  outcome: ActionOutcome;
  durationMs: number;
  input: string; // запит користувача, обрізаний до одного рядка
  steps: AgentStep[];
  error?: string; // пояснення для невдалих і нетехнічних завершень
}

export type KbCategory = "visa" | "booking" | "money" | "travel" | "health" | "transport";

export interface KbDoc {
  id: string; // ідентифікатор з knowledge_base.DOCS
  title: string;
  category: KbCategory;
  body: string; // текст статті: блоки через порожній рядок; «## » — заголовок, «- » — пункти
  chunks: number; // фрагментів після індексації (обчислюється з тексту)
  indexedAt: string; // "" — ще не індексовано
  updatedAt: string;
  updatedBy: string;
  version: number;
  maxDistance: number; // поріг релевантності, 0.72 (не знижувати, див. QUESTIONS Q-22)
}

// Поля, які редагує куратор. Решта (версія, час індексації, фрагменти) ведеться системою.
export interface KbInput {
  title: string;
  category: KbCategory;
  body: string;
}

// Статистика звернень агентів до бази знань за період.
export interface KbDocUsage {
  docId: string;
  title: string;
  hits: number; // скільки разів стаття пройшла поріг і пішла у відповідь
  share: number; // частка від усіх звернень з відповіддю, 0..1
  avgDistance: number;
}

export interface KbQueryStat {
  query: string; // що шукали (без персональних даних)
  count: number;
  docId: string | null; // найближча стаття, якщо є в межах порогу
  docTitle: string | null;
  answered: boolean; // false — прогалина в базі знань
}

export interface KbStats {
  calls: number;
  answeredShare: number; // частка звернень, що знайшли документ у межах порогу
  avgDistance: number;
  docsUsed: number;
  docsTotal: number;
  unansweredQueries: number; // усі запити без відповіді, не лише показані в таблиці
  topDocs: KbDocUsage[];
  topQueries: KbQueryStat[];
  hourly: { hour: string; calls: number }[];
}

export type FeedbackStatus = "event_pending" | "quality_pending" | "scored";
export interface Feedback {
  id: string;
  textMasked: string;
  status: FeedbackStatus;
  quality?: number; // 1..5
  createdAt: string;
  customerId?: string;
}

export type ServiceGroup = "gateway" | "agents" | "data" | "external" | "observability";
export interface ServiceHealth {
  id: string;
  title: string;
  group: ServiceGroup;
  status: AgentStatus;
  latencyMs: number;
  uptime30d: number; // %
  lastCheck: string;
  incident?: string;
}

export type AlertSeverity = "info" | "warning" | "critical";
export interface Alert {
  id: string;
  ts: string;
  severity: AlertSeverity;
  source: string;
  message: string;
  acked: boolean;
  link?: string;
}

export interface AuditEntry {
  id: string;
  ts: string;
  actor: string;
  action: string;
  target: string;
  reason?: string;
}

export interface SearchHit {
  kind: "order" | "customer" | "agent" | "kb" | "approval";
  id: string;
  title: string;
  subtitle: string;
  link: string;
}

// ---- Моніторинг: 60-хвилинна шкала стану і хронологія подій по компоненту ----
export type HealthLevel = "ok" | "degraded" | "down" | "nodata"; // зелений / жовтий / червоний / немає вимірів (сірий)
export interface HealthMinute {
  ts: string; // початок хвилини
  level: HealthLevel;
  latencyMs: number;
}
export interface ServiceWindow {
  serviceId: string;
  minutes: HealthMinute[]; // 60 елементів, від найстарішого до поточного
  stability: number; // 0..100, частка хвилин без деградації
}
export interface ServiceEvent {
  id: string;
  ts: string;
  severity: AlertSeverity;
  message: string;
}

// ---- Статистика: період, лічильники, тренд, LLM, канали, географія ----
export type Range = "day" | "week" | "month";
export interface TrendPoint {
  label: string;
  orders: number;
  confirmed: number;
  budgetEur: number;
  partners: number; // партнери, що приймали замовлення в точці
}
export interface CurrencyShare {
  currency: Currency;
  share: number; // 0..1
  budgetEur: number; // частка бюджету в євро
}
export interface Summary {
  range: Range;
  budgetByCurrency: CurrencyShare[];
  orders: number;
  confirmed: number;
  budgetEur: number;
  avgCheckEur: number;
  partnersActive: number;
  partnersTotal: number;
  customersUnique: number;
  ordersPerCustomer: number;
  ordersPerPartner: number;
  trend: TrendPoint[];
}
export interface LlmAgentStat {
  agent: string;
  framework: "langgraph" | "crewai";
  calls: number;
  tokensIn: number;
  tokensOut: number;
  p50Ms: number;
  errors: number;
}
export interface LlmStats {
  calls: number;
  tokens: number;
  costEur: number;
  avgLatencyMs: number;
  byAgent: LlmAgentStat[];
}
export interface ChannelStat {
  id: string;
  title: string;
  orders: number;
  share: number; // 0..1
  conversion: number; // 0..1
  medianMin: number; // хвилин від запиту до підтвердження
  p90Min: number;
  segments: { new: number; returning: number; vip: number }; // частка замовлень, %
  hourly: number[]; // 24 значення: замовлень за годиною доби
  durationBuckets: { label: string; count: number }[]; // розподіл часу оформлення
}
export interface GeoCity {
  name: string;
  orders: number;
  revenueEur: number;
  customers: number;
}
export interface GeoRegion {
  name: string;
  orders: number;
  revenueEur: number;
  customers: number;
  cities: GeoCity[];
}
export interface GeoCountry {
  code: string;
  name: string;
  orders: number;
  revenueEur: number;
  customers: number;
  regions: GeoRegion[];
}

// ---- Обслуговування: бекапи ----
export type BackupTarget = "records-db" | "chroma-db" | "agent-state";
export type BackupStatus = "ok" | "running" | "failed";
export interface Backup {
  id: string;
  target: BackupTarget;
  createdAt: string;
  sizeGb: number;
  durationSec: number;
  status: BackupStatus;
  trigger: "auto" | "manual";
  initiatedBy: string; // «планувальник» або ім'я користувача
  reason?: string;
  error?: string;
}
