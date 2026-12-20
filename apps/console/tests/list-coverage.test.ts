import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import ListsPage from "@/app/lists/page";
import {
  FRESH_DAYS,
  STALE_DAYS,
  ZERO_ADDRESS,
  ageInDays,
  buildCoverage,
  buildGrowth,
  computePayeeMatches,
  coverageProblems,
  isStructuralPlaceholder,
  splitPlaceholders,
  freshnessTone,
  freshnessView,
  growthLabel,
  matchedPayeesSentence,
  refreshLine,
  sourceBar,
  splitPayeeCollection,
} from "@/lib/list-coverage";
import { LISTS } from "@/lib/lists.generated";

/**
 * The /lists derivations (#363).
 *
 * A precise count without a denominator reads as completeness, and a chip on a list with no upstream feed
 * invents a signal. These tests pin the arithmetic (dedupe across lists), the thresholds (7/45 days), the
 * one-sample rule, and the refresh strip's refusal to call "unknown" a success.
 */

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 10, 22, 12, 0, 0); // 2026-11-22T12:00:00Z
const daysAgo = (days: number, hours = 0): string => new Date(NOW - days * DAY - hours * 3_600_000).toISOString();

describe("coverage numerator and denominator", () => {
  it("deduplicates the same address across lists and calls the result list size", () => {
    const coverage = buildCoverage(
      [
        { id: "ofac", label: "OFAC", addresses: ["0xaa", "0xbb"] },
        { id: "circle", label: "Circle", addresses: ["0xbb", "0xcc"] },
      ],
      1_321,
      0,
    );
    expect(coverage.listSize).toBe(3);
    expect(coverage.rawTotal).toBe(4);
    expect(coverage.duplicatesRemoved).toBe(1);
    expect(coverage.dedupedAcrossLists).toBe(true);
    expect(coverage.perList[1]).toMatchObject({ id: "circle", count: 2, uniqueContribution: 1, overlapsWith: ["ofac"] });
  });

  it("lowercases before comparing, so checksum case is not a second address", () => {
    const coverage = buildCoverage(
      [
        { id: "a", label: "A", addresses: ["0xABCDEF"] },
        { id: "b", label: "B", addresses: ["0xabcdef"] },
      ],
      10,
      0,
    );
    expect(coverage.listSize).toBe(1);
    expect(coverage.duplicatesRemoved).toBe(1);
  });

  it("computes coverage from matchedPayees over the EVM denominator, and list size only as a size comparison", () => {
    const coverage = buildCoverage([{ id: "a", label: "A", addresses: ["0xaa", "0xbb"] }], 1_321, 0);
    expect(coverage.denominator).toBe(1_321);
    expect(coverage.matchedPayees).toBe(0);
    expect(coverage.ratio).toBe(0);
    expect(coverage.percent).toBe(0);
    expect(coverage.sizeRatio).toBeCloseTo(2 / 1_321, 10);
    expect(coverage.sizePercent).toBeCloseTo((2 / 1_321) * 100, 8);
    expect(coverage.ratio).not.toBeCloseTo(coverage.sizeRatio ?? -1, 10);
  });

  it("returns no denominator rather than borrowing one when the collection is missing", () => {
    const coverage = buildCoverage([{ id: "a", label: "A", addresses: ["0xaa"] }], null, 0);
    expect(coverage.listSize).toBe(1);
    expect(coverage.denominator).toBeNull();
    expect(coverage.matchedPayees).toBe(0);
    expect(coverage.ratio).toBeNull();
    expect(coverage.percent).toBeNull();
    expect(coverage.sizeRatio).toBeNull();
  });

  it("treats a zero denominator as unavailable, not as infinite coverage", () => {
    expect(buildCoverage([{ id: "a", label: "A", addresses: ["0xaa"] }], 0, 0).ratio).toBeNull();
  });
});

describe("payee matching against the EVM payee collection", () => {
  const evmPayee = `0x${"1".padStart(40, "0")}`;
  const otherEvmPayee = `0x${"2".padStart(40, "0")}`;
  const nonEvmPayee = "9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin";

  it("excludes the zero address and non-EVM payees from the denominator", () => {
    const split = splitPayeeCollection([evmPayee, otherEvmPayee, ZERO_ADDRESS, nonEvmPayee]);
    expect(split.evm).toEqual([evmPayee, otherEvmPayee]);
    expect(split.nonEvm).toEqual([nonEvmPayee]);
  });

  it("computes a nonzero intersection when a listed address is a tracked EVM payee", () => {
    const matches = computePayeeMatches(
      [{ id: "a", label: "A", addresses: [evmPayee, nonEvmPayee] }],
      [evmPayee, otherEvmPayee, ZERO_ADDRESS, nonEvmPayee],
    );
    expect(matches.listSize).toBe(2);
    expect(matches.denominator).toBe(2);
    expect(matches.nonEvmExcluded).toBe(1);
    expect(matches.matchedAddresses).toEqual([evmPayee]);
    expect(matches.matchedPayees).toBe(1);
  });

  it("fails a fixture where the intersection is nonzero", () => {
    const lists = [{ id: "a", label: "A", addresses: [evmPayee] }];
    const payees = [evmPayee, otherEvmPayee, nonEvmPayee];
    const problems = coverageProblems({ listSize: 1, denominator: 2, matchedPayees: 0 }, lists, payees).join(" ");
    expect(problems).toMatch(/matchedPayees is 0 but the intersection with the tracked EVM payees is 1/);
    expect(problems).toMatch(/the intersection is 1, not 0/);
  });

  it("fails a fixture whose denominator includes the non-EVM payees", () => {
    const lists = [{ id: "a", label: "A", addresses: [otherEvmPayee] }];
    const payees = [evmPayee, nonEvmPayee];
    const problems = coverageProblems({ listSize: 1, denominator: 2, matchedPayees: 0 }, lists, payees).join(" ");
    expect(problems).toMatch(/denominator includes the 1 non-EVM payees/);
  });

  it("prints the exact sentence both pages use", () => {
    expect(matchedPayeesSentence({ matchedPayees: 0, denominator: 2463, listSize: 230 })).toBe(
      "0 of 2,463 tracked EVM payees match the 230 listed addresses",
    );
  });
});

describe("freshness chips", () => {
  it("is green below 7 days, amber below 45, red at 45 or more", () => {
    expect(FRESH_DAYS).toBe(7);
    expect(STALE_DAYS).toBe(45);
    expect(freshnessTone(0)).toBe("green");
    expect(freshnessTone(6)).toBe("green");
    expect(freshnessTone(7)).toBe("amber");
    expect(freshnessTone(44)).toBe("amber");
    expect(freshnessTone(45)).toBe("red");
    expect(freshnessTone(90)).toBe("red");
  });

  it("reads whole days and clamps a future date to zero", () => {
    expect(ageInDays(daysAgo(6, 12), NOW)).toBe(6);
    expect(ageInDays(new Date(NOW + DAY).toISOString(), NOW)).toBe(0);
  });

  it("renders a chip from an upstream change date", () => {
    const view = freshnessView(
      { upstreamChangedAt: daysAgo(2), basis: "last-modified", reviewedAt: null, hasUpstreamFeed: true },
      NOW,
    );
    expect(view.kind).toBe("chip");
    if (view.kind === "chip") {
      expect(view.tone).toBe("green");
      expect(view.label).toBe("2d");
      expect(view.basis).toBe("last-modified");
    }
  });

  it("says reviewed, no upstream feed, for drainers instead of showing a chip", () => {
    const view = freshnessView(
      { upstreamChangedAt: null, basis: "review", reviewedAt: "2026-11-02", hasUpstreamFeed: false },
      NOW,
    );
    expect(view.kind).toBe("reviewed");
    expect(view.label).toBe("reviewed 2026-11-02, no upstream feed");
  });

  it("does not invent a review date for sinks", () => {
    const view = freshnessView({ upstreamChangedAt: null, basis: "none", reviewedAt: null, hasUpstreamFeed: false }, NOW);
    expect(view.kind).toBe("reviewed");
    expect(view.label).toBe("no upstream feed, no review date recorded");
  });
});

describe("one sample is not a trend", () => {
  it("renders the count and 'one sample' for a single retrieval", () => {
    const series = buildGrowth([{ at: "2026-11-22T09:48:26.837Z", count: 123 }]);
    expect(series.oneSample).toBe(true);
    expect(series.drawLine).toBe(false);
    expect(series.delta).toBeNull();
    expect(growthLabel(series, 123)).toBe("123 entries · one sample (2026-11-22)");
  });

  it("draws a line only from two samples, with the delta between them", () => {
    const series = buildGrowth([
      { at: "2026-11-02", count: 20 },
      { at: "2026-11-22", count: 24 },
    ]);
    expect(series.oneSample).toBe(false);
    expect(series.drawLine).toBe(true);
    expect(series.delta).toBe(4);
    expect(growthLabel(series, 24)).toBe("24 entries · +4 over 2 samples");
  });

  it("says no sample was recorded when the list stores no retrieval date", () => {
    const series = buildGrowth([]);
    expect(series.points).toHaveLength(0);
    expect(series.drawLine).toBe(false);
    expect(growthLabel(series, 2)).toBe("2 entries · no retrieval sample recorded");
  });
});

describe("source stacking", () => {
  it("makes a single-publisher list visibly single-source", () => {
    const bar = sourceBar([{ name: "US Treasury OFAC", count: 123 }]);
    expect(bar.singleSource).toBe(true);
    expect(bar.contributing).toBe(1);
    expect(bar.slices).toHaveLength(1);
    expect(bar.slices[0].percent).toBe(100);
  });

  it("splits a multi-source list by contributed entries and drops empty sources", () => {
    const bar = sourceBar([
      { name: "A", count: 3 },
      { name: "B", count: 1 },
      { name: "C", count: 0 },
    ]);
    expect(bar.singleSource).toBe(false);
    expect(bar.contributing).toBe(2);
    expect(bar.slices.map((slice) => slice.percent)).toEqual([75, 25]);
  });
});

describe("refresh strip", () => {
  it("says a failed last run failed", () => {
    const line = refreshLine({
      command: "node /work/ops/bin/ofac-sync.mjs",
      where: "hourly canary — bin/canary-digest.sh",
      lastRunAt: "2026-11-22T09:00:00Z",
      status: "failed",
      lastResult: "HTTP 503",
    });
    expect(line).toContain("last run failed");
    expect(line).toContain("HTTP 503");
  });

  it("does not report an unknown result as a success", () => {
    const line = refreshLine({
      command: "curated in packages/preflight/src/known-drainers.ts",
      where: "repository — no scheduled fetch",
      lastRunAt: null,
      status: "unknown",
      lastResult: "no fetch to report",
    });
    expect(line).toContain("no last result recorded");
    expect(line).not.toContain("last result (");
  });

  it("prints the last successful result with its date", () => {
    const line = refreshLine({
      command: "node /work/ops/bin/ofac-sync.mjs",
      where: "hourly canary — bin/canary-digest.sh",
      lastRunAt: "2026-11-22T09:45:43.782Z",
      status: "ok",
      lastResult: "unchanged",
    });
    expect(line).toBe("last result (2026-11-22): unchanged");
  });
});

describe("structural placeholders (#1711)", () => {
  it("classifies zero, burn and vanity placeholders as placeholders, not real addresses", () => {
    expect(isStructuralPlaceholder("0x0000000000000000000000000000000000000000")).toBe(true);
    expect(isStructuralPlaceholder("0x000000000000000000000000000000000000dEaD")).toBe(true);
    expect(isStructuralPlaceholder("0x0b5126e1bc27c0de77e02e97945760a674edb034")).toBe(false);
    expect(isStructuralPlaceholder("0x1111111111111111111111111111111111111111")).toBe(false);
    expect(isStructuralPlaceholder("not-an-address")).toBe(false);
  });

  it("counts a placeholder in a list as a placeholder, not an address", () => {
    const split = splitPlaceholders([
      "0x0000000000000000000000000000000000000000",
      "0x0b5126e1bc27c0de77e02e97945760a674edb034",
      "0x000000000000000000000000000000000000dEaD",
    ]);
    expect(split.placeholders).toEqual([
      "0x0000000000000000000000000000000000000000",
      "0x000000000000000000000000000000000000dEaD",
    ]);
    expect(split.real).toEqual(["0x0b5126e1bc27c0de77e02e97945760a674edb034"]);
  });
});

describe("/lists page", () => {
  const SOURCE = readFileSync(join(import.meta.dirname, "../src/app/lists/page.tsx"), "utf8");
  const html = renderToStaticMarkup(createElement(ListsPage));

  it("renders matches and list size from the generated manifest, not as coverage", () => {
    expect(SOURCE).toContain("LISTS.coverage");
    expect(SOURCE).toContain("coverage.listSize");
    expect(SOURCE).toContain("coverage.denominator");
    expect(SOURCE).toContain("coverage.matchedPayees");
    expect(html).toContain("0 of 2,463 tracked EVM payees match the 230 listed addresses");
    expect(html).toContain("230 listed addresses");
    expect(html).toContain("228 addresses on 4 lists, plus 2 structural placeholders (the zero address and 0x…dEaD)");
    expect(html).toContain("9.3%");
    expect(html).toContain("list-size comparison, not coverage");
    expect(html).not.toContain("14.6%");
  });

  it("does not type the numerator or denominator into the page", () => {
    expect(SOURCE).not.toMatch(/\b1,?226\b/);
    expect(SOURCE).not.toMatch(/\b1,?321\b/);
    expect(SOURCE).not.toMatch(/\b229\b/);
    expect(SOURCE).not.toMatch(/\b2,?463\b/);
  });

  it("uses monograms rather than image logos", () => {
    expect(SOURCE).toContain("lp-list-monogram");
    expect(SOURCE).not.toMatch(/<img\b/);
  });

  it("renders one citation per drainer entry, and labels unattributed distinctly", () => {
    // #362 A3: the page used to show one source table for the whole list. A reader could not check any single
    // address, and there was no visual difference between "no source found" and "sourced".
    expect(SOURCE).toContain("drainerEntries");
    expect(SOURCE).toContain("drainerEntries.map");
    expect(SOURCE).toContain('entry.source === "unattributed"');
    expect(SOURCE).toContain("lp-list-unattributed");
    expect(SOURCE).toMatch(/>\s*unattributed\s*</);
  });
});

describe("generated manifest", () => {
  const collection = JSON.parse(
    readFileSync(join(import.meta.dirname, "../../../docs/state/payee-collection.json"), "utf8"),
  ) as { payees: string[] };
  const endpoint = JSON.parse(
    readFileSync(join(import.meta.dirname, "../src/lib/deny-list.generated.json"), "utf8"),
  ) as { entries: { address: string; list: string }[] };
  const lists = [
    { id: "ofac", label: "OFAC", addresses: endpoint.entries.filter((e) => e.list === "ofac").map((e) => e.address) },
    { id: "drainers", label: "Known drainers", addresses: endpoint.entries.filter((e) => e.list === "drainers").map((e) => e.address) },
    { id: "nonReceivable", label: "Non-receivable sinks", addresses: endpoint.entries.filter((e) => e.list === "nonReceivable").map((e) => e.address) },
    { id: "circleBlacklist", label: "Circle blacklist", addresses: endpoint.entries.filter((e) => e.list === "circleBlacklist").map((e) => e.address) },
  ];

  it("matches the target EVM payee collection with a dated denominator and zero matched payees", () => {
    expect(LISTS.coverage.listSize).toBe(230);
    expect(LISTS.coverage.realAddresses).toBe(228);
    expect(LISTS.coverage.structuralPlaceholders).toBe(2);
    expect(LISTS.coverage.placeholderList).toEqual([
      "0x0000000000000000000000000000000000000000",
      "0x000000000000000000000000000000000000dead",
    ]);
    expect(LISTS.coverage.realAddresses + LISTS.coverage.structuralPlaceholders).toBe(LISTS.coverage.listSize);
    expect(LISTS.coverage.matchedPayees).toBe(0);
    expect(LISTS.coverage.matchedAddresses).toEqual([]);
    expect(LISTS.coverage.denominator).toBe(2463);
    expect(LISTS.coverage.denominatorDate).toBe("2026-12-16");
    expect(LISTS.coverage.collectionPayees).toBe(2570);
    expect(LISTS.coverage.nonEvmExcluded).toBe(107);
    expect(LISTS.coverage.percent).toBe(0);
    expect(LISTS.coverage.sizePercent).toBeCloseTo((230 / 2463) * 100, 10);
    expect(coverageProblems(LISTS.coverage, lists, collection.payees)).toEqual([]);
  });

  it("keeps the per-list dedupe arithmetic equal to the list size", () => {
    const contributed = LISTS.coverage.perList.reduce((sum, list) => sum + list.uniqueContribution, 0);
    expect(contributed).toBe(LISTS.coverage.listSize);
    expect(LISTS.coverage.rawTotal - LISTS.coverage.duplicatesRemoved).toBe(LISTS.coverage.listSize);
  });

  it("attributes every drainer entry to a source, so the stacked bar is the whole count", () => {
    // The first version's line regex skipped the three entries carrying an inline `// share` comment: the
    // bar summed to 21 while the card said 24. This is the guard.
    const attributed = LISTS.drainers.sourceCounts.reduce((sum, source) => sum + source.count, 0);
    expect(attributed).toBe(LISTS.drainers.addresses);
    expect(LISTS.drainers.contributingSources).toBeGreaterThan(1);
  });

  it("emits one citation per drainer entry, not one per list", () => {
    // Widen the generated literal union: the `unattributed` branch is part of the contract even when today's
    // build has no such entry, and TypeScript would otherwise reject the comparison.
    const entries: readonly { address: string; source: string; readDate: string | null; note?: string }[] =
      LISTS.drainers.entries;
    expect(entries).toHaveLength(LISTS.drainers.addresses);
    expect(LISTS.drainers.attributed + LISTS.drainers.unattributed).toBe(LISTS.drainers.addresses);
    const addresses = entries.map((entry) => entry.address);
    expect(new Set(addresses).size).toBe(addresses.length);
    for (const entry of entries) {
      expect(entry.source === "unattributed" || /^https:\/\//.test(entry.source)).toBe(true);
      if (entry.source !== "unattributed") {
        expect(entry.readDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
        expect(entry.note).toBeTruthy();
      }
    }
  });
});
