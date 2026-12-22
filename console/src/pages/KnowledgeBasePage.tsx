import { zoneOpt } from "@/lib/time";
import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { PlusIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle, CardAction } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { api } from "../api/mock";
import { KB_CATEGORY } from "../api/kbArticles";
import type { KbDoc } from "../api/types";
import { useAuth } from "../auth/AuthContext";
import { KbReindexButton } from "../components/KbReindex";

// Пошук у ChromaDB: лише документи з відстанню не більше 0.72. Поріг не знижуємо (QUESTIONS Q-22).
export function KnowledgeBasePage() {
  const { can } = useAuth();
  const [docs, setDocs] = useState<KbDoc[]>([]);
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<{ doc: string; title: string; distance: number }[] | null>(null);
  const load = useCallback(() => { api.listKb().then(setDocs); }, []);
  useEffect(() => { load(); }, [load]);
  const test = async () => setHits(await api.searchKb(q));
  const canWrite = can("kb:write");

  return (
    <Card>
      <CardHeader>
        <CardTitle>База знань (ChromaDB)</CardTitle>
        <CardDescription>Документи, з яких агенти беруть відповіді. Статтю можна відкрити, змінити і переіндексувати.</CardDescription>
        {canWrite && (
          <CardAction>
            <Button render={<Link to="/kb/new" />} nativeButton={false} size="sm">
              <PlusIcon data-icon="inline-start" />
              Нова стаття
            </Button>
          </CardAction>
        )}
      </CardHeader>
      <CardContent className="flex flex-col gap-5">
        <Alert>
          <AlertTitle>Поріг релевантності: відстань ≤ 0.72</AlertTitle>
          <AlertDescription>Документи вище порогу агент не використовує.</AlertDescription>
        </Alert>

        <form
          className="flex max-w-2xl gap-2"
          onSubmit={(e) => { e.preventDefault(); test(); }}
        >
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Тестовий запит, наприклад: страховка для Шенгену" aria-label="Тестовий запит" />
          <Button type="submit" variant="secondary">Перевірити пошук</Button>
        </form>

        {hits && (
          hits.length === 0 ? (
            <Alert variant="destructive">
              <AlertDescription>Нічого не знайдено в межах порогу. Агент відповість «немає документів».</AlertDescription>
            </Alert>
          ) : (
            <ul className="flex flex-col gap-2 text-sm">
              {hits.map((h) => (
                <li key={h.doc} className="flex items-center gap-2">
                  <Badge variant="outline" className="tabular-nums">{h.distance.toFixed(2)}</Badge>
                  <Link to={`/kb/${h.doc}`} className="underline-offset-4 hover:underline">{h.title}</Link>
                  <span className="font-mono text-xs text-muted-foreground">{h.doc}</span>
                </li>
              ))}
            </ul>
          )
        )}

        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Назва</TableHead>
              <TableHead>Категорія</TableHead>
              <TableHead className="text-right">Версія</TableHead>
              <TableHead className="text-right">Фрагментів</TableHead>
              <TableHead className="text-right">Поріг</TableHead>
              <TableHead>Індексовано</TableHead>
              <TableHead className="w-64" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {docs.map((d) => (
              <TableRow key={d.id}>
                <TableCell className="whitespace-normal">
                  <Link to={`/kb/${d.id}`} className="font-medium underline-offset-4 hover:underline">{d.title}</Link>
                  <div className="font-mono text-xs text-muted-foreground">{d.id}</div>
                </TableCell>
                <TableCell><Badge variant="secondary">{KB_CATEGORY[d.category]}</Badge></TableCell>
                <TableCell className="text-right tabular-nums">v{d.version}</TableCell>
                <TableCell className="text-right tabular-nums">{d.chunks}</TableCell>
                <TableCell className="text-right tabular-nums">{d.maxDistance}</TableCell>
                <TableCell className="tabular-nums">{d.indexedAt ? new Date(d.indexedAt).toLocaleString("uk-UA", zoneOpt()) : <span className="text-warning">не індексовано</span>}</TableCell>
                <TableCell>
                  <div className="flex flex-wrap justify-end gap-2">
                    <Button variant="ghost" size="sm" render={<Link to={`/kb/${d.id}`} />} nativeButton={false}>Читати</Button>
                    {canWrite ? (
                      <KbReindexButton doc={d} onDone={load} />
                    ) : (
                      <span className="self-center text-xs text-muted-foreground">лише читання</span>
                    )}
                  </div>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}
