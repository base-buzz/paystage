import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { DiscoveryIndexPanel } from "@/components/board-site/DiscoveryIndexPanel";
import {
  DISCOVERY_INDEX,
  discoveryFetchDate,
  discoveryIndexRows,
  discoveryOverlapSentence,
  formatDiscoveryCount,
  discoveryIndexScaleSentence,
} from "@/lib/discovery-index";
import { marketCounts } from "@/lib/listings";

const html = renderToStaticMarkup(createElement(DiscoveryIndexPanel));

/**
 * #1286: the board publishes the two public discovery indexes with three units named — resources,
 * distinct hosts, distinct payees — beside the index totals and our census count, dated.
 */
describe("the discovery-index panel", () => {
  it("renders both indexes with their report and their fetch date", () => {
    expect(html).toContain("The discovery indexes");
    expect(html).toContain("Coinbase CDP");
    expect(html).toContain("Circle");
    expect(html).toContain(discoveryFetchDate());
    expect(html).toContain(DISCOVERY_INDEX.indexes.cdp.url);
    expect(html).toContain(DISCOVERY_INDEX.indexes.circle.url);
  });

  it("shows resources, hosts and payees as three separate counts derived from the artefact", () => {
    for (const row of discoveryIndexRows()) {
      expect(html).toContain(formatDiscoveryCount(row.resources));
      expect(html).toContain(formatDiscoveryCount(row.hosts));
      expect(html).toContain(formatDiscoveryCount(row.payees));
      expect(html).toContain(formatDiscoveryCount(row.reportedTotal));
      expect(html).toContain(discoveryOverlapSentence(row));
    }
  });

  it("places the index totals beside our census counts and names the census dates", () => {
    expect(html).toContain("Our census hosts");
    expect(html).toContain(formatDiscoveryCount(DISCOVERY_INDEX.census.hosts));
    expect(html).toContain("Our census payees");
    expect(html).toContain(formatDiscoveryCount(DISCOVERY_INDEX.census.payees));
    expect(html).toContain(DISCOVERY_INDEX.census.hostAt ?? DISCOVERY_INDEX.census.at);
    expect(html).toContain(DISCOVERY_INDEX.census.payeeAt ?? DISCOVERY_INDEX.census.at);
  });

  it("states the overlap with the census and says the three units are never merged", () => {
    expect(html).toContain("Overlap with our census");
    expect(html).toContain(
      `${formatDiscoveryCount(DISCOVERY_INDEX.indexes.cdp.overlap.hostsInCensus)} of ${formatDiscoveryCount(DISCOVERY_INDEX.indexes.cdp.hosts)} hosts`,
    );
    expect(html).toContain(DISCOVERY_INDEX.units);
    expect(html).toMatch(/never added to either index total/i);
    expect(html).not.toMatch(/market size:\s*[\d,]+/i);
  });

  it("renders from the committed capture, not a literal", () => {
    expect(DISCOVERY_INDEX.complete).toBe(true);
    expect(DISCOVERY_INDEX.indexes.cdp.overlap.censusHosts).toBe(DISCOVERY_INDEX.census.hosts);
    expect(DISCOVERY_INDEX.indexes.circle.overlap.censusPayees).toBe(DISCOVERY_INDEX.census.payees);
  });
});

/**
 * #1284: the index scale sits beside the host count, not only in the discovery panel. The
 * host count is one unit; the two index totals carry their own date and URLs, and the copy
 * says the three units are not a contradiction and never summed.
 */
describe("the discovery-index scale beside the host count", () => {
  const sentence = discoveryIndexScaleSentence(marketCounts().total);
  const cdp = DISCOVERY_INDEX.indexes.cdp;
  const circle = DISCOVERY_INDEX.indexes.circle;

  it("states the host count and both index totals with their date and URLs", () => {
    expect(sentence).toContain(`${formatDiscoveryCount(marketCounts().total)} hostnames`);
    expect(sentence).toContain(`${formatDiscoveryCount(cdp.reportedTotal)} resources`);
    expect(sentence).toContain(`${formatDiscoveryCount(circle.reportedTotal)} resources`);
    expect(sentence).toContain(DISCOVERY_INDEX.at);
    expect(sentence).toContain(cdp.url);
    expect(sentence).toContain(circle.url);
  });

  it("says the three units are not a contradiction, never summed, and not the population of x402", () => {
    expect(sentence).toContain("not the population of x402");
    expect(sentence).toContain("three units, not a contradiction");
    expect(sentence).toContain("never summed into one market-size number");
    // The two totals are reproduced separately, never added into one figure.
    expect(sentence).not.toContain(
      formatDiscoveryCount(cdp.reportedTotal + circle.reportedTotal),
    );
  });

  it("is rendered beside the host count on the board, and the probe copy no longer calls the host count the market", () => {
    const page = readFileSync(join(import.meta.dirname, "../src/app/board-site/page.tsx"), "utf8");
    const sections = readFileSync(
      join(import.meta.dirname, "../src/components/board-site/MarketSections.tsx"),
      "utf8",
    );
    // The scale sentence lives in the market tab's content after #1093 moved the tab's figures into MarketSections.
    expect(sections).toContain("discoveryIndexScaleSentence(marketCounts().total)");
    expect(page).not.toContain("{MARKET_TOTAL}-host market");
  });
});
