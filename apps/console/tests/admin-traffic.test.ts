import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { TrafficView, describeCount } from "@/components/admin/tabs/TrafficTab";
import { fixtureTraffic } from "@/lib/admin-fixtures";
import {
  NPM_CI_FLOOR_PER_WEEK,
  countExternalCalls,
  countExternalPayers,
  readDownloads,
  summariseChannels,
  summariseDownloads,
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

  it("reads npm's last-week endpoint, maps 404 to never and a failure to unreachable", async () => {
    const calls: string[] = [];
    const fetchImpl = (async (input: string | URL | Request) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      calls.push(url);
      if (url.includes("mcp")) {
        return new Response(JSON.stringify({ downloads: 1650 }), { status: 200 });
      }
      if (url.includes("n8n")) {
        return new Response(JSON.stringify({ error: "not found" }), { status: 404 });
      }
      throw new Error("network down");
    }) as typeof fetch;

    const summary = await readDownloads(fetchImpl, NOW, ["@paystage/mcp", "@paystage/n8n", "@paystage/pass"]);
    expect(calls).toHaveLength(3);
    expect(summary.packages[0]).toMatchObject({ name: "@paystage/mcp", state: "ok", rawWeek: 1650, aboveFloor: 460 });
    expect(summary.packages[1]).toMatchObject({ name: "@paystage/n8n", state: "never", rawWeek: null });
    expect(summary.packages[2]).toMatchObject({ name: "@paystage/pass", state: "unreachable", rawWeek: null });
  });

  it("renders includes our CI on the download figure and every download row, with the floor subtracted", () => {
    const markup = renderToStaticMarkup(createElement(TrafficView, { data: fixtureTraffic() }));
    expect(markup).toContain("includes our CI");
    expect(markup).toContain("above the CI floor");
    // 1650 - 1190 = 460 for @paystage/mcp; the raw 1650 is labelled includes our CI too.
    expect(markup).toContain(">460<");
    expect(markup).toContain("Above CI floor (includes our CI)");
    expect(markup).toContain("1,190/wk");
    // The phrase is printed on the figure label, the panel note and the column header.
    expect(markup.match(/includes our CI/gi)?.length).toBeGreaterThanOrEqual(3);
  });
});
