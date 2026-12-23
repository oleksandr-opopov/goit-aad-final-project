import { useRefreshEpoch } from "@/lib/refresh";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ActionBar, ActionLegend, isFailed } from "../components/ActionBar";
import { AgentActionDialog } from "../components/AgentActionDialog";
import { zoneOpt } from "@/lib/time";
import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { Area, AreaChart, CartesianGrid, XAxis } from "recharts";
import { ArrowUpRightIcon } from "lucide-react";
import { Card, CardAction, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@/components/ui/chart";
import { api } from "../api/mock";
import { fetchAgentActions, fetchAgents, fetchOrderSeries, fetchOrders, fetchServices, fetchServiceWindow } from "../api/admin";
import type { Agent, AgentAction, Alert as AlertT, Approval, Order, ServiceHealth, ServiceWindow } from "../api/types";
import { HealthAxis, HealthBar, HealthLegend } from "../components/HealthBar";
import { StatusTag } from "../components/StatusTag";
import { Donut } from "../components/Donut";
import { useAuth } from "../auth/AuthContext";
import { cn } from "@/lib/utils";

type Series = { day: string; created: number; confirmed: number }[];

const CHART: ChartConfig = {
  created: { label: "Створено", color: "var(--chart-1)" },
  confirmed: { label: "Підтверджено", color: "var(--chart-2)" },
};

// Частка статусу у відсотках для смуг «структури» (як Property Referrals у прикладі).
function Share({ label, count, total, color }: { label: string; count: number; total: number; color: string }) {
  const pct = total ? Math.round((count / total) * 100) : 0;
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between text-sm">
        <span className="font-medium">{label}</span>
        <span className="tabular-nums text-muted-foreground">{count} · {pct}%</span>
      </div>
      <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
        <div className="h-full rounded-full transition-all" style={{ width: `${pct}%`, background: color }} />
      </div>
    </div>
  );
}

function Kpi({ title, value, hint, donut, color }: { title: string; value: string | number; hint: string; donut: number; color: "indigo" | "teal" | "coral" }) {
  return (
    <Card className="glass">
      <CardContent className="flex items-center justify-between gap-4">
        <div className="min-w-0">
          <p className="truncate text-sm text-muted-foreground">{title}</p>
          <p className="mt-1 text-2xl font-semibold tracking-tight tabular-nums">{value}</p>
          <p className="mt-1 truncate text-xs text-muted-foreground">{hint}</p>
        </div>
        <div className="relative grid place-items-center">
          <Donut value={donut} color={color} />
          <span className="absolute text-xs font-semibold tabular-nums">{Math.round(donut)}%</span>
        </div>
      </CardContent>
    </Card>
  );
}

export function OverviewPage() {
  const epoch = useRefreshEpoch();
  const { can } = useAuth();
  const canApprovals = can("approvals:read");
  const canStatus = can("status:read");
  const [approvals, setApprovals] = useState<Approval[]>([]);
  const [allApprovals, setAllApprovals] = useState<Approval[]>([]);
  const [orders, setOrders] = useState<Order[]>([]);
  const [agents, setAgents] = useState<Agent[]>([]);
  const [openAgentId, setOpenAgentId] = useState<string | null>(null);
  const [openActions, setOpenActions] = useState<AgentAction[]>([]);
  const [actionIndex, setActionIndex] = useState<number | null>(null);
  const [services, setServices] = useState<ServiceHealth[]>([]);
  const [alerts, setAlerts] = useState<AlertT[]>([]);
  const [series, setSeries] = useState<Series>([]);
  const [windows, setWindows] = useState<ServiceWindow[]>([]);

  // Шкала 60 хвилин змінюється повільно, тож запитуємо її один раз, без повторного опитування.
  useEffect(() => {
    if (!canStatus) return;
    fetchServices().then((list) => Promise.all(list.map((x) => fetchServiceWindow(x.id)))).then(setWindows);
  }, [canStatus]);

  useEffect(() => {
    // Дані запитуються лише за правами ролі; сервер теж перевіряє ці права.
    const load = () => {
      if (canApprovals) {
        api.listApprovals("pending_approval").then(setApprovals);
        api.listApprovals().then(setAllApprovals);
      }
      if (can("orders:read")) fetchOrders().then(setOrders);
      if (can("agents:read")) fetchAgents().then(setAgents);
      if (canStatus) {
        fetchServices().then(setServices);
        api.listAlerts().then(setAlerts);
      }
      if (can("orders:read")) fetchOrderSeries().then(setSeries);
    };
    load();
  }, [can, canApprovals, canStatus, epoch]);

  useEffect(() => {
    if (!openAgentId) return;
    fetchAgentActions(openAgentId).then(setOpenActions);
  }, [openAgentId, epoch]);

  const degraded = services.filter((s) => s.status !== "ok");
  const avgUptime = services.length ? services.reduce((sum, x) => sum + x.uptime30d, 0) / services.length : 100;
  const openAgent = agents.find((a) => a.id === openAgentId) ?? null;
  const openDone = openActions.filter((x) => x.outcome === "completed").length;
  const openFailed = openActions.filter((x) => isFailed(x.outcome)).length;
  const openNoResult = openActions.length - openDone - openFailed;
  // Середнє зважене запусками: агенти без запусків за добу не змішують 0% з реальною успішністю.
  const totalRuns = agents.reduce((s, a) => s + a.runs24h, 0);
  const avgSuccess = totalRuns ? agents.reduce((s, a) => s + a.successRate * a.runs24h, 0) / totalRuns : 0;
  const activeAgents = agents.filter((a) => a.runs24h > 0).length;
  const pendingPayment = orders.filter((o) => o.payment === "pending").length;
  const totalCreated = series.reduce((s, d) => s + d.created, 0);
  const totalConfirmed = series.reduce((s, d) => s + d.confirmed, 0);
  const confirmRate = totalCreated ? Math.round((totalConfirmed / totalCreated) * 100) : 0;
  const byOrder = useMemo(() => ({
    confirmed: orders.filter((o) => o.order === "confirmed" && o.payment === "paid").length,
    pending: orders.filter((o) => o.payment === "pending").length,
    failed: orders.filter((o) => o.order === "cancelled" || o.payment === "failed").length,
  }), [orders]);
  const orderTotal = orders.length;
  const pendingShare = allApprovals.length ? (approvals.length / allApprovals.length) * 100 : 0;
  const okServices = services.length ? ((services.length - degraded.length) / services.length) * 100 : 100;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-1 md:flex-row md:items-end md:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight md:text-3xl">Огляд</h1>
          <p className="text-sm text-muted-foreground">Замовлення, погодження і агенти за поточну добу</p>
        </div>
        <Badge variant="outline" className="w-fit rounded-full px-3 py-1 text-xs">
          Оновлення кожні 5 с
        </Badge>
      </div>

      <Dialog open={openAgent !== null} onOpenChange={(o) => { if (!o) setOpenAgentId(null); }}>
        <DialogContent className="sm:max-w-2xl">
          {openAgent && (
            <>
              <DialogHeader>
                <DialogTitle className="font-mono">{openAgent.id}</DialogTitle>
                <DialogDescription>{openAgent.framework} · успішність {Math.round(openAgent.successRate * 100)}% за 24 год</DialogDescription>
              </DialogHeader>
              <div className="flex flex-col gap-3">
                <ActionBar actions={openActions} onSelect={setActionIndex} />
                <ActionLegend done={openDone} noResult={openNoResult} failed={openFailed} />
              </div>
              <Button variant="outline" size="sm" className="w-fit rounded-xl" nativeButton={false} render={<Link to="/agents" />}>Відкрити на сторінці агентів</Button>
            </>
          )}
        </DialogContent>
      </Dialog>
      {openAgent && actionIndex !== null && (
        <AgentActionDialog list={openActions} index={actionIndex} onIndexChange={setActionIndex} onClose={() => setActionIndex(null)} />
      )}

      {canStatus && degraded.length > 0 && (
        <Alert className="glass relative overflow-hidden border-warning/40 pl-6">
          <span className="absolute inset-y-0 left-0 flex w-2.5 flex-col" aria-hidden>
            {degraded.map((s) => (
              <span key={s.id} title={`${s.title}: ${s.status === "down" ? "недоступний" : "деградація"}`} className={cn("flex-1", s.status === "down" ? "bg-health-down" : "bg-health-degraded")} />
            ))}
          </span>
          <AlertTitle>Деградація: {degraded.map((s) => s.title).join(", ")}</AlertTitle>
          <AlertDescription>Частина компонентів працює з обмеженнями. Жовта смужка: деградація. Червона: недоступний.</AlertDescription>
          <Button variant="outline" size="sm" className="mt-2 w-fit rounded-xl" nativeButton={false} render={<Link to="/status-admin" />}>Відкрити стан</Button>
        </Alert>
      )}

      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {canApprovals && (
          <Kpi title="Очікують погодження" value={approvals.length} hint="HITL-черга оператора" donut={pendingShare} color="coral" />
        )}
        {can("orders:read") && (
          <Kpi title="Очікують оплати" value={pendingPayment} hint={`з ${orderTotal} замовлень`} donut={orderTotal ? (pendingPayment / orderTotal) * 100 : 0} color="indigo" />
        )}
        {can("agents:read") && (
          <Kpi title="Успішність агентів, 24 год" value={`${Math.round(avgSuccess * 100)}%`} hint={`${activeAgents} з ${agents.length} агентів мали запуски`} donut={avgSuccess * 100} color="teal" />
        )}
        {canStatus && (
          <Kpi title="Сервіси без деградації" value={`${services.length - degraded.length} / ${services.length}`} hint={degraded.length ? `${degraded.length} з обмеженнями` : "усі працюють"} donut={okServices} color="teal" />
        )}
      </div>

      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-3">
        {can("orders:read") && (
          <Card className="glass min-w-0 lg:col-span-2">
            <CardHeader>
              <CardDescription>Замовлення за тиждень</CardDescription>
              <CardTitle className="text-3xl tabular-nums">{totalCreated}</CardTitle>
              <CardAction>
                <Badge className="rounded-full bg-success/15 text-success hover:bg-success/15">Підтверджено {confirmRate}%</Badge>
              </CardAction>
            </CardHeader>
            <CardContent>
              <ChartContainer config={CHART} className="h-64 w-full min-w-0 aspect-auto">
                <AreaChart data={series} margin={{ left: 0, right: 8, top: 8 }}>
                  <defs>
                    <linearGradient id="gCreated" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="var(--chart-1)" stopOpacity={0.35} />
                      <stop offset="95%" stopColor="var(--chart-1)" stopOpacity={0} />
                    </linearGradient>
                    <linearGradient id="gConfirmed" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="var(--chart-2)" stopOpacity={0.3} />
                      <stop offset="95%" stopColor="var(--chart-2)" stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid vertical={false} strokeDasharray="3 3" />
                  <XAxis dataKey="day" tickLine={false} axisLine={false} tickMargin={8} />
                  <ChartTooltip cursor={false} content={<ChartTooltipContent indicator="dot" />} />
                  <Area dataKey="created" type="natural" stroke="var(--chart-1)" strokeWidth={2.5} fill="url(#gCreated)" />
                  <Area dataKey="confirmed" type="natural" stroke="var(--chart-2)" strokeWidth={2.5} fill="url(#gConfirmed)" />
                </AreaChart>
              </ChartContainer>
            </CardContent>
          </Card>
        )}

        {can("orders:read") && (
          <Card className="glass">
            <CardHeader>
              <CardTitle>Структура замовлень</CardTitle>
              <CardDescription>Поточний стан усіх замовлень</CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-5">
              <Share label="Оплачені й підтверджені" count={byOrder.confirmed} total={orderTotal} color="var(--anchor-teal)" />
              <Share label="Очікують оплати" count={byOrder.pending} total={orderTotal} color="var(--anchor-indigo)" />
              <Share label="Скасовані або з помилкою" count={byOrder.failed} total={orderTotal} color="var(--anchor-coral)" />
            </CardContent>
          </Card>
        )}
      </div>

      {canStatus && (
        <Card className="glass min-w-0 fp-enter">
          <CardHeader>
            <CardTitle>Стабільність за 60 хвилин</CardTitle>
            <CardDescription>Одна риска — одна хвилина. Наведіть на риску, щоб побачити час і затримку.</CardDescription>
            <CardAction>
              <Button variant="ghost" size="sm" className="rounded-xl" nativeButton={false} render={<Link to="/status-admin" />}>Хронологія</Button>
            </CardAction>
          </CardHeader>
          <CardContent className="grid grid-cols-[minmax(0,1fr)] gap-x-8 gap-y-6 md:grid-cols-2">
            {windows.slice(0, 8).map((w, i) => {
              const title = services.find((x) => x.id === w.serviceId)?.title ?? w.serviceId;
              return (
                <div key={w.serviceId} className="fp-enter flex min-w-0 flex-col gap-2" style={{ "--fp-d": `${i * 60}ms` } as React.CSSProperties}>
                  <div className="flex items-center justify-between gap-3 text-sm">
                    <span className="truncate font-medium">{title}</span>
                    <span className="shrink-0 tabular-nums text-muted-foreground">{w.stability}%</span>
                  </div>
                  <HealthBar minutes={w.minutes} height="h-5" />
                </div>
              );
            })}
          </CardContent>
          <CardFooter className="flex-col items-stretch gap-2">
            <HealthAxis />
            <HealthLegend />
          </CardFooter>
        </Card>
      )}

      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 md:grid-cols-2 xl:grid-cols-3">
        {canApprovals && (
          <Card className="glass">
            <CardHeader>
              <CardTitle>Черга погоджень</CardTitle>
              <CardAction>
                <Button variant="ghost" size="sm" className="rounded-xl" nativeButton={false} render={<Link to="/approvals" />}>Вся черга <ArrowUpRightIcon data-icon="inline-end" /></Button>
              </CardAction>
            </CardHeader>
            <CardContent className="flex flex-col gap-3">
              {approvals.length === 0 && <p className="py-6 text-center text-sm text-muted-foreground">Черга порожня</p>}
              {approvals.map((a) => (
                <Link key={a.id} to="/approvals" className="flex items-start gap-3 rounded-xl p-2 transition-colors hover:bg-accent/60">
                  <Avatar className="size-9">
                    <AvatarFallback className="bg-anchor-coral/15 text-xs text-anchor-coral">{a.agent.slice(0, 2).toUpperCase()}</AvatarFallback>
                  </Avatar>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">{a.summary}</p>
                    <p className="text-xs text-muted-foreground">{a.id} · {a.agent}</p>
                  </div>
                  <StatusTag kind="approval" value={a.status} />
                </Link>
              ))}
            </CardContent>
          </Card>
        )}

        {can("agents:read") && (
          <Card className="glass">
            <CardHeader>
              <CardTitle>Агенти</CardTitle>
              <CardAction>
                <Button variant="ghost" size="sm" className="rounded-xl" nativeButton={false} render={<Link to="/agents" />}>Усі</Button>
              </CardAction>
            </CardHeader>
            <CardContent className="flex flex-col gap-4">
              {agents.map((a) => (
                <button type="button" key={a.id} onClick={() => setOpenAgentId(a.id)} className="flex w-full flex-col gap-2 rounded-xl p-2 text-left transition-colors hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                  <div className="flex items-center justify-between gap-2 text-sm">
                    <span className="truncate font-medium">{a.id}</span>
                    <StatusTag kind="agent" value={a.status} />
                  </div>
                  <div className="flex items-center gap-3">
                    <div className="h-2 flex-1 overflow-hidden rounded-full bg-muted">
                      <div
                        className={cn("h-full rounded-full", a.successRate < 0.9 ? "bg-anchor-coral" : "bg-anchor-teal")}
                        style={{ width: `${Math.round(a.successRate * 100)}%` }}
                      />
                    </div>
                    <span className="w-10 text-right text-xs tabular-nums text-muted-foreground">{a.runs24h > 0 ? `${Math.round(a.successRate * 100)}%` : "—"}</span>
                  </div>
                </button>
              ))}
            </CardContent>
          </Card>
        )}

        {canStatus && (
          <Card className="glass min-w-0 md:col-span-2 xl:col-span-1">
            <CardHeader>
              <CardTitle>Події</CardTitle>
              <CardAction>
                <Button variant="ghost" size="sm" className="rounded-xl" nativeButton={false} render={<Link to="/status-admin" />}>Стан системи</Button>
              </CardAction>
            </CardHeader>
            <CardContent>
              <ol className="flex flex-col gap-4">
                {alerts.slice(0, 6).map((a) => (
                  <li key={a.id} className="flex gap-3 text-sm">
                    <span
                      className={cn(
                        "mt-1.5 size-2.5 shrink-0 rounded-full ring-4",
                        a.severity === "critical" ? "bg-destructive ring-destructive/15" : a.severity === "warning" ? "bg-warning ring-warning/15" : "bg-info ring-info/15",
                      )}
                    />
                    <div className="flex min-w-0 flex-col">
                      <span className="leading-snug">{a.message}</span>
                      <span className="text-xs text-muted-foreground">{a.source} · {new Date(a.ts).toLocaleTimeString("uk-UA", zoneOpt())}</span>
                    </div>
                  </li>
                ))}
              </ol>
            </CardContent>
            <CardFooter className="text-xs text-muted-foreground">Алертів: {alerts.length} · критичних: {alerts.filter((a) => a.severity === "critical").length} · середній аптайм 30 д: {avgUptime.toFixed(2).replace(".", ",")}%</CardFooter>
          </Card>
        )}
      </div>
    </div>
  );
}
