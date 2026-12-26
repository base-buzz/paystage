import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

// The view's async sibling reaches `server-only`; the pure registry and feed builders do not.
vi.mock("server-only", () => ({}));

import { CompetitorsView } from "@/components/admin/tabs/CompetitorsTab";
import {
  COMPETITOR_CAP,
  CADENCES,
  SURFACES,
  buildCoverage,
  buildFeed,
  loadRegistry,
  safetyCoverage,
  tierCounts,
  validateRegistry,
  type ChangeRow,
} from "@/lib/competitors";
import type { CompetitorsData } from "@/lib/competitors-read";

const NOW = "2026-12-13T18:00:00.000Z";
const REGISTRY = loadRegistry();

function change(overrides: Partial<ChangeRow> = {}): ChangeRow {
  return {
    id: 1,
    competitor_id: "coinbase",
    field: "dependency",
    before: null,
    after: "@x402/core@2.29.0",
    classification: "A",
    evidence_url: "https://www.coinbase.com/developer-platform/products/x402",
    snapshot_sha: "a".repeat(64),
    seen_at: "2026-12-12T09:00:00.000Z",
    ...overrides,
  };
}

function data(rows: ChangeRow[]): CompetitorsData {
  return {
    feed: { state: "ok", value: rows },
    snapshots: { state: "ok", value: { count: 27, asOf: "2026-12-13T10:00:00.000Z" } },
    readAt: NOW,
  };
}

/** A minimal valid competitor, for cap and enum failures that should trip before the network. */
function competitor(index: number, overrides: Record<string, unknown> = {}) {
  return {
    id: `c-${index}`,
    host: `host-${index}.example`,
    name: `Competitor ${index}`,
    tier: 2,
    cadences: ["weekly"],
    owned_by: "facilitator",
    properties: ["facilitator"],
    url: `https://host-${index}.example/`,
    evidence_source: "own",
    evidence_grade: "B",
    active: true,
    ...overrides,
  };
}

describe("the registry is hand-seeded, capped at 30 and keeps three tiers", () => {
  it("ships under the cap with all three tiers and only the three cadences", () => {
    expect(REGISTRY.competitors.length).toBeLessThanOrEqual(COMPETITOR_CAP);
    expect(validateRegistry(REGISTRY)).toEqual([]);
    expect(tierCounts(REGISTRY.competitors)).toEqual({ 1: 9, 2: 7, 3: 11 });

    const cadences = new Set(REGISTRY.competitors.flatMap((competitor) => competitor.cadences));
    expect([...cadences].sort()).toEqual([...CADENCES].sort());

    for (const competitor of REGISTRY.competitors) {
      for (const property of competitor.properties) expect(SURFACES).toContain(property);
      for (const cadence of competitor.cadences) expect(CADENCES).toContain(cadence);
    }
  });

  it("refuses a 31st entry instead of silently trimming the list", () => {
    const over = {
      ...REGISTRY,
      competitors: Array.from({ length: COMPETITOR_CAP + 1 }, (_, index) => competitor(index)),
    };
    expect(validateRegistry(over).join(" ")).toContain(`cap is ${COMPETITOR_CAP}`);
  });

  it("refuses an unknown cadence or property rather than dropping the row", () => {
    const bad = {
      ...REGISTRY,
      competitors: REGISTRY.competitors.map((entry, index) =>
        index === 0 ? { ...entry, cadences: ["hourly"], properties: ["telepathy"] } : entry,
      ),
    };
    const errors = validateRegistry(bad).join(" ");
    expect(errors).toContain("unknown cadence");
    expect(errors).toContain("unknown property");
  });
});

describe("the lead panel is the last week, ordered by consequence", () => {
  it("drops a change older than seven days and keeps the boundary inside", () => {
    const inside = change({ id: 1, seen_at: "2026-12-07T18:00:01.000Z" });
    const outside = change({ id: 2, seen_at: "2026-12-06T17:59:59.000Z" });
    const feed = buildFeed([outside, inside], REGISTRY.competitors, NOW, 7);
    expect(feed.map((row) => row.id)).toEqual([1]);
  });

  it("ranks a fetched integration above a price change even when the price is newer", () => {
    const integration = change({ id: 1, field: "dependency", classification: "A", seen_at: "2026-12-09T09:00:00.000Z" });
    const price = change({ id: 2, field: "pricing", classification: "B", seen_at: "2026-12-12T09:00:00.000Z" });
    const feed = buildFeed([price, integration], REGISTRY.competitors, NOW, 7);
    expect(feed.map((row) => row.field)).toEqual(["dependency", "pricing"]);
  });

  it("renders only the last week in the panel, with evidence, as-of and snapshot sha on every row", () => {
    const markup = renderToStaticMarkup(
      createElement(CompetitorsView, {
        data: data([
          change({ id: 1, seen_at: "2026-12-12T09:00:00.000Z" }),
          change({ id: 2, seen_at: "2026-11-01T09:00:00.000Z" }),
        ]),
      }),
    );
    expect(markup).toContain("Last seven days of changes");
    expect(markup).toContain("12/12/2026");
    expect(markup).not.toContain("1/11/2026");
    expect(markup).toContain('data-snapshot-count="27"');
    expect(markup).toContain('data-snapshot-as-of="2026-12-13T10:00:00.000Z"');
    expect(markup.match(/<tr data-change-id=/g)).toHaveLength(1);
    expect(markup).toContain('href="https://www.coinbase.com/developer-platform/products/x402"');
    expect(markup).toContain('data-snapshot-sha="' + "a".repeat(64) + '"');
    expect(markup).toContain("a".repeat(12));
  });
});

describe("C is stored unverified and never asserted in the row", () => {
  it("marks a third-party change unverified and prints it as a report, not a fact", () => {
    const markup = renderToStaticMarkup(
      createElement(CompetitorsView, {
        data: data([
          change({
            id: 9,
            competitor_id: "foundation-circle",
            field: "membership:Circle",
            before: "not listed",
            after: "listed",
            classification: "C",
            evidence_url: "https://www.linuxfoundation.org/press/x402",
          }),
        ]),
      }),
    );
    expect(markup).toContain('data-asserted="false"');
    expect(markup).toContain('data-unverified="true"');
    expect(markup).toContain("third party reports");
    expect(markup).toContain("unverified, not asserted");
    expect(markup).toContain("C — third party");
    expect(markup).toContain("unverified");
    // The asserted grammar ("membership:Circle: not listed → listed") must not be the only sentence.
    expect(markup).not.toMatch(/<span data-asserted="true">membership:Circle/);
  });

  it("keeps an A-grade change asserted, so the C label is discriminating", () => {
    const markup = renderToStaticMarkup(createElement(CompetitorsView, { data: data([change()]) }));
    expect(markup).toContain('data-asserted="true"');
    expect(markup).not.toContain("third party reports");
  });
});

describe("Coinbase's rail pressure and safety coverage are separate columns", () => {
  it("shows four rail surfaces and no safety layer, never one merged overlap number", () => {
    const coinbase = REGISTRY.competitors.find((entry) => entry.id === "coinbase");
    expect(coinbase).toBeDefined();
    expect(coinbase?.properties).toEqual(["facilitator", "spec", "bazaar", "cdp"]);
    expect(coinbase && safetyCoverage(coinbase)).toBe("none");

    const markup = renderToStaticMarkup(createElement(CompetitorsView, { data: data([]) }));
    expect(markup).toContain('data-competitor-id="coinbase"');
    expect(markup).toContain('data-rail-pressure="4"');
    expect(markup).toContain('data-safety-coverage="none"');
    expect(markup).toContain("Rail pressure");
    expect(markup).toContain("Safety coverage");
  });

  it("counts safety as its own coverage, not as extra rail pressure", () => {
    const trust = REGISTRY.competitors.find((entry) => entry.id === "x402-trust");
    expect(trust).toBeDefined();
    const row = buildCoverage([trust!])[0];
    expect(row.railPressure).toBe(1);
    expect(row.safetyCoverage).toBe("safety layer");
  });
});
