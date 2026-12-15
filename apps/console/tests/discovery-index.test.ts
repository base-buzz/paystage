import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { DiscoveryIndexScale } from "@/components/board-site/DiscoveryIndexScale";
import {
  DISCOVERY_INDEXES,
  formatDiscoveryCount,
  hostUnitSentence,
  indexTotalLine,
  ourHostCount,
  readDiscoveryIndexes,
  resourcesPerHost,
  threeUnitsSentence,
  type DiscoveryIndexEntry,
} from "@/lib/discovery-index";

/**
 * #1284 — the discovery-index scale beside our host count.
 *
 * The board states the unit it counts (host listings / hostnames), shows the two public discovery
 * index totals with their dates and URLs, and says the three numbers are three units rather than
 * a contradiction. None of the numbers is merged into a "market size", and the host count is never
 * presented as the population of x402.
 */
function textOf(markup: string): string {
  return markup
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, " ")
    .trim();
}

describe("#1284 the committed discovery-index artefact", () => {
  it("carries both public indexes with a total, unit, date and URL", () => {
    const record = readDiscoveryIndexes();
    expect(record.indexes.map((entry) => entry.id)).toEqual(["cdp", "circle"]);
    for (const entry of record.indexes) {
      expect(Number.isInteger(entry.total) && entry.total > 0).toBe(true);
      expect(entry.unit).toBe("resources");
      expect(entry.url).toMatch(/^https:\/\/api\./);
      expect(entry.url).toMatch(/\/discovery\/resources$/);
      expect(Number.isNaN(Date.parse(entry.fetchedAt))).toBe(false);
    }
    expect(DISCOVERY_INDEXES.find((entry) => entry.id === "cdp")?.total).toBe(51_147);
    expect(DISCOVERY_INDEXES.find((entry) => entry.id === "circle")?.total).toBe(3_857);
    expect(DISCOVERY_INDEXES.find((entry) => entry.id === "cdp")?.url).toBe(
      "https://api.cdp.coinbase.com/platform/v2/x402/discovery/resources",
    );
    expect(DISCOVERY_INDEXES.find((entry) => entry.id === "circle")?.url).toBe(
      "https://api.circle.com/v2/x402/discovery/resources",
    );
  });

  it("refuses an artefact that loses a total, a date or a URL instead of rendering a blank", () => {
    const base = readDiscoveryIndexes();
    expect(() => readDiscoveryIndexes({ ...base, indexes: base.indexes.slice(0, 1) })).toThrow();
    expect(() =>
      readDiscoveryIndexes({
        ...base,
        indexes: base.indexes.map((entry) => ({ ...entry, url: "" })),
      }),
    ).toThrow();
    expect(() =>
      readDiscoveryIndexes({
        ...base,
        indexes: base.indexes.map((entry) => ({ ...entry, fetchedAt: "" })),
      }),
    ).toThrow();
  });
});

describe("#1284 our Figure is host listings and the scale renders three units", () => {
  it("states the unit, the host count, both index totals, their dates and URLs", () => {
    const host = ourHostCount();
    expect(host.unit).toBe("host listings");
    expect(host.count).toBe(5_705);
    expect(hostUnitSentence(host)).toContain("host listing (a hostname)");
    expect(hostUnitSentence(host)).toContain("5,705 host listings");
    expect(hostUnitSentence(host)).not.toMatch(/5,705 sellers/i);

    const html = renderToStaticMarkup(createElement(DiscoveryIndexScale));
    const text = textOf(html);
    expect(html).toContain("data-discovery-index-scale");
    expect(text).toContain("5,705 host listings");
    expect(text).toContain("51,147 resources");
    expect(text).toContain("3,857 resources");
    expect(text).toContain("fetched 2026-12-15");
    expect(text).toContain("https://api.cdp.coinbase.com/platform/v2/x402/discovery/resources");
    expect(text).toContain("https://api.circle.com/v2/x402/discovery/resources");
    expect(text).toContain("capture 2026-12-01");
    expect(text).toContain("reads pagination.total");
  });

  it("says the three numbers are three units, not a contradiction, and are not the population of x402", () => {
    const sentence = threeUnitsSentence();
    expect(sentence).toContain("three different units, not three estimates of one thing");
    expect(sentence).toContain("resources");
    expect(sentence).toContain("host listings");
    expect(sentence).toContain("not the population of x402");
    expect(sentence).toContain('"market size"');
    expect(resourcesPerHost(DISCOVERY_INDEXES[0])).toBe(9);

    const text = textOf(renderToStaticMarkup(createElement(DiscoveryIndexScale)));
    expect(text).toContain("three different units, not three estimates of one thing");
    expect(text).toContain("not the population of x402");
    expect(text).not.toMatch(/5,705[- ]host market/i);
    expect(text).not.toMatch(/5,705[^.]{0,40}sellers/i);
  });

  it("never merges the counts into one market-size total", () => {
    const host = ourHostCount();
    const text = textOf(renderToStaticMarkup(createElement(DiscoveryIndexScale)));
    const indexSum = DISCOVERY_INDEXES.reduce((sum, entry) => sum + entry.total, 0);
    const grandSum = indexSum + host.count;
    expect(text).not.toContain(formatDiscoveryCount(indexSum));
    expect(text).not.toContain(formatDiscoveryCount(grandSum));
  });

  it("derives every number from props, so a new capture cannot keep stale copy", () => {
    const host = { count: 12, unit: "host listings" as const, captureDate: "2027-01-01", generatedDate: "2027-01-01" };
    const indexes: DiscoveryIndexEntry[] = [
      {
        id: "cdp",
        name: "CDP test index",
        url: "https://api.example.test/cdp/discovery/resources",
        unit: "resources",
        quote: "pagination.total",
        total: 99,
        fetchedAt: "2027-01-02T00:00:00Z",
      },
      {
        id: "circle",
        name: "Circle test index",
        url: "https://api.example.test/circle/discovery/resources",
        unit: "resources",
        quote: "pagination.total",
        total: 33,
        fetchedAt: "2027-01-02T00:00:00Z",
      },
    ];
    const text = textOf(renderToStaticMarkup(createElement(DiscoveryIndexScale, { host, indexes })));
    expect(text).toContain("12 host listings");
    expect(text).toContain("99 resources");
    expect(text).toContain("33 resources");
    expect(text).toContain("fetched 2027-01-02");
    expect(text).not.toContain("5,705");
    expect(text).not.toContain("51,147");
  });

  it("keeps the index line with date and URL for surfaces that render text only", () => {
    const entry = DISCOVERY_INDEXES[0];
    const line = indexTotalLine(entry);
    expect(line).toContain("51,147 resources");
    expect(line).toContain("fetched 2026-12-15");
    expect(line).toContain(entry.url);
    expect(line).toContain("51,046");
  });
});
