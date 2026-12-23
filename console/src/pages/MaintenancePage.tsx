import { useRefreshEpoch } from "@/lib/refresh";
import { zoneOpt } from "@/lib/time";
import { useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle, CardAction } from "@/components/ui/card";
import { Field, FieldLabel } from "@/components/ui/field";
import { FieldGroup } from "@/components/ui/field";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { toast } from "@/components/ui/toast";
import { api } from "../api/mock";
import { fetchKbArticles, fetchServices, reindexAllKbArticles, type KbArticle } from "../api/admin";
import { fetchAuditRows, toAuditEntry } from "../api/admin";
import type { AuditEntry, Backup, BackupTarget, ServiceHealth } from "../api/types";
import { useAuth } from "../auth/AuthContext";
import { ReasonDialog } from "../components/ReasonDialog";
import { StatusTag } from "../components/StatusTag";
import { BACKUP_TARGETS } from "../api/mock";
import { formatSeconds } from "@/lib/duration";

const TARGET_LABEL = (t: BackupTarget) => BACKUP_TARGETS[t].title;
const TARGETS = Object.keys(BACKUP_TARGETS) as BackupTarget[];
const JOURNAL_LABEL: Record<string, string> = {
  "service.restart": "Перезапуск сервісу",
  "kb.reindex_all": "Повна переіндексація",
  "backup.create": "Створення бекапу",
  "backup.restore": "Відновлення з бекапу",
};
const when = (ts: string) => new Date(ts).toLocaleString("uk-UA", { ...zoneOpt(), dateStyle: "short", timeStyle: "short" });

type Pending =
  | { kind: "restart"; service: ServiceHealth }
  | { kind: "reindex" }
  | { kind: "backup" }
  | { kind: "restore"; backup: Backup }
  | null;

// Обслуговування: перезапуск сервісів, повна переіндексація бази знань, бекапи з історією. Кожна дія — з причиною в аудит.
export function MaintenancePage() {
  const epoch = useRefreshEpoch();
  const { can, session } = useAuth();
  const actor = session?.name ?? "";
  const [services, setServices] = useState<ServiceHealth[]>([]);
  const [kbDocs, setKbDocs] = useState<KbArticle[]>([]);
  const [backups, setBackups] = useState<Backup[]>([]);
  const [journal, setJournal] = useState<AuditEntry[]>([]);
  const [pending, setPending] = useState<Pending>(null);
  const [target, setTarget] = useState<BackupTarget>("records-db");

  const showServices = can("status:read") || can("services:restart");
  const showBackups = can("backups:read");

  const load = () => {
    if (showServices) fetchServices().then(setServices);
    if (can("kb:reindex_all")) fetchKbArticles().then(setKbDocs).catch(() => setKbDocs([]));
    if (showBackups) api.listBackups().then(setBackups);
    if (can("audit:read")) fetchAuditRows().then((rows) => setJournal(rows.map(toAuditEntry).filter((a) => /^(service\.|kb\.reindex_all|backup\.)/.test(a.action)).slice(0, 12))).catch(() => setJournal([]));
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showServices, showBackups, epoch]);

  const close = () => setPending(null);

  const run = async (reason: string) => {
    if (!pending) return;
    if (pending.kind === "restart") {
      await api.restartService(pending.service.id, actor, reason);
      toast.add({ title: `${pending.service.title}: перезапущено`, description: "Сервіс знову працює" });
    }
    if (pending.kind === "reindex") {
      const toastId = toast.add({ title: "Переіндексація всієї бази…", description: "Статті перераховуються в ChromaDB" });
      const res = await reindexAllKbArticles(session?.userId ?? "", reason);
      toast.update(toastId, { title: "Базу знань переіндексовано", description: `${res.marked} статей передано в ChromaDB` });
    }
    if (pending.kind === "backup") {
      await api.createBackup(target, actor, reason);
      toast.add({ title: "Бекап створено", description: TARGET_LABEL(target) });
    }
    if (pending.kind === "restore") {
      await api.restoreBackup(pending.backup.id, actor, reason);
      toast.add({ title: "Відновлення завершено", description: pending.backup.id });
    }
    load();
  };

  const lastFull = journal.find((j) => j.action === "kb.reindex_all");

  if (!showServices && !can("kb:reindex_all") && !showBackups) {
    return null;
  }

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Обслуговування</h1>
        <p className="text-sm text-muted-foreground">Перезапуски, переіндексація і бекапи. Кожна дія вимагає причини і записується в журнал.</p>
      </div>

      {showServices && (
        <Card>
          <CardHeader>
            <CardTitle>Сервіси</CardTitle>
            <CardDescription>Перезапуск зупиняє сервіс на кілька секунд. Для бази даних підтвердження вводиться вручну.</CardDescription>
          </CardHeader>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Сервіс</TableHead>
                  <TableHead>Стан</TableHead>
                  <TableHead className="text-right">Затримка</TableHead>
                  <TableHead className="text-right">Аптайм 30 д</TableHead>
                  {can("services:restart") && <TableHead className="text-right">Дія</TableHead>}
                </TableRow>
              </TableHeader>
              <TableBody>
                {services.map((s) => (
                  <TableRow key={s.id}>
                    <TableCell>
                      <div className="flex flex-col">
                        <span className="font-medium">{s.title}</span>
                        <span className="font-mono text-xs text-muted-foreground">{s.id}</span>
                      </div>
                    </TableCell>
                    <TableCell>
                      <div className="flex flex-col items-start gap-1">
                        <StatusTag kind="agent" value={s.status} />
                        {s.incident && <span className="text-xs text-muted-foreground">{s.incident}</span>}
                      </div>
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{s.latencyMs} мс</TableCell>
                    <TableCell className="text-right tabular-nums">{s.uptime30d}%</TableCell>
                    {can("services:restart") && (
                      <TableCell className="text-right">
                        <Button size="sm" variant="outline" disabled={s.status === "degraded" && !!s.incident} onClick={() => setPending({ kind: "restart", service: s })}>
                          Перезапустити
                        </Button>
                      </TableCell>
                    )}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}

      {can("kb:reindex_all") && (
        <Card>
          <CardHeader>
            <CardTitle>Повна переіндексація бази знань</CardTitle>
            <CardDescription>
              Перераховує фрагменти всіх статей у ChromaDB. Поки триває, агенти працюють зі старим індексом.
            </CardDescription>
            <CardAction>
              <Button onClick={() => setPending({ kind: "reindex" })}>Переіндексувати всю базу</Button>
            </CardAction>
          </CardHeader>
          <CardContent className="grid gap-3 text-sm sm:grid-cols-3">
            <div className="rounded-lg bg-muted/60 p-3">
              <p className="text-xs text-muted-foreground">Статей</p>
              <p className="mt-1 text-lg font-semibold tabular-nums">{kbDocs.length}</p>
            </div>
            <div className="rounded-lg bg-muted/60 p-3">
              <p className="text-xs text-muted-foreground">Символів у статтях</p>
              <p className="mt-1 text-lg font-semibold tabular-nums">{kbDocs.reduce((n, d) => n + d.body.length, 0).toLocaleString("uk-UA")}</p>
            </div>
            <div className="rounded-lg bg-muted/60 p-3">
              <p className="text-xs text-muted-foreground">Остання повна переіндексація</p>
              <p className="mt-1 font-medium">{lastFull ? when(lastFull.ts) : "ще не було"}</p>
            </div>
          </CardContent>
        </Card>
      )}

      {showBackups && (
        <Card>
          <CardHeader>
            <CardTitle>Бекапи</CardTitle>
            <CardDescription>Щодня о 03:00 UTC автоматично. Ручні бекапи — за потреби, з причиною.</CardDescription>
            {can("backups:create") && (
              <CardAction>
                <Button variant="outline" onClick={() => setPending({ kind: "backup" })}>Створити бекап</Button>
              </CardAction>
            )}
          </CardHeader>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Час</TableHead>
                  <TableHead>Що збережено</TableHead>
                  <TableHead>Ініціатор</TableHead>
                  <TableHead className="text-right">Розмір</TableHead>
                  <TableHead className="text-right">Тривалість</TableHead>
                  <TableHead>Статус</TableHead>
                  {can("backups:restore") && <TableHead className="text-right">Дія</TableHead>}
                </TableRow>
              </TableHeader>
              <TableBody>
                {backups.map((b) => (
                  <TableRow key={b.id}>
                    <TableCell className="whitespace-nowrap tabular-nums">
                      <div className="flex flex-col">
                        <span>{when(b.createdAt)}</span>
                        <span className="font-mono text-xs text-muted-foreground">{b.id}</span>
                      </div>
                    </TableCell>
                    <TableCell className="whitespace-normal">
                      <div className="flex flex-col gap-1">
                        <span>{TARGET_LABEL(b.target)}</span>
                        <Badge variant="outline" className="w-fit">{b.trigger === "auto" ? "за розкладом" : "вручну"}</Badge>
                      </div>
                    </TableCell>
                    <TableCell className="whitespace-normal">
                      <div className="flex flex-col">
                        <span>{b.initiatedBy}</span>
                        {b.reason && <span className="text-xs text-muted-foreground">{b.reason}</span>}
                      </div>
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{b.sizeGb ? `${b.sizeGb.toLocaleString("uk-UA")} ГБ` : "—"}</TableCell>
                    <TableCell className="text-right tabular-nums">{b.durationSec ? formatSeconds(b.durationSec * 1000) : "—"}</TableCell>
                    <TableCell>
                      <div className="flex flex-col items-start gap-1">
                        <StatusTag kind="agent" value={b.status === "ok" ? "ok" : b.status === "running" ? "degraded" : "down"} />
                        <span className="text-xs text-muted-foreground">{b.status === "ok" ? "Готово" : b.status === "running" ? "Триває" : b.error ?? "Помилка"}</span>
                      </div>
                    </TableCell>
                    {can("backups:restore") && (
                      <TableCell className="text-right">
                        <Button size="sm" variant="destructive" disabled={b.status !== "ok"} onClick={() => setPending({ kind: "restore", backup: b })}>
                          Відновити
                        </Button>
                      </TableCell>
                    )}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}

      {can("audit:read") && (
        <Card>
          <CardHeader>
            <CardTitle>Журнал дій обслуговування</CardTitle>
            <CardDescription>Останні перезапуски, переіндексації, бекапи і відновлення.</CardDescription>
          </CardHeader>
          <CardContent>
            {journal.length === 0 ? (
              <p className="py-6 text-center text-sm text-muted-foreground">Дій обслуговування ще не було</p>
            ) : (
              <ul className="flex flex-col divide-y">
                {journal.map((j) => (
                  <li key={j.id} className="flex flex-col gap-1 py-3 text-sm sm:flex-row sm:items-center sm:justify-between">
                    <div className="flex flex-col">
                      <span className="font-medium">{JOURNAL_LABEL[j.action] ?? j.action}: <span className="font-mono text-xs">{j.target}</span></span>
                      <span className="text-muted-foreground">{j.actor}{j.reason ? ` · ${j.reason}` : ""}</span>
                    </div>
                    <span className="whitespace-nowrap tabular-nums text-muted-foreground">{when(j.ts)}</span>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      )}

      <ReasonDialog
        open={pending?.kind === "restart"}
        title={pending?.kind === "restart" ? `Перезапуск: ${pending.service.title}` : ""}
        description="Сервіс буде недоступний кілька секунд. Причина піде в журнал аудиту."
        confirmLabel="Перезапустити"
        confirmText={pending?.kind === "restart" && pending.service.group === "data" ? pending.service.id : undefined}
        onClose={close}
        onConfirm={run}
      />
      <ReasonDialog
        open={pending?.kind === "reindex"}
        title="Переіндексувати всю базу знань"
        description={`Буде перераховано ${kbDocs.length} статей. Агенти працюватимуть зі старим індексом до завершення.`}
        confirmLabel="Переіндексувати"
        minReason={8}
        maxReason={200}
        onClose={close}
        onConfirm={run}
      />
      <ReasonDialog
        open={pending?.kind === "backup"}
        title="Створити бекап"
        description="Бекап зберігається з позначкою «вручну» і вашим ім'ям."
        confirmLabel="Створити бекап"
        extra={
          <FieldGroup>
            <Field>
              <FieldLabel>Що зберегти</FieldLabel>
              <Select
                value={target}
                onValueChange={(v) => v && setTarget(v as BackupTarget)}
                items={TARGETS.map((t) => ({ value: t, label: TARGET_LABEL(t) }))}
              >
                <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {TARGETS.map((t) => <SelectItem key={t} value={t}>{TARGET_LABEL(t)}</SelectItem>)}
                </SelectContent>
              </Select>
            </Field>
          </FieldGroup>
        }
        onClose={close}
        onConfirm={run}
      />
      <ReasonDialog
        open={pending?.kind === "restore"}
        title={pending?.kind === "restore" ? `Відновити ${pending.backup.id}` : ""}
        description="Поточні дані цільової бази буде замінено даними з бекапу. Дію може виконати лише адміністратор."
        confirmLabel="Відновити"
        destructive
        confirmText={pending?.kind === "restore" ? pending.backup.id : undefined}
        onClose={close}
        onConfirm={run}
      />
    </div>
  );
}
