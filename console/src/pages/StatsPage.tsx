import { zoneOpt } from "@/lib/time";
import { formatSeconds } from "@/lib/duration";
import { useEffect, useMemo, useState } from "react";
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, XAxis, YAxis } from "recharts";
import { api } from "../api/mock";
import { fetchOrderStats, withOrderStats } from "../api/admin";
import type { ChannelStat, GeoCountry, KbStats, LlmStats, Range, Summary } from "../api/types";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { GeoDrill } from "../components/GeoDrill";
import { AnimatedBar, CountUp } from "../components/motion";
import { Donut } from "../components/Donut";
import { CURRENCY_META, convert, formatAmount, useCurrency } from "../lib/currency";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Badge } from "@/components/ui/badge";
import { ChartContainer, ChartLegend, ChartLegendContent, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@/components/ui/chart";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";

const RANGE_TITLE: Record<Range, string> = { day: "сьогодні", week: "за тиждень", month: "за місяць" };

const TREND_CONFIG: ChartConfig = {
  orders: { label: "Створено", color: "var(--chart-1)" },
  confirmed: { label: "Підтверджено", color: "var(--chart-2)" },
};
const BUDGET_CONFIG: ChartConfig = { budget: { label: "Бюджет", color: "var(--chart-2)" } };
const LLM_CONFIG: ChartConfig = { calls: { label: "Виклики", color: "var(--chart-1)" } };
const HOUR_CONFIG: ChartConfig = { orders: { label: "Замовлень", color: "var(--chart-1)" } };
const DURATION_KEYS = ["b0", "b1", "b2", "b3", "b4"] as const;
const DURATION_LABELS = ["до 5 хв", "5–10 хв", "10–20 хв", "20–40 хв", "понад 40 хв"];
const DURATION_CONFIG: ChartConfig = Object.fromEntries(
  DURATION_KEYS.map((k, i) => [k, { label: DURATION_LABELS[i], color: `var(--chart-${i + 1})` }]),
);
const SEGMENT_TONE = { new: "bg-chart-1", returning: "bg-chart-2", vip: "bg-chart-3" } as const;
const FRAMEWORK_COLOR = { langgraph: "var(--chart-1)", crewai: "var(--chart-2)" } as const;
const FRAMEWORK_TITLE = { langgraph: "LangGraph", crewai: "CrewAI" } as const;

const KB_DOC_CONFIG: ChartConfig = { hits: { label: "Використань", color: "var(--chart-1)" } };
const KB_HOUR_CONFIG: ChartConfig = { calls: { label: "Звернень", color: "var(--chart-1)" } };

type Tab = "overview" | "geo" | "llm" | "channels" | "customers" | "kb";

// Статистика для адміністратора і ролей з правом analytics:read. Дані агреговані; персональних даних тут немає.
// Період (день, тиждень, місяць) діє на всі вкладки. Вкладки: огляд, географія, агенти і LLM, канали і час, клієнти і партнери.
export function StatsPage() {
  const [range, setRange] = useState<Range>("day");
  const [tab, setTab] = useState<Tab>("overview");
  const [summary, setSummary] = useState<Summary | null>(null);
  const [llm, setLlm] = useState<LlmStats | null>(null);
  const [channels, setChannels] = useState<ChannelStat[]>([]);
  const [geo, setGeo] = useState<GeoCountry[]>([]);
  const [updated, setUpdated] = useState("");

  useEffect(() => {
    let cancelled = false;
    Promise.all([api.summary(range), fetchOrderStats(range), api.llmStats(range), api.channelStats(range), api.geoTree(range)]).then(([demo, live, l, c, g]) => {
      if (cancelled) return;
      setSummary(withOrderStats(demo, live));
      setLlm(l);
      setChannels(c);
      setGeo(g);
      setUpdated(new Date().toLocaleTimeString("uk-UA", zoneOpt()));
    });
    return () => { cancelled = true; };
  }, [range]);

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight md:text-3xl">Статистика</h1>
          <p className="text-sm text-muted-foreground">Агреговані показники платформи · оновлено {updated || "…"}</p>
        </div>
        <Tabs value={range} onValueChange={(v) => setRange(v as Range)}>
          <TabsList>
            <TabsTrigger value="day">День</TabsTrigger>
            <TabsTrigger value="week">Тиждень</TabsTrigger>
            <TabsTrigger value="month">Місяць</TabsTrigger>
          </TabsList>
        </Tabs>
      </div>

      <Alert>
        <AlertTitle>Частково на живих даних</AlertTitle>
        <AlertDescription>Замовлення, бюджет, середній чек, тренд і база знань — з records (статистика пошуків зберігається в records, пошук статей — ChromaDB). Географія, агенти і LLM, канали, клієнти й партнери ще на демо-даних: ці показники поки не записуються.</AlertDescription>
      </Alert>

      <Tabs value={tab} onValueChange={(v) => setTab(v as Tab)} className="gap-6">
        <div className="-mx-4 overflow-x-auto px-4 pb-1 [scrollbar-width:none] md:mx-0 md:px-0 [&::-webkit-scrollbar]:hidden">
          <TabsList className="w-max md:w-full">
          <TabsTrigger value="overview">Огляд</TabsTrigger>
          <TabsTrigger value="geo">Географія</TabsTrigger>
          <TabsTrigger value="llm">Агенти і LLM</TabsTrigger>
          <TabsTrigger value="channels">Канали і час</TabsTrigger>
          <TabsTrigger value="customers">Клієнти і партнери</TabsTrigger>
          <TabsTrigger value="kb">База знань</TabsTrigger>
          </TabsList>
        </div>

        <TabsContent value="overview">
          {summary && llm && <OverviewTab summary={summary} llm={llm} channels={channels} geo={geo} range={range} />}
        </TabsContent>
        <TabsContent value="geo">
          <GeoTab geo={geo} />
        </TabsContent>
        <TabsContent value="llm">
          {llm && <LlmTab llm={llm} range={range} />}
        </TabsContent>
        <TabsContent value="channels">
          <ChannelsTab channels={channels} />
        </TabsContent>
        <TabsContent value="customers">
          {summary && <CustomersTab summary={summary} channels={channels} range={range} />}
        </TabsContent>
        <TabsContent value="kb">
          <KbTab range={range} />
        </TabsContent>
      </Tabs>
    </div>
  );
}

// ---------------- Огляд: головні показники, висновки, тренд, валюти ----------------

function OverviewTab({ summary, llm, channels, geo, range }: { summary: Summary; llm: LlmStats; channels: ChannelStat[]; geo: GeoCountry[]; range: Range }) {
  const { display, fromEur, fmtEur } = useCurrency();
  const sym = CURRENCY_META[display].symbol;

  // Висновки обчислюються з тих самих даних, що й решта сторінки.
  const insights = useMemo(() => {
    const topCountry = [...geo].sort((a, b) => b.orders - a.orders)[0];
    const totalOrders = geo.reduce((s, c) => s + c.orders, 0) || 1;
    const hourly = Array.from({ length: 24 }, (_, h) => channels.reduce((s, c) => s + (c.hourly[h] ?? 0), 0));
    const peak = Math.max(...hourly);
    const peakHour = hourly.indexOf(peak);
    const slowest = [...channels].sort((a, b) => b.medianMin - a.medianMin)[0];
    const busiestAgent = [...llm.byAgent].sort((a, b) => b.calls - a.calls)[0];
    return {
      country: topCountry ? { name: topCountry.name, share: Math.round((topCountry.orders / totalOrders) * 100) } : null,
      peakHour: `${String(peakHour).padStart(2, "0")}:00`,
      slowest,
      busiestAgent,
    };
  }, [geo, channels, llm]);

  return (
    <div className="flex flex-col gap-6">
      <section className="grid grid-cols-[minmax(0,1fr)] gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Insight title="Головний ринок" value={insights.country?.name ?? "—"} hint={insights.country ? `${insights.country.share}% замовлень` : ""} />
        <Insight title="Пік замовлень" value={insights.peakHour} hint="година доби, UTC" />
        <Insight title="Найповільніший канал" value={insights.slowest?.title ?? "—"} hint={insights.slowest ? `медіана ${insights.slowest.medianMin} хв` : ""} />
        <Insight title="Найактивніший агент" value={insights.busiestAgent?.agent ?? "—"} hint={insights.busiestAgent ? `${insights.busiestAgent.calls.toLocaleString("uk-UA")} викликів LLM` : ""} />
      </section>

      <section className="grid grid-cols-[minmax(0,1fr)] gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Metric title="Замовлень" hint={`підтверджено ${summary.confirmed} · ${RANGE_TITLE[range]}`} delay={0}>
          <CountUp value={summary.orders} />
        </Metric>
        <Metric title={`Бюджет, ${display}`} hint={`середній чек ${fmtEur(summary.avgCheckEur)}`} delay={60}>
          <CountUp value={fromEur(summary.budgetEur)} suffix={` ${sym}`} />
        </Metric>
        <Metric title="Партнерів, що працювали" hint={`з ${summary.partnersTotal} підключених`} delay={120} donut={(summary.partnersActive / summary.partnersTotal) * 100} tone="teal">
          <CountUp value={summary.partnersActive} />
        </Metric>
        <Metric title="Вартість LLM" hint={`${llm.calls.toLocaleString("uk-UA")} викликів`} delay={180}>
          <CountUp value={fromEur(llm.costEur)} decimals={2} suffix={` ${sym}`} />
        </Metric>
      </section>

      <section className="grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-3">
        <Card className="glass min-w-0 lg:col-span-2">
          <CardHeader>
            <CardTitle>Замовлення</CardTitle>
            <CardDescription>Створені і підтверджені {RANGE_TITLE[range]}</CardDescription>
          </CardHeader>
          <CardContent>
            <ChartContainer config={TREND_CONFIG} className="h-60 w-full min-w-0 aspect-auto">
              <AreaChart data={summary.trend} margin={{ left: 0, right: 8, top: 8 }}>
                <defs>
                  <linearGradient id="gStatsCreated" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="var(--chart-1)" stopOpacity={0.3} />
                    <stop offset="95%" stopColor="var(--chart-1)" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid vertical={false} strokeDasharray="3 3" />
                <XAxis dataKey="label" tickLine={false} axisLine={false} tickMargin={8} minTickGap={12} />
                <ChartTooltip cursor={false} content={<ChartTooltipContent indicator="dot" />} />
                <Area dataKey="orders" type="natural" stroke="var(--chart-1)" strokeWidth={2.5} fill="url(#gStatsCreated)" isAnimationActive />
                <Area dataKey="confirmed" type="natural" stroke="var(--chart-2)" strokeWidth={2.5} fill="transparent" isAnimationActive />
                <ChartLegend content={<ChartLegendContent />} />
              </AreaChart>
            </ChartContainer>
          </CardContent>
        </Card>
        <Card className="glass min-w-0">
          <CardHeader>
            <CardTitle>Бюджет</CardTitle>
            <CardDescription>Сума підтверджених замовлень, {display}</CardDescription>
          </CardHeader>
          <CardContent>
            <ChartContainer config={BUDGET_CONFIG} className="h-60 w-full min-w-0 aspect-auto">
              <BarChart data={summary.trend.map((p) => ({ ...p, budget: Math.round(fromEur(p.budgetEur)) }))} margin={{ left: 0, right: 0, top: 8 }}>
                <CartesianGrid vertical={false} strokeDasharray="3 3" />
                <XAxis dataKey="label" tickLine={false} axisLine={false} tickMargin={8} minTickGap={12} />
                <ChartTooltip cursor={false} content={<ChartTooltipContent indicator="dashed" />} />
                <Bar dataKey="budget" fill="var(--chart-2)" radius={[6, 6, 0, 0]} maxBarSize={28} />
              </BarChart>
            </ChartContainer>
          </CardContent>
        </Card>
      </section>

      <section className="flex flex-col gap-4">
        <SectionTitle title="Валюти розрахунків" hint="Частка бюджету за валютою платежу: сума в оригіналі і еквівалент у вибраній валюті" />
        <Card className="glass min-w-0">
          <CardContent className="grid grid-cols-[minmax(0,1fr)] gap-x-8 gap-y-5 md:grid-cols-2">
            {summary.budgetByCurrency.map((c, i) => {
              const original = convert(c.budgetEur, "EUR", c.currency);
              return (
                <div key={c.currency} className="fp-enter flex flex-col gap-2" style={{ "--fp-d": `${i * 60}ms` } as React.CSSProperties}>
                  <div className="flex items-baseline justify-between gap-3">
                    <span className="font-medium">{CURRENCY_META[c.currency].name} <span className="text-xs text-muted-foreground">{c.currency}</span></span>
                    <span className="text-sm tabular-nums text-muted-foreground">{Math.round(c.share * 100)}%</span>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                    <AnimatedBar percent={c.share * 100} color="var(--anchor-teal)" delay={i * 60} />
                  </div>
                  <div className="flex justify-between text-xs tabular-nums text-muted-foreground">
                    <span>{formatAmount(original, c.currency)}</span>
                    <span>≈ {fmtEur(c.budgetEur)}</span>
                  </div>
                </div>
              );
            })}
          </CardContent>
        </Card>
      </section>
    </div>
  );
}

// ---------------- Географія ----------------

function GeoTab({ geo }: { geo: GeoCountry[] }) {
  return (
    <section className="flex flex-col gap-4">
      <SectionTitle title="Географія замовлень" hint="Натисніть країну, потім регіон: дійдете до міста" />
      <Card className="glass min-w-0">
        <CardContent>
          <GeoDrill countries={geo} />
        </CardContent>
      </Card>
    </section>
  );
}

// ---------------- Агенти і LLM ----------------

function LlmTab({ llm, range }: { llm: LlmStats; range: Range }) {
  const { display, fromEur } = useCurrency();
  const sym = CURRENCY_META[display].symbol;
  return (
    <div className="flex flex-col gap-6">
      <section className="flex flex-col gap-4">
        <SectionTitle title="Виклики LLM" hint={`Кількість викликів моделей, токени, вартість і затримка ${RANGE_TITLE[range]}`} />
        <div className="grid grid-cols-[minmax(0,1fr)] gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <Metric title="Викликів до LLM" hint={RANGE_TITLE[range]} delay={0}><CountUp value={llm.calls} /></Metric>
          <Metric title="Токенів" hint="вхід + вихід" delay={60}><CountUp value={llm.tokens / 1000} decimals={1} suffix=" тис." /></Metric>
          <Metric title={`Вартість, ${display}`} hint="орієнтовно, за ставками провайдера" delay={120}><CountUp value={fromEur(llm.costEur)} decimals={2} suffix={` ${sym}`} /></Metric>
          <Metric title="Середня затримка" hint="медіана відповіді" delay={180}><CountUp value={llm.avgLatencyMs} suffix=" мс" /></Metric>
        </div>
      </section>
      <section className="grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-3">
        <Card className="glass min-w-0">
          <CardHeader>
            <CardTitle>Виклики за агентами</CardTitle>
            <CardDescription>Колір — фреймворк агента</CardDescription>
          </CardHeader>
          <CardContent>
            <ChartContainer config={LLM_CONFIG} className="h-72 w-full min-w-0 aspect-auto">
              <BarChart data={llm.byAgent} layout="vertical" margin={{ left: 0, right: 16 }}>
                <CartesianGrid horizontal={false} strokeDasharray="3 3" />
                <XAxis type="number" hide />
                <YAxis dataKey="agent" type="category" tickLine={false} axisLine={false} width={108} />
                <ChartTooltip cursor={false} content={<ChartTooltipContent indicator="line" />} />
                <Bar dataKey="calls" radius={[0, 6, 6, 0]} barSize={14}>
                  {llm.byAgent.map((a) => <Cell key={a.agent} fill={FRAMEWORK_COLOR[a.framework]} />)}
                </Bar>
              </BarChart>
            </ChartContainer>
            <div className="mt-3 flex flex-wrap gap-4 text-xs text-muted-foreground">
              {(Object.keys(FRAMEWORK_COLOR) as (keyof typeof FRAMEWORK_COLOR)[]).map((f) => (
                <span key={f} className="flex items-center gap-1.5"><span className="size-2 rounded-full" style={{ background: FRAMEWORK_COLOR[f] }} />{FRAMEWORK_TITLE[f]}</span>
              ))}
            </div>
          </CardContent>
        </Card>
        <Card className="glass min-w-0 lg:col-span-2">
          <CardHeader>
            <CardTitle>Агенти: токени, затримка, помилки</CardTitle>
          </CardHeader>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Агент</TableHead>
                  <TableHead>Фреймворк</TableHead>
                  <TableHead className="text-right">Викликів</TableHead>
                  <TableHead className="text-right">Токени вх./вих.</TableHead>
                  <TableHead className="text-right">Зазвичай</TableHead>
                  <TableHead className="text-right">Помилки</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {llm.byAgent.map((a) => (
                  <TableRow key={a.agent}>
                    <TableCell className="font-medium">{a.agent}</TableCell>
                    <TableCell><span className="flex items-center gap-1.5 text-xs text-muted-foreground"><span className="size-2 rounded-full" style={{ background: FRAMEWORK_COLOR[a.framework] }} />{FRAMEWORK_TITLE[a.framework]}</span></TableCell>
                    <TableCell className="text-right tabular-nums">{a.calls.toLocaleString("uk-UA")}</TableCell>
                    <TableCell className="text-right tabular-nums text-muted-foreground">{Math.round(a.tokensIn / 1000)} / {Math.round(a.tokensOut / 1000)} тис.</TableCell>
                    <TableCell className="text-right tabular-nums">{formatSeconds(a.p50Ms)}</TableCell>
                    <TableCell className="text-right">
                      <Badge variant="outline" className={cn("tabular-nums", a.errors > 0 ? "border-warning/40 text-warning" : "text-muted-foreground")}>{a.errors}</Badge>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      </section>
    </div>
  );
}

// ---------------- Канали і час ----------------

function ChannelsTab({ channels }: { channels: ChannelStat[] }) {
  const hourly = Array.from({ length: 24 }, (_, h) => ({
    hour: String(h).padStart(2, "0"),
    orders: channels.reduce((s, c) => s + (c.hourly[h] ?? 0), 0),
  }));
  const peakHour = Math.max(...hourly.map((h) => h.orders));
  // Розподіл часу оформлення у відсотках від замовлень каналу: кожен стовпець дає 100%.
  const durations = channels.map((c) => {
    const total = c.durationBuckets.reduce((x, b) => x + b.count, 0) || 1;
    return { channel: c.title, ...Object.fromEntries(c.durationBuckets.map((b, i) => [DURATION_KEYS[i], Math.round((b.count / total) * 100)])) };
  });

  return (
    <div className="flex flex-col gap-6">
      <section className="flex flex-col gap-4">
        <SectionTitle title="Мережі і канали" hint="Звідки приходять замовлення, конверсія і скільки часу займає оформлення" />
        <Card className="glass min-w-0">
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Канал</TableHead>
                  <TableHead className="text-right">Замовлень</TableHead>
                  <TableHead className="min-w-40">Частка</TableHead>
                  <TableHead className="text-right">Конверсія</TableHead>
                  <TableHead className="text-right">Зазвичай / повільні 10%</TableHead>
                  <TableHead className="min-w-44">Нові · постійні · VIP</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {channels.map((c, i) => (
                  <TableRow key={c.id}>
                    <TableCell className="font-medium">{c.title}</TableCell>
                    <TableCell className="text-right tabular-nums">{c.orders}</TableCell>
                    <TableCell>
                      <div className="flex items-center gap-2">
                        <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted">
                          <AnimatedBar percent={c.share * 100} color="var(--anchor-indigo)" delay={i * 60} />
                        </div>
                        <span className="w-10 text-right text-xs tabular-nums text-muted-foreground">{Math.round(c.share * 100)}%</span>
                      </div>
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{Math.round(c.conversion * 100)}%</TableCell>
                    <TableCell className="text-right tabular-nums">{c.medianMin} / {c.p90Min} хв</TableCell>
                    <TableCell>
                      <div className="flex flex-col gap-1">
                        <div className="flex h-2 w-full overflow-hidden rounded-full bg-muted">
                          <span className={cn("h-full", SEGMENT_TONE.new)} style={{ width: `${c.segments.new}%` }} />
                          <span className={cn("h-full", SEGMENT_TONE.returning)} style={{ width: `${c.segments.returning}%` }} />
                          <span className={cn("h-full", SEGMENT_TONE.vip)} style={{ width: `${c.segments.vip}%` }} />
                        </div>
                        <span className="text-xs tabular-nums text-muted-foreground">{c.segments.new}% · {c.segments.returning}% · {c.segments.vip}%</span>
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      </section>

      <section className="grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-2">
        <Card className="glass min-w-0">
          <CardHeader>
            <CardTitle>Коли замовляють</CardTitle>
            <CardDescription>Замовлення за годиною доби, усі канали разом (UTC). Пік підсвічено.</CardDescription>
          </CardHeader>
          <CardContent>
            <ChartContainer config={HOUR_CONFIG} className="h-56 w-full min-w-0 aspect-auto">
              <BarChart data={hourly} margin={{ left: 0, right: 0, top: 8 }}>
                <CartesianGrid vertical={false} strokeDasharray="3 3" />
                <XAxis dataKey="hour" tickLine={false} axisLine={false} tickMargin={8} interval={2} />
                <ChartTooltip cursor={false} content={<ChartTooltipContent indicator="dot" />} />
                <Bar dataKey="orders" radius={[4, 4, 0, 0]} maxBarSize={18}>
                  {hourly.map((h) => <Cell key={h.hour} fill={h.orders === peakHour ? "var(--chart-2)" : "var(--chart-1)"} />)}
                </Bar>
              </BarChart>
            </ChartContainer>
          </CardContent>
        </Card>
        <Card className="glass min-w-0">
          <CardHeader>
            <CardTitle>Час оформлення замовлення</CardTitle>
            <CardDescription>Від запиту до підтвердження, частка за інтервалами в кожному каналі</CardDescription>
          </CardHeader>
          <CardContent>
            <ChartContainer config={DURATION_CONFIG} className="h-56 w-full min-w-0 aspect-auto">
              <BarChart data={durations} margin={{ left: 0, right: 0, top: 8 }}>
                <CartesianGrid vertical={false} strokeDasharray="3 3" />
                <XAxis dataKey="channel" tickLine={false} axisLine={false} tickMargin={8} interval={0} tick={{ fontSize: 11 }} />
                <YAxis domain={[0, 100]} hide />
                <ChartTooltip cursor={false} content={<ChartTooltipContent formatter={(value, name) => `${value}% · ${DURATION_CONFIG[name as string]?.label ?? name}`} />} />
                {DURATION_KEYS.map((k, i) => (
                  <Bar key={k} dataKey={k} stackId="d" fill={`var(--chart-${i + 1})`} radius={i === DURATION_KEYS.length - 1 ? [4, 4, 0, 0] : 0} maxBarSize={36} />
                ))}
                <ChartLegend content={<ChartLegendContent />} />
              </BarChart>
            </ChartContainer>
          </CardContent>
        </Card>
      </section>
    </div>
  );
}

// ---------------- Клієнти і партнери ----------------

function CustomersTab({ summary, channels, range }: { summary: Summary; channels: ChannelStat[]; range: Range }) {
  // Сегменти клієнтів: зважуємо частки каналів на обсяг кожного каналу.
  const totalOrders = channels.reduce((s, c) => s + c.orders, 0) || 1;
  const seg = {
    new: Math.round(channels.reduce((s, c) => s + c.orders * c.segments.new, 0) / totalOrders),
    returning: Math.round(channels.reduce((s, c) => s + c.orders * c.segments.returning, 0) / totalOrders),
    vip: Math.round(channels.reduce((s, c) => s + c.orders * c.segments.vip, 0) / totalOrders),
  };
  const partnerPct = (summary.partnersActive / summary.partnersTotal) * 100;

  return (
    <div className="flex flex-col gap-6">
      <section className="grid grid-cols-[minmax(0,1fr)] gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Metric title="Унікальних клієнтів" hint={RANGE_TITLE[range]} delay={0}><CountUp value={summary.customersUnique} /></Metric>
        <Metric title="Замовлень на клієнта" hint="середнє за період" delay={60}><CountUp value={summary.ordersPerCustomer} decimals={2} /></Metric>
        <Metric title="Замовлень на партнера" hint="середнє за період" delay={120}><CountUp value={summary.ordersPerPartner} decimals={2} /></Metric>
        <Metric title="Партнерів-магазинів" hint={`${RANGE_TITLE[range]} з ${summary.partnersTotal} підключених`} delay={180} donut={partnerPct} tone="teal"><CountUp value={summary.partnersActive} /></Metric>
      </section>

      <section className="grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-2">
        <Card className="glass min-w-0">
          <CardHeader>
            <CardTitle>Сегменти клієнтів</CardTitle>
            <CardDescription>Нові, постійні і VIP серед замовлень каналів</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-5">
            {([["new", "Нові", "bg-chart-1"], ["returning", "Постійні", "bg-chart-2"], ["vip", "VIP", "bg-chart-3"]] as const).map(([key, label, tone], i) => (
              <div key={key} className="fp-enter flex flex-col gap-2" style={{ "--fp-d": `${i * 70}ms` } as React.CSSProperties}>
                <div className="flex items-baseline justify-between text-sm">
                  <span className="font-medium">{label}</span>
                  <span className="tabular-nums text-muted-foreground">{Math.round((seg[key] / 100) * totalOrders).toLocaleString("uk-UA")} · {seg[key]}%</span>
                </div>
                <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
                  <div className={cn("fp-bar h-full rounded-full", tone)} style={{ width: `${seg[key]}%`, "--fp-d": `${i * 70}ms` } as React.CSSProperties} />
                </div>
              </div>
            ))}
          </CardContent>
        </Card>

        <Card className="glass min-w-0">
          <CardHeader>
            <CardTitle>Партнери-магазини</CardTitle>
            <CardDescription>Скільки працювало за період з підключених</CardDescription>
          </CardHeader>
          <CardContent className="flex items-center gap-6">
            <Donut value={partnerPct} color="teal" className="size-24" />
            <div className="flex flex-col gap-2 text-sm">
              <span className="text-3xl font-semibold tabular-nums">{summary.partnersActive} <span className="text-base font-normal text-muted-foreground">з {summary.partnersTotal}</span></span>
              <span className="text-muted-foreground">Замовлень на одного партнера: <b className="font-medium text-foreground tabular-nums">{summary.ordersPerPartner.toLocaleString("uk-UA", { maximumFractionDigits: 2 })}</b></span>
            </div>
          </CardContent>
        </Card>
      </section>
    </div>
  );
}

// ---------------- База знань: звернення агентів, статті і запити ----------------

function KbTab({ range }: { range: Range }) {
  const [stats, setStats] = useState<KbStats | null>(null);
  useEffect(() => {
    let cancelled = false;
    api.kbUsage(range).then((s) => { if (!cancelled) setStats(s); });
    return () => { cancelled = true; };
  }, [range]);

  if (!stats) return <p className="text-sm text-muted-foreground">Завантаження статистики бази знань…</p>;

  return (
    <div className="flex flex-col gap-6">
      <section className="grid grid-cols-[minmax(0,1fr)] gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Metric title="Звернень до бази знань" hint={`агенти шукали документи ${RANGE_TITLE[range]}`} delay={0}>
          <CountUp value={stats.calls} />
        </Metric>
        <Metric title="Знайдено відповідь" hint="документ у межах порогу 0.72" delay={60} donut={stats.answeredShare * 100} tone="teal">
          <CountUp value={Math.round(stats.answeredShare * 100)} suffix="%" />
        </Metric>
        <Metric title="Статей використано" hint={`з ${stats.docsTotal} у базі`} delay={120}>
          <CountUp value={stats.docsUsed} />
        </Metric>
        <Metric title="Середня відстань" hint="для відповідей, менше — точніше" delay={180}>
          <CountUp value={stats.avgDistance} decimals={2} />
        </Metric>
      </section>

      <section className="grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-3">
        <Card className="glass min-w-0 lg:col-span-2">
          <CardHeader>
            <CardTitle>Найчастіші статті у відповідях</CardTitle>
            <CardDescription>Скільки разів стаття пройшла поріг і пішла агенту у відповідь</CardDescription>
          </CardHeader>
          <CardContent>
            <ChartContainer config={KB_DOC_CONFIG} className="h-80 w-full min-w-0 aspect-auto">
              <BarChart data={stats.topDocs} layout="vertical" margin={{ left: 0, right: 16 }}>
                <CartesianGrid horizontal={false} strokeDasharray="3 3" />
                <XAxis type="number" hide />
                <YAxis dataKey="title" type="category" tickLine={false} axisLine={false} width={190} tick={{ fontSize: 11 }} />
                <ChartTooltip cursor={false} content={<ChartTooltipContent indicator="line" />} />
                <Bar dataKey="hits" fill="var(--chart-1)" radius={[0, 6, 6, 0]} barSize={14} />
              </BarChart>
            </ChartContainer>
          </CardContent>
        </Card>
        <Card className="glass min-w-0">
          <CardHeader>
            <CardTitle>Навантаження за годинами</CardTitle>
            <CardDescription>Звернення агентів до бази знань, UTC</CardDescription>
          </CardHeader>
          <CardContent>
            <ChartContainer config={KB_HOUR_CONFIG} className="h-80 w-full min-w-0 aspect-auto">
              <AreaChart data={stats.hourly} margin={{ left: 8, right: 8, top: 8 }}>
                <defs>
                  <linearGradient id="gKbHour" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="var(--chart-1)" stopOpacity={0.3} />
                    <stop offset="95%" stopColor="var(--chart-1)" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid vertical={false} strokeDasharray="3 3" />
                <XAxis dataKey="hour" tickLine={false} axisLine={false} tickMargin={8} interval={3} padding={{ left: 14, right: 14 }} />
                <ChartTooltip cursor={false} content={<ChartTooltipContent indicator="dot" />} />
                <Area dataKey="calls" type="natural" stroke="var(--chart-1)" strokeWidth={2.5} fill="url(#gKbHour)" isAnimationActive />
              </AreaChart>
            </ChartContainer>
          </CardContent>
        </Card>
      </section>

      <section className="flex flex-col gap-4">
        <SectionTitle title="Що найчастіше шукають" hint="Запити користувачів (знеособлені) і стаття, яка відповіла. Прогалини — запити без відповіді в межах порогу." />
        {stats.unansweredQueries > 0 && (
          <Alert>
            <AlertTitle>{stats.unansweredQueries} запитів без відповіді</AlertTitle>
            <AlertDescription>На ці теми в базі немає статті в межах порогу. Їх варто додати або уточнити текст існуючих статей.</AlertDescription>
          </Alert>
        )}
        <Card className="glass min-w-0">
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Запит</TableHead>
                  <TableHead className="text-right">Звернень</TableHead>
                  <TableHead className="hidden min-w-40 md:table-cell">Частка</TableHead>
                  <TableHead className="hidden lg:table-cell">Стаття у відповіді</TableHead>
                  <TableHead>Статус</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {stats.topQueries.map((q) => (
                  <TableRow key={q.query}>
                    <TableCell className="whitespace-normal font-medium">{q.query}</TableCell>
                    <TableCell className="text-right tabular-nums">{q.count.toLocaleString("uk-UA")}</TableCell>
                    <TableCell className="hidden md:table-cell">
                      <div className="flex items-center gap-2">
                        <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted">
                          <AnimatedBar percent={(q.count / Math.max(1, stats.topQueries[0]?.count ?? 1)) * 100} color="var(--anchor-indigo)" delay={0} />
                        </div>
                        <span className="w-10 text-right text-xs tabular-nums text-muted-foreground">{((q.count / stats.calls) * 100).toFixed(1)}%</span>
                      </div>
                    </TableCell>
                    <TableCell className="hidden whitespace-normal text-muted-foreground lg:table-cell">{q.docTitle ?? "—"}</TableCell>
                    <TableCell>
                      {q.answered ? (
                        <Badge variant="outline" className="text-success">Є відповідь</Badge>
                      ) : (
                        <Badge variant="outline" className="border-warning/40 text-warning">Прогалина</Badge>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      </section>
    </div>
  );
}

// ---------------- Спільні елементи ----------------

function Insight({ title, value, hint }: { title: string; value: string; hint: string }) {
  return (
    <Card className="glass min-w-0 fp-enter">
      <CardContent className="flex flex-col gap-1">
        <span className="text-xs uppercase tracking-wider text-muted-foreground">{title}</span>
        <span className="truncate text-lg font-semibold tracking-tight">{value}</span>
        <span className="truncate text-xs text-muted-foreground">{hint}</span>
      </CardContent>
    </Card>
  );
}

function SectionTitle({ title, hint }: { title: string; hint: string }) {
  return (
    <div className="flex flex-col gap-1">
      <h2 className="text-lg font-semibold tracking-tight">{title}</h2>
      <p className="text-sm text-muted-foreground">{hint}</p>
    </div>
  );
}

function Metric({ title, hint, children, delay, donut, tone = "indigo" }: {
  title: string; hint: string; children: React.ReactNode; delay: number; donut?: number; tone?: "indigo" | "teal" | "coral";
}) {
  return (
    <Card className="glass min-w-0 fp-enter" style={{ "--fp-d": `${delay}ms` } as React.CSSProperties}>
      <CardHeader>
        <CardDescription>{title}</CardDescription>
        <CardTitle className="text-3xl font-semibold tracking-tight">{children}</CardTitle>
        <CardAction>{donut !== undefined && <Donut value={donut} color={tone} className="size-12" />}</CardAction>
      </CardHeader>
      <CardContent>
        <p className="text-xs text-muted-foreground">{hint}</p>
      </CardContent>
    </Card>
  );
}
