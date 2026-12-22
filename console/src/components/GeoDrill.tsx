import { useMemo, useState } from "react";
import { ChevronRightIcon, GlobeIcon } from "lucide-react";
import type { GeoCountry } from "../api/types";
import { AnimatedBar, CountUp } from "./motion";
import { CURRENCY_META, useCurrency } from "../lib/currency";
import { Button } from "@/components/ui/button";
import { Breadcrumb, BreadcrumbItem, BreadcrumbLink, BreadcrumbList, BreadcrumbPage, BreadcrumbSeparator } from "@/components/ui/breadcrumb";
import { cn } from "@/lib/utils";

// Географія замовлень: країна → регіон → місто. Кожен рівень клікабельний, «хлібні крихти» повертають назад.
// Це списки з частками, а не карта: географічні контури не входять у мок (див. DESIGN.md, розділ про статистику).
export function GeoDrill({ countries }: { countries: GeoCountry[] }) {
  const { display, fromEur, fmtEur } = useCurrency();
  const [code, setCode] = useState<string | null>(null);
  const [region, setRegion] = useState<string | null>(null);

  const country = countries.find((c) => c.code === code) ?? null;
  const regionObj = country?.regions.find((r) => r.name === region) ?? null;

  const level = regionObj ? "city" : country ? "region" : "country";
  const rows = useMemo(() => {
    if (regionObj) return regionObj.cities.map((c) => ({ key: c.name, name: c.name, orders: c.orders, revenueEur: c.revenueEur, customers: c.customers, onClick: undefined as undefined | (() => void) }));
    if (country) return country.regions.map((r) => ({ key: r.name, name: r.name, orders: r.orders, revenueEur: r.revenueEur, customers: r.customers, onClick: () => setRegion(r.name) }));
    return countries.map((c) => ({ key: c.code, name: c.name, orders: c.orders, revenueEur: c.revenueEur, customers: c.customers, onClick: () => setCode(c.code) }));
  }, [countries, country, regionObj]);

  const levelTotal = rows.reduce((s, r) => s + r.orders, 0);
  const current = regionObj ?? country;
  const totals = current ? { orders: current.orders, revenueEur: current.revenueEur, customers: current.customers } : { orders: levelTotal, revenueEur: rows.reduce((s, r) => s + r.revenueEur, 0), customers: rows.reduce((s, r) => s + r.customers, 0) };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
        <Breadcrumb>
          <BreadcrumbList>
            <BreadcrumbItem>
              {level === "country" ? <BreadcrumbPage className="flex items-center gap-2"><GlobeIcon className="size-3.5" />Світ</BreadcrumbPage> : (
                <BreadcrumbLink render={<button type="button" onClick={() => { setCode(null); setRegion(null); }} className="flex items-center gap-2" />}>
                  <GlobeIcon className="size-3.5" />Світ
                </BreadcrumbLink>
              )}
            </BreadcrumbItem>
            {country && (
              <>
                <BreadcrumbSeparator />
                <BreadcrumbItem>
                  {level === "region" ? <BreadcrumbPage>{country.name}</BreadcrumbPage> : (
                    <BreadcrumbLink render={<button type="button" onClick={() => setRegion(null)} />}>{country.name}</BreadcrumbLink>
                  )}
                </BreadcrumbItem>
              </>
            )}
            {regionObj && (
              <>
                <BreadcrumbSeparator />
                <BreadcrumbItem><BreadcrumbPage>{regionObj.name}</BreadcrumbPage></BreadcrumbItem>
              </>
            )}
          </BreadcrumbList>
        </Breadcrumb>
        <div className="flex flex-wrap gap-x-6 gap-y-1 text-sm text-muted-foreground tabular-nums">
          <span>Замовлень: <b className="font-medium text-foreground"><CountUp value={totals.orders} /></b></span>
          <span>Бюджет: <b className="font-medium text-foreground"><CountUp value={fromEur(totals.revenueEur)} suffix={` ${CURRENCY_META[display].symbol}`} /></b></span>
          <span>Клієнтів: <b className="font-medium text-foreground"><CountUp value={totals.customers} /></b></span>
        </div>
      </div>

      <ul className="flex flex-col gap-1">
        {rows.map((r, i) => {
          const share = levelTotal ? (r.orders / levelTotal) * 100 : 0;
          const body = (
            <>
              <div className="flex w-full items-center justify-between gap-3">
                <span className="flex min-w-0 items-center gap-2 font-medium">
                  <span className="truncate">{r.name}</span>
                  {r.onClick && <ChevronRightIcon className="size-4 shrink-0 text-muted-foreground" />}
                </span>
                <span className="shrink-0 text-sm tabular-nums text-muted-foreground">
                  {r.orders} · {Math.round(share)}%
                </span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                <AnimatedBar percent={share} color="var(--anchor-indigo)" delay={i * 40} />
              </div>
              <span className="text-xs text-muted-foreground tabular-nums">
                {fmtEur(r.revenueEur)} · {r.customers} клієнтів
              </span>
            </>
          );
          return (
            <li key={r.key} className="fp-enter" style={{ "--fp-d": `${i * 35}ms` } as React.CSSProperties}>
              {r.onClick ? (
                <Button variant="ghost" className={cn("h-auto w-full flex-col items-stretch gap-2 rounded-xl px-3 py-3 text-left font-normal whitespace-normal")} onClick={r.onClick}>
                  {body}
                </Button>
              ) : (
                <div className="flex flex-col gap-2 rounded-xl px-3 py-3">{body}</div>
              )}
            </li>
          );
        })}
      </ul>
      {level === "city" && <p className="text-xs text-muted-foreground">Найнижчий рівень: місто. Дані за містом агреговані без адреси клієнта.</p>}
    </div>
  );
}
