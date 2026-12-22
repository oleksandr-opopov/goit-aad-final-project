import { zoneOpt } from "@/lib/time";
import { Fragment, useCallback, useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { ArrowLeftIcon, PencilIcon, Trash2Icon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { toast } from "@/components/ui/toast";
import { api } from "../api/mock";
import { KB_CATEGORY } from "../api/kbArticles";
import type { KbDoc } from "../api/types";
import { useAuth } from "../auth/AuthContext";
import { KbReindexButton } from "../components/KbReindex";
import { ResultPage } from "../components/ResultPage";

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
  const [doc, setDoc] = useState<KbDoc | null | undefined>(undefined);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const load = useCallback(() => { api.getKb(id).then((d) => setDoc(d)); }, [id]);
  useEffect(() => { load(); }, [load]);

  if (doc === undefined) return <p className="text-sm text-muted-foreground">Завантаження статті…</p>;
  if (doc === null) {
    return <ResultPage status="404" title="Статтю не знайдено" description="Можливо, її видалили або посилання застаріле." />;
  }

  const canWrite = can("kb:write");
  const remove = () => {
    setConfirmDelete(false);
    toast.promise(api.deleteKb(doc.id, session?.name ?? "система"), {
      loading: { title: "Видаляємо статтю…", description: doc.title },
      success: { title: "Статтю видалено", description: "Агенти більше не використовують її у відповідях" },
      error: (err) => ({ title: "Не вдалося видалити", description: err instanceof Error ? err.message : "" }),
    }).then(() => navigate("/kb"), () => undefined);
  };

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
        <div className="flex flex-col gap-2">
          <Link to="/kb" className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
            <ArrowLeftIcon className="size-4" /> До бази знань
          </Link>
          <h1 className="text-2xl font-semibold tracking-tight md:text-3xl">{doc.title}</h1>
          <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
            <Badge variant="secondary">{KB_CATEGORY[doc.category]}</Badge>
            <span className="font-mono text-xs">{doc.id}</span>
          </div>
        </div>
        {canWrite && (
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" size="sm" render={<Link to={`/kb/${doc.id}/edit`} />} nativeButton={false}>
              <PencilIcon data-icon="inline-start" />
              Редагувати
            </Button>
            <KbReindexButton doc={doc} onDone={load} />
            <Button variant="ghost" size="sm" className="text-destructive hover:text-destructive" onClick={() => setConfirmDelete(true)}>
              <Trash2Icon data-icon="inline-start" />
              Видалити
            </Button>
          </div>
        )}
      </div>

      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-[minmax(0,1fr)_280px]">
        <Card className="glass min-w-0">
          <CardContent className="pt-4">
            <KbBody body={doc.body} />
          </CardContent>
        </Card>
        <Card className="glass h-fit min-w-0">
          <CardHeader>
            <CardTitle>Облік</CardTitle>
            <CardDescription>Стан у базі знань</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-3 text-sm">
            <Row label="Версія" value={`v${doc.version}`} />
            <Row label="Оновлено" value={new Date(doc.updatedAt).toLocaleString("uk-UA", zoneOpt())} />
            <Row label="Автор змін" value={doc.updatedBy} />
            <Row label="Фрагментів" value={doc.indexedAt ? String(doc.chunks) : "—"} />
            <Row label="Індексовано" value={doc.indexedAt ? new Date(doc.indexedAt).toLocaleString("uk-UA", zoneOpt()) : "не індексовано"} warn={!doc.indexedAt} />
            <Row label="Поріг" value={String(doc.maxDistance)} />
          </CardContent>
        </Card>
      </div>

      <AlertDialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Видалити статтю?</AlertDialogTitle>
            <AlertDialogDescription>«{doc.title}» буде вилучено з бази знань без можливості відновлення. Агенти перестануть її використовувати.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Скасувати</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={remove}>Видалити</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function Row({ label, value, warn }: { label: string; value: string; warn?: boolean }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <span className="text-muted-foreground">{label}</span>
      <span className={warn ? "text-right font-medium text-warning" : "text-right font-medium tabular-nums"}>{value}</span>
    </div>
  );
}
