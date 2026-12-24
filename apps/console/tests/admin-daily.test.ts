import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const { selectRowsStrict } = vi.hoisted(() => ({ selectRowsStrict: vi.fn() }));
vi.mock("@/lib/supabase", () => ({ selectRowsStrict }));

import {
  ADMIN_DAILY_PROPERTIES,
  ADMIN_DAILY_READERS,
  OLDEST_CLAIM_AGE_METRIC,
  PROPERTY_TRAFFIC_PREFIX,
  QUEUE_STATE_PREFIX,
  emptyAdminDaily,
  parseAdminDailyRow,
  parseAdminDailyWindow,
  readAdminDaily,
  summariseAdminDaily,
  windowDays,
  type AdminDailyRow,
} from "@/lib/admin-daily";
import { PROPERTY_PERFORMANCE_IDS } from "@/lib/property-performance";

const NOW = Date.parse("2026-12-15T20:00:00.000Z");

function row(day: string, metric: string, value: number, capturedAt = `${day}T23:59:00.000Z`): AdminDailyRow {
  return { day, metric, value, captured_at: capturedAt };
}

/** Seven UTC days of the three families, with awkward numbers so ordering is tested rather than assumed. */
function weekRows(): AdminDailyRow[] {
  const days = ["2026-12-09", "2026-12-10", "2026-12-11", "2026-12-12", "2026-12-13", "2026-12-14", "2026-12-15"];
  const rows: AdminDailyRow[] = [];
  days.forEach((day, i) => {
    rows.push(row(day, `${QUEUE_STATE_PREFIX}closed`, 100 + i * 10));
    rows.push(row(day, `${QUEUE_STATE_PREFIX}queued`, i === 2 ? 0 : i + 1));
    if (i !== 1) rows.push(row(day, OLDEST_CLAIM_AGE_METRIC, 12.5 + i * 3));
    for (const domain of ADMIN_DAILY_PROPERTIES) {
      const base = domain === "paystage.xyz" ? 500 : domain === "intel402.xyz" ? 4 : 0;
      rows.push(row(day, `${PROPERTY_TRAFFIC_PREFIX}${domain}`, base + i));
    }
  });
  return rows;
}

beforeEach(() => {
  selectRowsStrict.mockReset();
});

describe("admin_daily window and row parsing", () => {
  it("defaults an absent or unknown window to 7d and maps windows to UTC days", () => {
    expect(parseAdminDailyWindow(null)).toBe("7d");
    expect(parseAdminDailyWindow("bogus")).toBe("7d");
    expect(parseAdminDailyWindow("24h")).toBe("24h");
    expect(parseAdminDailyWindow("30d")).toBe("30d");
    expect(windowDays("24h", NOW)).toEqual(["2026-12-15"]);
    expect(windowDays("7d", NOW)).toHaveLength(7);
    expect(windowDays("7d", NOW)[0]).toBe("2026-12-09");
    expect(windowDays("30d", NOW)[0]).toBe("2026-11-16");
    expect(windowDays("30d", NOW)[29]).toBe("2026-12-15");
  });

  it("drops malformed rows instead of turning them into zeros", () => {
    expect(parseAdminDailyRow({ day: "2026-12-15", metric: "queue.state.queued", value: "3", captured_at: "2026-12-15T10:00:00Z" })).toEqual({
      day: "2026-12-15",
      metric: "queue.state.queued",
      value: 3,
      captured_at: "2026-12-15T10:00:00.000Z",
    });
    expect(parseAdminDailyRow({ day: "not-a-day", metric: "x", value: 1, captured_at: "2026-12-15T10:00:00Z" })).toBeNull();
    expect(parseAdminDailyRow({ day: "2026-12-15", metric: "x", value: "NaN", captured_at: "2026-12-15T10:00:00Z" })).toBeNull();
    expect(parseAdminDailyRow({ day: "2026-12-15", metric: "", value: 1, captured_at: "2026-12-15T10:00:00Z" })).toBeNull();
    expect(parseAdminDailyRow({ day: "2026-12-15", metric: "x", value: 1, captured_at: "nope" })).toBeNull();
  });
});

describe("the three wave-1 gap series read from admin_daily", () => {
  const data = summariseAdminDaily(weekRows(), { window: "7d", now: NOW, recordingSince: "2026-12-09" });

  it("is ready only after a week of distinct UTC days", () => {
    expect(data.recordedDays).toBe(7);
    expect(data.ready).toBe(true);
    expect(data.recordingSince).toBe("2026-12-09");
    expect(data.recordedDaysByFamily).toEqual({ queueStates: 7, oldestClaimAge: 6, propertyTraffic: 7 });
    const sixDays = summariseAdminDaily(weekRows().filter((r) => r.day !== "2026-12-09"), { window: "7d", now: NOW });
    expect(sixDays.recordedDays).toBe(6);
    expect(sixDays.ready).toBe(false);
  });

  it("queue state mix carries one line per state, sorted by latest value, with latest/peak/min", () => {
    expect(data.queueStates.map((s) => s.label)).toEqual(["closed", "queued"]);
    const closed = data.queueStates[0]!;
    expect(closed.key).toBe(`${QUEUE_STATE_PREFIX}closed`);
    expect(closed.source).toBe(ADMIN_DAILY_READERS.queueState.reader);
    expect(closed.points).toHaveLength(7);
    expect(closed.latest).toEqual({ day: "2026-12-15", value: 160, capturedAt: "2026-12-15T23:59:00.000Z" });
    expect(closed.peak?.value).toBe(160);
    expect(closed.minimum?.value).toBe(100);
    // A recorded zero is kept; an absent day is a gap, not a zero.
    const queued = data.queueStates.find((s) => s.label === "queued")!;
    expect(queued.points.find((p) => p.day === "2026-12-11")?.value).toBe(0);
  });

  it("oldest-claim age keeps the missing day out instead of drawing zero", () => {
    expect(data.oldestClaimAge).not.toBeNull();
    expect(data.oldestClaimAge!.key).toBe(OLDEST_CLAIM_AGE_METRIC);
    expect(data.oldestClaimAge!.source).toBe(ADMIN_DAILY_READERS.oldestClaimAge.reader);
    expect(data.oldestClaimAge!.points.map((p) => p.day)).toEqual([
      "2026-12-09",
      "2026-12-11",
      "2026-12-12",
      "2026-12-13",
      "2026-12-14",
      "2026-12-15",
    ]);
    expect(data.oldestClaimAge!.latest?.value).toBe(30.5);
    expect(data.oldestClaimAge!.minimum?.value).toBe(12.5);
  });

  it("per-property traffic returns all six properties in plan order and names its reader", () => {
    expect(data.propertyTraffic.map((s) => s.label)).toEqual([...ADMIN_DAILY_PROPERTIES]);
    expect(ADMIN_DAILY_PROPERTIES).toEqual([...PROPERTY_PERFORMANCE_IDS]);
    for (const series of data.propertyTraffic) {
      expect(series.source).toBe(ADMIN_DAILY_READERS.propertyTraffic.reader);
      expect(series.points).toHaveLength(7);
    }
    expect(data.propertyTraffic.find((s) => s.label === "paystage.xyz")!.latest?.value).toBe(506);
  });

  it("an empty table is not ready and draws no lines", () => {
    const empty = summariseAdminDaily([], { window: "7d", now: NOW });
    expect(empty.ready).toBe(false);
    expect(empty.recordedDays).toBe(0);
    expect(empty.recordingSince).toBeNull();
    expect(empty.queueStates).toEqual([]);
    expect(empty.oldestClaimAge).toBeNull();
    expect(empty.propertyTraffic.every((s) => s.points.length === 0)).toBe(true);
    expect(empty.propertyTraffic).toHaveLength(6);
  });

  it("orders out-of-order rows by UTC day and lets the newest captured_at win a duplicate", () => {
    const rows: AdminDailyRow[] = [
      row("2026-12-15", `${QUEUE_STATE_PREFIX}queued`, 5, "2026-12-15T20:00:00Z"),
      row("2026-12-14", `${QUEUE_STATE_PREFIX}queued`, 4, "2026-12-14T20:00:00Z"),
      row("2026-12-15", `${QUEUE_STATE_PREFIX}queued`, 7, "2026-12-15T21:00:00Z"),
    ];
    const result = summariseAdminDaily(rows, { window: "7d", now: NOW });
    expect(result.queueStates[0]!.points.map((p) => [p.day, p.value])).toEqual([
      ["2026-12-14", 4],
      ["2026-12-15", 7],
    ]);
  });
});

describe("readAdminDaily reads the table through the strict helper", () => {
  it("returns the series and the table's first recorded day", async () => {
    const rows = weekRows();
    selectRowsStrict.mockImplementation(async (table: string, query: string) => {
      if (table !== "admin_daily") return { ok: false, reason: "unreachable" };
      if (query.includes("select=day&order=day.asc&limit=1")) return { ok: true, rows: [{ day: "2026-12-09" }] };
      return { ok: true, rows };
    });
    const data = await readAdminDaily("7d", NOW);
    expect(data.read).toEqual({ state: "ok", n: rows.length });
    expect(data.ready).toBe(true);
    expect(data.recordingSince).toBe("2026-12-09");
    expect(data.queueStates).toHaveLength(2);
    expect(data.propertyTraffic).toHaveLength(6);
    const firstQuery = selectRowsStrict.mock.calls[0]![1] as string;
    expect(firstQuery).toContain("select=day,metric,value,captured_at");
    expect(firstQuery).toContain("day=gte.2026-11-16");
    expect(firstQuery).toContain("day=lte.2026-12-15");
  });

  it("a named read failure stays a failure, never an empty chart that looks like zero", async () => {
    selectRowsStrict.mockResolvedValue({ ok: false, reason: "forbidden" });
    const data = await readAdminDaily("7d", NOW);
    expect(data.read).toEqual({ state: "forbidden", n: null });
    expect(data.ready).toBe(false);
    expect(data.queueStates).toEqual([]);
    expect(data.oldestClaimAge).toBeNull();
    expect(data.n).toBeNull();
    expect(emptyAdminDaily("7d", NOW, "forbidden")).toEqual(data);
  });
});

describe("the admin_daily SQL and metric registry", () => {
  const sql = readFileSync(new URL("../sql/admin_daily.sql", import.meta.url), "utf8");

  it("defines the four-column rollup with a (day, metric) primary key and service-role-only access", () => {
    for (const column of ["day", "metric", "value", "captured_at"]) expect(sql).toContain(column);
    expect(sql).toMatch(/primary key\s*\(day, metric\)/i);
    expect(sql).toMatch(/enable row level security/i);
    expect(sql).toMatch(/revoke all on public\.admin_daily from anon, authenticated, public/i);
    expect(sql).toMatch(/grant select, insert, update, delete on public\.admin_daily to service_role/i);
  });

  it("names the reader each metric mirrors in comments and writes all three families", () => {
    expect(sql).toContain("queue.state.");
    expect(sql).toContain("queue.oldest_claim_minutes");
    expect(sql).toContain("property.traffic.");
    expect(sql).toContain("loop API /telemetry");
    expect(sql).toContain("merge_health.lanes.oldest_claim_minutes");
    expect(sql).toContain("public.events");
  });

  it("refuses to snapshot queue state for a historical day", () => {
    expect(sql).toMatch(/v_day <> v_today/);
    expect(sql).toMatch(/only traffic can be backfilled/i);
    expect(sql).toMatch(/range % days exceeds the 90-day backfill cap/i);
  });

  it("keeps the metric prefixes and property list in sync with the reader module", () => {
    expect(ADMIN_DAILY_READERS.queueState.metric).toBe(`${QUEUE_STATE_PREFIX}<state>`);
    expect(ADMIN_DAILY_READERS.oldestClaimAge.metric).toBe(OLDEST_CLAIM_AGE_METRIC);
    expect(ADMIN_DAILY_READERS.propertyTraffic.metric).toBe(`${PROPERTY_TRAFFIC_PREFIX}<domain>`);
    for (const domain of ADMIN_DAILY_PROPERTIES) expect(sql).toContain(`('${domain}')`);
  });
});
