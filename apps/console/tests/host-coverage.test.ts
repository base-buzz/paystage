import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { HostCoveragePanel } from "@/components/board-site/HostCoveragePanel";
import {
  HOST_COVERAGE_SNAPSHOT,
  coverageCaveat,
  coverageHeadline,
  coverageHeadlineParts,
  formatHostCoverageCount,
  hostCoverageSource,
  readHostCoverage,
  sourceSummary,
  type HostCoverageSnapshot,
} from "@/lib/host-coverage";

/**
 * #1299 — the coverage line: 7,449 hosts known across 5 sources on 2026-12-15, the census covers
 * 5,711 and 1,738 are outside it, each source linked with its own count and date, and called the
 * union of the sources we fetch — never the market.
 */
function textOf(element: Parameters<typeof renderToStaticMarkup>[0]): string {
  return renderToStaticMarkup(element)
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, " ")
    .trim();
}

describe("#1299 the committed coverage snapshot", () => {
  it("renders the exact done-when line from the snapshot", () => {
    expect(coverageHeadline()).toBe(
      "7,449 hostnames known across 5 sources on 2026-12-15 · the census covers 5,711 hostnames · 1,738 hostnames outside it",
    );
    expect(coverageHeadlineParts().join(" ")).toBe(coverageHeadline());
    expect(coverageHeadlineParts()[1]).toBe("· the census covers 5,711 hostnames");
    expect(coverageHeadlineParts()[2]).toBe("· 1,738 hostnames outside it");
    const text = textOf(createElement(HostCoveragePanel));
    expect(text).toContain("7,449 hostnames known across 5 sources on 2026-12-15 · the census covers 5,711 hostnames · 1,738 hostnames outside it");
  });

  it("names each source with its host count, outside-census count, own date and a link", () => {
    const html = renderToStaticMarkup(createElement(HostCoveragePanel));
    const text = textOf(createElement(HostCoveragePanel));
    expect(html).toContain("data-host-coverage");
    expect(html.match(/data-host-coverage-source=/g)?.length).toBe(5);

    const expected = [
      ["cdp", "Coinbase CDP discovery", "https://api.cdp.coinbase.com/platform/v2/x402/discovery/resources", "3,995", "96", "2026-12-15", "51,129"],
      ["payai", "PayAI discovery", "https://facilitator.payai.network/discovery/resources", "2,378", "128", "2026-12-15", "21,672"],
      ["circle", "Circle discovery", "https://api.circle.com/v2/x402/discovery/resources", "144", "34", "2026-12-15", "3,857"],
      ["x402-list", "x402-list.com", "https://x402-list.com/api/v1/services", "2,141", "884", "2026-12-15", "1,770"],
      ["tools-atlas", "tools atlas", "https://paystage.xyz/directory", "1,237", "630", "2026-11-29", "399,638"],
    ];
    for (const [id, name, url, hosts, outside, date, extra] of expected) {
      const source = hostCoverageSource(id);
      expect(source.name).toBe(name);
      expect(source.url).toBe(url);
      expect(html).toContain(`href="${url}"`);
      expect(text).toContain(name);
      expect(text).toContain(`${hosts} hostnames`);
      expect(text).toContain(`${outside} hostnames outside the census`);
      expect(text).toContain(date);
      expect(text).toContain(extra);
    }
    // The census itself is named, dated and linked too.
    expect(html).toContain("https://logicnodes.io/v1/observatory/providers");
    expect(text).toContain("Census: 5,711 hostnames in the observatory census on 2026-12-15");
  });

  it("names all three units for each source: hostnames, the source's resource unit, and payees (or not reported)", () => {
    const text = textOf(createElement(HostCoveragePanel));
    expect(text).toContain("3,995 hostnames (51,129 resources; 220 mcp resources; 2,929 payees)");
    expect(text).toContain("2,378 hostnames (21,672 resources; 224 mcp resources; payees not reported by this source)");
    expect(text).toContain("144 hostnames (3,857 resources; 145 payees)");
    expect(text).toContain("2,141 hostnames (1,770 services; 14,951 endpoints; payees not reported by this source)");
    expect(text).toContain("1,237 hostnames (1,237 origins; 399,638 routes; payees not reported by this source)");
    for (const source of HOST_COVERAGE_SNAPSHOT.sources) {
      expect(Object.prototype.hasOwnProperty.call(source, "payees")).toBe(true);
    }
  });

  it("carries the x402-list.com CC BY 4.0 attribution and carries no market total language", () => {
    const text = textOf(createElement(HostCoveragePanel));
    expect(text).toContain("Data: x402-list.com (CC BY 4.0)");
    expect(text).toContain("the union of the sources we fetch");
    expect(coverageCaveat()).toContain("the union of the sources we fetch");
    expect(text).toContain("each source carries its own capture date");
    expect(text).toContain("tools atlas 2026-11-29");
    expect(text).not.toMatch(/\bthe market\b/i);
    expect(text).not.toContain("market size");
  });

  it("derives every figure from the snapshot so a new capture cannot keep stale copy", () => {
    const mutant: HostCoverageSnapshot = {
      ...HOST_COVERAGE_SNAPSHOT,
      at: "2027-01-02",
      census: { ...HOST_COVERAGE_SNAPSHOT.census, hosts: 6_000, date: "2027-01-02" },
      sources: HOST_COVERAGE_SNAPSHOT.sources.map((source, index) =>
        index === 0 ? { ...source, hosts: 4_000, hostsOutsideCensus: 100, date: "2027-01-02", counts: [{ unit: "resources", value: 99 }] } : source,
      ),
      union: { hosts: 7_500, hostsOutsideCensus: 1_500 },
    };
    const headline = coverageHeadline(mutant);
    expect(headline).toBe("7,500 hostnames known across 5 sources on 2027-01-02 · the census covers 6,000 hostnames · 1,500 hostnames outside it");
    expect(headline).not.toContain("7,449");
    const text = textOf(createElement(HostCoveragePanel, { snapshot: mutant }));
    expect(text).toContain(headline);
    expect(text).toContain("4,000 hostnames (99 resources; 2,929 payees) 100 hostnames outside the census dated 2027-01-02");
    expect(sourceSummary({ ...hostCoverageSource("cdp"), counts: undefined })).toBe(
      `${formatHostCoverageCount(3_995)} hostnames (2,929 payees) · ${formatHostCoverageCount(96)} hostnames outside the census · 2026-12-15`,
    );
  });

  it("refuses a snapshot with an inconsistent union, a missing link/date or a lost attribution", () => {
    const base = HOST_COVERAGE_SNAPSHOT;
    const broken: unknown[] = [
      { ...base, union: { hosts: 7_448, hostsOutsideCensus: 1_738 } },
      { ...base, at: "not-a-date" },
      { ...base, sources: base.sources.map((source) => ({ ...source, url: "" })) },
      { ...base, sources: base.sources.map((source) => ({ ...source, date: "" })) },
      { ...base, sources: base.sources.map((source) => (source.id === "x402-list" ? { ...source, attribution: "" } : source)) },
      { ...base, sources: base.sources.map((source) => (source.id === "cdp" ? { ...source, hosts: 9_999, hostsOutsideCensus: 9_999 } : source)) },
    ];
    for (const mutant of broken) {
      expect(() => readHostCoverage(mutant)).toThrow();
    }
  });
});
