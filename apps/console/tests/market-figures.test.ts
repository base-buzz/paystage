import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import ChainSplitPage from "@/app/market/chain-split/page";
import {
  LATEST,
  NOT_MEASURED,
  deriveMarketFigures,
  formatShare,
  formatUsd,
  type ChainSplitWeek,
  type MeasuredBlock,
  type MeasuredChainCell,
} from "@/lib/market-chain-split";

/**
 * #708 — transactions and settled value are two figures, and a chain can dominate one without the other.
 *
 * The derivation reads the committed `measured` block (#782) and nothing else. These tests pin the two
 * properties that make the pair publishable:
 *
 *  1. the figures are independent — a high transfer count is not a proxy for high value;
 *  2. an unmeasured chain carries no number at all, so it can never be added to a total as zero.
 */

const NOT_MEASURED_REASON = "not measured — no payout address in committed source";

function cell(
  chain: string,
  address: string | null,
  transfers24h: number | null,
  valueUsd: number | null,
  status: "measured" | "not measured" = "measured",
): MeasuredChainCell {
  return {
    chain,
    chainName: chain,
    address,
    asset: status === "measured" ? "0x0000000000000000000000000000000000000000" : null,
    status,
    transfers24h,
    valueAtomic: valueUsd === null ? null : String(Math.round(valueUsd * 1_000_000)),
    valueUsd,
    valuesAtomic: status === "measured" ? [] : null,
    reason: status === "measured" ? null : NOT_MEASURED_REASON,
  };
}

/** The smallest week shape the derivation reads; the rest of the series row is irrelevant to it. */
function weekWith(sellers: MeasuredBlock["sellers"], overrides: Partial<MeasuredBlock> = {}): ChainSplitWeek {
  const measuredChains = [...new Set(sellers.flatMap((seller) => seller.perChain.filter((entry) => entry.status === "measured").map((entry) => entry.chain)))];
  const notMeasuredChains = [...new Set(sellers.flatMap((seller) => seller.perChain.filter((entry) => entry.status !== "measured").map((entry) => entry.chain)))];
  return {
    schema: "paystage-market-chain-split/v1",
    week: "2026-W49",
    window: { label: "7 days", endsAt: "2026-12-05" },
    capture: {
      used: { at: "2026-12-05", file: "docs/state/market-snapshots/2026-12-05-041c1ec16198a169.json.gz", sha256: "041c1ec16198a169", rows: 1 },
      candidatesInWeek: [],
    },
    population: { rankBy: "income7dUsd", topN: 50, distinctSellers: 50, hostRows: 50, aliasGroups: 50, excluded: [], sharedAddressSellersInTop: 0 },
    market: { at: "2026-12-05", income7dCounted: 0, providers: 0, withTransfer: 0, top50IncomeUsd: 0, top50ShareOfCounted: 0 },
    split: {
      sellersTotal: sellers.length,
      sellersCounted: 0,
      sellersNotMeasured: sellers.length,
      countedIncomeUsd: 0,
      notMeasuredIncomeUsd: 0,
      multiChainIncomeUsd: 0,
      sharedAddressIncomeUsd: 0,
      noChainIncomeUsd: 0,
      shareOfIncomeCounted: null,
      attributionBasis: "test",
      notMeasuredLabel: NOT_MEASURED,
    },
    chains: [],
    sellers: [],
    x402Share: { status: "not measured", numerator: "none", denominator: "none", reason: "test" },
    measured: {
      schema: "paystage-market-chain-split-measured/v1",
      generatedAt: "2026-12-05T02:22:51.555Z",
      capture: { at: "2026-12-05", sha256: "041c1ec16198a169", file: "docs/state/market-snapshots/2026-12-05-041c1ec16198a169.json.gz" },
      method: { source: "test", value: "test", addressSource: "test", chains: {} },
      requestedWindow: { label: "7 days", seconds: 604_800 },
      window: {
        label: "24 hours",
        seconds: 86_400,
        fromIso: "2026-12-04T02:19:10.747Z",
        toIso: "2026-12-05T02:19:10.747Z",
        note: "test",
      },
      sizing: [],
      sample: { measuredSellers: sellers.length, chains: measuredChains.length, transfers24h: 0, byChain: {} },
      coverage: {
        candidateSellers: sellers.length,
        measuredSellers: sellers.length,
        notMeasuredSellers: 0,
        measuredChains,
        notMeasuredChains,
      },
      sellers,
      ...overrides,
    },
  };
}

function seller(host: string, perChain: MeasuredChainCell[]): MeasuredBlock["sellers"][number] {
  return {
    host,
    aliasHosts: [host],
    income7dUsd: 1,
    status: perChain.some((entry) => entry.status === "measured") ? "measured" : "not measured",
    perChain,
  };
}

describe("#708 the two market figures", () => {
  it("derives transactions and value separately, so a chain can dominate one and not the other", () => {
    const week = weekWith([
      seller("count.example", [cell("eip155:8453", "0xcount", 1_000, 10)]),
      seller("value.example", [cell("eip155:42161", "0xvalue", 1, 1_000)]),
    ]);
    const figures = deriveMarketFigures(week);
    expect(figures).not.toBeNull();
    if (!figures) return;

    expect(figures.transactions).toBe(1_001);
    expect(figures.valueUsd).toBe(1_010);
    const byTransfers = [...figures.chains].sort((a, b) => b.transfers - a.transfers)[0];
    const byValue = [...figures.chains].sort((a, b) => b.valueUsd - a.valueUsd)[0];
    expect(byTransfers.chain).toBe("eip155:8453");
    expect(byValue.chain).toBe("eip155:42161");
    expect(byTransfers).not.toBe(byValue);

    // The mixes are not the same ranking: the count chain is 99.9% of transfers but 1.0% of value.
    expect(formatShare(byTransfers.transfers, figures.transactions)).toBe("99.9%");
    expect(formatShare(byTransfers.valueUsd, figures.valueUsd)).toBe("1.0%");
    expect(formatShare(byValue.transfers, figures.transactions)).toBe("0.1%");
    expect(formatShare(byValue.valueUsd, figures.valueUsd)).toBe("99.0%");
  });

  it("never counts an unmeasured chain as zero, and never gives it a number", () => {
    const week = weekWith([
      seller("measured.example", [cell("eip155:8453", "0xmeasured", 10, 5)]),
      seller("solana.example", [cell("solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp", null, null, null, "not measured")]),
      seller("optimism.example", [cell("eip155:10", null, null, null, "not measured")]),
    ]);
    const figures = deriveMarketFigures(week);
    expect(figures).not.toBeNull();
    if (!figures) return;

    expect(figures.chains).toHaveLength(1);
    expect(figures.chains[0].transfers).toBe(10);
    expect(figures.valueUsd).toBe(5);
    expect(figures.transactions).toBe(10);

    const unmeasuredChains = figures.notMeasured.map((gap) => gap.chain);
    expect(unmeasuredChains).toContain("solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp");
    expect(unmeasuredChains).toContain("eip155:10");
    expect(figures.notMeasured.every((gap) => gap.cells > 0 && gap.reasons.length > 0)).toBe(true);

    // An unmeasured chain is not a row in either mix, and no total acquires a zero for it.
    for (const chain of figures.chains) {
      expect(chain.transfers).not.toBeNull();
      expect(chain.valueUsd).not.toBeNull();
      expect(unmeasuredChains).not.toContain(chain.chain);
    }
    // A zero-total share is `not measured`, never `0.0%`.
    expect(formatShare(0, 0)).toBe(NOT_MEASURED);
  });

  it("counts a shared payout address once, and reports the duplicate instead of hiding it", () => {
    const week = weekWith([
      seller("host-a.example", [cell("eip155:8453", "0xSHARED", 5, 2)]),
      seller("host-b.example", [cell("eip155:8453", "0xshared", 5, 2)]),
      seller("host-c.example", [cell("eip155:8453", "0xother", 3, 1)]),
    ]);
    const figures = deriveMarketFigures(week);
    expect(figures).not.toBeNull();
    if (!figures) return;

    expect(figures.transactions).toBe(8);
    expect(figures.valueUsd).toBe(3);
    expect(figures.sellerRowTransfers).toBe(13);
    expect(figures.duplicateTransfers).toBe(5);
    expect(figures.duplicateValueUsd).toBe(2);
    expect(figures.addresses).toBe(2);
  });

  it("publishes both figures from the committed measured block, with every gap labelled", () => {
    const figures = deriveMarketFigures(LATEST);
    expect(figures).not.toBeNull();
    if (!figures) return;

    // The two totals re-derive from the per-chain rows the page prints.
    expect(figures.chains.reduce((sum, chain) => sum + chain.transfers, 0)).toBe(figures.transactions);
    expect(figures.chains.reduce((sum, chain) => sum + chain.valueUsd, 0)).toBeCloseTo(figures.valueUsd, 6);
    expect(figures.chains.length).toBe(LATEST?.measured?.coverage.measuredChains.length ?? 0);
    expect(figures.chains.every((chain) => chain.addresses > 0)).toBe(true);

    // A measured chain can never appear in the not-measured list; a partial chain is measured and has gaps.
    const measuredIds = new Set(figures.chains.map((chain) => chain.chain));
    for (const gap of figures.notMeasured) {
      expect(measuredIds.has(gap.chain)).toBe(false);
      expect(gap.reasons.length).toBeGreaterThan(0);
    }
    for (const gap of figures.partiallyMeasured) {
      expect(measuredIds.has(gap.chain)).toBe(true);
      expect(gap.reasons.length).toBeGreaterThan(0);
    }

    // The two mixes are not the same ordering: at least one chain's transfer share differs from its value share.
    const shareDiffers = figures.chains.some(
      (chain) => formatShare(chain.transfers, figures.transactions) !== formatShare(chain.valueUsd, figures.valueUsd),
    );
    expect(shareDiffers).toBe(true);
  });

  it("renders both figures side by side and labels the window and the unmeasured chains", () => {
    const figures = deriveMarketFigures(LATEST);
    expect(figures).not.toBeNull();
    if (!figures) return;

    const html = renderToStaticMarkup(createElement(ChainSplitPage));
    const text = html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

    expect(text).toContain("Transactions");
    expect(text).toContain("Settled value");
    expect(text).toContain(figures.transactions.toLocaleString("en-US"));
    expect(text).toContain(formatUsd(figures.valueUsd));
    expect(text).toContain(figures.window.label);
    expect(text).toContain("chains are not measured at all");
    expect(text).toContain("No unmeasured chain is counted as zero");
    expect(text).toContain("income is all USDC received by its payout address on Base, whatever the source");
    for (const chain of ["Ethereum", "eip155:5042", "eip155:4663", "Solana"]) expect(text).toContain(chain);
    expect(text).not.toMatch(/all[- ]networks/i);
  });
});
