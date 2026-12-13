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
  formatWindowSeconds,
  organicForCommittedCapture,
  windowSecondsOf,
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
      expect(entry.address).toMatch(/^0x[a-fA-F0-9]{40}$/);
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
  });

  it("reports the checked and unattributed counts rather than implying the list is complete", () => {
    expect(EXCLUSIONS.checked.publishedSettlerAddresses).toBe(EXCLUSIONS.entries.length);
    expect(EXCLUSIONS.checked.attributed + EXCLUSIONS.checked.unattributed).toBe(EXCLUSIONS.checked.publishedSettlerAddresses);
    expect(EXCLUSIONS.checked.note).toContain("not checked");
  });
});

/** A committed capture with a typed seven-day window, for the derived-figure tests. */
const SEVEN_DAY_SNAPSHOT = { ...snapshot, window: "7 days", window_seconds: 604_800 };

describe("reported and organic", () => {
  it("renders both figures with their definitions and the list's version and date", () => {
    const html = renderToStaticMarkup(createElement(MarketObservatoryPanel, { snapshot: SEVEN_DAY_SNAPSHOT as never }));
    expect(html).toContain("Reported · 7 days");
    expect(html).toContain("Organic · 7 days");
    expect(html).toContain(REPORTED_DEFINITION);
    expect(html).toContain(ORGANIC_DEFINITION);
    expect(html).toContain("data/exclusions/facilitator-addresses.json");
    expect(html).toContain(`v${EXCLUSIONS.version}`);
    expect(html).toContain(EXCLUSIONS.readOn);
  });

  it("never publishes organic above reported", () => {
    const figures = organicForCommittedCapture(snapshot.income.countedUsd, 604_800);
    expect(figures.organicUsd).toBeLessThanOrEqual(figures.reportedUsd);
    expect(figures.reportedUsd).toBe(snapshot.income.countedUsd);
  });

  it("subtracts income attributed to an excluded address, and leaves the rest in organic", () => {
    const entry = EXCLUSIONS.entries[0];
    const figures = computeOrganic({
      reportedUsd: 1_000,
      windowSeconds: 30 * 86_400,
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
    const figures = computeOrganic({ reportedUsd: 100, windowSeconds: 604_800, entries: [entry], incomeByAddress: new Map() });
    expect(figures.removedUsd).toBe(0);
    expect(figures.organicUsd).toBe(100);
    expect(figures.removed[0]).toMatchObject({ address: entry.address.toLowerCase(), present: false, incomeUsd: 0 });
    expect(figures.coverage.notRemovable).toBe(1);
  });
});

describe("#1059 a window label is not a measurement window", () => {
  it("formats a typed duration, including six hours rather than six days", () => {
    expect(formatWindowSeconds(604_800)).toBe("7 days");
    expect(formatWindowSeconds(86_400)).toBe("1 day");
    expect(formatWindowSeconds(21_600)).toBe("6 hours");
    expect(formatWindowSeconds(3_600)).toBe("1 hour");
    expect(formatWindowSeconds(90)).toBe("90 seconds");
  });

  it("reads only the typed field, never the label", () => {
    expect(windowSecondsOf({ window_seconds: 21_600 })).toBe(21_600);
    expect(windowSecondsOf({ window_seconds: null })).toBeNull();
    expect(windowSecondsOf({})).toBeNull();
    expect(windowSecondsOf(undefined)).toBeNull();
    expect(windowSecondsOf({ window_seconds: "21600" })).toBeNull();
    expect(windowSecondsOf({ window_seconds: 0 })).toBeNull();
  });

  it("renders window unknown and no organic cut when a 6-hour label has no typed field", () => {
    const fixture = { ...snapshot, window: "6 hours" } as { window_seconds?: number | null };
    delete fixture.window_seconds;
    const html = renderToStaticMarkup(createElement(MarketObservatoryPanel, { snapshot: fixture as never }));
    expect(html).toContain("window unknown");
    expect(html).toContain('data-window-unknown="true"');
    expect(html).not.toContain("Organic · 6 hours");
    expect(html).not.toContain("= organic");
    expect(html).not.toContain("6 days");
  });

  it("renders the cut for six hours, and calls it 6 hours rather than 6 days", () => {
    const fixture = { ...snapshot, window: "6 hours", window_seconds: 21_600 };
    const html = renderToStaticMarkup(createElement(MarketObservatoryPanel, { snapshot: fixture as never }));
    expect(html).toContain("Organic · 6 hours");
    expect(html).toContain("6 hours");
    expect(html).not.toContain("6 days");
    expect(html).not.toContain("window unknown");
  });

  it("does the same on the board-site table's organic block", () => {
    const market = {
      now: 0,
      source: { source: "test", capturedOn: "2026-12-06", generatedAt: "2026-12-06T00:00:00Z", windowDays: 7, definition: "test" },
      rows: [],
      summary: {
        marketSellers: 0,
        ranked: 0,
        withKnownPayee: 0,
        withoutPayee: 0,
        indexSettlements7d: 0,
        indexAttributed7d: 0,
        indexDropped7d: 0,
        settledLastHour: 0,
        hot: [],
        excludedFromRanking: 0,
        truncated: false,
      },
    } as never;
    const unknown = renderToStaticMarkup(
      createElement(MarketTable, { market, snapshot: { ...snapshot, window: "6 hours", window_seconds: null } as never }),
    );
    expect(unknown).toContain("window unknown");
    expect(unknown).not.toContain("= organic");

    const sixHours = renderToStaticMarkup(
      createElement(MarketTable, { market, snapshot: { ...snapshot, window: "6 hours", window_seconds: 21_600 } as never }),
    );
    expect(sixHours).toContain("Organic · 6 hours");
    expect(sixHours).not.toContain("6 days");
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
    const html = renderToStaticMarkup(createElement(MarketTable, { market: view, snapshot: SEVEN_DAY_SNAPSHOT as never }));
    expect(html).not.toContain("facilitator-wallet.example");
    expect(html).toContain("ordinary.example");
    expect(html).toContain("1 host listing kept out of the ranking as a facilitator settlement address");
    expect(html).toContain("Reported · 7 days");
    expect(html).toContain("Organic · 7 days");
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
