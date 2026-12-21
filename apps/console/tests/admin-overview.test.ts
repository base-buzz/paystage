import { beforeEach, describe, expect, it, vi } from "vitest";

// `admin-overview` imports `server-only` through the Supabase helper; the pure builders below need no database.
vi.mock("server-only", () => ({}));

import {
  bucketCount,
  buildOverview,
  deltaPct,
  deriveFire,
  parseWindow,
  summariseEvents,
  windowBounds,
  type EventRow,
  type LivePageRow,
  type LoopTelemetry,
  type OverviewInput,
  type ReadState,
} from "@/lib/admin-overview";

const NOW = Date.parse("2026-12-12T04:57:00Z");
const HOUR = 60 * 60 * 1_000;
const DAY = 24 * HOUR;

function emptyInput(overrides: Partial<OverviewInput> = {}): OverviewInput {
  const ok = <T,>(value: T): ReadState<T> => ({ ok: true, value, computedAt: "2026-12-12T04:57:00.000Z" });
  return {
    window: "24h",
    now: NOW,
    events: ok<EventRow[]>([]),
    loop: ok<LoopTelemetry>({ generated_at: "2026-12-12T04:57:00.000Z", hours: [] }),
    incidents: ok(0),
    livePages: ok<LivePageRow[]>([]),
    vouchguard: ok(0),
    ...overrides,
  };
}

beforeEach(() => {
  vi.useRealTimers();
});

describe("the BFF's window arithmetic", () => {
  it("defaults to 24h for a missing or unknown window", () => {
    expect(parseWindow(null)).toBe("24h");
    expect(parseWindow(undefined)).toBe("24h");
    expect(parseWindow("7d")).toBe("7d");
    expect(parseWindow("30d")).toBe("30d");
    expect(parseWindow("90d")).toBe("24h");
  });

  it("brackets the current and previous equal windows", () => {
    const bounds = windowBounds("7d", NOW);
    expect(bounds.end - bounds.start).toBe(7 * DAY);
    expect(bounds.previousEnd).toBe(bounds.start);
    expect(bounds.start - bounds.previousStart).toBe(7 * DAY);
  });

  it("uses hourly buckets for 24h and daily buckets for longer windows", () => {
    expect(bucketCount("24h")).toBe(24);
    expect(bucketCount("7d")).toBe(7);
    expect(bucketCount("30d")).toBe(30);
  });

  it("splits rows into the current window, the previous window and daily buckets", () => {
    const bounds = windowBounds("24h", NOW);
    const rows: EventRow[] = [
      { ts: new Date(bounds.start).toISOString(), decision: "pay", amount_usdc: null },
      { ts: new Date(bounds.start + 30 * 60_000).toISOString(), decision: "pay", amount_usdc: null },
      { ts: new Date(bounds.end - 1).toISOString(), decision: "settled", amount_usdc: "0.002" },
      { ts: new Date(bounds.start + 2 * HOUR).toISOString(), decision: "do_not_pay", amount_usdc: null },
      { ts: new Date(bounds.previousStart + HOUR).toISOString(), decision: "pay", amount_usdc: null },
      // At and after the end is outside both windows.
      { ts: new Date(bounds.end).toISOString(), decision: "pay", amount_usdc: null },
    ];

    const summary = summariseEvents(rows, "24h", bounds);
    expect(summary.totals.paidCalls).toBe(2);
    expect(summary.totals.usdcSettled).toBe(0.002);
    expect(summary.totals.refusals).toBe(1);
    expect(summary.previous.paidCalls).toBe(1);
    expect(summary.series.paidCalls).toHaveLength(24);
    expect(summary.series.paidCalls[0]).toBe(2);
    expect(summary.series.usdcSettled[23]).toBe(0.002);
  });

  it("only returns a delta when the previous window has a measurement", () => {
    expect(deltaPct(10, 5)).toBe(100);
    expect(deltaPct(5, 10)).toBe(-50);
    expect(deltaPct(0, 0)).toBeNull();
    expect(deltaPct(5, 0)).toBeNull();
  });
});

describe("the fire-status derivation", () => {
  const bounds = windowBounds("24h", NOW);
  const ok = <T,>(value: T, computedAt: string | null = new Date(NOW).toISOString()): ReadState<T> => ({
    ok: true,
    value,
    computedAt,
  });

  it("is ok only when every source answered and nothing tripped", () => {
    const fire = deriveFire({
      now: NOW,
      bounds,
      incidents: ok(0),
      livePages: ok<LivePageRow[]>([{ surface: "paystage.xyz", last_seen_at: new Date(NOW - HOUR).toISOString(), calls_7d: 10 }]),
      loop: ok<LoopTelemetry>({ generated_at: null, hours: [{ hour: new Date(NOW - HOUR).toISOString(), closed_total: 3, jam: 0 }] }),
    });
    expect(fire).toEqual({ status: "ok", reasons: [], attention: [] });
  });

  it("is attention for an open incident", () => {
    const fire = deriveFire({
      now: NOW,
      bounds,
      incidents: ok(2),
      livePages: ok<LivePageRow[]>([]),
      loop: ok<LoopTelemetry>({ generated_at: null, hours: [] }),
    });
    expect(fire.status).toBe("attention");
    expect(fire.reasons[0]).toBe("2 open incidents");
  });

  it("is attention for a surface that had traffic in the prior 7 days but has been quiet for over 24h", () => {
    const fire = deriveFire({
      now: NOW,
      bounds,
      incidents: ok(0),
      livePages: ok<LivePageRow[]>([
        { surface: "quiet.example", last_seen_at: new Date(NOW - 25 * HOUR).toISOString(), calls_7d: 8 },
        { surface: "fresh.example", last_seen_at: new Date(NOW - HOUR).toISOString(), calls_7d: 99 },
        { surface: "no-traffic.example", last_seen_at: new Date(NOW - 48 * HOUR).toISOString(), calls_7d: 0 },
      ]),
      loop: ok<LoopTelemetry>({ generated_at: null, hours: [] }),
    });
    expect(fire.status).toBe("attention");
    expect(fire.reasons.join(" ")).toContain("quiet.example");
    expect(fire.reasons.join(" ")).not.toContain("fresh.example");
    expect(fire.reasons.join(" ")).not.toContain("no-traffic.example");
  });

  it("never counts 'unknown' or a host under the calls floor as a quiet surface", () => {
    const fire = deriveFire({
      now: NOW,
      bounds,
      incidents: ok(0),
      livePages: ok<LivePageRow[]>([
        { surface: "unknown", last_seen_at: new Date(NOW - 48 * HOUR).toISOString(), calls_7d: 5982 },
        { surface: "small.example", last_seen_at: new Date(NOW - 48 * HOUR).toISOString(), calls_7d: 4 },
        { surface: "at-floor.example", last_seen_at: new Date(NOW - 48 * HOUR).toISOString(), calls_7d: 5 },
      ]),
      loop: ok<LoopTelemetry>({ generated_at: null, hours: [] }),
    });
    expect(fire.status).toBe("attention");
    expect(fire.reasons.join(" ")).toContain("at-floor.example");
    expect(fire.reasons.join(" ")).not.toContain("unknown");
    expect(fire.reasons.join(" ")).not.toContain("small.example");
    expect(fire.attention.map((reason) => reason.surface)).toEqual(["at-floor.example"]);
    expect(fire.attention[0]?.class).toBe("true_quiet");
  });

  it("reports a stale live_pages view as source stale with its as-of date, never as dead hosts", () => {
    const fire = deriveFire({
      now: NOW,
      bounds,
      incidents: ok(0),
      livePages: ok<LivePageRow[]>(
        [{ surface: "quiet.example", last_seen_at: new Date(NOW - 8 * DAY).toISOString(), calls_7d: 99 }],
        new Date(NOW - 27 * HOUR).toISOString(),
      ),
      loop: ok<LoopTelemetry>({ generated_at: null, hours: [] }),
    });
    expect(fire.status).toBe("attention");
    expect(fire.reasons[0]).toBe("live pages source stale — as of 2026-12-11");
    expect(fire.reasons.join(" ")).not.toContain("quiet.example");
    expect(fire.attention[0]).toMatchObject({ key: "source_stale:live_pages", class: "source_stale", asOf: "2026-12-11" });
  });

  it("classifies LOOP_API_URL unset as config_missing, not an incident", () => {
    const fire = deriveFire({
      now: NOW,
      bounds,
      incidents: ok(0),
      livePages: ok<LivePageRow[]>([]),
      loop: { ok: false, reason: "not_configured" },
    });
    expect(fire.status).toBe("unknown");
    expect(fire.attention).toEqual([
      {
        key: "config_missing:loop_api",
        class: "config_missing",
        message: "the loop API is not configured",
      },
    ]);
  });

  it("classifies an open incident as incident", () => {
    const fire = deriveFire({
      now: NOW,
      bounds,
      incidents: ok(1),
      livePages: ok<LivePageRow[]>([]),
      loop: ok<LoopTelemetry>({ generated_at: null, hours: [] }),
    });
    expect(fire.attention[0]).toMatchObject({ class: "incident", message: "1 open incident" });
  });

  it("is attention when a loop hour in the window jammed", () => {
    const fire = deriveFire({
      now: NOW,
      bounds,
      incidents: ok(0),
      livePages: ok<LivePageRow[]>([]),
      loop: ok<LoopTelemetry>({
        generated_at: null,
        hours: [
          { hour: new Date(NOW - 2 * HOUR).toISOString(), closed_total: 0, jam: 1 },
          { hour: new Date(NOW - 30 * HOUR).toISOString(), closed_total: 0, jam: 1 },
        ],
      }),
    });
    expect(fire.status).toBe("attention");
    expect(fire.reasons[0]).toBe("1 loop hour jammed in the hours the loop API reports");
  });

  it("is unknown, never ok, when a source cannot be read", () => {
    const fire = deriveFire({
      now: NOW,
      bounds,
      incidents: ok(0),
      livePages: ok<LivePageRow[]>([]),
      loop: { ok: false, reason: "not_configured" },
    });
    expect(fire.status).toBe("unknown");
    expect(fire.reasons).toContain("the loop API is not configured");
  });

  it("keeps a known fire when another source failed, and names the unchecked source", () => {
    const fire = deriveFire({
      now: NOW,
      bounds,
      incidents: ok(1),
      livePages: { ok: false, reason: "unreachable" },
      loop: ok<LoopTelemetry>({ generated_at: null, hours: [] }),
    });
    expect(fire.status).toBe("attention");
    expect(fire.reasons).toContain("1 open incident");
    expect(fire.reasons.join(" ")).toContain("live pages source could not be read");
  });
});

describe("null is not zero", () => {
  it("carries value null and the exact note when the loop API is unset", () => {
    const overview = buildOverview(emptyInput({ loop: { ok: false, reason: "not_configured" } }));
    const loop = overview.kpis.find((kpi) => kpi.key === "loop_closures");
    expect(loop?.value).toBeNull();
    expect(loop?.note).toBe("loop API not configured");
    expect(loop?.series).toEqual([]);
  });

  it("makes all three event KPIs null, not 0, when the events read fails", () => {
    const overview = buildOverview(emptyInput({ events: { ok: false, reason: "forbidden" } }));
    const eventKpis = overview.kpis.filter((kpi) => kpi.source === "events");
    expect(eventKpis).toHaveLength(3);
    for (const kpi of eventKpis) {
      expect(kpi.value).toBeNull();
      expect(kpi.note).toBe("events table refused the read");
    }
  });

  it("keeps a measured empty window as a real zero", () => {
    const overview = buildOverview(emptyInput());
    expect(overview.kpis.find((kpi) => kpi.key === "paid_calls")?.value).toBe(0);
    expect(overview.kpis.find((kpi) => kpi.key === "guard_refusals")?.value).toBe(0);
  });

  it("omits a zero-state pill rather than printing a zero it did not read", () => {
    const overview = buildOverview(emptyInput({ incidents: { ok: false, reason: "unreachable" } }));
    expect(overview.zero_states.find((state) => state.key === "incidents")).toBeUndefined();
  });

  it("prints the two zero captions only for successful zero reads", () => {
    const overview = buildOverview(emptyInput());
    expect(overview.zero_states).toEqual([
      { key: "incidents", label: "Incidents", count: 0, caption: "0 — no open alerts" },
      { key: "vouchguard_passes", label: "VouchGuard passes", count: 0, caption: "0 — awaiting first issue" },
    ]);
  });

  it("returns exactly four KPIs in the contract order", () => {
    const overview = buildOverview(emptyInput());
    expect(overview.kpis.map((kpi) => kpi.key)).toEqual(["paid_calls", "usdc_settled", "loop_closures", "guard_refusals"]);
  });
});
