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
} from "@/lib/discovery-index";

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
