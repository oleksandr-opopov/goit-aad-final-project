import { useEffect, useState, type FormEvent } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { EyeIcon, LockIcon } from "lucide-react";
import { api } from "../api/mock";
import type { Customer, Feedback, Order } from "../api/types";
import { useAuth } from "../auth/AuthContext";
import { StatusTag } from "../components/StatusTag";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Textarea } from "@/components/ui/textarea";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Skeleton } from "@/components/ui/skeleton";
import { toast } from "@/components/ui/toast";

const SEGMENT: Record<Customer["segment"], string> = { vip: "VIP", new: "Новий", returning: "Повторний" };

export function CustomersPage() {
  const navigate = useNavigate();
  const [items, setItems] = useState<Customer[]>([]);
  const [q, setQ] = useState("");
  useEffect(() => { api.listCustomers(q).then(setItems); }, [q]);
  return (
    <Card>
      <CardHeader>
        <CardTitle>Клієнти</CardTitle>
        <CardDescription>Персональні дані приховані. Відкриття вимагає причини і записується в аудит.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <Input className="max-w-md" placeholder="Ім'я, email, телефон, місто або ID клієнта" aria-label="Пошук клієнтів" onChange={(e) => setQ(e.target.value.trim())} />
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>ID</TableHead>
              <TableHead>Ім'я</TableHead>
              <TableHead>Місто</TableHead>
              <TableHead>Сегмент</TableHead>
              <TableHead className="text-right">Замовлень</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {items.length === 0 && (
              <TableRow><TableCell colSpan={5} className="py-8 text-center text-muted-foreground">Клієнтів не знайдено</TableCell></TableRow>
            )}
            {items.map((c) => (
              <TableRow key={c.id} className="cursor-pointer" onClick={() => navigate(`/customers/${c.id}`)}>
                <TableCell className="font-mono text-xs">{c.id}</TableCell>
                <TableCell>{c.name.split(" ")[0]} <span className="text-muted-foreground">••••</span></TableCell>
                <TableCell>{c.city}</TableCell>
                <TableCell><Badge variant="secondary">{SEGMENT[c.segment]}</Badge></TableCell>
                <TableCell className="text-right tabular-nums">{c.orderIds.length}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}

export function CustomerDetailPage() {
  const { id = "" } = useParams();
  const { session, can } = useAuth();
  const [customer, setCustomer] = useState<Customer | null | undefined>(undefined);
  const [orders, setOrders] = useState<Order[]>([]);
  const [feedback, setFeedback] = useState<Feedback[]>([]);
  const [revealOpen, setRevealOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | undefined>();

  const load = (reveal = false, why = "") => {
    api.getCustomer(id, reveal, session?.name ?? "", why)
      .then(setCustomer)
      .catch((e: Error) => toast.add({ title: "Не вдалося відкрити дані", description: e.message }));
  };
  useEffect(() => {
    load();
    api.listOrders().then((all) => setOrders(all.filter((o) => o.customerId === id)));
    api.listFeedback().then((all) => setFeedback(all.filter((f) => f.customerId === id)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  if (customer === undefined) return <Skeleton className="h-64 w-full" />;
  if (customer === null) {
    return <Alert variant="destructive"><AlertTitle>Клієнта не знайдено</AlertTitle></Alert>;
  }

  const isRevealed = !customer.email.includes("***");
  const canReveal = can("customers:pii_reveal");

  const reveal = (e: FormEvent) => {
    e.preventDefault();
    const v = reason.trim();
    if (v.length < 8) return setError(v ? "Щонайменше 8 символів" : "Вкажіть причину");
    if (v.length > 200) return setError("Не більше 200 символів");
    setRevealOpen(false);
    setReason("");
    setError(undefined);
    load(true, v);
  };

  return (
    <div className="flex flex-col gap-6">
      <nav className="text-sm text-muted-foreground">
        <Link to="/customers" className="hover:text-foreground">Клієнти</Link>
        <span className="mx-2">/</span>
        <span className="text-foreground">{customer.id}</span>
      </nav>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Профіль</CardTitle>
            {canReveal && !isRevealed && (
              <CardDescription>Дані приховані. Відкриття записується в аудит.</CardDescription>
            )}
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <dl className="grid grid-cols-[8rem_1fr] gap-y-3 text-sm">
              <dt className="text-muted-foreground">Ім'я</dt><dd>{customer.name}</dd>
              <dt className="text-muted-foreground">Email</dt><dd>{customer.email}</dd>
              <dt className="text-muted-foreground">Телефон</dt><dd className="tabular-nums">{customer.phone}</dd>
              <dt className="text-muted-foreground">Місто</dt><dd>{customer.city}</dd>
              <dt className="text-muted-foreground">Нотатки</dt><dd>{customer.notes || "—"}</dd>
            </dl>
            {canReveal && !isRevealed && (
              <Button variant="outline" className="self-start" onClick={() => setRevealOpen(true)}>
                <EyeIcon data-icon="inline-start" />
                Відкрити персональні дані
              </Button>
            )}
            {isRevealed && (
              <Badge variant="outline" className="self-start"><LockIcon className="size-3" />Розкрито, записано в аудит</Badge>
            )}
            {!canReveal && (
              <p className="text-sm text-muted-foreground">Ваша роль не має доступу до розкриття персональних даних.</p>
            )}
          </CardContent>
        </Card>

        <div className="flex flex-col gap-6">
          <Card>
            <CardHeader><CardTitle>Замовлення</CardTitle></CardHeader>
            <CardContent>
              {orders.length === 0 ? (
                <p className="text-sm text-muted-foreground">Немає замовлень</p>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>ID</TableHead>
                      <TableHead>Готель</TableHead>
                      <TableHead>Оплата</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {orders.map((o) => (
                      <TableRow key={o.id}>
                        <TableCell><Link className="font-mono text-xs underline-offset-4 hover:underline" to={`/orders/${o.id}`}>{o.id}</Link></TableCell>
                        <TableCell>{o.hotel}</TableCell>
                        <TableCell><StatusTag kind="payment" value={o.payment} /></TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle>Відгуки</CardTitle></CardHeader>
            <CardContent className="flex flex-col gap-3">
              {feedback.length === 0 && <p className="text-sm text-muted-foreground">Відгуків немає</p>}
              {feedback.map((f) => (
                <div key={f.id} className="flex flex-col gap-1 text-sm">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-xs">{f.id}</span>
                    <StatusTag kind="feedback" value={f.status} />
                    {f.quality ? <Badge variant="secondary">Оцінка {f.quality}/5</Badge> : null}
                  </div>
                  <p>{f.textMasked}</p>
                </div>
              ))}
            </CardContent>
          </Card>
        </div>
      </div>

      <Dialog open={revealOpen} onOpenChange={(v) => { setRevealOpen(v); if (!v) { setReason(""); setError(undefined); } }}>
        <DialogContent>
          <form onSubmit={reveal} noValidate>
            <DialogHeader>
              <DialogTitle>Відкрити персональні дані</DialogTitle>
              <DialogDescription>Дія записується в журнал аудиту разом з вашим ім'ям і причиною.</DialogDescription>
            </DialogHeader>
            <Alert variant="destructive" className="my-2">
              <AlertDescription>Не відкривайте дані без звернення клієнта або тікета.</AlertDescription>
            </Alert>
            <FieldGroup className="py-2">
              <Field data-invalid={!!error || undefined}>
                <FieldLabel htmlFor="reveal-reason">Причина відкриття</FieldLabel>
                <Textarea
                  id="reveal-reason"
                  rows={2}
                  maxLength={200}
                  value={reason}
                  aria-invalid={!!error || undefined}
                  placeholder="Наприклад: звернення клієнта за дзвінком, тікет #…"
                  onChange={(e) => { setReason(e.target.value); setError(undefined); }}
                />
                <FieldDescription>{reason.length}/200</FieldDescription>
                <FieldError errors={[{ message: error }]} />
              </Field>
            </FieldGroup>
            <DialogFooter>
              <DialogClose render={<Button variant="outline" type="button" />}>Скасувати</DialogClose>
              <Button type="submit" variant="destructive">Відкрити</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
