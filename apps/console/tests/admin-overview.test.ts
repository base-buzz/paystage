import { beforeEach, describe, expect, it, vi } from "vitest";

// `admin-overview` imports `server-only` through the Supabase helper; the pure builders below need no database.
vi.mock("server-only", () => ({}));

import {
  bucketCount,
  buildDecisionChart,
  buildLoopChart,
  buildOverview,
  bucketLabels,
  deltaPct,
  deriveFire,
  parseWindow,
  parseWindowParam,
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
    actions: { ok: true, rows: [] },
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
  const ok = <T,>(value: T): ReadState<T> => ({ ok: true, value, computedAt: null });

  it("is ok only when every source answered and nothing tripped", () => {
    const fire = deriveFire({
      now: NOW,
      bounds,
      incidents: ok(0),
      livePages: ok<LivePageRow[]>([{ surface: "paystage.xyz", last_seen_at: new Date(NOW - HOUR).toISOString(), calls_7d: 10 }]),
      loop: ok<LoopTelemetry>({ generated_at: null, hours: [{ hour: new Date(NOW - HOUR).toISOString(), closed_total: 3, jam: 0 }] }),
    });
    expect(fire).toEqual({ status: "ok", reasons: [] });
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
        { surface: "quiet.example", last_seen_at: new Date(NOW - 25 * HOUR).toISOString(), calls_7d: 3 },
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

describe("the BFF's window contract (#1138)", () => {
  it("accepts the three windows and refuses anything else, naming all three", () => {
    for (const window of ["24h", "7d", "30d"] as const) {
      expect(parseWindowParam(window)).toEqual({ ok: true, window });
    }
    const refused = parseWindowParam("90d");
    expect(refused.ok).toBe(false);
    if (refused.ok) throw new Error("unreachable");
    expect(refused.received).toBe("90d");
    expect(refused.allowed).toEqual(["24h", "7d", "30d"]);
  });

  it("treats an absent or blank window as 24h, because a control may be omitted", () => {
    expect(parseWindowParam(null)).toEqual({ ok: true, window: "24h" });
    expect(parseWindowParam(undefined)).toEqual({ ok: true, window: "24h" });
    expect(parseWindowParam("  ")).toEqual({ ok: true, window: "24h" });
  });

  it("labels buckets in UTC and gives 24 buckets for 24h and 7 for a week", () => {
    const bounds = windowBounds("24h", NOW);
    const labels = bucketLabels("24h", bounds);
    expect(labels).toHaveLength(24);
    expect(labels[0]).toMatch(/^\d{2}:00Z$/);
    expect(bucketLabels("7d", windowBounds("7d", NOW))).toHaveLength(7);
  });
});

describe("the decisions stacked area (#1138)", () => {
  it("stacks pay, review and do_not_pay into aligned buckets and prints their total", () => {
    const bounds = windowBounds("24h", NOW);
    const rows: EventRow[] = [
      { ts: new Date(bounds.start + 30 * 60_000).toISOString(), decision: "pay", amount_usdc: null },
      { ts: new Date(bounds.start + 31 * 60_000).toISOString(), decision: "review", amount_usdc: null },
      { ts: new Date(bounds.start + 32 * 60_000).toISOString(), decision: "do_not_pay", amount_usdc: null },
      { ts: new Date(bounds.start + 33 * 60_000).toISOString(), decision: "settled", amount_usdc: "0.002" },
      // Outside the current window: never in the chart.
      { ts: new Date(bounds.previousStart + HOUR).toISOString(), decision: "pay", amount_usdc: null },
    ];
    const chart = buildDecisionChart({ ok: true, value: rows, computedAt: "2026-12-12T04:57:00.000Z" }, "24h", bounds);
    expect(chart.state).toBe("ok");
    expect(chart.buckets).toHaveLength(24);
    expect(chart.series.map((band) => band.key)).toEqual(["pay", "review", "do_not_pay"]);
    for (const band of chart.series) expect(band.values).toHaveLength(24);
    expect(chart.series[0].values[0]).toBe(1);
    expect(chart.series[1].values[0]).toBe(1);
    expect(chart.series[2].values[0]).toBe(1);
    // The money decision is not a band: it is the USDC card's numerator, on its own scale.
    expect(chart.total).toBe(3);
    expect(chart.n).toBe(4);
  });

  it("is unavailable, with the reason, when the events read failed — never a stack of zeroes", () => {
    const chart = buildDecisionChart({ ok: false, reason: "forbidden" }, "24h", windowBounds("24h", NOW));
    expect(chart.state).toBe("unavailable");
    expect(chart.series).toEqual([]);
    expect(chart.note).toBe("events table refused the read");
  });

  it("keeps an empty measured window as a real zero", () => {
    const chart = buildDecisionChart({ ok: true, value: [], computedAt: null }, "24h", windowBounds("24h", NOW));
    expect(chart.state).toBe("ok");
    expect(chart.total).toBe(0);
    expect(chart.n).toBe(0);
  });
});

describe("the loop throughput/jam chart (#1138)", () => {
  const bounds = windowBounds("24h", NOW);
  const hour = (hoursAgo: number, closed: number, queue: number | null, jam: number) => ({
    hour: new Date(bounds.end - hoursAgo * HOUR).toISOString(),
    closed_total: closed,
    queue_waiting: queue,
    jam,
  });

  it("carries two axes and two line shapes, and shades the jam buckets", () => {
    const chart = buildLoopChart(
      {
        ok: true,
        value: {
          generated_at: "2026-12-12T04:57:00.000Z",
          hours: [hour(3, 3, 10, 0), hour(2, 4, 14, 1), hour(1, 2, null, 0)],
        },
        computedAt: "2026-12-12T04:57:00.000Z",
      },
      "24h",
      bounds,
    );
    expect(chart.state).toBe("ok");
    expect(chart.axes).toEqual(["closures", "queue_waiting"]);
    expect(chart.shapes).toEqual(["solid", "dashed"]);
    expect(chart.throughput).toEqual([3, 4, 2]);
    // A queue depth the API did not report is null, not a zero.
    expect(chart.queue_waiting).toEqual([10, 14, null]);
    expect(chart.jam_buckets).toEqual([1]);
    expect(chart.jam_hours).toBe(1);
    expect(chart.peak_queue).toBe(14);
    expect(chart.total_closures).toBe(9);
  });

  it("draws only the buckets the loop reported, so an unmeasured hour is a gap not a zero", () => {
    const chart = buildLoopChart(
      { ok: true, value: { generated_at: null, hours: [hour(3, 2, 5, 0)] }, computedAt: null },
      "24h",
      bounds,
    );
    expect(chart.state).toBe("ok");
    expect(chart.buckets).toHaveLength(1);
    expect(chart.note).toContain("1 of 24 hours reported");
  });

  it("is unavailable, with the reason, when the loop API is unset", () => {
    const chart = buildLoopChart({ ok: false, reason: "not_configured" }, "24h", bounds);
    expect(chart.state).toBe("unavailable");
    expect(chart.note).toBe("loop API not configured");
    expect(chart.throughput).toEqual([]);
  });
});

describe("the actionable table's ranking (#1138)", () => {
  const row = (id: number, gate: string | null) => ({
    id,
    title: `row ${id}`,
    gate,
    claimed_by: null,
    lease_expires_at: null,
    filed_at: null,
  });

  it("ranks a gate by how many open rows it holds, then oldest row number, then claimable rows", async () => {
    const { buildActions } = await import("@/lib/admin-actions");
    const table = buildActions(
      {
        ok: true,
        rows: [row(10, "none"), row(4, "money"), row(1, "identity"), row(2, "identity"), row(3, "identity"), row(9, null)],
      },
      "24h",
      NOW,
    );
    expect(table.state).toBe("ok");
    // identity holds three rows, money one; the claimable rows come last, oldest first.
    expect(table.rows.map((entry) => entry.id)).toEqual([1, 2, 3, 4, 9, 10]);
    expect(table.rows[0].rank).toBe(3);
    expect(table.rows[0].kind).toBe("blocked");
    expect(table.rows[4].kind).toBe("claimable");
    // Every row is a whole-row link to the underlying record.
    for (const entry of table.rows) expect(entry.href).toBe(`/backlog#n${entry.id}`);
    expect(table.n).toBe(6);
  });

  it("is unavailable, with the reason, when the backlog cannot be read", async () => {
    const { buildActions } = await import("@/lib/admin-actions");
    const table = buildActions({ ok: false, reason: "no_service_key" }, "24h", NOW);
    expect(table.state).toBe("unavailable");
    expect(table.rows).toEqual([]);
    expect(table.note).toBe("backlog table needs a service key");
  });
});
