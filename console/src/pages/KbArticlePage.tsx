import { Fragment, useCallback, useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { ArrowLeftIcon } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { toast } from "@/components/ui/toast";
import { deleteKbArticle, fetchKbArticle, kbIndexState, type KbArticle } from "../api/admin";
import { KB_CATEGORY } from "../api/kbArticles";
import { useAuth } from "../auth/AuthContext";
import { KbReindexButton } from "../components/KbReindex";
import { ReasonDialog } from "../components/ReasonDialog";
import { ResultPage } from "../components/ResultPage";

const STATE_TEXT = {
  indexed: "Проіндексовано: агенти бачать поточний текст",
  changed: "Зміни не проіндексовано: в ChromaDB стара версія",
  never: "Не проіндексовано: агенти цієї статті не бачать",
} as const;

// Текст статті: блоки через порожній рядок; «## » — підзаголовок, рядки з «- » — список.
export function KbBody({ body }: { body: string }) {
  const blocks = body.split(/\n\s*\n/).map((b) => b.trim()).filter(Boolean);
  return (
    <div className="flex max-w-3xl flex-col gap-4 text-[15px] leading-relaxed">
      {blocks.map((block, i) => {
        const lines = block.split("\n");
        if (lines[0].startsWith("## ")) {
          return <h3 key={i} className="text-base font-semibold tracking-tight">{lines[0].slice(3)}</h3>;
        }
        if (lines.every((l) => l.startsWith("- "))) {
          return (
            <ul key={i} className="ml-5 flex list-disc flex-col gap-1.5">
              {lines.map((l, j) => <li key={j}>{l.slice(2)}</li>)}
            </ul>
          );
        }
        return <p key={i}>{lines.map((l, j) => <Fragment key={j}>{j > 0 && " "}{l}</Fragment>)}</p>;
      })}
    </div>
  );
}

export function KbArticlePage() {
  const { id = "" } = useParams();
  const navigate = useNavigate();
  const { can, session } = useAuth();
  const canWrite = can("kb:write");
  const [article, setArticle] = useState<KbArticle | null | undefined>(undefined);
  const [error, setError] = useState("");
  const [deleting, setDeleting] = useState(false);

  const load = useCallback(() => {
    fetchKbArticle(id)
      .then(setArticle)
      .catch((e: unknown) => setError(e instanceof Error ? e.message : "помилка"));
  }, [id]);

  useEffect(() => {
    setArticle(undefined);
    setError("");
    load();
  }, [id, load]);

  if (error) {
    return <ResultPage status="error" title="Статтю не вдалося прочитати" description={error} />;
  }
  if (article === undefined) return <p className="text-sm text-muted-foreground">Завантаження статті…</p>;
  if (article === null) {
    return <ResultPage status="404" title="Статтю не знайдено" description="Такої статті немає в базі знань." />;
  }

  const state = kbIndexState(article);
  const remove = async (reason: string) => {
    await deleteKbArticle(article.id, session?.userId ?? "", reason);
    toast.add({ title: "Статтю видалено", description: `${article.title}: прибрано з бази і з індексу` });
    navigate("/kb");
  };

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <Link to="/kb" className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
          <ArrowLeftIcon className="size-4" /> До бази знань
        </Link>
        <h1 className="text-2xl font-semibold tracking-tight md:text-3xl">{article.title}</h1>
        <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
          <Badge variant={state === "indexed" ? "secondary" : "outline"}>{state === "indexed" ? "проіндексовано" : "потребує переіндексації"}</Badge>
          <Badge variant="secondary">{KB_CATEGORY[article.category]}</Badge>
          <span className="font-mono text-xs">{article.id}</span>
        </div>
        {canWrite && (
          <div className="flex flex-wrap gap-2 pt-1">
            <Button variant="outline" size="sm" render={<Link to={`/kb/${article.id}/edit`} />} nativeButton={false}>Редагувати</Button>
            {state !== "indexed" && <KbReindexButton doc={article} onDone={load} variant="secondary" size="sm" />}
            <Button variant="ghost" size="sm" className="text-destructive" onClick={() => setDeleting(true)}>Видалити</Button>
          </div>
        )}
      </div>

      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-[minmax(0,1fr)_280px]">
        <Card className="glass min-w-0">
          <CardContent className="pt-4">
            <KbBody body={article.body} />
          </CardContent>
        </Card>
        <Card className="glass h-fit min-w-0">
          <CardHeader>
            <CardTitle>Облік</CardTitle>
            <CardDescription>{STATE_TEXT[state]}</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-3 text-sm">
            <Row label="Версія" value={`v${article.version}`} />
            <Row label="В індексі" value={article.indexedVersion ? `v${article.indexedVersion}` : "немає"} />
            <Row label="Символів" value={String(article.body.length)} />
            <Row label="Змінив" value={article.updatedBy} />
            <Row label="Змінено" value={new Date(article.updatedAt).toLocaleString("uk-UA")} />
            <Row label="Індексовано" value={article.indexedAt ? new Date(article.indexedAt).toLocaleString("uk-UA") : "—"} />
          </CardContent>
        </Card>
      </div>

      <ReasonDialog
        open={deleting}
        title={`Видалити «${article.title}»?`}
        description="Стаття зникне з бази знань і з індексу ChromaDB. Агенти перестануть її бачити. Відновити можна лише створенням нової статті."
        confirmLabel="Видалити"
        destructive
        confirmText={article.id}
        minReason={8}
        maxReason={200}
        onClose={() => setDeleting(false)}
        onConfirm={remove}
      />
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <span className="text-muted-foreground">{label}</span>
      <span className="text-right font-medium tabular-nums">{value}</span>
    </div>
  );
}
