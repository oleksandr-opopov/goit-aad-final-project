import { useRefreshEpoch } from "@/lib/refresh";
import { zoneOpt } from "@/lib/time";
import { useEffect, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Badge } from "@/components/ui/badge";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { toast } from "@/components/ui/toast";
import { ApprovalArgs } from "../components/ApprovalArgs";
import { decideApproval, fetchApprovals } from "../api/admin";
import type { Approval, ApprovalDecision } from "../api/types";
import { useAuth } from "../auth/AuthContext";
import { StatusTag } from "../components/StatusTag";

const DECISION_TITLE: Record<ApprovalDecision, string> = { approve: "Погодити дію", edit: "Змінити і погодити", reject: "Відхилити дію" };

// Розмір вікна залежить від наповненості: мало аргументів — 60% екрана, більше — 70%, дуже багато — 80%.
// На телефоні вікно завжди на всю ширину (клас sm: діє лише від 640 px).
const SIZE_CLASS = {
  1: "sm:w-[60vw]",
  2: "sm:w-[70vw]",
  3: "sm:w-[80vw]",
} as const;
function sizeTier(a: Approval): 1 | 2 | 3 {
  const weight = Object.keys(a.args).length + Math.ceil(JSON.stringify(a.args).length / 120);
  return weight <= 4 ? 1 : weight <= 8 ? 2 : 3;
}

// Причина: обов'язкова, без порожніх пробілів, 5–300 символів (FORMS.md F-03).
function reasonError(value: string): string | undefined {
  const v = value.trim();
  if (!v) return "Вкажіть причину";
  if (v.length < 5) return "Щонайменше 5 символів";
  if (v.length > 300) return "Не більше 300 символів";
  return undefined;
}

export function ApprovalsPage() {
  const epoch = useRefreshEpoch();
  const { session, can } = useAuth();
  const [items, setItems] = useState<Approval[]>([]);
  const [filter, setFilter] = useState<"pending" | "all">("pending");
  const [open, setOpen] = useState<Approval | null>(null);
  const [decision, setDecision] = useState<ApprovalDecision | null>(null);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);

  const [loadError, setLoadError] = useState<string | undefined>();
  const load = () =>
    fetchApprovals(filter === "pending" ? "pending" : "all")
      .then((rows) => { setItems(rows); setLoadError(undefined); })
      .catch((ex: Error) => setLoadError(ex.message));
  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filter, epoch]);

  const closeDecision = () => {
    setDecision(null);
    setReason("");
    setError(undefined);
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!open || !decision || !session) return;
    const err = reasonError(reason);
    if (err) return setError(err);
    setBusy(true);
    try {
      // approver_id — ідентифікатор користувача з сесії; бекенд записує його в аудит як погоджувача
      await decideApproval(open.sessionId, decision, session.userId, reason.trim());
      toast.add({ title: `${open.id}: ${DECISION_TITLE[decision].toLowerCase()}` });
      closeDecision();
      setOpen(null);
      load();
    } catch (ex) {
      toast.add({ title: "Не вдалося зберегти рішення", description: (ex as Error).message });
    } finally {
      setBusy(false);
    }
  };

  const canDecide = can("approvals:decide");

  return (
    <Card>
      <CardHeader>
        <CardTitle>Погодження агентів (HITL)</CardTitle>
        <CardDescription>Дії, які агент не може виконати без рішення людини.</CardDescription>
        <CardAction>
          <ToggleGroup value={[filter]} onValueChange={(v) => setFilter(v[0] === "all" ? "all" : "pending")} variant="outline">
            <ToggleGroupItem value="pending">Очікують</ToggleGroupItem>
            <ToggleGroupItem value="all">Усі</ToggleGroupItem>
          </ToggleGroup>
        </CardAction>
      </CardHeader>
      <CardContent>
        {loadError && <Alert className="mb-4"><AlertDescription>Погодження недоступні: {loadError}</AlertDescription></Alert>}
        {items.length === 0 ? (
          <p className="py-10 text-center text-sm text-muted-foreground">Немає погоджень у цьому фільтрі</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>ID</TableHead>
                <TableHead>Дія</TableHead>
                <TableHead>Опис</TableHead>
                <TableHead>Агент</TableHead>
                <TableHead>Дедлайн</TableHead>
                <TableHead>Статус</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {items.map((a) => (
                <TableRow key={a.id} className="cursor-pointer" onClick={() => setOpen(a)}>
                  <TableCell className="font-mono text-xs">{a.id}</TableCell>
                  <TableCell><Badge variant="secondary">{a.action}</Badge></TableCell>
                  <TableCell className="whitespace-normal">{a.summary}</TableCell>
                  <TableCell>{a.agent}</TableCell>
                  <TableCell className="tabular-nums">{a.deadlineAt ? new Date(a.deadlineAt).toLocaleTimeString("uk-UA", zoneOpt()) : "—"}</TableCell>
                  <TableCell><StatusTag kind="approval" value={a.status} /></TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>

      <Dialog open={!!open} onOpenChange={(v) => !v && setOpen(null)}>
        <DialogContent className={cn("max-h-[90vh] gap-5 overflow-y-auto sm:max-w-none", open && SIZE_CLASS[sizeTier(open)])}>
          {open && (
            <>
              <DialogHeader className="pr-8">
                <DialogTitle>{open.id} · {open.summary}</DialogTitle>
                <DialogDescription>Перевірте аргументи і вирішіть, чи агент може виконати дію.</DialogDescription>
              </DialogHeader>

              <div className="grid gap-6 md:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)]">
                <div className="flex flex-col gap-4 text-sm">
                  <dl className="grid grid-cols-2 gap-3">
                    <div><dt className="text-muted-foreground">Статус</dt><dd className="mt-1"><StatusTag kind="approval" value={open.status} /></dd></div>
                    <div><dt className="text-muted-foreground">Агент</dt><dd className="mt-1">{open.agent}</dd></div>
                    <div><dt className="text-muted-foreground">Сесія</dt><dd className="mt-1 font-mono text-xs">{open.sessionId}</dd></div>
                    <div><dt className="text-muted-foreground">Запитано</dt><dd className="mt-1">{new Date(open.requestedAt).toLocaleString("uk-UA", zoneOpt())}</dd></div>
                    <div className="col-span-2"><dt className="text-muted-foreground">Рішення</dt><dd className="mt-1">{open.decidedBy ? `${open.decidedBy}: ${open.reason}` : "—"}</dd></div>
                  </dl>
                  {!canDecide && (
                    <Alert>
                      <AlertDescription>Ваша роль бачить чергу, але не може погоджувати дії агентів.</AlertDescription>
                    </Alert>
                  )}
                </div>
                <ApprovalArgs args={open.args} />
              </div>

              {open.status === "pending_approval" && canDecide && (
                <DialogFooter>
                  <Button variant="destructive" onClick={() => setDecision("reject")}>Відхилити</Button>
                  <Button variant="outline" onClick={() => setDecision("edit")}>Змінити і погодити</Button>
                  <Button onClick={() => setDecision("approve")}>Погодити</Button>
                </DialogFooter>
              )}
            </>
          )}
        </DialogContent>
      </Dialog>

      <Dialog open={!!decision} onOpenChange={(v) => !v && closeDecision()}>
        <DialogContent>
          <form onSubmit={submit} noValidate>
            <DialogHeader>
              <DialogTitle>{decision ? DECISION_TITLE[decision] : ""}</DialogTitle>
              <DialogDescription>Причина записується в журнал аудиту разом з вашим ім'ям.</DialogDescription>
            </DialogHeader>
            <FieldGroup className="py-4">
              <Field data-invalid={!!error || undefined}>
                <FieldLabel htmlFor="approval-reason">Причина</FieldLabel>
                <Textarea
                  id="approval-reason"
                  rows={3}
                  maxLength={300}
                  value={reason}
                  aria-invalid={!!error || undefined}
                  placeholder="Наприклад: перевірив ціну і наявність номера"
                  onChange={(e) => { setReason(e.target.value); setError(undefined); }}
                />
                <FieldDescription>{reason.length}/300</FieldDescription>
                <FieldError errors={[{ message: error }]} />
              </Field>
            </FieldGroup>
            <DialogFooter>
              <DialogClose render={<Button variant="outline" type="button" />}>Скасувати</DialogClose>
              <Button type="submit" variant={decision === "reject" ? "destructive" : "default"} disabled={busy}>
                {busy ? "Збереження…" : "Підтвердити"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
