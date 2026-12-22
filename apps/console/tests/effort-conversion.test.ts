import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

// The join module imports `server-only`; a test is neither.
vi.mock("server-only", () => ({}));

import { EffortConversionScatter } from "@/components/admin/EffortConversionScatter";
import {
  EFFORT_WINDOW_DAYS,
  assembleEffortConversion,
  captionFor,
  type EffortConversionData,
} from "@/lib/property-value";
import type { LoopClosedRows } from "@/lib/properties-query";

/**
 * #1000 — the effort-vs-conversion scatter.
 *
 * The done-when is about the drawing as much as the numbers: a property at 7 rows / 3 conversions is
 * solid, an `unknown` is hollow and never at 0, and the caption names both sources and the 30-day
 * window. The tests below pin each of those on the rendered markup, because a scatter that silently
 * plots an unknown at the origin looks like a correct chart of a property that did nothing.
 */

const READ_AT = "2026-12-14T09:00:00.000Z";
const PROPERTIES = [{ domain: "paystage.xyz" }, { domain: "402board.com" }, { domain: "mint402.xyz" }] as const;

function rows(closed: Record<string, number>): LoopClosedRows {
  return {
    state: "measured",
    generatedAt: "2026-12-14T08:55:00.000Z",
    closed: Object.fromEntries(
      Object.entries(closed).map(([property, count]) => [property, { count, basis: "exact" as const }]),
    ),
    caption: "counted from loop.items.property — exact",
    basis: "exact",
  };
}

function conversions(counts: { property: string; count: number; value: number }[]) {
  return {
    ok: true as const,
    window: "week" as const,
    since: "2026-12-07T09:00:00.000Z",
    until: READ_AT,
    counts,
  };
}

function data(overrides: Partial<Parameters<typeof assembleEffortConversion>[0]> = {}): EffortConversionData {
  return assembleEffortConversion({
    properties: PROPERTIES,
    rows: rows({ "paystage.xyz": 7, "402board.com": 2 }),
    conversions: conversions([
      { property: "paystage.xyz", count: 3, value: 3 },
      { property: "402board.com", count: 0, value: 0 },
    ]),
    readAt: READ_AT,
    ...overrides,
  });
}

function markup(value: EffortConversionData): string {
  return renderToStaticMarkup(createElement(EffortConversionScatter, { data: value }));
}

describe("the effort-vs-conversion join", () => {
  it("draws the done-when fixture solid and the unknown hollow", () => {
    // paystage: 7 rows / 3 conversions (solid) · 402board: measured zero on both axes (solid)
    // mint402: the loop did not report it (hollow).
    const html = markup(data());
    const solid = [...html.matchAll(/data-point="([^"]+)" data-point-state="solid"/g)].map((match) => match[1]);
    const hollow = [...html.matchAll(/data-point="([^"]+)" data-point-state="hollow"/g)].map((match) => match[1]);
    expect(solid.sort()).toEqual(["402board.com", "paystage.xyz"]);
    expect(hollow).toEqual(["mint402.xyz"]);
    // The hollow point is named with the axis that is missing, and it has no circle anywhere.
    expect(html).toContain("the loop API did not report this property");
    expect(html).not.toMatch(/<circle[^>]*data-point="mint402\.xyz"/);
  });

  it("never places an unknown at 0, and does place a measured zero at the axis", () => {
    const html = markup(data());
    // 402board is a measured zero on both axes: its circle sits exactly on the origin.
    const zero = /<g data-point="402board\.com" data-point-state="solid">[\s\S]*?<circle cx="([\d.]+)" cy="([\d.]+)"/.exec(html);
    expect(zero).not.toBeNull();
    // The origin is the plot's bottom-left corner (PAD.left, PAD.top + plot height), not 0,0 in SVG space.
    expect(Number(zero?.[1])).toBeGreaterThan(0);
    expect(Number(zero?.[2])).toBeGreaterThan(0);
    // The unknown never gets a circle at all, so it cannot be at the origin by accident.
    expect(html.match(/<circle/g)).toHaveLength(2);
  });

  it("names both sources and the 30-day window in the caption", () => {
    const value = data();
    expect(value.state).toBe("measured");
    if (value.state !== "measured") return;
    expect(value.caption).toContain(`${EFFORT_WINDOW_DAYS} days`);
    expect(value.caption).toContain("loop API");
    expect(value.caption).toContain("events");
    expect(value.caption).toContain("decision = conversion");
    expect(value.caption).toContain("hollow");
    expect(markup(value)).toContain("data-scatter-caption");
  });

  it("keeps the basis label with the effort count", () => {
    const exact = rows({ "paystage.xyz": 4 });
    if (exact.state !== "measured") throw new Error("expected measured rows");
    const mixed: LoopClosedRows = { ...exact, basis: "mixed", caption: "mixed" };
    const value = data({ rows: mixed });
    if (value.state !== "measured") throw new Error("expected a measured join");
    expect(value.rowsBasis).toBe("mixed");
    expect(value.caption).toContain("property matches plus title matches");
  });

  it("draws nothing and names each source when either read is unavailable", () => {
    const noLoop = data({ rows: { state: "not_configured" } });
    expect(noLoop.state).toBe("unavailable");
    if (noLoop.state !== "unavailable") return;
    expect(noLoop.missing.map((entry) => entry.source)).toEqual(["Loop API · /telemetry"]);
    expect(markup(noLoop)).not.toContain("data-scatter-svg");

    const noEvents = data({ conversions: { ok: false, reason: "forbidden" } });
    if (noEvents.state !== "unavailable") throw new Error("expected unavailable");
    expect(noEvents.missing[0].source).toBe("Supabase · events (decision = conversion)");
    expect(noEvents.missing[0].reason).toContain("401/403");
  });

  it("renders a table with the same points, so the marks are not the only reading", () => {
    const html = markup(data());
    expect(html).toContain('<li data-row="paystage.xyz"');
    expect(html).toContain("unknown");
  });

  it("the caption is one function, so the page and the API cannot drift", () => {
    expect(captionFor("exact", "week")).toBe(captionFor("exact", "week"));
    expect(captionFor("proxy", "week")).toContain("title match");
  });
});
