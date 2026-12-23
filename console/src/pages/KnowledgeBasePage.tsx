import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { PlusIcon } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { fetchKbArticles, fetchKbLibrary, fetchKbSearch, kbIndexState, type KbArticle, type KbHit, type KbIndexState, type KbLibrary } from "../api/admin";
import { KB_CATEGORY } from "../api/kbArticles";
import { useAuth } from "../auth/AuthContext";
import { KbReindexButton } from "../components/KbReindex";

const STATE_LABEL: Record<KbIndexState, string> = { indexed: "проіндексовано", changed: "змінено, в індексі стара версія", never: "не проіндексовано" };

// Статті з records і пошук з ChromaDB. Записи — з редактора; переіндексація копіює поточний текст в індекс.
export function KnowledgeBasePage() {
  const { can } = useAuth();
  const canWrite = can("kb:write");
  const [articles, setArticles] = useState<KbArticle[]>([]);
  const [lib, setLib] = useState<KbLibrary | null>(null);
  const [error, setError] = useState("");
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<KbHit[] | null>(null);
  const [searchError, setSearchError] = useState("");

  const load = useCallback(() => {
    fetchKbArticles().then(setArticles).catch((e: unknown) => setError(e instanceof Error ? e.message : "помилка"));
    fetchKbLibrary().then(setLib).catch(() => undefined);
  }, []);
  useEffect(() => { load(); }, [load]);

  const test = async () => {
    setSearchError("");
    try {
      setHits(await fetchKbSearch(q.trim()));
    } catch (e) {
      setHits(null);
      setSearchError(e instanceof Error ? e.message : "помилка");
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>База знань</CardTitle>
        <CardDescription>Документи, з яких агенти беруть відповіді. Статтю спершу змінюють тут, потім переіндексовують у ChromaDB.</CardDescription>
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
        {error && (
          <Alert variant="destructive">
            <AlertTitle>Базу знань не вдалося прочитати</AlertTitle>
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
        {lib && (
          <Alert>
            <AlertTitle>Поріг релевантності: відстань ≤ {lib.maxDistance}</AlertTitle>
            <AlertDescription>Документи вище порогу агент не використовує. Колекція {lib.collection}, модель {lib.embedding}.</AlertDescription>
          </Alert>
        )}

        <form className="flex max-w-2xl gap-2" onSubmit={(e) => { e.preventDefault(); if (q.trim().length >= 2) test(); }}>
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Тестовий запит англійською, наприклад: insurance for Schengen" aria-label="Тестовий запит" />
          <Button type="submit" variant="secondary" disabled={q.trim().length < 2}>Перевірити пошук</Button>
        </form>

        {searchError && (
          <Alert variant="destructive">
            <AlertDescription>Пошук не виконано: {searchError}</AlertDescription>
          </Alert>
        )}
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
              <TableHead>Індекс</TableHead>
              <TableHead className="w-64" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {articles.map((a) => {
              const state = kbIndexState(a);
              return (
                <TableRow key={a.id}>
                  <TableCell className="whitespace-normal">
                    <Link to={`/kb/${a.id}`} className="font-medium underline-offset-4 hover:underline">{a.title}</Link>
                    <div className="font-mono text-xs text-muted-foreground">{a.id}</div>
                  </TableCell>
                  <TableCell><Badge variant="secondary">{KB_CATEGORY[a.category]}</Badge></TableCell>
                  <TableCell className="text-right tabular-nums">v{a.version}</TableCell>
                  <TableCell>
                    {state === "indexed" ? <Badge variant="secondary">{STATE_LABEL.indexed}</Badge> : <span className="text-warning">{STATE_LABEL[state]}</span>}
                  </TableCell>
                  <TableCell>
                    <div className="flex flex-wrap justify-end gap-2">
                      <Button variant="ghost" size="sm" render={<Link to={`/kb/${a.id}`} />} nativeButton={false}>Читати</Button>
                      {canWrite && <KbReindexButton doc={a} onDone={load} />}
                    </div>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}
