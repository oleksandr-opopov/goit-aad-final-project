import { describe, expect, it } from "vitest";
import {
  groupLevels,
  serviceTransitions,
  toAgentAction,
  toAgents,
  toServiceHealth,
  toServiceWindow,
  type LiveHealthMinute,
  type LiveHealthService,
} from "./admin";

const minute = (i: number, level: LiveHealthMinute["level"], latency = 10): LiveHealthMinute => ({
  ts: new Date(Date.UTC(2026, 11, 22, 10, i)).toISOString(),
  level,
  latency_ms: latency,
});

const svc = (id: string, levels: LiveHealthMinute["level"][], status: LiveHealthService["status"] = "ok"): LiveHealthService => ({
  service_id: id,
  status,
  latency_ms: 12,
  last_ts: "2026-12-22T10:59:00.000Z",
  uptime30d: 99.5,
  samples30d: 100,
  minutes: levels.map((l, i) => minute(i, l)),
});

describe("toServiceHealth", () => {
  it("uses the console title and group for a known component", () => {
    const h = toServiceHealth(svc("records-service", ["ok"]));
    expect(h).toMatchObject({ id: "records-service", title: "Records (Rust)", group: "data", status: "ok", incident: undefined });
  });

  it("shows a non-ok component as an incident and falls back to the id for unknown ones", () => {
    const h = toServiceHealth({ ...svc("new-thing", ["down"], "down"), latency_ms: 5000 });
    expect(h.title).toBe("new-thing");
    expect(h.incident).toBe("Стан: Недоступний, затримка 5000 мс");
  });
});

describe("toServiceWindow", () => {
  it("counts stability over measured minutes only", () => {
    const w = toServiceWindow(svc("nats", ["ok", "ok", "degraded", "nodata"]));
    expect(w.minutes.map((m) => m.level)).toEqual(["ok", "ok", "degraded", "nodata"]);
    expect(w.stability).toBe(66.7);
  });

  it("reports 100 when nothing was measured yet", () => {
    expect(toServiceWindow(svc("nats", ["nodata", "nodata"])).stability).toBe(100);
  });
});

describe("groupLevels", () => {
  it("takes the worst level per minute and keeps nodata only when every component lacks a value", () => {
    const a = svc("a", ["ok", "nodata", "nodata"]);
    const b = svc("b", ["degraded", "ok", "nodata"]);
    expect(groupLevels([a, b])).toEqual(["degraded", "ok", "nodata"]);
  });
});

describe("serviceTransitions", () => {
  it("lists changes between measured minutes, newest first, with severity", () => {
    const s = svc("chroma-db", ["ok", "ok", "degraded", "nodata", "down", "ok"]);
    const ev = serviceTransitions(s);
    expect(ev.map((e) => e.message)).toEqual([
      "Стан змінився: Недоступний → Працює",
      "Стан змінився: Деградація → Недоступний",
      "Стан змінився: Працює → Деградація",
    ]);
    expect(ev.map((e) => e.severity)).toEqual(["info", "critical", "warning"]);
  });

  it("gives no events for a steady component", () => {
    expect(serviceTransitions(svc("nats", ["ok", "ok", "ok"]))).toEqual([]);
  });
});

describe("toAgents", () => {
  const services = [svc("orchestrator", ["ok"], "ok"), svc("crew-agents", ["ok"], "down")];

  it("keeps the six console agents, fills missing ones with zeros and takes status from the owning service", () => {
    const agents = toAgents(
      [{ agent_id: "booker", runs: 161, success_rate: 0.8882, p50_ms: 6641, p90_ms: 10971, stop_reasons: { completed: 143, rejected: 18 }, last_ts: "t" }],
      services,
    );
    expect(agents.map((a) => a.id)).toEqual(["planner", "researcher", "booker", "general", "quality_crew", "researcher_crew"]);
    const booker = agents.find((a) => a.id === "booker")!;
    expect(booker).toMatchObject({ runs24h: 161, successRate: 0.8882, p50Ms: 6641, p90Ms: 10971, status: "ok", framework: "langgraph", usesKb: true });
    const planner = agents.find((a) => a.id === "planner")!;
    expect(planner).toMatchObject({ runs24h: 0, successRate: 0, stopReasons: {} });
    expect(agents.find((a) => a.id === "quality_crew")!.status).toBe("down");
  });

  it("marks an agent degraded when its owning service has no health record", () => {
    const agents = toAgents([], []);
    expect(agents.every((a) => a.status === "degraded")).toBe(true);
  });
});

describe("toAgentAction", () => {
  it("maps steps and keeps the error only for failed outcomes", () => {
    const a = toAgentAction(
      {
        id: "t1@2026-12-22T10:00:00+00:00",
        ts: "2026-12-22T10:00:00+00:00",
        outcome: "rejected",
        duration_ms: 3000,
        steps: [{ name: "approval", ms: 2000, ok: false, note: "reject" }],
        error: "Причина: rejected",
      },
      "booker",
    );
    expect(a).toMatchObject({ agentId: "booker", outcome: "rejected", durationMs: 3000, error: "Причина: rejected" });
    expect(a.steps[0]).toEqual({ name: "approval", ms: 2000, ok: false, note: "reject" });
    expect(a.input).toContain("не зберігається");
  });
});
