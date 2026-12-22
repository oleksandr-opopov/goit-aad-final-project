import type { Currency } from "../api/types";
import { convert, formatAmount, useCurrency } from "../lib/currency";
import { cn } from "@/lib/utils";

// Сума замовлення: у валюті платежу з її символом, а нижче — еквівалент у вибраній валюті інтерфейсу.
export function Money({ eur, currency, className }: { eur: number; currency: Currency; className?: string }) {
  const { display, fromEur } = useCurrency();
  const original = convert(eur, "EUR", currency);
  return (
    <span className={cn("inline-flex flex-col items-end tabular-nums", className)}>
      <span className="font-medium">
        {formatAmount(original, currency)}
        <span className="ml-1.5 rounded-md bg-muted px-1.5 py-0.5 align-middle text-[10px] font-semibold tracking-wide text-muted-foreground">{currency}</span>
      </span>
      {currency !== display && (
        <span className="text-xs text-muted-foreground">≈ {formatAmount(fromEur(eur), display)}</span>
      )}
    </span>
  );
}
