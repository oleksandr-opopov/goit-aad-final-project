import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";
import type { Currency } from "../api/types";

// Валюти і курси беремо зі стандарту проєкту: mcp_server.py, RATES_TO_EUR (EUR — базова, курс = EUR за 1 одиницю).
// Це фіксовані курси для мока (S2 у docs/STUBS.md). У проді їх замінює довідковий курс з API з часом оновлення.
export const CURRENCY_META: Record<Currency, { symbol: string; name: string }> = {
  EUR: { symbol: "€", name: "Євро" },
  USD: { symbol: "$", name: "Долар США" },
  GBP: { symbol: "£", name: "Фунт стерлінгів" },
  UAH: { symbol: "₴", name: "Гривня" },
  PLN: { symbol: "zł", name: "Злотий" },
};
export const RATES_TO_EUR: Record<Currency, number> = { EUR: 1.0, USD: 0.92, GBP: 1.17, UAH: 0.023, PLN: 0.23 };
export const CURRENCIES = Object.keys(CURRENCY_META) as Currency[];

export function convert(amount: number, from: Currency, to: Currency): number {
  return (amount * RATES_TO_EUR[from]) / RATES_TO_EUR[to];
}

// Сума з символом валюти після числа: «640 €», «39 130 ₴». Нерозривний пробіл не дає символу переноситися.
export function formatAmount(amount: number, currency: Currency): string {
  return `${Math.round(amount).toLocaleString("uk-UA")}\u00A0${CURRENCY_META[currency].symbol}`;
}

const KEY = "fp-display-currency";

interface CurrencyState {
  display: Currency;
  setDisplay: (c: Currency) => void;
  // Перерахунок з євро (базова валюта даних) у вибрану валюту.
  fromEur: (eur: number) => number;
  fmtEur: (eur: number) => string;
}

const Ctx = createContext<CurrencyState | null>(null);

export function CurrencyProvider({ children }: { children: ReactNode }) {
  const [display, setDisplayState] = useState<Currency>(() => {
    const saved = typeof localStorage !== "undefined" ? localStorage.getItem(KEY) : null;
    return CURRENCIES.includes(saved as Currency) ? (saved as Currency) : "EUR";
  });
  const setDisplay = useCallback((c: Currency) => {
    setDisplayState(c);
    localStorage.setItem(KEY, c);
  }, []);
  const value = useMemo<CurrencyState>(() => ({
    display,
    setDisplay,
    fromEur: (eur) => convert(eur, "EUR", display),
    fmtEur: (eur) => formatAmount(convert(eur, "EUR", display), display),
  }), [display, setDisplay]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useCurrency(): CurrencyState {
  const v = useContext(Ctx);
  if (!v) throw new Error("useCurrency поза CurrencyProvider");
  return v;
}
