import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

// Єдина карта статусів: назви і тони для всіх екранів. Ключі взяті з коду сервісів (DESIGN.md §5).
type Tone = "success" | "warning" | "info" | "danger" | "neutral";
type Entry = { label: string; tone: Tone };

export const STATUS: Record<string, Record<string, Entry>> = {
  order: { confirmed: { label: "Підтверджено", tone: "success" }, cancelled: { label: "Скасовано", tone: "danger" } },
  payment: {
    pending: { label: "Очікує оплати", tone: "info" },
    paid: { label: "Оплачено", tone: "success" },
    failed: { label: "Відхилено банком", tone: "danger" },
    cancelled: { label: "Скасовано", tone: "neutral" },
  },
  steps: { scheduled: { label: "Заплановано", tone: "info" }, done: { label: "Виконано", tone: "success" }, cancelled: { label: "Скасовано", tone: "neutral" } },
  tracking: { active: { label: "Активне", tone: "success" }, cancelled: { label: "Скасовано", tone: "neutral" } },
  state: { pending: { label: "Очікує", tone: "info" }, confirmed: { label: "Підтверджено", tone: "success" }, failed: { label: "Помилка", tone: "danger" } },
  approval: {
    pending_approval: { label: "Очікує погодження", tone: "warning" },
    approved: { label: "Погоджено", tone: "success" },
    edited: { label: "Змінено оператором", tone: "info" },
    rejected: { label: "Відхилено", tone: "danger" },
    expired: { label: "Прострочено", tone: "neutral" },
  },
  agent: { ok: { label: "Працює", tone: "success" }, degraded: { label: "Деградація", tone: "warning" }, down: { label: "Недоступний", tone: "danger" } },
  feedback: {
    event_pending: { label: "Очікує подію", tone: "info" },
    quality_pending: { label: "Очікує оцінки", tone: "warning" },
    scored: { label: "Оцінено", tone: "success" },
  },
  stop: {
    completed: { label: "Завершено", tone: "success" },
    no_documents: { label: "Немає документів", tone: "warning" },
    timeout: { label: "Таймаут", tone: "warning" },
    max_steps: { label: "Ліміт кроків", tone: "warning" },
    rejected: { label: "Відхилено оператором", tone: "info" },
    error: { label: "Помилка", tone: "danger" },
    content_filtered: { label: "Фільтр контенту", tone: "danger" },
  },
  severity: { info: { label: "Інфо", tone: "info" }, warning: { label: "Увага", tone: "warning" }, critical: { label: "Критично", tone: "danger" } },
};

const TONE_CLASS: Record<Tone, string> = {
  success: "border-success/30 bg-success/15 text-success",
  warning: "border-warning/40 bg-warning/15 text-warning",
  info: "border-info/30 bg-info/15 text-info",
  danger: "border-destructive/30 bg-destructive/15 text-destructive",
  neutral: "border-border bg-muted text-muted-foreground",
};

export function StatusTag({ kind, value }: { kind: keyof typeof STATUS; value: string }) {
  const entry: Entry = STATUS[kind][value] ?? { label: value, tone: "neutral" };
  return (
    <Badge variant="outline" className={cn("font-medium", TONE_CLASS[entry.tone])}>
      {entry.label}
    </Badge>
  );
}
