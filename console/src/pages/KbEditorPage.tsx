import { useEffect, useState, type FormEvent } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { z } from "zod";
import { ArrowLeftIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { toast } from "@/components/ui/toast";
import { createKbArticle, fetchKbArticle, reindexKbArticle, updateKbArticle, type KbArticle, type KbArticleInput } from "../api/admin";
import { KB_CATEGORY } from "../api/kbArticles";
import type { KbCategory } from "../api/types";
import { useAuth } from "../auth/AuthContext";
import { ReasonDialog } from "../components/ReasonDialog";
import { ResultPage } from "../components/ResultPage";

const schema = z.object({
  title: z.string().trim().min(5, "Назва має містити щонайменше 5 символів").max(120, "Не більше 120 символів"),
  category: z.enum(Object.keys(KB_CATEGORY) as [KbCategory, ...KbCategory[]]),
  body: z.string().trim().min(40, "Текст має містити щонайменше 40 символів").max(8000, "Не більше 8000 символів"),
});

// Створення (/kb/new) і редагування (/kb/:id/edit). Збереження пише в records з причиною в аудит,
// далі стаття одразу переіндексовується: агенти бачать нову версію після збереження.
export function KbEditorPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { session } = useAuth();
  const actorId = session?.userId ?? "";
  const isNew = !id;
  const [loaded, setLoaded] = useState<KbArticle | null | undefined>(isNew ? null : undefined);
  const [values, setValues] = useState<KbArticleInput>({ title: "", category: "visa", body: "" });
  const [errors, setErrors] = useState<Partial<Record<keyof KbArticleInput, string>>>({});
  const [confirming, setConfirming] = useState(false);
  const [loadError, setLoadError] = useState("");

  useEffect(() => {
    if (isNew) return;
    fetchKbArticle(id!)
      .then((a) => {
        setLoaded(a);
        if (a) setValues({ title: a.title, category: a.category, body: a.body });
      })
      .catch((e: unknown) => setLoadError(e instanceof Error ? e.message : "помилка"));
  }, [id, isNew]);

  if (loadError) return <ResultPage status="error" title="Статтю не вдалося прочитати" description={loadError} />;
  if (loaded === null) return <ResultPage status="404" title="Статтю не знайдено" description="Редагувати нічого: стаття видалена або посилання застаріле." />;
  if (loaded === undefined) return <p className="text-sm text-muted-foreground">Завантаження статті…</p>;

  const validate = (e: FormEvent) => {
    e.preventDefault();
    const parsed = schema.safeParse(values);
    if (!parsed.success) {
      const next: typeof errors = {};
      for (const issue of parsed.error.issues) next[issue.path[0] as keyof KbArticleInput] ??= issue.message;
      setErrors(next);
      return;
    }
    setErrors({});
    setConfirming(true);
  };

  const save = async (reason: string) => {
    const parsed = schema.parse(values);
    try {
      const saved = isNew
        ? await createKbArticle(parsed, actorId, reason)
        : await updateKbArticle(id!, parsed, loaded!.version, actorId, reason);
      try {
        await reindexKbArticle(saved.id, actorId, reason);
        toast.add({ title: "Збережено і переіндексовано", description: `${saved.title}: версія ${saved.version}` });
      } catch {
        // Запис у records уже відбувся: стаття збережена, а індекс — ні. Переіндексацію можна повторити з картки статті.
        toast.add({ title: "Збережено, але індекс не оновлено", description: "ChromaDB недоступний. Переіндексуйте статтю з її картки." });
      }
      navigate(`/kb/${saved.id}`);
    } catch (ex) {
      const msg = ex instanceof Error ? ex.message : "";
      if (msg.includes("змінили інші")) {
        toast.add({ title: "Стаття змінилася", description: "Її редагували інші. Оновіть сторінку і повторіть зміни." });
      }
      throw ex;
    }
  };

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <Link to={isNew ? "/kb" : `/kb/${id}`} className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
          <ArrowLeftIcon className="size-4" /> {isNew ? "До бази знань" : "До статті"}
        </Link>
        <h1 className="text-2xl font-semibold tracking-tight md:text-3xl">{isNew ? "Нова стаття" : "Редагування статті"}</h1>
      </div>

      <Card className="glass min-w-0 max-w-3xl">
        <CardHeader>
          <CardTitle>Текст статті</CardTitle>
          <CardDescription>
            {isNew ? "Після збереження стаття одразу переіндексується, і агенти зможуть її використовувати." : `Поточна версія v${loaded.version}. Після збереження нова версія одразу переіндексується.`}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={validate} noValidate className="flex flex-col gap-5">
            <FieldGroup>
              <Field data-invalid={!!errors.title || undefined}>
                <FieldLabel htmlFor="kb-title">Назва</FieldLabel>
                <Input id="kb-title" value={values.title} onChange={(e) => setValues({ ...values, title: e.target.value })} aria-invalid={!!errors.title || undefined} />
                <FieldError>{errors.title}</FieldError>
              </Field>
              <Field>
                <FieldLabel>Категорія</FieldLabel>
                <Select
                  value={values.category}
                  onValueChange={(v) => v && setValues({ ...values, category: v as KbCategory })}
                  items={Object.entries(KB_CATEGORY).map(([value, label]) => ({ value, label }))}
                >
                  <SelectTrigger className="w-full max-w-xs" aria-label="Категорія статті">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {Object.entries(KB_CATEGORY).map(([value, label]) => (
                      <SelectItem key={value} value={value}>{label}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
              <Field data-invalid={!!errors.body || undefined}>
                <FieldLabel htmlFor="kb-body">Текст</FieldLabel>
                <Textarea
                  id="kb-body"
                  rows={18}
                  value={values.body}
                  onChange={(e) => setValues({ ...values, body: e.target.value })}
                  aria-invalid={!!errors.body || undefined}
                  className="font-mono text-sm"
                />
                <FieldDescription>Блоки розділяйте порожнім рядком. Рядок із «## » стає підзаголовком, рядки з «- » — пунктами списку.</FieldDescription>
                <FieldError>{errors.body}</FieldError>
              </Field>
            </FieldGroup>
            <div className="flex flex-wrap gap-2">
              <Button type="submit">Зберегти і переіндексувати</Button>
              <Button type="button" variant="ghost" onClick={() => navigate(isNew ? "/kb" : `/kb/${id}`)}>Скасувати</Button>
            </div>
          </form>
        </CardContent>
      </Card>

      <ReasonDialog
        open={confirming}
        title={isNew ? "Створити статтю?" : "Зберегти зміни?"}
        description="Причина піде в журнал аудиту. Стаття збережеться в records і одразу переіндексується в ChromaDB."
        confirmLabel="Зберегти"
        minReason={8}
        maxReason={200}
        onClose={() => setConfirming(false)}
        onConfirm={save}
      />
    </div>
  );
}
