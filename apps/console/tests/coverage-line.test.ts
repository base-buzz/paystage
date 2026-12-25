import { describe, expect, it } from "vitest";

import DISCOVERY from "@/lib/discovery-index.generated.json";
import CENSUS from "@/lib/census.generated.json";
import X402_LIST from "@/lib/x402-list.generated.json";
import { UNION_SNAPSHOT, coverageLineData, coverageLineSentence } from "@/lib/coverage-line";

/**
 * #1299: the coverage line states the union of the sources we fetch beside our census, and it
 * names the union rather than the market. Every per-source count is read from its artefact, so
 * this test fails if the module ever retypes one by hand.
 */
describe("the coverage line (#1299)", () => {
  const data = coverageLineData();
  const byName = new Map(data.sources.map((source) => [source.name, source]));

  it("shows the union, the census and what is outside it, from the dated snapshot", () => {
    expect(data.unionHosts).toBe(7449);
    expect(data.unionDate).toBe("2026-12-15");
    expect(data.censusHosts).toBe(5711);
    expect(data.outsideCensus).toBe(1738);
    expect(data.outsideCensus).toBe(data.unionHosts - data.censusHosts);
  });

  it("names five sources, each with a link and a capture date", () => {
    expect(data.sources).toHaveLength(5);
    for (const source of data.sources) {
      expect(source.url, source.name).toMatch(/^https:\/\//);
      expect(source.capturedAt, source.name).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(source.hostCount, source.name).toBeGreaterThan(0);
    }
  });

  it("reads each per-source count from its artefact, so #1286 and #1298 update it", () => {
    expect(byName.get(DISCOVERY.indexes.cdp.name)?.hostCount).toBe(DISCOVERY.indexes.cdp.hosts);
    expect(byName.get(DISCOVERY.indexes.circle.name)?.hostCount).toBe(DISCOVERY.indexes.circle.hosts);
    expect(byName.get("PayAI")?.hostCount).toBe(CENSUS.supply.hosts);
    expect(byName.get("x402-list.com")?.hostCount).toBe(X402_LIST.counts.hosts);
    expect(byName.get("x402-list.com")?.outsideCensus).toBe(X402_LIST.census.hostsOutsideCensus);
  });

  it("says the union of the sources we fetch, not the market", () => {
    expect(data.unionSentence).toContain("The union of the sources we fetch");
    expect(data.unionSentence).toContain("is not the market");
    expect(data.unionSentence).toContain("7,449 hosts across 5 sources on 2026-12-15");
    expect(data.unionSentence).toContain("Our census holds 5,711");
    expect(data.unionSentence).toContain("1,738 of the union's are outside it");
  });

  it("formats counts in en-US so 7,449 never renders as 7 449 or 7449", () => {
    expect(coverageLineSentence(data)).toContain("7,449");
  });

  it("keeps the union date pinned to the snapshot that counted it, not the per-source capture date", () => {
    // #1286/#1298 refresh the per-source artefacts; the quoted union must not be re-dated by them.
    expect(data.unionDate).toBe(UNION_SNAPSHOT.at);
    expect(data.unionDate).toBe("2026-12-15");
  });

  it("states the union as a level, not a verdict about the market's size", () => {
    expect(data.unionSentence).not.toMatch(/market is (larger|smaller|bigger)/);
    expect(data.unionSentence).not.toContain("the market does not exist");
  });
});
