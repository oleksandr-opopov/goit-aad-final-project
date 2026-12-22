import { useEffect, useState, type CSSProperties } from "react";
import { cn } from "@/lib/utils";

// Плавне наростання числа від 0 до цілі. Для користувачів з prefers-reduced-motion одразу показує ціль.
export function useAnimatedNumber(target: number, duration = 900): number {
  const [value, setValue] = useState(0);
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setValue(target);
      return;
    }
    let raf = 0;
    const start = performance.now();
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / duration);
      setValue(target * (1 - Math.pow(1 - t, 3)));
      if (t < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target, duration]);
  return value;
}

// Лічильник для KPI: число з пробілами між розрядами, опційно з десятковими і одиницею.
export function CountUp({ value, decimals = 0, suffix = "", className }: { value: number; decimals?: number; suffix?: string; className?: string }) {
  const v = useAnimatedNumber(value);
  const text = v.toLocaleString("uk-UA", { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
  return <span className={cn("tabular-nums", className)}>{text}{suffix}</span>;
}

// Стовпець прогресу, що виростає зліва направо з затримкою.
export function AnimatedBar({ percent, color, delay = 0, className }: { percent: number; color: string; delay?: number; className?: string }) {
  const style: CSSProperties = { width: `${Math.max(0, Math.min(100, percent))}%`, background: color, "--fp-d": `${delay}ms` } as CSSProperties;
  return <div className={cn("fp-bar h-full rounded-full", className)} style={style} />;
}
