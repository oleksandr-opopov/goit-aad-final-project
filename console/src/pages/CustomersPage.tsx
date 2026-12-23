import { useEffect, useState, type FormEvent } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { EyeIcon, LockIcon } from "lucide-react";
import { fetchCustomer, fetchCustomers, revealCustomer, type CustomerRow } from "../api/admin";
import { useAuth } from "../auth/AuthContext";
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
import { showMasked } from "@/lib/mask";

const SEGMENT: Record<CustomerRow["segment"], string> = { vip: "VIP", new: "Новий", returning: "Повторний" };

export function CustomersPage() {
  const navigate = useNavigate();
  const [items, setItems] = useState<CustomerRow[]>([]);
  const [q, setQ] = useState("");
  const [loadError, setLoadError] = useState<string | undefined>();
  useEffect(() => {
    fetchCustomers(q)
      .then((rows) => { setItems(rows); setLoadError(undefined); })
      .catch((e: Error) => setLoadError(e.message));
  }, [q]);
  return (
    <Card>
      <CardHeader>
        <CardTitle>Клієнти</CardTitle>
        <CardDescription>Персональні дані приховані. Відкриття вимагає причини і записується в аудит.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <Input className="max-w-md" placeholder="Ім'я, email, місто або ID клієнта" aria-label="Пошук клієнтів" onChange={(e) => setQ(e.target.value.trim())} />
        {loadError && <Alert variant="destructive"><AlertDescription>Клієнти недоступні: {loadError}</AlertDescription></Alert>}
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
            {items.length === 0 && !loadError && (
              <TableRow><TableCell colSpan={5} className="py-8 text-center text-muted-foreground">Клієнтів не знайдено</TableCell></TableRow>
            )}
            {items.map((c) => (
              <TableRow key={c.id} className="cursor-pointer" onClick={() => navigate(`/customers/${c.id}`)}>
                <TableCell className="font-mono text-xs">{c.id}</TableCell>
                <TableCell>{c.name.split(" ")[0]} <span className="text-muted-foreground">••••</span></TableCell>
                <TableCell>{c.city}</TableCell>
                <TableCell><Badge variant="secondary">{SEGMENT[c.segment]}</Badge></TableCell>
                <TableCell className="text-right tabular-nums">{c.orders_count}</TableCell>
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
  const [customer, setCustomer] = useState<CustomerRow | undefined>(undefined);
  const [loadError, setLoadError] = useState<string | undefined>();
  const [revealOpen, setRevealOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | undefined>();

  useEffect(() => {
    setCustomer(undefined);
    setLoadError(undefined);
    fetchCustomer(id)
      .then(setCustomer)
      .catch((e: Error) => setLoadError(e.message));
  }, [id]);

  if (loadError) {
    return <Alert variant="destructive"><AlertTitle>Клієнта не знайдено або дані недоступні</AlertTitle><AlertDescription>{loadError}</AlertDescription></Alert>;
  }
  if (customer === undefined) return <Skeleton className="h-64 w-full" />;

  const isRevealed = customer.revealed === true;
  const canReveal = can("customers:pii_reveal");

  const reveal = (e: FormEvent) => {
    e.preventDefault();
    const v = reason.trim();
    if (v.length < 8) return setError(v ? "Щонайменше 8 символів" : "Вкажіть причину");
    if (v.length > 200) return setError("Не більше 200 символів");
    if (!session) return;
    setRevealOpen(false);
    setReason("");
    setError(undefined);
    revealCustomer(id, session.userId, v)
      .then((c) => {
        setCustomer(c);
        toast.add({ title: "Дані відкрито", description: "Дію записано в журнал аудиту" });
      })
      .catch((ex: Error) => toast.add({ title: "Не вдалося відкрити дані", description: ex.message }));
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
              <dt className="text-muted-foreground">Email</dt><dd>{showMasked(customer.email)}</dd>
              <dt className="text-muted-foreground">Телефон</dt><dd className="tabular-nums">{showMasked(customer.phone)}</dd>
              <dt className="text-muted-foreground">Місто</dt><dd>{customer.city}</dd>
              <dt className="text-muted-foreground">Сегмент</dt><dd>{SEGMENT[customer.segment]}</dd>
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

        <Card>
          <CardHeader>
            <CardTitle>Замовлення</CardTitle>
            <CardDescription>Кількість за журналом аудиту. Перелік замовлень і відгуків з бекенду ще не підключено.</CardDescription>
          </CardHeader>
          <CardContent>
            <p className="text-2xl font-semibold tabular-nums">{customer.orders_count}</p>
          </CardContent>
        </Card>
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
