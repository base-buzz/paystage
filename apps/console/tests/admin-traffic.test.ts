import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { TrafficView, describeCount } from "@/components/admin/tabs/TrafficTab";
import { fixtureTraffic } from "@/lib/admin-fixtures";
import {
  NPM_CI_FLOOR_PER_WEEK,
  classifyVersion,
  countExternalCalls,
  countExternalPayers,
  readDownloads,
  summariseChannels,
  summariseDownloads,
  summariseVersions,
  subtractCiFloor,
  type TrafficEventRow,
} from "@/lib/admin-traffic";

const NOW = Date.parse("2026-12-14T09:00:00Z");

function event(overrides: Partial<TrafficEventRow> = {}): TrafficEventRow {
  return {
    ts: "2026-12-14T08:00:00.000Z",
    source: "unknown-agent",
    client_package: "@paystage/mcp",
    payer: "0x1111111111111111111111111111111111111111",
    channel: "x402scan",
    ...overrides,
  };
}

describe("external traffic follows the founder-dashboard contract", () => {
  it("counts unknown-agent calls with a client package, never our labels or operator-agent", () => {
    const rows = [
      event(),
      event({ payer: "0x2222222222222222222222222222222222222222" }),
      event({ client_package: null }),
      event({ source: "dev-loadgen" }),
      event({ source: "our-probe" }),
      event({ source: "operator-agent" }),
      event({ source: "test" }),
      event({ source: "real" }),
    ];
    expect(countExternalCalls(rows)).toBe(3); // both unknown-agent + legacy real rows, each with a package
    expect(countExternalPayers(rows)).toBe(2);
  });

  it("keeps the unknown channel row instead of dropping it", () => {
    const counts = summariseChannels([event({ channel: "x402scan" }), event({ channel: null }), event({ channel: "" })]);
    expect(counts.known).toEqual([{ channel: "x402scan", count: 1, latest: "2026-12-14T08:00:00.000Z" }]);
    expect(counts.unknown.count).toBe(2);
    expect(counts.total).toBe(3);
    expect(counts.provenance["unknown-agent"]).toBe(3);
  });
});

describe("0 and never are different words", () => {
  it("describeCount distinguishes a measured zero from never recorded", () => {
    const zero = describeCount(0, true, "external call", "external calls");
    const never = describeCount(0, false, "external call", "external calls");
    expect(zero).toMatchObject({ value: "0", state: "zero" });
    expect(never).toMatchObject({ value: "never", state: "never" });
    expect(zero.label).not.toBe(never.label);
    expect(never.label).toContain("never — no external call has ever been recorded");
  });

  it("renders a zero window as 0 and an empty history as never", () => {
    const base = fixtureTraffic();
    const zero = { ...base, externalCalls: 0, externalPayers: 0, ever: { events: true, externalCalls: true, externalPayers: true } };
    const zeroMarkup = renderToStaticMarkup(createElement(TrafficView, { data: zero }));
    expect(zeroMarkup).toContain('data-count-state="zero"');
    expect(zeroMarkup).toContain('data-value="0"');
    expect(zeroMarkup).not.toContain('data-count-state="never"');

    const never = {
      ...base,
      externalCalls: 0,
      externalPayers: 0,
      ever: { events: true, externalCalls: false, externalPayers: false },
    };
    const neverMarkup = renderToStaticMarkup(createElement(TrafficView, { data: never }));
    expect(neverMarkup).toContain('data-count-state="never"');
    expect(neverMarkup).toContain('data-value="never"');
    expect(neverMarkup).toContain("never — no external call has ever been recorded");
  });
});

describe("npm downloads subtract the CI floor and say includes our CI", () => {
  it("subtracts the floor per package and clamps at zero", () => {
    expect(NPM_CI_FLOOR_PER_WEEK).toBe(1190);
    expect(subtractCiFloor(1650)).toBe(460);
    expect(subtractCiFloor(1190)).toBe(0);
    expect(subtractCiFloor(500)).toBe(0);

    const summary = summariseDownloads(
      [
        { name: "@paystage/mcp", state: "ok", rawWeek: 1650 },
        { name: "@paystage/x402-guard", state: "ok", rawWeek: 1190 },
        { name: "@paystage/ai-sdk", state: "ok", rawWeek: 1240 },
        { name: "@paystage/n8n", state: "never", rawWeek: null },
        { name: "@paystage/pass", state: "unreachable", rawWeek: null },
      ],
      new Date(NOW).toISOString(),
    );
    expect(summary.floorPerWeek).toBe(1190);
    expect(summary.totalRaw).toBe(4080);
    expect(summary.totalAboveFloor).toBe(510);
    expect(summary.measured).toBe(3);
    expect(summary.never).toBe(1);
    expect(summary.unreachable).toBe(1);
    expect(summary.packages.find((pkg) => pkg.name === "@paystage/n8n")).toMatchObject({ state: "never", aboveFloor: null });
  });

  it("reads npm's versions and range last-week endpoints, maps 404 to never and a failure to unreachable", async () => {
    const calls: string[] = [];
    const fetchImpl = (async (input: string | URL | Request) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      calls.push(url);
      if (url.includes("mcp")) {
        if (url.includes("/versions/")) {
          return new Response(
            JSON.stringify({
              package: "@paystage/mcp",
              downloads: {
                "1.0.0": 800,
                "1.1.0-canary.4": 700,
                "0.0.0-stage": 120,
                "0.9.0-rc.1": 30,
              },
            }),
            { status: 200 },
          );
        }
        return new Response(
          JSON.stringify({
            package: "@paystage/mcp",
            start: "2026-12-08",
            end: "2026-12-14",
            downloads: [
              { day: "2026-12-08", downloads: 700 },
              { day: "2026-12-09", downloads: 950 },
            ],
          }),
          { status: 200 },
        );
      }
      if (url.includes("n8n")) {
        return new Response(JSON.stringify({ error: "not found" }), { status: 404 });
      }
      throw new Error("network down");
    }) as typeof fetch;

    const summary = await readDownloads(fetchImpl, NOW, ["@paystage/mcp", "@paystage/n8n", "@paystage/pass"]);
    expect(calls).toHaveLength(6); // two endpoints per package
    expect(calls.some((url) => url.includes("/versions/%40paystage%2Fmcp/last-week"))).toBe(true);
    expect(calls.some((url) => url.includes("/downloads/range/last-week/%40paystage%2Fmcp"))).toBe(true);
    expect(summary.packages[0]).toMatchObject({
      name: "@paystage/mcp",
      state: "ok",
      rawWeek: 1650,
      aboveFloor: 460,
      versions: { stable: 800, canary: 700, stage: 120, other: 30 },
      daily: [
        { day: "2026-12-08", downloads: 700 },
        { day: "2026-12-09", downloads: 950 },
      ],
    });
    expect(summary.packages[1]).toMatchObject({ name: "@paystage/n8n", state: "never", rawWeek: null, versions: null, daily: null });
    expect(summary.packages[2]).toMatchObject({ name: "@paystage/pass", state: "unreachable", rawWeek: null, versions: null, daily: null });
    expect(summary.versionTotals).toEqual({ stable: 800, canary: 700, stage: 120, other: 30 });
    expect(summary.dailyTotals).toEqual([
      { day: "2026-12-08", downloads: 700 },
      { day: "2026-12-09", downloads: 950 },
    ]);
  });

  it("treats a malformed npm body as unreachable, never zero", async () => {
    const fetchImpl = (async (input: string | URL | Request) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes("/versions/")) {
        return new Response(JSON.stringify({ downloads: { "1.0.0": "not-a-number" } }), { status: 200 });
      }
      return new Response(
        JSON.stringify({ downloads: [{ day: "2026-12-08", downloads: 5 }] }),
        { status: 200 },
      );
    }) as typeof fetch;
    const summary = await readDownloads(fetchImpl, NOW, ["@paystage/mcp"]);
    expect(summary.packages[0]).toMatchObject({ state: "unreachable", rawWeek: null, versions: null, daily: null });
    expect(summary.measured).toBe(0);
    expect(summary.totalRaw).toBeNull();
  });

  it("classifies stable, canary, stage and any other prerelease without folding it into stable", () => {
    expect(classifyVersion("1.2.3")).toBe("stable");
    expect(classifyVersion("0.8.19-canary.109")).toBe("canary");
    expect(classifyVersion("0.0.0-stage")).toBe("stage");
    expect(classifyVersion("1.0.0-stage.1")).toBe("stage");
    expect(classifyVersion("1.0.0-rc.1")).toBe("other");
    expect(summariseVersions({ "1.0.0": 10, "1.1.0-canary.2": 20, "2.0.0-stage": 5, "2.0.0-beta.1": 3 })).toEqual({
      stable: 10,
      canary: 20,
      stage: 5,
      other: 3,
    });
  });

  it("splits the fixture downloads by version class and by day, summing to the raw week", () => {
    const downloads = fixtureTraffic().downloads;
    const totals = downloads.versionTotals;
    expect(totals).not.toBeNull();
    const classSum = (totals?.stable ?? 0) + (totals?.canary ?? 0) + (totals?.stage ?? 0) + (totals?.other ?? 0);
    expect(classSum).toBe(downloads.totalRaw);
    expect(downloads.dailyTotals).toHaveLength(7);
    expect(downloads.dailyTotals.reduce((sum, point) => sum + point.downloads, 0)).toBe(downloads.totalRaw);
    expect(downloads).toMatchObject({ versionsMeasured: downloads.measured, dailyMeasured: downloads.measured });

    const markup = renderToStaticMarkup(createElement(TrafficView, { data: fixtureTraffic() }));
    expect(markup).toContain("data-panel=\"traffic-downloads-daily\"");
    expect(markup).toContain("raw downloads last week (includes our CI; sum of the classes)");
    expect(markup).toContain("Stable");
    expect(markup).toContain("Canary");
    expect(markup).toContain("Stage");
    expect(markup).toContain("2026-12-08");
    expect(markup).toContain("2026-12-14");
    expect(markup).toContain("includes our CI");
    expect(markup).toContain("above the CI floor");
    // 1650 - 1190 = 460 for @paystage/mcp; the raw 1650 is labelled includes our CI too.
    expect(markup).toContain(">460<");
    expect(markup).toContain("Above CI floor");
    expect(markup).toContain("1,190/wk");
    // The phrase is printed on the figure label, the panel note and the column header.
    expect(markup.match(/includes our CI/gi)?.length).toBeGreaterThanOrEqual(3);
  });
});

describe("the 24h traffic series is keyed hourly from events", () => {
  it("puts each event in the whole UTC hour it happened in, oldest first, and keeps the total", async () => {
    const { summariseTrafficDaily } = await import("@/lib/admin-traffic");
    const now = Date.parse("2026-12-21T04:18:00Z");
    const rows: TrafficEventRow[] = [
      event({ ts: "2026-12-20T04:59:00Z" }), // outside the 24h window (before 04:18 yesterday)
      event({ ts: "2026-12-20T05:00:00Z" }), // first bucket's start
      event({ ts: "2026-12-21T03:05:00Z", source: "our-probe", tool: "intel402.x" }),
      event({ ts: "2026-12-21T03:55:00Z", source: "operator-agent" }),
      event({ ts: "2026-12-21T04:18:00Z" }), // the hour in progress
      event({ ts: "2026-12-21T04:59:59Z" }),
    ];
    const daily = summariseTrafficDaily(rows, "24h", now);
    expect(daily).toHaveLength(24);
    expect(daily[0].key).toBe("2026-12-20 05:00 UTC");
    expect(daily[23].key).toBe("2026-12-21 04:00 UTC");
    // Every key is an hour boundary, and labels are UTC.
    for (const point of daily) expect(point.key).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:00 UTC$/);
    // The rows land in their own hours, not a rolling window from `now`.
    expect(daily[0].total).toBe(1);
    expect(daily.find((p) => p.key === "2026-12-21 03:00 UTC")?.total).toBe(2);
    expect(daily[23].total).toBe(2);
    expect(daily.reduce((sum, p) => sum + p.total, 0)).toBe(5);
    // Provenance and property splits are the same rows, bucketed the same way.
    const three = daily.find((p) => p.key === "2026-12-21 03:00 UTC")!;
    expect(three.bySource["our-probe"]).toBe(1);
    expect(three.bySource["operator-agent"]).toBe(1);
    expect(three.byProperty["intel402.xyz"]).toBe(1);
  });

  it("is not shifted by a non-hour-boundary read time: the same event lands in one bucket", async () => {
    const { summariseTrafficDaily } = await import("@/lib/admin-traffic");
    const rows: TrafficEventRow[] = [event({ ts: "2026-12-21T02:30:00Z" })];
    const a = summariseTrafficDaily(rows, "24h", Date.parse("2026-12-21T04:00:01Z"));
    const b = summariseTrafficDaily(rows, "24h", Date.parse("2026-12-21T04:59:59Z"));
    const keyOf = (daily: ReturnType<typeof summariseTrafficDaily>) => daily.find((p) => p.total > 0)?.key;
    expect(keyOf(a)).toBe("2026-12-21 02:00 UTC");
    expect(keyOf(b)).toBe("2026-12-21 02:00 UTC");
  });
});
