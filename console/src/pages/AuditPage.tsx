import { zoneOpt } from "@/lib/time";
import { useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Button } from "@/components/ui/button";
import { api } from "../api/mock";
import type { AuditEntry } from "../api/types";

const PAGE = 10;

export function AuditPage() {
  const [items, setItems] = useState<AuditEntry[]>([]);
  const [q, setQ] = useState("");
  const [page, setPage] = useState(0);
  useEffect(() => { api.listAudit().then(setItems); }, []);

  const term = q.toLowerCase();
  const shown = items.filter((e) => !term || [e.actor, e.action, e.target, e.reason].some((f) => (f ?? "").toLowerCase().includes(term)));
  const pages = Math.max(1, Math.ceil(shown.length / PAGE));
  const current = Math.min(page, pages - 1);
  const rows = shown.slice(current * PAGE, current * PAGE + PAGE);

  return (
    <Card>
      <CardHeader>
        <CardTitle>Журнал аудиту</CardTitle>
        <CardDescription>Лише читання. Записи не редагуються.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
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
  );
}
