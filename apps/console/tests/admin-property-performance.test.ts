import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const supabase = vi.hoisted(() => ({ selectRowsStrict: vi.fn(), countRows: vi.fn() }));
vi.mock("@/lib/supabase", () => ({
  selectRowsStrict: supabase.selectRowsStrict,
  countRows: supabase.countRows,
}));

const trafficRead = vi.hoisted(() => ({ readTraffic: vi.fn() }));
vi.mock("@/lib/admin-traffic", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/admin-traffic")>();
  return { ...actual, readTraffic: trafficRead.readTraffic };
});

import { PropertiesView } from "@/components/admin/tabs/PropertiesTab";
import { fixturePropertyPerformance, fixtureTraffic } from "@/lib/admin-fixtures";
import { formatNzt } from "@/lib/admin-format";
import {
  PROPERTY_PERFORMANCE_IDS,
  asOfProblemsFromMarkup,
  assertPropertyRowsCarryAsOf,
  boardRow,
  intel402Row,
  mint402Row,
  paystageRow,
  propertyRowProblems,
  pumpRow,
  readPropertyPerformance,
  vouchguardRow,
  type PropertyPerformanceData,
  type PropertyPerformanceRow,
} from "@/lib/property-performance";

/**
 * #1175 — the property performance tab.
 *
 * The acceptance is about absence as much as presence: every row has an as-of, an uninstrumented
 * field says `not measured`, a property with no measured number says `no measurement` and never
 * `0`, and the total line names what its coverage counts.
 */

const READ_AT = "2026-12-14T09:00:00.000Z";
const NOW = Date.parse(READ_AT);

function rowsOf(data: PropertyPerformanceData = fixturePropertyPerformance()): Record<string, string> {
  const html = renderToStaticMarkup(createElement(PropertiesView, { data }));
  const rows = [...html.matchAll(/<li\b[^>]*data-property="([^"]+)"[^>]*>[\s\S]*?<\/li>/g)];
  return Object.fromEntries(rows.map((match) => [match[1], match[0]]));
}

function row(domain: string, data: PropertyPerformanceData = fixturePropertyPerformance()): string {
  const markup = renderToStaticMarkup(createElement(PropertiesView, { data }));
  const match = new RegExp(`<li\\b[^>]*data-property="${domain}"[^>]*>[\\s\\S]*?<\\/li>`).exec(markup);
  if (!match) throw new Error(`no row for ${domain}`);
  return match[0];
}

describe("the six property rows", () => {
  it("renders every property in the row design's order, once each", () => {
    const data = fixturePropertyPerformance();
    expect(data.rows.map((entry) => entry.domain)).toEqual([...PROPERTY_PERFORMANCE_IDS]);
    expect(data.rows).toHaveLength(6);
    const html = renderToStaticMarkup(createElement(PropertiesView, { data }));
    for (const domain of PROPERTY_PERFORMANCE_IDS) expect(html).toContain(`data-property="${domain}"`);
    expect(html.match(/<li\b[^>]*data-property=/g)).toHaveLength(6);
  });

  it("gives every row its as-of, visibly and as a data attribute", () => {
    const data = fixturePropertyPerformance();
    expect(propertyRowProblems(data.rows)).toEqual([]);
    const html = renderToStaticMarkup(createElement(PropertiesView, { data }));
    expect(asOfProblemsFromMarkup(html)).toEqual([]);
    for (const entry of data.rows) {
      expect(entry.asOf, `${entry.domain} has no as-of`).toMatch(/^\d{4}-\d{2}-\d{2}T/);
      const chunk = row(entry.domain, data);
      expect(chunk).toContain(`data-as-of="${entry.asOf}"`);
      expect(chunk).toContain(formatNzt(entry.asOf));
      expect(chunk).toContain("as of");
    }
  });

  it("links each row once to the property's own screen, never to another admin page", () => {
    const data = fixturePropertyPerformance();
    for (const entry of data.rows) {
      const chunk = row(entry.domain, data);
      const anchors = [...chunk.matchAll(/<a\b[^>]*href="([^"]+)"/g)].map((match) => match[1]);
      expect(anchors, `${entry.domain} link count`).toEqual([`https://${entry.domain}/`]);
    }
  });

  it("names the total line and what it counts", () => {
    const data = fixturePropertyPerformance();
    const html = renderToStaticMarkup(createElement(PropertiesView, { data }));
    expect(data.coverageLine).toBe("5 of 6 properties instrumented");
    expect(html).toContain("5 of 6 properties instrumented");
    expect(html).toContain('data-property-coverage="5/6"');
    expect(html).toContain("1 with no measurement");
    expect(data.instrumented).toBe(5);
    expect(data.total).toBe(6);
  });
});

describe("`not measured` and `no measurement` are different from 0", () => {
  it("shows not measured for uninstrumented fields and no measurement for the pump", () => {
    const data = fixturePropertyPerformance();
    const pump = data.rows.find((entry) => entry.domain === "the402pump.fun")!;
    expect(pump.instrumented).toBe(false);
    expect(pump.metrics.find((metric) => metric.id === "endpoints_launched")).toMatchObject({
      state: "not_measured",
      value: null,
    });
    expect(pump.metrics.find((metric) => metric.id === "season_state")).toMatchObject({
      state: "measured",
      numeric: false,
    });

    const pumpHtml = row("the402pump.fun", data);
    expect(pumpHtml).toContain("no measurement");
    expect(pumpHtml).toContain("not measured");
    expect(pumpHtml).toContain("Season 1 · ended");
    expect(pumpHtml).not.toContain('data-metric-state="measured" data-metric-numeric="true"');
    // The row is not allowed to show a fabricated 0 for the uninstrumented launch count.
    expect(pumpHtml).not.toMatch(/>\s*0\s*</);
  });

  it("shows passes used as not measured while passes issued is measured", () => {
    const vouch = fixturePropertyPerformance().rows.find((entry) => entry.domain === "vouchguard.app")!;
    expect(vouch.instrumented).toBe(true);
    expect(vouch.metrics.find((metric) => metric.id === "passes_issued")).toMatchObject({
      state: "measured",
      value: "3",
    });
    expect(vouch.metrics.find((metric) => metric.id === "passes_used")).toMatchObject({
      state: "not_measured",
      value: null,
    });
    const html = row("vouchguard.app");
    expect(html).toContain("passes issued");
    expect(html).toContain("passes used");
    expect(html).toContain("not measured");
  });

  it("keeps a measured zero distinct from an unread source", () => {
    const zero = vouchguardRow(
      READ_AT,
      { ok: true, count: 0 },
      { ok: true, rows: [] },
    );
    expect(zero.instrumented).toBe(true);
    expect(zero.metrics.find((metric) => metric.id === "passes_issued")).toMatchObject({
      state: "measured",
      value: "0",
    });

    const failed = intel402Row(READ_AT, { ok: false, reason: "no_service_key" });
    expect(failed.instrumented).toBe(false);
    expect(failed.metrics.every((metric) => metric.state === "not_measured")).toBe(true);
    expect(failed.metrics.every((metric) => metric.value === null)).toBe(true);

    const failedData: PropertyPerformanceData = {
      readAt: READ_AT,
      rows: [
        boardRow(READ_AT),
        paystageRow(READ_AT, null, { ok: false, reason: "no_service_key" }),
        failed,
        pumpRow(READ_AT, NOW),
        mint402Row(READ_AT, { ok: false, reason: "no_service_key" }, { ok: false, reason: "no_service_key" }),
        vouchguardRow(READ_AT, { ok: false, reason: "no_service_key" }, { ok: false, reason: "no_service_key" }),
      ],
      instrumented: 1,
      total: 6,
      measuredNumbers: 2,
      notMeasuredFields: 9,
      coverageLine: "1 of 6 properties instrumented",
    };
    const html = renderToStaticMarkup(createElement(PropertiesView, { data: failedData }));
    expect(html).toContain("needs a service key");
    expect(html).toContain("no measurement");
    expect(html).not.toContain('data-value="0"');
  });
});

describe("the as-of guard", () => {
  it("fails when a property row has no as-of, in the data and in the rendered markup", () => {
    const data = fixturePropertyPerformance();
    const brokenRow: PropertyPerformanceRow = { ...data.rows[0]!, asOf: "" };
    expect(propertyRowProblems([brokenRow])).toEqual(["402board.com: rendered without an as-of"]);
    expect(() => assertPropertyRowsCarryAsOf([brokenRow])).toThrow(/without an as-of/);
    expect(() =>
      renderToStaticMarkup(
        createElement(PropertiesView, { data: { ...data, rows: [brokenRow, ...data.rows.slice(1)] } }),
      ),
    ).toThrow(/without an as-of/);

    // A row rendered without `data-as-of` fails the HTML contract even if the data shape is bypassed.
    const good = renderToStaticMarkup(createElement(PropertiesView, { data }));
    expect(asOfProblemsFromMarkup(good)).toEqual([]);
    expect(
      asOfProblemsFromMarkup('<li data-property="402board.com">402board.com</li>', ["402board.com"]),
    ).toEqual(["402board.com: rendered without an as-of"]);
  });

  it("fails when a measured field loses its as-of", () => {
    const rowWithBadMetric: PropertyPerformanceRow = {
      ...boardRow(READ_AT),
      metrics: boardRow(READ_AT).metrics.map((metric, index) =>
        index === 0 ? { ...metric, asOf: "" } : metric,
      ),
    };
    expect(propertyRowProblems([rowWithBadMetric])).toContain("402board.com/sellers: measured value without an as-of");
  });
});

describe("the live reader maps the real sources without silently inventing numbers", () => {
  beforeEach(() => {
    supabase.selectRowsStrict.mockReset();
    supabase.countRows.mockReset();
    trafficRead.readTraffic.mockReset();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("reads every source and reports the measured numbers", async () => {
    trafficRead.readTraffic.mockResolvedValue(fixtureTraffic());
    supabase.selectRowsStrict.mockImplementation(async (table: string) => {
      if (table === "faucet_drips") {
        return {
          ok: true,
          rows: [
            { created_at: "2026-12-14T08:00:00.000Z" },
            { created_at: "2026-12-13T10:00:00.000Z" },
          ],
        };
      }
      if (table === "vouchguard_passes") return { ok: true, rows: [{ created_at: "2026-12-14T06:40:00.000Z" }] };
      if (table === "events") {
        return {
          ok: true,
          rows: [
            { ts: "2026-12-14T08:40:00.000Z", tool: "intel402/seller", decision: "settled", amount_usdc: 0.2 },
            { ts: "2026-12-14T08:30:00.000Z", tool: "intel402/seller", decision: "pay", amount_usdc: null },
            { ts: "2026-12-14T08:20:00.000Z", tool: "x402_guard", decision: "settled", amount_usdc: 10 },
            { ts: "2026-12-14T08:10:00.000Z", tool: "intel402.seller", decision: "answered", amount_usdc: null },
          ],
        };
      }
      if (table === "mint_requests") return { ok: true, rows: [{ created_at: "2026-12-14T02:07:32.719Z" }] };
      return { ok: false, reason: "unreachable" };
    });
    supabase.countRows.mockImplementation(async (table: string) => {
      if (table === "vouchguard_passes") return { ok: true, count: 3 };
      if (table === "mint_requests") return { ok: true, count: 1 };
      return { ok: false, reason: "unreachable" };
    });

    const data = await readPropertyPerformance(NOW);
    const byDomain = Object.fromEntries(data.rows.map((entry) => [entry.domain, entry]));
    expect(byDomain["402board.com"].metrics.map((metric) => metric.id)).toEqual(["sellers", "addressable"]);
    expect(byDomain["paystage.xyz"].metrics.find((metric) => metric.id === "faucet_drips")).toMatchObject({
      state: "measured",
      value: "2",
    });
    expect(byDomain["vouchguard.app"].metrics.find((metric) => metric.id === "passes_issued")).toMatchObject({
      state: "measured",
      value: "3",
    });
    expect(byDomain["intel402.xyz"].metrics.find((metric) => metric.id === "paid_calls")).toMatchObject({
      state: "measured",
      value: "2",
    });
    expect(byDomain["intel402.xyz"].metrics.find((metric) => metric.id === "revenue")).toMatchObject({
      state: "measured",
      value: "$0.20",
    });
    expect(byDomain["mint402.xyz"].metrics.find((metric) => metric.id === "listings")).toMatchObject({
      state: "measured",
      value: "1",
    });
    expect(byDomain["the402pump.fun"].instrumented).toBe(false);
    expect(data.coverageLine).toBe("5 of 6 properties instrumented");
    expect(propertyRowProblems(data.rows)).toEqual([]);
  });

  it("renders no measurement and never 0 when every source fails", async () => {
    trafficRead.readTraffic.mockRejectedValue(new Error("offline"));
    supabase.selectRowsStrict.mockResolvedValue({ ok: false, reason: "no_service_key" });
    supabase.countRows.mockResolvedValue({ ok: false, reason: "no_service_key" });

    const data = await readPropertyPerformance(NOW);
    expect(data.instrumented).toBe(1); // 402board.com comes from the committed sweep
    expect(data.coverageLine).toBe("1 of 6 properties instrumented");
    const html = renderToStaticMarkup(createElement(PropertiesView, { data }));
    expect(html).toContain("no measurement");
    expect(html).toContain("not measured");
    expect(html).toContain("needs a service key");
    expect(asOfProblemsFromMarkup(html)).toEqual([]);
  });
});
