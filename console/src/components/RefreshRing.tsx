import { useEffect, useState } from "react";
import { REFRESH_MS, useRefreshEpoch } from "@/lib/refresh";
import type { TimeZoneId } from "@/lib/time";

// Кільце в шапці: за REFRESH_MS заповнюється до повного кола. Коли дані оновлено, воно починає знову.
export function RefreshRing() {
  const epoch = useRefreshEpoch();
  const seconds = REFRESH_MS / 1000;
  return (
    <span
      role="img"
      aria-label={`Оновлення даних кожні ${seconds} секунд`}
      title={`Оновлення кожні ${seconds} с`}
      className="relative inline-flex size-6 shrink-0 items-center justify-center"
    >
      <svg viewBox="0 0 24 24" className="size-6 -rotate-90" aria-hidden>
        <circle cx="12" cy="12" r="10" fill="none" strokeWidth="2.5" className="stroke-muted" />
        <circle
          key={epoch}
          cx="12"
          cy="12"
          r="10"
          fill="none"
          strokeWidth="2.5"
          strokeLinecap="round"
          pathLength={100}
          strokeDasharray={100}
          className="fp-refresh-ring stroke-primary"
          style={{ animationDuration: `${REFRESH_MS}ms` }}
        />
      </svg>
    </span>
  );
}

// Поточний час у вибраному часовому поясі. Оновлюється щосекунди.
export function LiveClock({ zone }: { zone: TimeZoneId }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  return (
    <span className="tabular-nums text-sm text-muted-foreground" title="Поточний час у вибраному поясі">
      {new Date(now).toLocaleTimeString("uk-UA", { timeZone: zone, hour: "2-digit", minute: "2-digit", second: "2-digit" })}
    </span>
  );
}
