import { useRefreshEpoch } from "@/lib/refresh";
import { zoneOpt } from "@/lib/time";
import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { CheckIcon, CircleAlertIcon } from "lucide-react";
import { api } from "../api/mock";
import { fetchOrder } from "../api/admin";
import type { Approval, Order } from "../api/types";
import { StatusTag } from "../components/StatusTag";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { Money } from "../components/Money";

const STAGES = ["Запит", "Погодження", "Підтверджено партнером", "Оплата", "Післябронювальні кроки", "Відстеження"];

// Поточна стадія з полів статусів: порядок і оплата від партнера, кроки і відстеження після оплати.
function stageOf(o: Order, pending: boolean): { current: number; failed: boolean } {
  if (o.order === "cancelled" || o.payment === "failed") return { current: 2, failed: true };
  if (pending) return { current: 1, failed: false };
  if (o.payment === "pending") return { current: 3, failed: false };
  if (o.payment === "paid" && o.steps === "done" && o.tracking === "active") return { current: 5, failed: false };
  if (o.payment === "paid") return { current: 4, failed: false };
  return { current: 2, failed: false };
}

function Stepper({ current, failed }: { current: number; failed: boolean }) {
  return (
    <ol className="grid gap-3 md:grid-cols-6" aria-label="Стадії замовлення">
      {STAGES.map((title, i) => {
        const done = i < current;
        const active = i === current;
        return (
          <li key={title} className="flex flex-col gap-2">
            <div className={cn("h-1.5 rounded-full", done || active ? (failed && active ? "bg-destructive" : "bg-primary") : "bg-muted")} />
            <div className="flex items-center gap-1.5 text-xs">
              <span
                className={cn(
                  "grid size-5 shrink-0 place-items-center rounded-full border text-[10px]",
                  done && "border-primary bg-primary text-primary-foreground",
                  active && !failed && "border-primary text-primary",
                  active && failed && "border-destructive text-destructive",
                  !done && !active && "text-muted-foreground",
                )}
              >
                {done ? <CheckIcon className="size-3" /> : i + 1}
              </span>
              <span className={cn(active ? "font-medium" : "text-muted-foreground")}>{title}</span>
            </div>
          </li>
        );
      })}
    </ol>
  );
}

export function OrderDetailPage() {
  const epoch = useRefreshEpoch();
  const { id = "" } = useParams();
  const [order, setOrder] = useState<Order | null | undefined>(undefined);
  const [approval, setApproval] = useState<Approval | null>(null);
  const [updated, setUpdated] = useState("");

  useEffect(() => {
    // Моніторинг у реальному часі: опитування кожні 5 с до появи SSE з gateway (DESIGN.md §6).
    let cancelled = false;
    const load = async () => {
      const o = await fetchOrder(id);
      if (cancelled) return;
      setOrder(o);
      setUpdated(new Date().toLocaleTimeString("uk-UA", zoneOpt()));
      if (o?.approvalId) {
        const list = await api.listApprovals();
        if (!cancelled) setApproval(list.find((a) => a.id === o.approvalId) ?? null);
      }
    };
    load();
    return () => {
      cancelled = true;
    };
  }, [id, epoch]);

  if (order === undefined) {
    return (
      <div className="flex flex-col gap-4">
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-40 w-full" />
      </div>
    );
  }
  if (order === null) {
    return (
      <Alert variant="destructive">
        <CircleAlertIcon />
        <AlertTitle>Замовлення не знайдено</AlertTitle>
      </Alert>
    );
  }

  const pending = approval?.status === "pending_approval";
  const { current, failed } = stageOf(order, pending);

  return (
    <div className="flex flex-col gap-6">
      <nav className="text-sm text-muted-foreground">
        <Link to="/orders" className="hover:text-foreground">Замовлення</Link>
        <span className="mx-2">/</span>
        <span className="text-foreground">{order.id}</span>
      </nav>

      <Card>
        <CardHeader>
          <CardTitle className="text-xl">{order.id} · {order.hotel || order.city}</CardTitle>
          <CardDescription>Стан з партнера · оновлено {updated}</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-5">
          <Stepper current={current} failed={failed} />
          {pending && (
            <Alert>
              <CircleAlertIcon />
              <AlertTitle>Очікує погодження оператором: {approval?.id}</AlertTitle>
              <AlertDescription>Бронювання не буде створено, доки оператор не вирішить.</AlertDescription>
            </Alert>
          )}
          {order.payment === "pending" && !pending && (
            <Alert>
              <AlertTitle>Очікуємо оплату від партнера</AlertTitle>
              <AlertDescription>Статус оплати: очікує (payment_pending).</AlertDescription>
            </Alert>
          )}
          {failed && (
            <Alert variant="destructive">
              <AlertTitle>Оплату відхилено, замовлення скасовано</AlertTitle>
              <AlertDescription>Статус оплати: відхилено (payment_failed).</AlertDescription>
            </Alert>
          )}
        </CardContent>
      </Card>

      <div className="grid gap-6 lg:grid-cols-5">
        <Card className="lg:col-span-3">
          <CardHeader>
            <CardTitle>Стан</CardTitle>
          </CardHeader>
          <CardContent>
            <dl className="grid grid-cols-2 gap-x-6 gap-y-4 text-sm">
              <div><dt className="text-muted-foreground">Замовлення</dt><dd className="mt-1"><StatusTag kind="order" value={order.order} /></dd></div>
              <div><dt className="text-muted-foreground">Оплата</dt><dd className="mt-1"><StatusTag kind="payment" value={order.payment} /></dd></div>
              <div><dt className="text-muted-foreground">Кроки</dt><dd className="mt-1"><StatusTag kind="steps" value={order.steps} /></dd></div>
              <div><dt className="text-muted-foreground">Відстеження</dt><dd className="mt-1"><StatusTag kind="tracking" value={order.tracking} /></dd></div>
              <div><dt className="text-muted-foreground">Стан бронювання</dt><dd className="mt-1"><StatusTag kind="state" value={order.state} /></dd></div>
              <div><dt className="text-muted-foreground">Сума</dt><dd className="mt-1"><Money eur={order.totalEur} currency={order.currency} className="items-start" /></dd></div>
              <div><dt className="text-muted-foreground">Запит</dt><dd className="mt-1"><Badge variant="outline" className="max-w-full truncate font-mono" title={order.requestId}>{order.requestId}</Badge></dd></div>
              <div><dt className="text-muted-foreground">Клієнт</dt><dd className="mt-1">{order.customerId ? <Link className="underline-offset-4 hover:underline" to={`/customers/${order.customerId}`}>{order.customerId}</Link> : "—"}</dd></div>
            </dl>
          </CardContent>
        </Card>

        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>Хронологія</CardTitle>
          </CardHeader>
          <CardContent>
            <ol className="flex flex-col gap-4 border-l pl-4">
              {order.timeline.map((e, i) => (
                <li key={i} className="relative text-sm">
                  <span className="absolute -left-[21px] top-1.5 size-2 rounded-full bg-primary" />
                  <div>{e.text}</div>
                  <div className="text-xs text-muted-foreground">{new Date(e.ts).toLocaleString("uk-UA", zoneOpt())}</div>
                </li>
              ))}
            </ol>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
