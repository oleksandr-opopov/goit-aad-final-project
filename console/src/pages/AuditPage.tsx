import { zoneOpt } from "@/lib/time";
import { useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Button } from "@/components/ui/button";
import { fetchAuditRows, fetchBookings, toAuditEntry, type LiveBooking } from "../api/admin";
import type { AuditEntry } from "../api/types";

const PAGE = 10;

export function AuditPage() {
  const [items, setItems] = useState<AuditEntry[]>([]);
  const [bookings, setBookings] = useState<LiveBooking[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [page, setPage] = useState(0);
  useEffect(() => {
    fetchAuditRows().then((rows) => setItems(rows.map(toAuditEntry))).catch((e: Error) => setError(e.message));
    fetchBookings().then(setBookings).catch((e: Error) => setError((prev) => prev ?? e.message));
  }, []);

  const term = q.toLowerCase();
  const shown = items.filter((e) => !term || [e.actor, e.action, e.target, e.reason].some((f) => (f ?? "").toLowerCase().includes(term)));
  const pages = Math.max(1, Math.ceil(shown.length / PAGE));
  const current = Math.min(page, pages - 1);
  const rows = shown.slice(current * PAGE, current * PAGE + PAGE);

  return (
    <div className="flex flex-col gap-6">
    <Card>
      <CardHeader>
        <CardTitle>Журнал аудиту</CardTitle>
        <CardDescription>Лише читання. Записи не редагуються. Джерело: бекенд, таблиця audit_events у records-service.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {error && <p role="alert" className="text-sm text-destructive">Журнал недоступний: {error}</p>}
        <Input className="max-w-md" placeholder="Пошук за користувачем, дією, об'єктом або причиною" aria-label="Пошук в журналі" value={q} onChange={(e) => { setQ(e.target.value); setPage(0); }} />
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Час</TableHead>
              <TableHead>Користувач</TableHead>
              <TableHead>Дія</TableHead>
              <TableHead>Об'єкт</TableHead>
              <TableHead>Причина</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.length === 0 && (
              <TableRow><TableCell colSpan={5} className="py-8 text-center text-muted-foreground">Записів немає</TableCell></TableRow>
            )}
            {rows.map((e) => (
              <TableRow key={e.id}>
                <TableCell className="tabular-nums">{new Date(e.ts).toLocaleString("uk-UA", zoneOpt())}</TableCell>
                <TableCell>{e.actor}</TableCell>
                <TableCell><Badge variant="secondary">{e.action}</Badge></TableCell>
                <TableCell className="font-mono text-xs">{e.target}</TableCell>
                <TableCell className="whitespace-normal">{e.reason}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        <div className="flex items-center justify-end gap-2 text-sm text-muted-foreground">
          <span className="tabular-nums">{current + 1} / {pages}</span>
          <Button variant="outline" size="sm" disabled={current === 0} onClick={() => setPage(current - 1)}>Назад</Button>
          <Button variant="outline" size="sm" disabled={current >= pages - 1} onClick={() => setPage(current + 1)}>Далі</Button>
        </div>
      </CardContent>
    </Card>
    <Card>
      <CardHeader>
        <CardTitle>Бронювання</CardTitle>
        <CardDescription>Записи records-service (таблиця bookings), новіші зверху.</CardDescription>
      </CardHeader>
      <CardContent>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Оновлено</TableHead>
              <TableHead>Бронювання</TableHead>
              <TableHead>Місто</TableHead>
              <TableHead>Ночі</TableHead>
              <TableHead>Сума, EUR</TableHead>
              <TableHead>Статус</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {bookings.length === 0 && (
              <TableRow><TableCell colSpan={6} className="py-8 text-center text-muted-foreground">Бронювань немає</TableCell></TableRow>
            )}
            {bookings.map((b) => (
              <TableRow key={b.request_id}>
                <TableCell className="tabular-nums">{new Date(b.updated_at).toLocaleString("uk-UA", zoneOpt())}</TableCell>
                <TableCell className="font-mono text-xs">{b.booking_id ?? "—"}</TableCell>
                <TableCell>{b.city}</TableCell>
                <TableCell className="tabular-nums">{b.nights}</TableCell>
                <TableCell className="tabular-nums">{b.total_cost_eur}</TableCell>
                <TableCell><Badge variant="secondary">{b.status}</Badge></TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
    </div>
  );
}
