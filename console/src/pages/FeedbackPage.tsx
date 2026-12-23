import { showMasked } from "@/lib/mask";
import { useEffect, useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { fetchFeedback } from "../api/admin";
import type { Feedback } from "../api/types";
import { StatusTag } from "../components/StatusTag";

export function FeedbackPage() {
  const [items, setItems] = useState<Feedback[]>([]);
  useEffect(() => { fetchFeedback().then(setItems); }, []);
  const scored = items.filter((f) => f.quality !== undefined);
  const avg = scored.length ? scored.reduce((s, f) => s + (f.quality ?? 0), 0) / scored.length : 0;
  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-2xl font-semibold tracking-tight">Відгуки і якість</h1>
      <div className="grid gap-4 md:grid-cols-3">
        <Card size="sm">
          <CardHeader>
            <CardDescription>Середня оцінка якості</CardDescription>
            <CardTitle className="text-2xl tabular-nums">{avg.toFixed(1)} <span className="text-sm font-normal text-muted-foreground">/ 5</span></CardTitle>
          </CardHeader>
        </Card>
        <Card size="sm">
          <CardHeader>
            <CardDescription>Очікують оцінки</CardDescription>
            <CardTitle className="text-2xl tabular-nums">{items.filter((f) => f.status === "quality_pending").length}</CardTitle>
          </CardHeader>
        </Card>
        <Card size="sm">
          <CardHeader>
            <CardDescription>Очікують подію</CardDescription>
            <CardTitle className="text-2xl tabular-nums">{items.filter((f) => f.status === "event_pending").length}</CardTitle>
          </CardHeader>
        </Card>
      </div>
      <Card>
        <CardHeader>
          <CardTitle>Відгуки</CardTitle>
          <CardDescription>Тексти замасковані. Оцінку ставить аналітик якості.</CardDescription>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>ID</TableHead>
                <TableHead>Текст (замасковано)</TableHead>
                <TableHead>Статус</TableHead>
                <TableHead className="text-right">Оцінка</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {items.map((f) => (
                <TableRow key={f.id}>
                  <TableCell className="font-mono text-xs">{f.id}</TableCell>
                  <TableCell className="whitespace-normal">{showMasked(f.textMasked)}</TableCell>
                  <TableCell><StatusTag kind="feedback" value={f.status} /></TableCell>
                  <TableCell className="text-right tabular-nums">{f.quality ?? "—"}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}
