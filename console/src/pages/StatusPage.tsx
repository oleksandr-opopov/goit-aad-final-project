import { useRefreshEpoch } from "@/lib/refresh";
import { zoneOpt } from "@/lib/time";
import { useEffect, useState } from "react";
import { CircleAlertIcon, CircleCheckIcon, TriangleAlertIcon } from "lucide-react";
import { fetchGroupWindow, fetchServiceEvents, fetchServices, fetchServiceWindow } from "../api/admin";
import type { HealthLevel, ServiceEvent, ServiceGroup, ServiceHealth, ServiceWindow } from "../api/types";
import { StatusTag } from "../components/StatusTag";
import { HealthAxis, HealthBar, HealthLegend } from "../components/HealthBar";
import { AnimatedBar, CountUp } from "../components/motion";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

const GROUP_TITLE: Record<ServiceGroup, string> = {
  gateway: "Вхід (gateway)",
  agents: "Агенти та інструменти",
  data: "Дані та події",
  external: "Зовнішні залежності",
  observability: "Спостережуваність",
};

const SEVERITY_TONE: Record<ServiceEvent["severity"], string> = {
  info: "bg-info",
  warning: "bg-health-degraded",
  critical: "bg-health-down",
};

// Публічна версія (/status) показує лише стан груп: 60-хвилинну шкалу без внутрішніх імен і інцидентів.
// Адміністративна (/status-admin) показує компоненти, шкалу 60 хв, стабільність, затримки, аптайм і хронологію.
export function StatusPage({ publicView = false }: { publicView?: boolean }) {
  const epoch = useRefreshEpoch();
  const [services, setServices] = useState<ServiceHealth[]>([]);
  const [windows, setWindows] = useState<Record<string, ServiceWindow>>({});
  const [groupBars, setGroupBars] = useState<Record<string, HealthLevel[]>>({});
  const [checked, setChecked] = useState("");
  const [selected, setSelected] = useState<ServiceHealth | null>(null);
  const [events, setEvents] = useState<ServiceEvent[]>([]);

  useEffect(() => {
    const load = () => {
      fetchServices().then((list) => {
        setServices(list);
        setChecked(new Date().toLocaleTimeString("uk-UA", zoneOpt()));
        Promise.all(list.map((s) => fetchServiceWindow(s.id))).then((ws) => setWindows(Object.fromEntries(ws.map((w) => [w.serviceId, w]))));
        const groups = [...new Set(list.map((s) => s.group))];
        Promise.all(groups.map((g) => fetchGroupWindow(list.filter((s) => s.group === g).map((s) => s.id)).then((bar) => [g, bar] as const)))
          .then((pairs) => setGroupBars(Object.fromEntries(pairs)));
      });
    };
    load();
  }, [epoch]);

  useEffect(() => {
    if (!selected) return;
    fetchServiceEvents(selected.id).then(setEvents);
  }, [selected]);

  const problems = services.filter((s) => s.status !== "ok");
  const overall = problems.length === 0 ? "ok" : problems.some((s) => s.status === "down") ? "down" : "degraded";
  const groups = Object.keys(GROUP_TITLE) as ServiceGroup[];
  const Icon = overall === "ok" ? CircleCheckIcon : overall === "degraded" ? TriangleAlertIcon : CircleAlertIcon;
  const selectedWindow = selected ? windows[selected.id] : undefined;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold tracking-tight md:text-3xl">Стан системи</h1>
        <p className="text-sm text-muted-foreground">Стабільність за останні 60 хвилин і хронологія подій по кожному компоненту</p>
      </div>

      <Alert variant={overall === "down" ? "destructive" : "default"} className="glass">
        <Icon />
        <AlertTitle>
          {overall === "ok" ? "Усі системи працюють" : overall === "degraded" ? `Часткова деградація: ${problems.length} компонент(и)` : "Є недоступні компоненти"}
        </AlertTitle>
        <AlertDescription>Оновлено {checked}. Оновлення кожні 5 с.</AlertDescription>
      </Alert>

      {publicView && (
        <Card className="glass">
          <CardHeader>
            <CardTitle>{problems.length === 0 ? "Без обмежень у роботі" : "Є обмеження в роботі частини функцій"}</CardTitle>
            <CardDescription>Кожна риска — одна хвилина за останню годину. Зелений — працює, жовтий — деградація, червоний — недоступно.</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-6">
            {groups.map((g, i) => {
              const list = services.filter((s) => s.group === g);
              if (list.length === 0) return null;
              const bad = list.filter((s) => s.status !== "ok").length;
              return (
                <div key={g} className="fp-enter flex flex-col gap-3" style={{ "--fp-d": `${i * 70}ms` } as React.CSSProperties}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-medium">{GROUP_TITLE[g]}</span>
                    <Badge variant="outline" className={bad === 0 ? "border-health-ok/50 text-foreground" : "border-health-degraded/60 text-foreground"}>
                      {bad === 0 ? "Працює" : "Частково обмежено"}
                    </Badge>
                  </div>
                  {groupBars[g] ? <HealthBar minutes={groupBars[g]} height="h-6" /> : <div className="h-6 rounded-md bg-muted" />}
                </div>
              );
            })}
            <HealthAxis />
            <HealthLegend />
          </CardContent>
        </Card>
      )}

      {!publicView && (
        <>
          {problems.some((p) => p.incident) && (
            <Card className="glass">
              <CardHeader>
                <CardTitle>Поточні інциденти</CardTitle>
              </CardHeader>
              <CardContent className="flex flex-col gap-2 text-sm">
                {problems.filter((p) => p.incident).map((p) => (
                  <div key={p.id} className="flex flex-wrap items-center gap-2">
                    <Badge variant="outline" className="border-health-degraded/60 text-foreground">{p.title}</Badge>
                    <span>{p.incident}</span>
                  </div>
                ))}
              </CardContent>
            </Card>
          )}

          <div className="flex flex-col gap-4">
            {groups.map((g) => {
              const list = services.filter((s) => s.group === g);
              if (list.length === 0) return null;
              return (
                <Card key={g} className="glass min-w-0">
                  <CardHeader>
                    <CardTitle>{GROUP_TITLE[g]}</CardTitle>
                    <CardDescription>Натисніть компонент, щоб побачити хронологію подій</CardDescription>
                  </CardHeader>
                  <CardContent>
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Компонент</TableHead>
                          <TableHead>Стан</TableHead>
                          <TableHead className="min-w-48">Останні 60 хв</TableHead>
                          <TableHead className="text-right">Стабільність</TableHead>
                          <TableHead className="text-right">Затримка</TableHead>
                          <TableHead className="min-w-36">Аптайм 30 д</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {list.map((s, i) => {
                          const w = windows[s.id];
                          return (
                            <TableRow
                              key={s.id}
                              className="cursor-pointer transition-colors hover:bg-accent/60"
                              onClick={() => setSelected(s)}
                            >
                              <TableCell className="whitespace-normal">
                                <Button variant="link" className="h-auto p-0 text-left font-medium whitespace-normal">{s.title}</Button>
                              </TableCell>
                              <TableCell><StatusTag kind="agent" value={s.status} /></TableCell>
                              <TableCell>{w ? <HealthBar minutes={w.minutes} height="h-6" /> : <div className="h-6 rounded-sm bg-muted" />}</TableCell>
                              <TableCell className="text-right">
                                <span className={cn("tabular-nums", (w?.stability ?? 100) < 95 ? "text-foreground font-medium" : "text-muted-foreground")}>
                                  {w ? `${w.stability}%` : "…"}
                                </span>
                              </TableCell>
                              <TableCell className="text-right tabular-nums">{s.latencyMs} мс</TableCell>
                              <TableCell>
                                <div className="flex items-center gap-2">
                                  <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted">
                                    <AnimatedBar percent={s.uptime30d} color="var(--anchor-teal)" delay={i * 50} />
                                  </div>
                                  <span className="w-14 text-right text-xs tabular-nums"><CountUp value={s.uptime30d} decimals={2} suffix="%" /></span>
                                </div>
                              </TableCell>
                            </TableRow>
                          );
                        })}
                      </TableBody>
                    </Table>
                  </CardContent>
                </Card>
              );
            })}
          </div>

          <p className="text-sm text-muted-foreground">Сервісів: {services.length} · без повного стану: {problems.length} · джерело: опитування gateway раз на хвилину</p>

          <Sheet open={selected !== null} onOpenChange={(open) => { if (!open) setSelected(null); }}>
            <SheetContent className="w-full overflow-y-auto sm:max-w-lg">
              {selected && (
                <>
                  <SheetHeader>
                    <SheetTitle>{selected.title}</SheetTitle>
                    <SheetDescription>{GROUP_TITLE[selected.group]} · оновлено {new Date(selected.lastCheck).toLocaleTimeString("uk-UA", zoneOpt())}</SheetDescription>
                  </SheetHeader>
                  <div className="flex flex-col gap-6 px-4 pb-6">
                    <div className="grid grid-cols-3 gap-3">
                      <Stat title="Стабільність 60 хв" value={selectedWindow ? `${selectedWindow.stability}%` : "…"} />
                      <Stat title="Затримка" value={`${selected.latencyMs} мс`} />
                      <Stat title="Аптайм 30 д" value={`${selected.uptime30d}%`} />
                    </div>
                    <div className="flex flex-col gap-2">
                      {selectedWindow ? <HealthBar minutes={selectedWindow.minutes} height="h-16" /> : <div className="h-16 rounded-md bg-muted" />}
                      <HealthAxis />
                      <HealthLegend />
                    </div>
                    <div className="flex flex-col gap-3">
                      <h3 className="text-sm font-medium">Хронологія подій</h3>
                      {events.length === 0 && <p className="text-sm text-muted-foreground">За останню годину подій немає.</p>}
                      <ol className="relative flex flex-col gap-4 border-l pl-5">
                        {events.map((e, i) => (
                          <li key={e.id} className="fp-enter relative text-sm" style={{ "--fp-d": `${i * 50}ms` } as React.CSSProperties}>
                            <span className={cn("absolute -left-[25px] top-1 size-2.5 rounded-full ring-4 ring-background", SEVERITY_TONE[e.severity])} />
                            <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground tabular-nums">
                              <span>{new Date(e.ts).toLocaleTimeString("uk-UA", { ...zoneOpt(), hour: "2-digit", minute: "2-digit" })}</span>
                              <StatusTag kind="severity" value={e.severity} />
                            </div>
                            <p className="mt-1 leading-snug">{e.message}</p>
                          </li>
                        ))}
                      </ol>
                      <p className="text-xs text-muted-foreground">Стабільність за годину: {selectedWindow ? `${selectedWindow.stability.toFixed(1).replace(".", ",")}%` : "—"} · подій: {events.length} · критичних: {events.filter((e) => e.severity === "critical").length}</p>
                    </div>
                    {selected.incident && (
                      <Alert>
                        <TriangleAlertIcon />
                        <AlertTitle>Поточний інцидент</AlertTitle>
                        <AlertDescription>{selected.incident}</AlertDescription>
                      </Alert>
                    )}
                  </div>
                </>
              )}
            </SheetContent>
          </Sheet>
        </>
      )}
    </div>
  );
}

function Stat({ title, value }: { title: string; value: string }) {
  return (
    <div className="flex flex-col gap-1 rounded-xl bg-muted/50 p-3">
      <span className="text-xs text-muted-foreground">{title}</span>
      <span className="text-lg font-semibold tabular-nums">{value}</span>
    </div>
  );
}
