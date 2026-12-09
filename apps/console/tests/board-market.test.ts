import { describe, expect, it } from "vitest";

import { deriveBoard, deriveMarket, type Settlement, type Seller } from "@/lib/board-model";
import { MARKET, marketCounts, marketSellers, settledHostCount, type ListingsSnapshot } from "@/lib/listings";

/**
 * The market population (#598). These are the cases that would let the board's default tab blend the probe's sample
 * back into the market, print a zero where a join never happened, or lose a settlement without counting it.
 *
 * The first two run against the committed snapshot — the same file the page reads — so a regenerated snapshot that
 * drops the settlement fields fails here rather than on the deployed page.
 */
const NOW = Date.parse("2026-12-01T00:00:00Z");
const DAY = 86_400_000;

function listing(host: string, transfers7d: number | null, extra: Partial<ListingsSnapshot["listings"][number]> = {}) {
  return {
    host,
    listed: true,
    settled: transfers7d !== null,
    provenance: ["observatory"],
    name: null,
    live: true,
    responseMs: 200,
    cheapestUsd: 0.001,
    transfers7d,
    payers7d: 3,
    income7dUsd: 1,
    networks: ["eip155:8453"],
    sharedPayout: false,
    verifiedBy: "valid x402 v2 terms",
    checkedAt: "2026-11-20T00:00:00Z",
    routes: null,
    minPriceUsd: null,
    toolList: false,
    ...extra,
  } satisfies ListingsSnapshot["listings"][number];
}

function snapshot(listings: ListingsSnapshot["listings"]): ListingsSnapshot {
  return {
    generatedAt: "2026-11-30T22:00:37.633Z",
    sources: { observatory: listings.length, atlas: 0, censusAdvertised: null },
    counts: { total: listings.length, listed: listings.length, withToolList: 0, priced: 0, bothPricedAndSettled: 0 },
    listings,
  };
}

function settlement(minutesAgo: number, payee: string, seed: string): Settlement {
  return {
    tx: `0x${seed.padStart(64, "0")}`,
    at: NOW - minutesAgo * 60_000,
    payee,
    payer: null,
    amountUsd: 0.001,
    provenance: "unknown-agent",
  };
}

const probeSeller = (host: string, payee: string): Seller => ({
  host,
  category: "data",
  payees: [payee],
  prices: [0.001],
  priceMin: 0.001,
  priceMax: 0.001,
  routes: 1,
  route: "/x",
  verifiedOn: "2026-11-27",
  probeStatus: "verified",
});

describe("the committed market snapshot", () => {
  it("carries 5,705 listings and 3,787 settled in 7d, counted from the rows, and ranks none of them with a missing count", () => {
    expect(MARKET.counts.total).toBe(5705);
    const settled = MARKET.listings.filter((listing) => listing.settled && typeof listing.transfers7d === "number").length;
    expect(settledHostCount(MARKET)).toBe(settled);
    const sellers = marketSellers();
    expect(sellers).toHaveLength(settled);
    expect(sellers.every((seller) => typeof seller.settlements7d === "number" && seller.settlements7d > 0)).toBe(true);
  });

  it("has market sellers in its top ten that our 27–30 host probe never called", () => {
    const market = deriveMarket(marketSellers(), [], NOW);
    const topTen = market.rows.slice(0, 10);
    expect(topTen).toHaveLength(10);
    expect(topTen.every((row) => (row.settlements7d ?? 0) > 0)).toBe(true);
    // The board's default tab is the market, so at least one top row must be outside the probe's host list.
    expect(topTen.some((row) => row.indexed === null)).toBe(true);
    expect(market.rows.length).toBe(3787); // the whole settled market, not the probe sample
  });

  it("reports listings that carry no transfer count instead of ranking them as zero", () => {
    const counts = marketCounts();
    expect(counts.withoutTransferFields).toBeGreaterThan(0);
    const withUnknown = marketSellers(snapshot([listing("no-fields.test", null), listing("has-fields.test", 5)]));
    expect(withUnknown.map((seller) => seller.host)).toEqual(["has-fields.test"]);
  });
});

describe("the probe is a second, separate population", () => {
  it("keeps a probed seller that is not in the market file on the probe tab and out of the market tab", () => {
    const host = "probe-only.test";
    const payee = "0x1111111111111111111111111111111111111111";
    const probe = deriveBoard([settlement(30, payee, "a")], [probeSeller(host, payee)], NOW);
    expect(probe.rows.map((row) => row.host)).toEqual([host]);

    const market = deriveMarket(marketSellers(snapshot([listing("market-only.test", 9)])), [settlement(30, payee, "a")], NOW);
    expect(market.rows.map((row) => row.host)).toEqual(["market-only.test"]);
    expect(market.rows.some((row) => row.host === host)).toBe(false);
  });
});

describe("the join to our events index", () => {
  it("matches by lower-cased host and payee, never by exact spelling", () => {
    const payeeUpper = "0x2222222222222222222222222222222222222222";
    const payeesByHost = new Map([["upper.example", [payeeUpper.toUpperCase()]]]);
    const market = deriveMarket(
      marketSellers(snapshot([listing("Upper.Example", 9)])),
      [settlement(10, payeeUpper, "b")],
      NOW,
      false,
      payeesByHost,
    );
    expect(market.rows[0].host).toBe("upper.example");
    expect(market.rows[0].indexed).toMatchObject({ settlements: 1, lastTx: `0x${"b".padStart(64, "0")}` });
    expect(market.summary.indexAttributed7d).toBe(1);
    expect(market.summary.indexDropped7d).toBe(0);
  });

  it("says unknown when no payee is known, and counts the settlements the join could not place", () => {
    const payeesByHost = new Map([["known.test", ["0x3333333333333333333333333333333333333333"]]]);
    const market = deriveMarket(
      marketSellers(snapshot([listing("known.test", 9), listing("unknown.test", 8)])),
      [
        settlement(10, "0x3333333333333333333333333333333333333333", "c"),
        settlement(20, "0x4444444444444444444444444444444444444444", "d"),
        settlement(30, "0x5555555555555555555555555555555555555555", "e"),
      ],
      NOW,
      false,
      payeesByHost,
    );
    expect(market.rows.find((row) => row.host === "known.test")?.indexed?.settlements).toBe(1);
    expect(market.rows.find((row) => row.host === "unknown.test")?.indexed).toBeNull();
    expect(market.summary.indexSettlements7d).toBe(3);
    expect(market.summary.indexAttributed7d).toBe(1);
    expect(market.summary.indexDropped7d).toBe(2);
    expect(market.summary.withKnownPayee).toBe(1);
    expect(market.summary.withoutPayee).toBe(1);
  });

  it("excludes settlements outside the 7-day window from the join and the counts", () => {
    const payee = "0x3333333333333333333333333333333333333333";
    const market = deriveMarket(
      marketSellers(snapshot([listing("known.test", 9)])),
      [settlement(8 * 24 * 60, payee, "f"), settlement(60, payee, "g")],
      NOW,
      false,
      new Map([["known.test", [payee]]]),
    );
    expect(market.summary.indexSettlements7d).toBe(1);
    expect(market.rows[0].indexed?.settlements).toBe(1);
  });
});
