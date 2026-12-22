import type {
  ActionOutcome, Agent, AgentAction, AgentStep, AlertSeverity, ChannelStat, Currency, GeoCountry, HealthLevel, KbDocUsage, KbQueryStat, KbStats, LlmAgentStat, LlmStats, Range, ServiceEvent, ServiceWindow, Summary, TrendPoint,
} from "./types";

// Агреговані дані для моніторингу і статистики. Це детерміновані мок-дані: один і той самий seed дає однакові цифри,
// тому скріншоти стабільні. У проді ці функції замінюються запитами до records/feedback/gateway/Langfuse (DESIGN.md §8).

// Фіксована «поточна мить» для мока: 10:00 UTC, дві години після початку демо-даних.
export const NOW = Date.parse("2026-12-22T10:00:00Z");
const MINUTE = 60_000;

function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const hash = (s: string) => [...s].reduce((h, c) => Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0, 2166136261);

// ---------------- Health: 60 хвилин на компонент ----------------

interface ServiceSpec {
  id: string;
  title: string;
  baseLatency: number;
  // Хвилини (0 = найстарша з 60) з деградацією або падінням: [від, до, рівень].
  incidents: [number, number, HealthLevel][];
  notices: { at: number; severity: AlertSeverity; message: string }[];
}

export const SERVICE_SPECS: ServiceSpec[] = [
  { id: "gateway", title: "Gateway (Rust)", baseLatency: 12, incidents: [], notices: [{ at: 25, severity: "info", message: "Розгортання v1.8.3: трафік переключено на нову версію" }] },
  { id: "orchestrator", title: "Orchestrator (LangGraph)", baseLatency: 18, incidents: [[33, 35, "degraded"]], notices: [{ at: 33, severity: "warning", message: "Черга агентів: затримка планування зросла" }] },
  { id: "crew-agents", title: "Crew agents (CrewAI)", baseLatency: 22, incidents: [[30, 36, "degraded"]], notices: [] },
  { id: "mcp-travel", title: "MCP travel (інструменти)", baseLatency: 9, incidents: [], notices: [] },
  { id: "records-service", title: "Records (Rust)", baseLatency: 6, incidents: [[18, 18, "degraded"]], notices: [] },
  { id: "feedback-service", title: "Feedback (Rust)", baseLatency: 7, incidents: [], notices: [] },
  { id: "records-db", title: "PostgreSQL (records, feedback, orchestrator)", baseLatency: 3, incidents: [], notices: [] },
  { id: "chroma-db", title: "ChromaDB (база знань)", baseLatency: 170, incidents: [[20, 22, "degraded"], [45, 59, "degraded"]], notices: [{ at: 45, severity: "warning", message: "Пошук у базі знань повільніший за поріг 100 мс" }] },
  { id: "nats", title: "NATS JetStream (події)", baseLatency: 2, incidents: [], notices: [] },
  { id: "partner-mock", title: "Партнер (partner-mock)", baseLatency: 41, incidents: [[33, 34, "down"]], notices: [{ at: 33, severity: "critical", message: "Партнер не відповідає: 2 хв, запити повторено" }] },
  { id: "llm-provider", title: "LLM-провайдер (OpenCode Go)", baseLatency: 820, incidents: [[10, 13, "degraded"]], notices: [{ at: 10, severity: "warning", message: "LLM-провайдер: затримка відповіді понад 1 с" }] },
  { id: "langfuse-web", title: "Langfuse (трасування)", baseLatency: 25, incidents: [], notices: [] },
];

const levelOf = (spec: ServiceSpec, m: number): HealthLevel => {
  for (const [from, to, level] of spec.incidents) if (m >= from && m <= to) return level;
  return "ok";
};

export function serviceWindow(serviceId: string): ServiceWindow {
  const spec = SERVICE_SPECS.find((s) => s.id === serviceId);
  if (!spec) return { serviceId, minutes: [], stability: 0 };
  const rand = rng(hash(serviceId));
  const minutes = Array.from({ length: 60 }, (_, m) => {
    const level = levelOf(spec, m);
    const jitter = 0.8 + rand() * 0.4;
    const latencyMs = Math.round(spec.baseLatency * jitter * (level === "ok" ? 1 : level === "degraded" ? 4 : 12));
    return { ts: new Date(NOW - (59 - m) * MINUTE).toISOString(), level, latencyMs };
  });
  const ok = minutes.filter((x) => x.level === "ok").length;
  return { serviceId, minutes, stability: Math.round((ok / 60) * 1000) / 10 };
}

// Хронологія подій по компоненту: кожна смуга деградації дає початок і відновлення, плюс позначки розгортання і попередження.
export function serviceEvents(serviceId: string): ServiceEvent[] {
  const spec = SERVICE_SPECS.find((s) => s.id === serviceId);
  if (!spec) return [];
  const win = serviceWindow(serviceId);
  const events: ServiceEvent[] = [];
  const at = (m: number) => new Date(NOW - (59 - m) * MINUTE).toISOString();
  let runStart = -1;
  const closeRun = (end: number) => {
    if (runStart < 0) return;
    const worst = win.minutes.slice(runStart, end + 1).some((x) => x.level === "down") ? "critical" : "warning";
    const kind = worst === "critical" ? "Недоступність" : "Деградація";
    events.push({ id: `${serviceId}-${runStart}`, ts: at(runStart), severity: worst, message: `${kind}: ${win.minutes[runStart].latencyMs} мс і вище` });
    if (end < 59) events.push({ id: `${serviceId}-r${end}`, ts: at(end + 1), severity: "info", message: `Відновлено після ${end - runStart + 1} хв` });
    runStart = -1;
  };
  win.minutes.forEach((x, m) => {
    if (x.level !== "ok" && runStart < 0) runStart = m;
    if (x.level === "ok" && runStart >= 0) closeRun(m - 1);
  });
  closeRun(59);
  spec.notices.forEach((n) => events.push({ id: `${serviceId}-n${n.at}`, ts: at(n.at), severity: n.severity, message: n.message }));
  return events.sort((a, b) => b.ts.localeCompare(a.ts));
}

// Агрегат по групі для публічної сторінки: найгірший рівень у кожній хвилині.
export function groupWindow(serviceIds: string[]): HealthLevel[] {
  const rank: Record<HealthLevel, number> = { ok: 0, degraded: 1, down: 2 };
  const wins = serviceIds.map(serviceWindow);
  return Array.from({ length: 60 }, (_, m) =>
    wins.reduce<HealthLevel>((worst, w) => (rank[w.minutes[m]?.level ?? "ok"] > rank[worst] ? (w.minutes[m]?.level ?? "ok") : worst), "ok"),
  );
}

// ---------------- Статистика: період ----------------

const DAY_CURVE = [1, 0.6, 0.4, 0.3, 0.3, 0.4, 0.7, 1.1, 1.6, 2.0, 2.2, 2.3, 2.4, 2.3, 2.1, 2.0, 2.0, 2.1, 2.3, 2.5, 2.6, 2.4, 1.9, 1.4];
const DAYS_UA = ["Нд", "Пн", "Вт", "Ср", "Чт", "Пт", "Сб"];
const MONTHS_UA = ["січ", "лют", "бер", "квіт", "трав", "черв", "лип", "серп", "вер", "жовт", "лист", "груд"];

const RANGE_SPEC: Record<Range, { points: number; partnersTotal: number }> = {
  day: { points: 24, partnersTotal: 64 },
  week: { points: 7, partnersTotal: 64 },
  month: { points: 30, partnersTotal: 64 },
};

function buildTrend(range: Range): TrendPoint[] {
  const rand = rng(hash(`trend-${range}`));
  const { points } = RANGE_SPEC[range];
  const endDay = new Date("2026-12-22T00:00:00Z").getTime();
  return Array.from({ length: points }, (_, i) => {
    let label: string;
    let weight: number;
    if (range === "day") {
      label = `${String(i).padStart(2, "0")}:00`;
      weight = DAY_CURVE[i];
    } else if (range === "week") {
      const d = new Date(endDay - (6 - i) * 86_400_000);
      label = DAYS_UA[d.getUTCDay()];
      weight = [0.95, 1.1, 1.0, 1.15, 1.05, 1.35, 1.25][i];
    } else {
      const d = new Date(endDay - (29 - i) * 86_400_000);
      label = `${d.getUTCDate()} ${MONTHS_UA[d.getUTCMonth()]}`;
      weight = 0.85 + 0.3 * Math.sin(i / 3.5) + rand() * 0.2;
    }
    const base = range === "day" ? 9 : range === "week" ? 210 : 190;
    const orders = Math.round(base * weight * (0.92 + rand() * 0.16));
    const confirmed = Math.round(orders * (0.8 + rand() * 0.1));
    const avg = 300 + rand() * 90;
    const partners = Math.min(RANGE_SPEC[range].partnersTotal, Math.round(orders * (range === "day" ? 0.22 : 0.3) + 10));
    return { label, orders, confirmed, budgetEur: Math.round(confirmed * avg), partners };
  });
}

export function summary(range: Range): Summary {
  const trend = buildTrend(range);
  const sum = (k: keyof Omit<TrendPoint, "label" | "partners">) => trend.reduce((s, p) => s + p[k], 0);
  const orders = sum("orders");
  const confirmed = sum("confirmed");
  const budgetEur = sum("budgetEur");
  const rand = rng(hash(`sum-${range}`));
  const customersUnique = Math.round(orders * (range === "day" ? 0.78 : range === "week" ? 0.62 : 0.48) + rand() * 5);
  const partnersActive = trend.reduce((m, p) => Math.max(m, p.partners), 0);
  // Частка бюджету за валютами платежу (мок). Сума в євро переводиться в кожну валюту через RATES_TO_EUR на сторінці.
  const shares: [Currency, number][] = [["EUR", 0.34], ["UAH", 0.24], ["USD", 0.17], ["PLN", 0.13], ["GBP", 0.12]];
  return {
    range,
    budgetByCurrency: shares.map(([currency, share]) => ({ currency, share, budgetEur: Math.round(budgetEur * share) })),
    orders,
    confirmed,
    budgetEur,
    avgCheckEur: Math.round(budgetEur / Math.max(1, confirmed)),
    partnersActive,
    partnersTotal: RANGE_SPEC[range].partnersTotal,
    customersUnique,
    ordersPerCustomer: Math.round((orders / customersUnique) * 100) / 100,
    ordersPerPartner: Math.round((orders / Math.max(1, partnersActive)) * 100) / 100,
    trend,
  };
}

// ---------------- LLM ----------------

const LLM_AGENTS: { agent: string; framework: "langgraph" | "crewai"; calls: number; p50: number }[] = [
  { agent: "planner", framework: "langgraph", calls: 14, p50: 2100 },
  { agent: "researcher", framework: "langgraph", calls: 22, p50: 3100 },
  { agent: "booker", framework: "langgraph", calls: 8, p50: 4800 },
  { agent: "general", framework: "langgraph", calls: 18, p50: 1900 },
  { agent: "quality_crew", framework: "crewai", calls: 15, p50: 5200 },
  { agent: "researcher_crew", framework: "crewai", calls: 4, p50: 6100 },
];

export function llmStats(range: Range): LlmStats {
  const mult = range === "day" ? 1 : range === "week" ? 7 : 30;
  const rand = rng(hash(`llm-${range}`));
  const byAgent: LlmAgentStat[] = LLM_AGENTS.map((a) => {
    const calls = Math.round(a.calls * mult * 13 * (0.9 + rand() * 0.2));
    const tokensIn = calls * (1400 + Math.round(rand() * 600));
    return {
      agent: a.agent,
      framework: a.framework,
      calls,
      tokensIn,
      tokensOut: Math.round(tokensIn * 0.24),
      p50Ms: a.p50,
      errors: Math.round(calls * (0.004 + rand() * 0.012)),
    };
  });
  const calls = sumOf(byAgent, "calls");
  const tokens = byAgent.reduce((s, a) => s + a.tokensIn + a.tokensOut, 0);
  // Орієнтовна вартість: 0,9 € за мільйон токенів (умовна ставка мока).
  const costEur = Math.round(tokens * 0.0000009 * 100) / 100;
  return {
    calls,
    tokens,
    costEur,
    avgLatencyMs: Math.round(byAgent.reduce((s, a) => s + a.p50Ms * a.calls, 0) / Math.max(1, calls)),
    byAgent,
  };
}

// ---------------- Канали (мережі) і час оформлення ----------------

const CHANNELS = [
  { id: "web", title: "Веб-сайт", share: 0.46, median: 14, conv: 0.38, mix: [0.42, 0.4, 0.18] },
  { id: "ios", title: "iOS-застосунок", share: 0.22, median: 9, conv: 0.44, mix: [0.5, 0.36, 0.14] },
  { id: "android", title: "Android-застосунок", share: 0.18, median: 11, conv: 0.41, mix: [0.47, 0.38, 0.15] },
  { id: "telegram", title: "Telegram-бот", share: 0.09, median: 6, conv: 0.33, mix: [0.61, 0.3, 0.09] },
  { id: "partner-api", title: "Партнерський API", share: 0.05, median: 3, conv: 0.52, mix: [0.22, 0.6, 0.18] },
];
const DURATION_LABELS = ["до 5 хв", "5–10 хв", "10–20 хв", "20–40 хв", "понад 40 хв"];

export function channelStats(range: Range): ChannelStat[] {
  const total = summary(range).orders;
  const rand = rng(hash(`ch-${range}`));
  const dayTotal = DAY_CURVE.reduce((s, x) => s + x, 0);
  return CHANNELS.map((c) => {
    const orders = Math.round(total * c.share);
    const hourly = DAY_CURVE.map((w) => Math.round((orders * w) / dayTotal));
    // Розподіл часу оформлення: медіана визначає, де сконцентровані замовлення.
    const shift = c.median / 10;
    const weights = [1.6 / shift, 1.2 / shift, 0.9 * shift ** 0.2, 0.5 * shift, 0.2 * shift * shift].map((w) => w * (0.9 + rand() * 0.2));
    const wsum = weights.reduce((s, x) => s + x, 0);
    const durationBuckets = DURATION_LABELS.map((label, i) => ({ label, count: Math.round((orders * weights[i]) / wsum) }));
    const [n, r, v] = c.mix;
    return {
      id: c.id,
      title: c.title,
      orders,
      share: c.share,
      conversion: c.conv,
      medianMin: c.median,
      p90Min: Math.round(c.median * 2.6),
      segments: { new: Math.round(n * 100), returning: Math.round(r * 100), vip: Math.round(v * 100) },
      hourly,
      durationBuckets,
    };
  });
}

// ---------------- Географія: країна → регіон → місто ----------------

interface GeoSpec {
  code: string;
  name: string;
  w: number;
  regions: { name: string; w: number; cities: { name: string; w: number; avg: number }[] }[];
}
const GEO: GeoSpec[] = [
  { code: "UA", name: "Україна", w: 0.31, regions: [
    { name: "Київська обл.", w: 0.42, cities: [{ name: "Київ", w: 0.72, avg: 340 }, { name: "Бровари", w: 0.1, avg: 290 }, { name: "Ірпінь", w: 0.18, avg: 300 }] },
    { name: "Львівська обл.", w: 0.2, cities: [{ name: "Львів", w: 0.8, avg: 330 }, { name: "Дрогобич", w: 0.2, avg: 260 }] },
    { name: "Одеська обл.", w: 0.2, cities: [{ name: "Одеса", w: 0.78, avg: 320 }, { name: "Чорноморськ", w: 0.22, avg: 280 }] },
    { name: "Харківська обл.", w: 0.18, cities: [{ name: "Харків", w: 0.85, avg: 300 }, { name: "Ізюм", w: 0.15, avg: 250 }] },
  ] },
  { code: "DE", name: "Німеччина", w: 0.14, regions: [
    { name: "Берлін", w: 0.36, cities: [{ name: "Берлін", w: 1, avg: 410 }] },
    { name: "Баварія", w: 0.34, cities: [{ name: "München", w: 0.66, avg: 450 }, { name: "Nürnberg", w: 0.34, avg: 380 }] },
    { name: "Гессен", w: 0.3, cities: [{ name: "Frankfurt am Main", w: 0.7, avg: 430 }, { name: "Wiesbaden", w: 0.3, avg: 390 }] },
  ] },
  { code: "PL", name: "Польща", w: 0.12, regions: [
    { name: "Мазовецьке", w: 0.5, cities: [{ name: "Варшава", w: 0.84, avg: 350 }, { name: "Радом", w: 0.16, avg: 280 }] },
    { name: "Малопольське", w: 0.3, cities: [{ name: "Краків", w: 1, avg: 340 }] },
    { name: "Нижньосілезьке", w: 0.2, cities: [{ name: "Вроцлав", w: 1, avg: 330 }] },
  ] },
  { code: "US", name: "США", w: 0.11, regions: [
    { name: "Каліфорнія", w: 0.42, cities: [{ name: "Los Angeles", w: 0.6, avg: 520 }, { name: "San Francisco", w: 0.4, avg: 560 }] },
    { name: "Нью-Йорк", w: 0.35, cities: [{ name: "New York City", w: 0.8, avg: 540 }, { name: "Buffalo", w: 0.2, avg: 420 }] },
    { name: "Техас", w: 0.23, cities: [{ name: "Austin", w: 0.55, avg: 470 }, { name: "Houston", w: 0.45, avg: 450 }] },
  ] },
  { code: "GB", name: "Велика Британія", w: 0.09, regions: [
    { name: "Англія", w: 0.8, cities: [{ name: "London", w: 0.78, avg: 480 }, { name: "Manchester", w: 0.22, avg: 380 }] },
    { name: "Шотландія", w: 0.2, cities: [{ name: "Edinburgh", w: 0.6, avg: 400 }, { name: "Glasgow", w: 0.4, avg: 360 }] },
  ] },
  { code: "IT", name: "Італія", w: 0.08, regions: [
    { name: "Лаціо", w: 0.55, cities: [{ name: "Рим", w: 0.9, avg: 390 }, { name: "Латина", w: 0.1, avg: 300 }] },
    { name: "Ломбардія", w: 0.45, cities: [{ name: "Мілан", w: 0.8, avg: 430 }, { name: "Бергамо", w: 0.2, avg: 340 }] },
  ] },
  { code: "FR", name: "Франція", w: 0.07, regions: [
    { name: "Іль-де-Франс", w: 0.6, cities: [{ name: "Париж", w: 0.82, avg: 460 }, { name: "Версаль", w: 0.18, avg: 380 }] },
    { name: "Прованс", w: 0.4, cities: [{ name: "Марсель", w: 0.6, avg: 360 }, { name: "Ніцца", w: 0.4, avg: 420 }] },
  ] },
  { code: "ES", name: "Іспанія", w: 0.08, regions: [
    { name: "Мадрид", w: 0.52, cities: [{ name: "Мадрид", w: 0.9, avg: 370 }, { name: "Алькала", w: 0.1, avg: 300 }] },
    { name: "Каталонія", w: 0.48, cities: [{ name: "Барселона", w: 0.85, avg: 380 }, { name: "Жирона", w: 0.15, avg: 290 }] },
  ] },
];

export function geoTree(range: Range): GeoCountry[] {
  const total = summary(range).orders;
  const rand = rng(hash(`geo-${range}`));
  return GEO.map((c) => {
    const regions = c.regions.map((r) => {
      const cities = r.cities.map((ci) => {
        const orders = Math.max(1, Math.round(total * c.w * r.w * ci.w * (0.94 + rand() * 0.12)));
        return { name: ci.name, orders, revenueEur: Math.round(orders * ci.avg), customers: Math.round(orders * 0.62) };
      });
      return { name: r.name, cities, orders: sumOf(cities, "orders"), revenueEur: sumOf(cities, "revenueEur"), customers: sumOf(cities, "customers") };
    });
    return { code: c.code, name: c.name, regions, orders: sumOf(regions, "orders"), revenueEur: sumOf(regions, "revenueEur"), customers: sumOf(regions, "customers") };
  });
}

// ---------------- База знань: звернення агентів, статті і запити ----------------

const KB_THRESHOLD = 0.72; // поріг релевантності, як у ChromaDB (не знижувати)

// Запити користувачів (вже знеособлені) і найближча стаття. Вага — відносна частота запиту.
// d — відстань до найближчої статті; якщо d > 0.72, стаття не використовується (прогалина в базі).
const KB_QUERY_POOL: { q: string; doc: string | null; d: number; w: number }[] = [
  { q: "чи потрібна віза громадянам України", doc: "visa-free", d: 0.34, w: 14 },
  { q: "90 днів у Шенгені як рахувати", doc: "schengen-rules", d: 0.28, w: 12 },
  { q: "страховка для Шенгену", doc: "insurance", d: 0.31, w: 9 },
  { q: "курс євро до гривні", doc: "currency", d: 0.42, w: 9 },
  { q: "скасувати готель без штрафу", doc: "hotel-booking", d: 0.41, w: 8 },
  { q: "як повернути гроші за скасування", doc: "refund-timeline", d: 0.44, w: 7 },
  { q: "трансфер з аеропорту Відень", doc: "airport-transfer", d: 0.39, w: 6 },
  { q: "ETIAS коли запуск", doc: "etias-prep", d: 0.49, w: 6 },
  { q: "туристичний збір у Римі", doc: "tourist-tax", d: 0.36, w: 5 },
  { q: "оплата відхилена банком", doc: "payment-failed", d: 0.37, w: 5 },
  { q: "як купити квиток в метро Варшави", doc: "city-transit", d: 0.5, w: 5 },
  { q: "термін дії паспорта", doc: "passport-validity", d: 0.33, w: 4 },
  { q: "ручна поклажа рідини", doc: "luggage-rules", d: 0.38, w: 4 },
  { q: "погода в Іспанії взимку", doc: "weather-guide", d: 0.48, w: 4 },
  { q: "затримка рейсу компенсація", doc: "flight-delay-rights", d: 0.47, w: 4 },
  { q: "телефон екстреної допомоги в Іспанії", doc: "emergency-numbers", d: 0.33, w: 3 },
  { q: "роумінг у Німеччині", doc: "eu-roaming", d: 0.4, w: 3 },
  { q: "віза для дитини", doc: "kids-travel", d: 0.43, w: 3 },
  { q: "оренда авто без досвіду водіння", doc: "car-rental", d: 0.5, w: 2 },
  { q: "відмова у візі що робити", doc: "visa-refusal", d: 0.45, w: 2 },
  { q: "можна взяти кішку в тур", doc: "pets-travel", d: 0.46, w: 2 },
  { q: "доступний номер для коляски", doc: "accessibility-hotels", d: 0.55, w: 1 },
  // Прогалини: запити, на які в базі немає статті в межах порогу.
  { q: "віза на роботу в Польщі", doc: "schengen-visa-types", d: 0.86, w: 5 },
  { q: "розклад потягів Берлін Прага", doc: null, d: 0.84, w: 3 },
  { q: "хостел з баром і вечірками", doc: null, d: 0.9, w: 3 },
  { q: "знижки для студентів в музеях", doc: null, d: 0.88, w: 2 },
  { q: "чи можна везти алкоголь через кордон", doc: null, d: 0.8, w: 2 },
  { q: "кредит на тур без відсотків", doc: null, d: 0.93, w: 1 },
];

export function kbStats(range: Range, docs: { id: string; title: string }[]): KbStats {
  const scale = range === "day" ? 1 : range === "week" ? 6.4 : 27;
  const calls = Math.round(980 * scale);
  const titleOf = new Map(docs.map((d) => [d.id, d.title]));
  const weightSum = KB_QUERY_POOL.reduce((s, x) => s + x.w, 0);
  const rows = KB_QUERY_POOL.map((x) => {
    const answered = x.d <= KB_THRESHOLD && x.doc !== null && titleOf.has(x.doc);
    return { ...x, count: Math.round((calls * x.w) / weightSum), answered };
  });
  const answeredRows = rows.filter((r) => r.answered);
  const answeredCount = answeredRows.reduce((s, r) => s + r.count, 0);

  const perDoc = new Map<string, { hits: number; dist: number }>();
  for (const r of answeredRows) {
    const e = perDoc.get(r.doc!) ?? { hits: 0, dist: 0 };
    e.hits += r.count;
    e.dist += r.d * r.count;
    perDoc.set(r.doc!, e);
  }
  const topDocs: KbDocUsage[] = [...perDoc.entries()]
    .map(([docId, e]) => ({
      docId,
      title: titleOf.get(docId) ?? docId,
      hits: e.hits,
      share: e.hits / Math.max(1, answeredCount),
      avgDistance: Math.round((e.dist / e.hits) * 100) / 100,
    }))
    .sort((a, b) => b.hits - a.hits)
    .slice(0, 10);

  const topQueries: KbQueryStat[] = rows
    .map((r) => ({
      query: r.q,
      count: r.count,
      docId: r.answered ? r.doc : null,
      docTitle: r.answered ? titleOf.get(r.doc!) ?? null : null,
      answered: r.answered,
    }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 12);

  const dayTotal = DAY_CURVE.reduce((s, x) => s + x, 0);
  const hourly = DAY_CURVE.map((w, h) => ({ hour: `${String(h).padStart(2, "0")}:00`, calls: Math.round((calls * w) / dayTotal) }));

  return {
    calls,
    answeredShare: answeredCount / Math.max(1, calls),
    avgDistance: Math.round((answeredRows.reduce((s, r) => s + r.d * r.count, 0) / Math.max(1, answeredCount)) * 100) / 100,
    docsUsed: perDoc.size,
    docsTotal: docs.length,
    unansweredQueries: rows.filter((r) => !r.answered).length,
    topDocs,
    topQueries,
    hourly,
  };
}

function sumOf<T extends object>(list: T[], key: keyof T): number {
  return list.reduce((s, x) => s + (x[key] as unknown as number), 0);
}

// ---------------- Дії агентів: останні 60 запусків ----------------

const OUTCOME_ERROR: Partial<Record<ActionOutcome, string>> = {
  error: "Внутрішня помилка інструменту пошуку, відповідь не сформовано",
  timeout: "Перевищено ліміт часу на кроці, агент зупинив запуск",
  max_steps: "Досягнуто ліміт кроків: агент ходив по колу і не дійшов до відповіді",
  no_documents: "У базі знань немає документів під цей запит",
  rejected: "Оператор відхилив дію, яку пропонував агент",
  content_filtered: "Відповідь заблоковано фільтром контенту",
};
const INPUTS = [
  "Рейс Київ — Відень, 2 особи, 3 ночі",
  "Готель у Празі на 2 ночі, до 400 EUR",
  "Чи потрібна віза до Греції для громадянина України",
  "Страхування на поїздку до Іспанії на тиждень",
  "Трансфер з аеропорту Берліна до центру",
  "Повернути кошти за скасованим бронюванням",
  "Які документи потрібні для дітей до 14 років",
  "Погода в Римі наприкінці січня",
];
const LANGGRAPH_STEPS = ["Планування", "Пошук у базі знань", "Виклик інструменту", "Формування відповіді"];
const CREW_STEPS = ["Аналіз запиту", "Пошук джерел", "Перевірка якості", "Фінальна відповідь"];

export function agentActions(agent: Agent): AgentAction[] {
  const rand = rng(hash(`${agent.id}-actions`));
  const entries = Object.entries(agent.stopReasons) as [ActionOutcome, number][];
  const total = entries.reduce((s, [, n]) => s + n, 0);
  const pick = (): ActionOutcome => {
    let r = rand() * total;
    for (const [outcome, n] of entries) {
      r -= n;
      if (r <= 0) return outcome;
    }
    return entries[0][0];
  };
  const names = agent.framework === "crewai" ? CREW_STEPS : LANGGRAPH_STEPS;

  return Array.from({ length: 60 }, (_, i) => {
    const outcome = pick();
    const ok = outcome === "completed";
    const jitter = 0.7 + rand() * 0.6;
    const durationMs = Math.round(
      outcome === "timeout" ? agent.p90Ms * (1 + rand() * 0.3)
        : outcome === "error" ? agent.p50Ms * 0.4 * jitter
          : agent.p50Ms * jitter,
    );
    // Скільки кроків пройшов запуск. Невдалий запуск обривається на останньому пройденому кроці.
    const plan = outcome === "max_steps" ? 4 : 2 + Math.floor(rand() * 3);
    const failedAt = ok ? -1 : Math.max(0, Math.min(plan - 1, plan - 1 - Math.floor(rand() * 2)));
    const steps: AgentStep[] = [];
    for (let k = 0; k < plan; k++) {
      const failed = k === failedAt;
      steps.push({
        name: names[k % names.length],
        ms: Math.round((durationMs / plan) * (0.6 + rand() * 0.8)),
        ok: !failed,
        note: failed ? OUTCOME_ERROR[outcome] : undefined,
      });
      if (failed) break;
    }
    return {
      id: `${agent.id}-${NOW - (59 - i) * MINUTE}`,
      agentId: agent.id,
      ts: new Date(NOW - (59 - i) * MINUTE).toISOString(),
      outcome,
      durationMs,
      input: INPUTS[Math.floor(rand() * INPUTS.length)],
      steps,
      error: ok ? undefined : OUTCOME_ERROR[outcome],
    };
  });
}
