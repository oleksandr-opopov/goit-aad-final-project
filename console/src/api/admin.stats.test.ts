import { describe, expect, it } from "vitest";
import { toOrderTrend, trendLabel, withOrderStats, type LiveOrderStats } from "./admin";
import type { Summary } from "./types";

const live: LiveOrderStats = {
  range: "day",
  orders: 3,
  confirmed: 2,
  budget_eur: 600,
  trend: [
    { bucket: "2026-12-22T09:00:00Z", orders: 0, confirmed: 0, budget_eur: 0 },
    { bucket: "2026-12-22T10:00:00Z", orders: 3, confirmed: 2, budget_eur: 600 },
  ],
};

const demo = {
  range: "day",
  budgetByCurrency: [{ currency: "UAH", share: 1, budgetEur: 999 }],
  orders: 999,
  confirmed: 999,
  budgetEur: 999,
  avgCheckEur: 1,
  partnersActive: 7,
  partnersTotal: 12,
  customersUnique: 50,
  ordersPerCustomer: 1,
  ordersPerPartner: 1,
  trend: [],
} as Summary;

describe("trendLabel", () => {
  it("formats the bucket the way the demo trend does", () => {
    expect(trendLabel("2026-12-22T10:00:00Z", "day")).toBe("10:00");
    // 22 грудня 2026 — вівторок
    expect(trendLabel("2026-12-22T00:00:00Z", "week")).toBe("Вт");
    expect(trendLabel("2026-12-22T00:00:00Z", "month")).toBe("22 груд");
  });
});

describe("toOrderTrend", () => {
  it("maps buckets to trend points with the range label", () => {
    const t = toOrderTrend(live);
    expect(t.map((p) => p.label)).toEqual(["09:00", "10:00"]);
    expect(t[1]).toMatchObject({ orders: 3, confirmed: 2, budgetEur: 600 });
  });
});

describe("withOrderStats", () => {
  it("takes orders, budget and trend from records and keeps partners and customers on the demo values", () => {
    const s = withOrderStats(demo, live);
    expect(s).toMatchObject({ orders: 3, confirmed: 2, budgetEur: 600, avgCheckEur: 300, partnersActive: 7, customersUnique: 50 });
    expect(s.trend).toHaveLength(2);
  });

  it("reports only EUR, because every booking stores total_cost_eur", () => {
    const s = withOrderStats(demo, live);
    expect(s.budgetByCurrency).toEqual([{ currency: "EUR", share: 1, budgetEur: 600 }]);
  });

  it("uses zero average check and zero share when there are no orders in the window", () => {
    const empty: LiveOrderStats = { range: "week", orders: 0, confirmed: 0, budget_eur: 0, trend: [] };
    const s = withOrderStats(demo, empty);
    expect(s).toMatchObject({ orders: 0, avgCheckEur: 0 });
    expect(s.budgetByCurrency[0].share).toBe(0);
  });
});
