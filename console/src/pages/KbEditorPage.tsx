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
import { api } from "../api/mock";
import { KB_CATEGORY } from "../api/kbArticles";
import type { KbCategory, KbInput } from "../api/types";
import { useAuth } from "../auth/AuthContext";
import { runReindex } from "../components/KbReindex";
import { ResultPage } from "../components/ResultPage";

const schema = z.object({
  title: z.string().trim().min(5, "Назва має містити щонайменше 5 символів").max(120, "Не більше 120 символів"),
  category: z.enum(Object.keys(KB_CATEGORY) as [KbCategory, ...KbCategory[]]),
  body: z.string().trim().min(40, "Текст має містити щонайменше 40 символів").max(8000, "Не більше 8000 символів"),
});

// Створення (/kb/new) і редагування (/kb/:id/edit). Після збереження система сама запускає переіндексацію
// і показує два повідомлення: «Збережено» і «Переіндексовано».
export function KbEditorPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { session } = useAuth();
  const actor = session?.name ?? "система";
  const isNew = !id;
  const [loaded, setLoaded] = useState<boolean>(isNew);
  const [missing, setMissing] = useState(false);
  const [values, setValues] = useState<KbInput>({ title: "", category: "visa", body: "" });
  const [errors, setErrors] = useState<Partial<Record<keyof KbInput, string>>>({});
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (isNew) return;
    api.getKb(id!).then((d) => {
      if (!d) return setMissing(true);
      setValues({ title: d.title, category: d.category, body: d.body });
      setLoaded(true);
    });
  }, [id, isNew]);

  if (missing) return <ResultPage status="404" title="Статтю не знайдено" description="Редагувати нічого: стаття видалена або посилання застаріле." />;
  if (!loaded) return <p className="text-sm text-muted-foreground">Завантаження статті…</p>;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const parsed = schema.safeParse(values);
    if (!parsed.success) {
      const next: typeof errors = {};
      for (const issue of parsed.error.issues) next[issue.path[0] as keyof KbInput] ??= issue.message;
      setErrors(next);
      return;
    }
    setErrors({});
    setBusy(true);
    try {
      // 1) Збереження. 2) Автоматична переіндексація. Кожен крок — окреме повідомлення.
      const doc = isNew
        ? await toast.promise(api.createKb(parsed.data, actor), {
          loading: { title: "Створюємо статтю…" },
          success: { title: "Збережено", description: parsed.data.title },
          error: (err) => ({ title: "Не вдалося зберегти", description: err instanceof Error ? err.message : "" }),
        })
        : await toast.promise(api.updateKb(id!, parsed.data, actor), {
          loading: { title: "Зберігаємо зміни…" },
          success: { title: "Збережено", description: parsed.data.title },
          error: (err) => ({ title: "Не вдалося зберегти", description: err instanceof Error ? err.message : "" }),
        });
      await runReindex(doc, actor);
      navigate(`/kb/${doc.id}`);
    } catch {
      setBusy(false);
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
          <CardDescription>Після збереження стаття переіндексується автоматично. Агенти використовують нову версію лише після цього.</CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={submit} noValidate className="flex flex-col gap-5">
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
              <Button type="submit" disabled={busy}>{busy ? "Зберігаємо…" : "Зберегти і переіндексувати"}</Button>
              <Button type="button" variant="ghost" onClick={() => navigate(isNew ? "/kb" : `/kb/${id}`)}>Скасувати</Button>
            </div>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
