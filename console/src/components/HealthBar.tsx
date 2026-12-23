import { zoneOpt } from "@/lib/time";
import type { HealthLevel, HealthMinute } from "../api/types";
import { cn } from "@/lib/utils";

export const HEALTH_LABEL: Record<HealthLevel, string> = { ok: "Працює", degraded: "Деградація", down: "Недоступний", nodata: "Немає даних" };
const TONE: Record<HealthLevel, string> = { ok: "bg-health-ok", degraded: "bg-health-degraded", down: "bg-health-down", nodata: "bg-muted" };

const time = (ts: string) => new Date(ts).toLocaleTimeString("uk-UA", { ...zoneOpt(), hour: "2-digit", minute: "2-digit" });

// 60 вертикальних рисок: одна риска = одна хвилина. Зелений / жовтий / червоний.
export function HealthBar({ minutes, className, height = "h-8" }: { minutes: HealthMinute[] | HealthLevel[]; className?: string; height?: string }) {
  return (
    <div className={cn("flex w-full items-stretch gap-px", height, className)} role="img" aria-label="Стан за 60 хвилин">
      {minutes.map((m, i) => {
        const level = typeof m === "string" ? m : m.level;
        const title = typeof m === "string" ? HEALTH_LABEL[m] : `${time(m.ts)} · ${HEALTH_LABEL[m.level]}${m.latencyMs ? ` · ${m.latencyMs} мс` : ""}`;
        return (
          <span
            key={i}
            title={title}
            className={cn("fp-tick flex-1 rounded-[2px]", TONE[level])}
            style={{ "--fp-d": `${i * 9}ms` } as React.CSSProperties}
          />
        );
      })}
    </div>
  );
}

// Підпис осі часу під шкалою: −60 хв, −30 хв, зараз.
export function HealthAxis() {
  return (
    <div className="mt-2 flex justify-between text-[11px] text-muted-foreground tabular-nums">
      <span>−60 хв</span>
      <span>−30 хв</span>
      <span>зараз</span>
    </div>
  );
}

export function HealthLegend() {
  return (
    <div className="flex flex-wrap items-center gap-4 text-xs text-muted-foreground">
      <span className="flex items-center gap-2"><span className="size-2 rounded-full bg-health-ok" />Працює</span>
      <span className="flex items-center gap-2"><span className="size-2 rounded-full bg-health-degraded" />Деградація</span>
      <span className="flex items-center gap-2"><span className="size-2 rounded-full bg-health-down" />Недоступний</span>
    </div>
  );
}
