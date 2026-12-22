import { zoneOpt } from "@/lib/time";
import type { ActionOutcome, AgentAction } from "../api/types";
import { cn } from "@/lib/utils";

// Невдалі — червоні: помилка, таймаут, ліміт кроків. Попередження — жовті: без документів, відхилено, фільтр.
export const FAILED: ActionOutcome[] = ["error", "timeout", "max_steps"];
export const isFailed = (o: ActionOutcome) => FAILED.includes(o);

const TONE: Record<"ok" | "notice" | "failed", string> = {
  ok: "bg-health-ok",
  notice: "bg-health-degraded",
  failed: "bg-health-down",
};
export const toneOf = (o: ActionOutcome): keyof typeof TONE => (o === "completed" ? "ok" : isFailed(o) ? "failed" : "notice");

const time = (ts: string) => new Date(ts).toLocaleTimeString("uk-UA", { ...zoneOpt(), hour: "2-digit", minute: "2-digit" });
const OUTCOME_SHORT: Record<ActionOutcome, string> = {
  completed: "Завершено",
  error: "Помилка",
  timeout: "Таймаут",
  max_steps: "Ліміт кроків",
  no_documents: "Немає документів",
  rejected: "Відхилено оператором",
  content_filtered: "Фільтр контенту",
};
export const OUTCOME_LABEL = OUTCOME_SHORT;

// Смуга з рисок: одна риска = одна дія агента. Клік відкриває цю дію в модальному вікні.
export function ActionBar({ actions, onSelect }: { actions: AgentAction[]; onSelect: (index: number) => void }) {
  return (
    <div className="flex h-8 w-full items-stretch gap-px" role="group" aria-label="Останні 60 дій агента">
      {actions.map((a, i) => (
        <button
          key={a.id}
          type="button"
          title={`${time(a.ts)} · ${OUTCOME_SHORT[a.outcome]}`}
          aria-label={`${time(a.ts)}, ${OUTCOME_SHORT[a.outcome]}`}
          onClick={() => onSelect(i)}
          className={cn(
            "fp-tick flex-1 rounded-[2px] outline-none transition hover:opacity-70 focus-visible:ring-2 focus-visible:ring-ring",
            TONE[toneOf(a.outcome)],
          )}
          style={{ "--fp-d": `${i * 6}ms` } as React.CSSProperties}
        />
      ))}
    </div>
  );
}

export function ActionLegend({ done, noResult, failed }: { done: number; noResult: number; failed: number }) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground tabular-nums">
      <span className="flex items-center gap-2"><span className="size-2 rounded-full bg-health-ok" />Завершено {done}</span>
      <span className="flex items-center gap-2"><span className="size-2 rounded-full bg-health-degraded" />Без результату {noResult}</span>
      <span className="flex items-center gap-2"><span className="size-2 rounded-full bg-health-down" />Невдало {failed}</span>
    </div>
  );
}
