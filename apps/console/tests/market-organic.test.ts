import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { MarketObservatoryPanel } from "@/components/MarketObservatoryPanel";
import { MarketTable } from "@/components/board-site/MarketSections";
import { deriveMarket } from "@/lib/board-model";
import type { MarketSeller } from "@/lib/listings";
import snapshot from "@/lib/market-observatory.generated.json";
import {
  EXCLUDED_ADDRESSES,
  EXCLUSIONS,
  ORGANIC_DEFINITION,
  REPORTED_DEFINITION,
  computeOrganic,
  exclusionProblems,
  settlerActivityCounts,
  organicForCommittedCapture,
} from "@/lib/market-organic";

const NOW = Date.UTC(2026, 11, 3, 12);

function seller(overrides: Partial<MarketSeller> = {}): MarketSeller {
  return {
    host: "seller.example",
    name: null,
    settlements7d: 10,
    payers7d: 3,
    income7dUsd: 100,
    networks: ["eip155:8453"],
    base: true,
    live: true,
    checkedAt: "2026-12-01",
    provenance: ["observatory"],
    payees: [],
    ...overrides,
  };
}

describe("the facilitator exclusion file", () => {
  it("is valid as committed, with a source and a read date on every entry", () => {
    expect(exclusionProblems(EXCLUSIONS)).toEqual([]);
    expect(EXCLUSIONS.entries.length).toBeGreaterThan(0);
    for (const entry of EXCLUSIONS.entries) {
      expect(entry.address).toMatch(/^(0x[a-fA-F0-9]{40}|[1-9A-HJ-NP-Za-km-z]{32,48})$/);
      const chains = Array.isArray(entry.chain) ? entry.chain : [entry.chain];
      expect(chains.length).toBeGreaterThan(0);
      for (const chain of chains) expect(chain).toMatch(/^[a-z0-9-]+:[0-9a-zA-Z]{1,64}$/);
      expect(entry.source).toMatch(/^https?:\/\//);
      expect(entry.readOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(entry.operator.trim().length).toBeGreaterThan(0);
    }
  });

  it("refuses an entry with no source and an entry with no date", () => {
    const withoutSource = structuredClone(EXCLUSIONS) as unknown as { entries: Record<string, unknown>[] };
    delete withoutSource.entries[0].source;
    expect(exclusionProblems(withoutSource).join(" ")).toContain("no http(s) source URL");

    const withoutDate = structuredClone(EXCLUSIONS) as unknown as { entries: Record<string, unknown>[] };
    delete withoutDate.entries[0].readOn;
    expect(exclusionProblems(withoutDate).join(" ")).toContain("no YYYY-MM-DD read date");

    const withoutChain = structuredClone(EXCLUSIONS) as unknown as { entries: Record<string, unknown>[] };
    delete withoutChain.entries[0].chain;
    expect(exclusionProblems(withoutChain).join(" ")).toContain("has no chain");
  });

  it("names the measured settler activity and refuses an activity mark with no date or basis (#1777)", () => {
    const coinbase = settlerActivityCounts().find((row) => row.operator === "Coinbase")!;
    expect(coinbase).toMatchObject({ live: 20, idle: 20, checkedOn: EXCLUSIONS.activityCheckedOn });
    const undated = structuredClone(EXCLUSIONS) as unknown as { entries: Record<string, unknown>[] };
    delete undated.entries.find((entry) => entry.activity)!.observedOn;
    expect(exclusionProblems(undated).join(" ")).toContain("no YYYY-MM-DD `observedOn`");
    const unbasis = structuredClone(EXCLUSIONS) as unknown as { entries: Record<string, unknown>[] };
    delete unbasis.entries.find((entry) => entry.activity)!.activityBasis;
    expect(exclusionProblems(unbasis).join(" ")).toContain("no basis");
  });

  it("reports the checked and unattributed counts rather than implying the list is complete", () => {
    expect(EXCLUSIONS.checked.publishedSettlerAddresses).toBe(EXCLUSIONS.entries.length);
    expect(EXCLUSIONS.checked.attributed + EXCLUSIONS.checked.unattributed).toBe(EXCLUSIONS.checked.publishedSettlerAddresses);
    expect(EXCLUSIONS.checked.note).toContain("not checked");
  });
});

describe("reported and organic", () => {
  it("renders both figures with their definitions and the list's version and date", () => {
    const html = renderToStaticMarkup(createElement(MarketObservatoryPanel));
    const decoded = html
      .replaceAll("&quot;", '"')
      .replaceAll("&#x27;", "'")
      .replaceAll("&#39;", "'")
      .replaceAll("&amp;", "&");
    expect(decoded).toContain("Reported · 7 days");
    expect(decoded).toContain("Organic · 7 days");
    expect(decoded).toContain(REPORTED_DEFINITION);
    expect(decoded).toContain(ORGANIC_DEFINITION);
    expect(decoded).toContain("data/exclusions/facilitator-addresses.json");
    expect(decoded).toContain(`v${EXCLUSIONS.version}`);
    expect(decoded).toContain(EXCLUSIONS.readOn);
    expect(decoded).toContain("source-reported, chain undocumented");
    expect(decoded).toContain("income is all USDC received by its payout address on Base, whatever the source");
    for (const chain of ["Ethereum", "eip155:5042", "eip155:4663", "Solana"]) expect(decoded).toContain(chain);
    expect(decoded).not.toMatch(/all[- ]networks/i);
  });

  it("never publishes organic above reported", () => {
    const figures = organicForCommittedCapture(snapshot.income7dUsd.countedUsd, 7 * 24 * 60 * 60);
    expect(figures.organicUsd).toBeLessThanOrEqual(figures.reportedUsd);
    expect(figures.reportedUsd).toBe(snapshot.income7dUsd.countedUsd);
  });

  it("subtracts income attributed to an excluded address, and leaves the rest in organic", () => {
    const entry = EXCLUSIONS.entries[0];
    const figures = computeOrganic({
      reportedUsd: 1_000,
      windowSeconds: 30 * 24 * 60 * 60,
      entries: [entry],
      incomeByAddress: new Map([[entry.address.toLowerCase(), 250]]),
    });
    expect(figures.reportedUsd).toBe(1_000);
    expect(figures.removedUsd).toBe(250);
    expect(figures.organicUsd).toBe(750);
    expect(figures.coverage.presentInCapture).toBe(1);
    expect(figures.coverage.notRemovable).toBe(0);
  });

  it("keeps an address it cannot remove visible as not removable instead of silently dropping it", () => {
    const entry = EXCLUSIONS.entries[0];
    const figures = computeOrganic({ reportedUsd: 100, windowSeconds: 7 * 24 * 60 * 60, entries: [entry], incomeByAddress: new Map() });
    expect(figures.removedUsd).toBe(0);
    expect(figures.organicUsd).toBe(100);
    expect(figures.removed[0]).toMatchObject({ address: entry.address.toLowerCase(), present: false, incomeUsd: 0 });
    expect(figures.coverage.notRemovable).toBe(1);
  });
});

describe("the ranking filter", () => {
  it("drops a seller whose payee is an excluded address, while still counting it in the settled population and reported", () => {
    const excluded = EXCLUSIONS.entries[0].address;
    const facilitator = seller({ host: "facilitator-wallet.example", settlements7d: 99_999, income7dUsd: 500_000 });
    const ordinary = seller({ host: "ordinary.example", settlements7d: 10, income7dUsd: 100 });
    const payees = new Map([
      [facilitator.host, [excluded]],
      [ordinary.host, ["0x0000000000000000000000000000000000000001"]],
    ]);

    const view = deriveMarket([facilitator, ordinary], [], NOW, false, payees);

    // The ranking names the seller, not the intermediary.
    expect(view.rows.map((row) => row.host)).toEqual(["ordinary.example"]);
    expect(view.summary.ranked).toBe(1);
    // It is still part of the market population the reported figure describes, and the removal is stated.
    expect(view.summary.marketSellers).toBe(2);
    expect(view.summary.excludedFromRanking).toBe(1);
    // Reported is a property of the population, not of the ranking: the excluded seller's income is still in it.
    const reported = [facilitator, ordinary].reduce((sum, row) => sum + (row.income7dUsd ?? 0), 0);
    expect(reported).toBe(500_100);
  });

  it("renders the ranking without the excluded host and names the count kept out", () => {
    const excluded = EXCLUSIONS.entries[0].address;
    const facilitator = seller({ host: "facilitator-wallet.example", settlements7d: 99_999, income7dUsd: 500_000 });
    const ordinary = seller({ host: "ordinary.example", settlements7d: 10, income7dUsd: 100 });
    const view = deriveMarket(
      [facilitator, ordinary],
      [],
      NOW,
      false,
      new Map([
        [facilitator.host, [excluded]],
        [ordinary.host, ["0x0000000000000000000000000000000000000001"]],
      ]),
    );
    const html = renderToStaticMarkup(createElement(MarketTable, { market: view }));
    expect(html).not.toContain("facilitator-wallet.example");
    expect(html).toContain("ordinary.example");
    expect(html).toContain("1 host listing kept out of the ranking as a facilitator settlement address");
    expect(html).toContain("Reported ·");
    expect(html).toContain("Organic ·");
  });

  it("uses the committed exclusion set by default, so a caller cannot forget the list", () => {
    const excluded = EXCLUSIONS.entries[0].address;
    const facilitator = seller({ host: "facilitator-wallet.example" });
    const view = deriveMarket([facilitator], [], NOW, false, new Map([[facilitator.host, [excluded]]]));
    expect(EXCLUDED_ADDRESSES.has(excluded.toLowerCase())).toBe(true);
    expect(view.rows).toHaveLength(0);
    expect(view.summary.excludedFromRanking).toBe(1);
  });
});
