import { useRefreshEpoch } from "@/lib/refresh";
import { zoneOpt } from "@/lib/time";
import { useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { fetchAgentActions, fetchAgents } from "../api/admin";
import type { Agent, AgentAction } from "../api/types";
import { ActionBar, ActionLegend, OUTCOME_LABEL, isFailed } from "../components/ActionBar";
import { AgentActionDialog } from "../components/AgentActionDialog";
import { StatusTag } from "../components/StatusTag";
import { formatSeconds } from "@/lib/duration";
import { useAuth } from "../auth/AuthContext";

const time = (ts: string) => new Date(ts).toLocaleTimeString("uk-UA", { ...zoneOpt(), hour: "2-digit", minute: "2-digit" });

export function AgentsPage() {
  const epoch = useRefreshEpoch();
  const { can } = useAuth();
  const [agents, setAgents] = useState<Agent[]>([]);
  const [actions, setActions] = useState<Record<string, AgentAction[]>>({});
  // Відкрита дія: список, з якого її відкрили (усі 60 або лише невдалі), і позиція в ньому.
  const [review, setReview] = useState<{ list: AgentAction[]; index: number } | null>(null);

  useEffect(() => {
    const load = async () => {
      const list = await fetchAgents();
      setAgents(list);
      const entries = await Promise.all(list.map(async (a) => [a.id, await fetchAgentActions(a.id)] as const));
      setActions(Object.fromEntries(entries));
    };
    load();
  }, [epoch]);

  const openAll = (agentId: string, index: number) => setReview({ list: actions[agentId] ?? [], index });
  const openFailed = (agentId: string, index: number) =>
    setReview({ list: (actions[agentId] ?? []).filter((a) => isFailed(a.outcome)), index });

  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-2xl font-semibold tracking-tight">Агенти</h1>
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {/* Куратор бази знань бачить лише агентів, які працюють з базою знань. */}
        {(can("agents:read") ? agents : agents.filter((a) => a.usesKb)).map((a) => {
          const list = actions[a.id] ?? [];
          const failed = list.filter((x) => isFailed(x.outcome));
          const noResult = list.filter((x) => !isFailed(x.outcome) && x.outcome !== "completed").length;
          const done = list.filter((x) => x.outcome === "completed").length;
          return (
            <Card key={a.id}>
              <CardHeader>
                <CardTitle className="font-mono text-base">{a.id}</CardTitle>
                <CardDescription className="flex items-center gap-2">
                  <Badge variant="secondary">{a.framework}</Badge>
                  <StatusTag kind="agent" value={a.status} />
                </CardDescription>
              </CardHeader>
              <CardContent className="flex flex-col gap-5">
                <div className="flex items-baseline justify-between text-sm">
                  <span className="text-muted-foreground">Запусків за 24 год</span>
                  <span className="text-lg font-semibold tabular-nums">{a.runs24h}</span>
                </div>
                {a.runs24h === 0 && <p className="text-sm text-muted-foreground">За 24 год запусків немає в журналі траєкторій.</p>}
                <div className="flex flex-col gap-2">
                  <div className="flex justify-between text-sm">
                    <span className="text-muted-foreground">Успішність</span>
                    <span className="tabular-nums">{a.runs24h > 0 ? `${Math.round(a.successRate * 100)}%` : "—"}</span>
                  </div>
                  <Progress value={Math.round(a.successRate * 100)} />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div className="rounded-lg bg-muted/60 p-3">
                    <p className="text-xs text-muted-foreground">Зазвичай відповідає</p>
                    <p className="mt-1 text-lg font-semibold tabular-nums">{a.runs24h > 0 ? formatSeconds(a.p50Ms) : "—"}</p>
                    <p className="text-xs text-muted-foreground">половина запитів швидша</p>
                  </div>
                  <div className="rounded-lg bg-muted/60 p-3">
                    <p className="text-xs text-muted-foreground">Повільні запити</p>
                    <p className="mt-1 text-lg font-semibold tabular-nums">{a.runs24h > 0 ? `до ${formatSeconds(a.p90Ms)}` : "—"}</p>
                    <p className="text-xs text-muted-foreground">найповільніший 1 з 10</p>
                  </div>
                </div>

                <div className="flex flex-col gap-2">
                  <span className="text-sm text-muted-foreground">Останні 60 дій</span>
                  {list.length > 0 ? (
                    <ActionBar actions={list} onSelect={(i) => openAll(a.id, i)} />
                  ) : (
                    <div className="h-8 rounded-md bg-muted" />
                  )}
                  <div className="flex justify-between text-[11px] text-muted-foreground tabular-nums">
                    <span>60 дій тому</span>
                    <span>зараз</span>
                  </div>
                  <ActionLegend done={done} noResult={noResult} failed={failed.length} />
                </div>

                <div className="flex flex-col gap-2">
                  <h3 className="text-sm font-medium">Невдалі дії</h3>
                  {failed.length === 0 ? (
                    <p className="text-sm text-muted-foreground">За останні 60 дій невдалих немає.</p>
                  ) : (
                    <ul className="flex flex-col divide-y rounded-lg border">
                      {failed.slice(-5).reverse().map((f) => (
                          <li key={f.id} className="flex items-center justify-between gap-3 p-3 text-sm">
                            <div className="flex min-w-0 flex-col gap-1">
                              <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground tabular-nums">
                                <span>{time(f.ts)}</span>
                                <StatusTag kind="stop" value={f.outcome} />
                              </div>
                              <span className="truncate text-muted-foreground">{OUTCOME_LABEL[f.outcome]}: {f.input}</span>
                            </div>
                            <Button size="sm" variant="outline" onClick={() => openFailed(a.id, failed.indexOf(f))} aria-label={`Переглянути дію ${time(f.ts)}`}>
                              Переглянути
                            </Button>
                          </li>
                      ))}
                    </ul>
                  )}
                </div>

                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Причина завершення</TableHead>
                      <TableHead className="text-right">Кількість</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {Object.entries(a.stopReasons).map(([reason, count]) => (
                      <TableRow key={reason}>
                        <TableCell><StatusTag kind="stop" value={reason} /></TableCell>
                        <TableCell className="text-right tabular-nums">{count}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          );
        })}
      </div>

      <AgentActionDialog
        list={review?.list ?? null}
        index={review?.index ?? 0}
        onIndexChange={(i) => setReview((r) => (r ? { ...r, index: i } : r))}
        onClose={() => setReview(null)}
      />
    </div>
  );
}
