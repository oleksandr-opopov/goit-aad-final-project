import { cn } from "@/lib/utils";
import { useAnimatedNumber } from "./motion";

// Кругова діаграма для карток KPI. Колір береться з якорних токенів теми (indigo, teal, coral).
// Дуга дорисовується від нуля до значення.
export function Donut({ value, color, className }: { value: number; color: "indigo" | "teal" | "coral"; className?: string }) {
  const r = 26;
  const c = 2 * Math.PI * r;
  const pct = Math.max(0, Math.min(100, useAnimatedNumber(value)));
  const stroke = color === "indigo" ? "var(--anchor-indigo)" : color === "teal" ? "var(--anchor-teal)" : "var(--anchor-coral)";
  return (
    <svg viewBox="0 0 64 64" className={cn("size-16 shrink-0 -rotate-90", className)} aria-hidden="true">
      <circle cx="32" cy="32" r={r} fill="none" strokeWidth="8" className="stat-ring-track" />
      <circle cx="32" cy="32" r={r} fill="none" strokeWidth="8" strokeLinecap="round" stroke={stroke} strokeDasharray={`${(pct / 100) * c} ${c}`} />
    </svg>
  );
}
