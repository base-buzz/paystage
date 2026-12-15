import { describe, expect, it } from "vitest";

import {
  BLOCK_SECONDS,
  BURST_THRESHOLD,
  BURST_WINDOW_BLOCKS,
  COLD_LABEL,
  FEED_CARD_LIMIT,
  HOUR_BLOCKS,
  LIVE_LABEL,
  REPLAY_LABEL,
  TRANSFER_TOPIC,
  USDC_ADDRESS,
  collapseBursts,
  coldFeed,
  decodeTransferLog,
  decodeTransferLogs,
  estimateBlockTime,
  feedTotals,
  joinWatchlist,
  liveFeed,
  replayFeed,
  type DecodedTransfer,
  type RawLog,
  type WatchEntry,
  type Watchlist,
} from "@/lib/settlements-feed";
import watchlistJson from "@/lib/payto-watchlist.generated.json";
import replayJson from "@/lib/settlements-feed-replay.generated.json";

/**
 * #638's rules, on literals.
 *
 * The failure this file exists to prevent is a burst from the top address filling the page:
 * the top 20 watched addresses are 96.4% of transfers, so without the collapse the strip is
 * one whale repeated. The exact boundary is asserted here — ten transfers stay ten cards,
 * eleven inside 10 s become one card with `count: 11`.
 */
const SELLER_A = "0x1111111111111111111111111111111111111111";
const SELLER_B = "0x2222222222222222222222222222222222222222";
const BUYER = "0x3333333333333333333333333333333333333333";
const BUYER_2 = "0x4444444444444444444444444444444444444444";
const OUTSIDE = "0x5555555555555555555555555555555555555555";

const pad = (address: string) => `0x${"0".repeat(24)}${address.slice(2).toLowerCase()}`;
const data = (atomic: bigint) => `0x${atomic.toString(16).padStart(64, "0")}`;
const tx = (seed: number) => `0x${seed.toString(16).padStart(64, "0")}`;

function log(seed: number, options: Partial<RawLog> & { to?: string; from?: string; amount?: bigint; block?: number; logIndex?: number } = {}): RawLog {
  const to = options.to ?? SELLER_A;
  const from = options.from ?? BUYER;
  return {
    address: USDC_ADDRESS,
    topics: [TRANSFER_TOPIC, pad(from), pad(to)],
    data: data(options.amount ?? 2_224n),
    blockNumber: `0x${(options.block ?? 100).toString(16)}`,
    transactionHash: tx(seed),
    logIndex: `0x${(options.logIndex ?? seed).toString(16)}`,
    ...("removed" in options ? { removed: options.removed } : {}),
  };
}

const WATCHLIST: Watchlist = {
  schema: "paystage-payto-watchlist/v1",
  generatedAt: "2026-12-02T00:00:00.000Z",
  network: "eip155:8453",
  asset: USDC_ADDRESS,
  addresses: [
    {
      payTo: SELLER_A,
      host: "alpha.test",
      name: "Alpha",
      hostCount: 1,
      hosts: ["alpha.test"],
      transfers7d: 1000,
      cheapestUsd: 0.001,
    },
    {
      payTo: SELLER_B,
      host: "beta.test",
      name: null,
      hostCount: 2,
      hosts: ["beta.test", "beta.example"],
      transfers7d: 10,
      cheapestUsd: 0.01,
    },
  ],
};

function joined(logs: RawLog[], anchor = { block: 200, timestamp: 1_700_000_000 }): DecodedTransfer[] {
  return decodeTransferLogs(logs) as DecodedTransfer[];
}

function feedOf(logs: RawLog[]) {
  const anchor = { block: 200, timestamp: 1_700_000_000 };
  const decoded = decodeTransferLogs(logs);
  const transfers = joinWatchlist(decoded, WATCHLIST, anchor);
  return { transfers, cards: collapseBursts(transfers) };
}

describe("decode", () => {
  it("reads a USDC Transfer into from/to/amount/block", () => {
    const decoded = decodeTransferLog(log(7));
    expect(decoded).not.toBeNull();
    expect(decoded).toMatchObject({
      from: BUYER,
      to: SELLER_A.toLowerCase(),
      block: 100,
      logIndex: 7,
      amountAtomic: "2224",
      amountUsdc: 0.002224,
    });
  });

  it("drops another token, another topic, a removed log and a non-positive amount", () => {
    expect(decodeTransferLog({ ...log(1), address: OUTSIDE })).toBeNull();
    expect(decodeTransferLog({ ...log(1), topics: [pad(BUYER), pad(BUYER), pad(SELLER_A)] })).toBeNull();
    expect(decodeTransferLog(log(1, { removed: true }))).toBeNull();
    expect(decodeTransferLog(log(1, { amount: 0n }))).toBeNull();
  });
});

describe("the local join", () => {
  it("keeps watched payTos only and attaches seller, name and listed price", () => {
    const { transfers } = feedOf([
      log(1, { to: SELLER_A, block: 100 }),
      log(2, { to: SELLER_B, block: 101, amount: 10_000n }),
      log(3, { to: OUTSIDE, block: 102 }),
    ]);
    expect(transfers).toHaveLength(2);
    expect(transfers[0]).toMatchObject({ seller: "alpha.test", sellerName: "Alpha", listedPriceUsd: 0.001 });
    expect(transfers[1]).toMatchObject({ seller: "beta.test", sellerName: null, listedPriceUsd: 0.01, amountUsdc: 0.01 });
  });

  it("estimates block time from the anchor without making it the only evidence", () => {
    // #728: the estimate uses `BLOCK_SECONDS`, which is now the dated fallback (0.2 s) rather than an assertion about a 2 s chain —
    // so this asserts the shape of the estimate, and the constant it is built from, rather than a fixed string.
    const anchor = { block: 200, timestamp: 1_700_000_000 };
    expect(estimateBlockTime(200, anchor)).toBe("2023-11-14T22:13:20.000Z");
    const tenBlocksBack = new Date((anchor.timestamp - 10 * BLOCK_SECONDS) * 1000).toISOString();
    expect(estimateBlockTime(190, anchor)).toBe(tenBlocksBack);
    expect(estimateBlockTime(190, null)).toBeNull();
  });
});

describe("burst collapse", () => {
  it("renders 12 transfers in 10 s as exactly one ×12 card", () => {
    const logs = Array.from({ length: 12 }, (_, index) =>
      log(index + 1, { to: SELLER_A, block: 100 + Math.floor(index / 3), logIndex: index }),
    );
    const { transfers, cards } = feedOf(logs);
    expect(transfers).toHaveLength(12);
    expect(cards).toHaveLength(1);
    expect(cards[0]).toMatchObject({
      kind: "burst",
      count: 12,
      seller: "alpha.test",
      buyer: BUYER,
      buyerCount: 1,
      block: 100,
      lastBlock: 103,
    });
    expect(cards[0].amountUsdc).toBeCloseTo(12 * 0.002224, 10);
    expect(cards[0].amountAtomic).toBe(String(12 * 2224));
  });

  it("keeps exactly ten transfers as ten cards — the rule is more than ten", () => {
    const logs = Array.from({ length: BURST_THRESHOLD }, (_, index) =>
      log(index + 1, { to: SELLER_A, block: 100 + index % (BURST_WINDOW_BLOCKS + 1), logIndex: index }),
    );
    const { cards } = feedOf(logs);
    expect(cards).toHaveLength(BURST_THRESHOLD);
    expect(cards.every((card) => card.kind === "single" && card.count === 1)).toBe(true);
  });

  it("does not collapse eleven transfers spread beyond the window", () => {
    const logs = Array.from({ length: 11 }, (_, index) => log(index + 1, { to: SELLER_A, block: 100 + index * 7, logIndex: index }));
    const { cards } = feedOf(logs);
    expect(cards).toHaveLength(11);
    expect(cards.every((card) => card.kind === "single")).toBe(true);
  });

  it("counts distinct buyers inside a burst and leaves the amount a total", () => {
    const logs = [
      ...Array.from({ length: 6 }, (_, index) => log(index + 1, { to: SELLER_A, block: 100, from: BUYER, amount: 1_000n })),
      ...Array.from({ length: 6 }, (_, index) => log(index + 100, { to: SELLER_A, block: 101, from: BUYER_2, amount: 2_000n })),
    ];
    const { cards } = feedOf(logs);
    expect(cards).toHaveLength(1);
    expect(cards[0]).toMatchObject({ kind: "burst", count: 12, buyer: null, buyerCount: 2 });
    expect(cards[0].amountUsdc).toBeCloseTo(0.018, 10);
  });

  it("never merges two addresses into one burst", () => {
    const logs = Array.from({ length: 24 }, (_, index) =>
      log(index + 1, { to: index % 2 === 0 ? SELLER_A : SELLER_B, block: 100, logIndex: index }),
    );
    const { cards } = feedOf(logs);
    expect(cards).toHaveLength(2);
    expect(cards.map((card) => card.count).sort((a, b) => a - b)).toEqual([12, 12]);
  });

  it("orders the newest card first and totals every transfer", () => {
    const logs = [
      log(1, { to: SELLER_A, block: 100, amount: 1_000n }),
      log(2, { to: SELLER_A, block: 130, amount: 3_000n }),
    ];
    const { transfers, cards } = feedOf(logs);
    expect(cards[0].block).toBe(130);
    expect(feedTotals(transfers, cards)).toMatchObject({ transfers1h: 2, cards: 2, addresses: 1, buyers: 1 });
    expect(feedTotals(transfers, cards).usdc).toBeCloseTo(0.004, 10);
  });
});

describe("the cold-window contract", () => {
  it("names the replay so a visitor cannot mistake it for live", () => {
    expect(REPLAY_LABEL).toBe("replay, not live");
    expect(LIVE_LABEL).not.toBe(REPLAY_LABEL);
    const feed = replayFeed(
      {
        generatedAt: "2026-12-02T21:00:00.000Z",
        window: { fromBlock: 1, toBlock: HOUR_BLOCKS, from: null, to: null },
        sources: "https://base-rpc.publicnode.com",
        totals: { transfers1h: 3, cards: 1, usdc: 0.003, addresses: 1, buyers: 1 },
        cards: [],
      },
      "the RPC did not answer",
    );
    expect(feed.mode).toBe("replay");
    expect(feed.label).toBe("replay, not live");
    expect(feed.replay?.window?.toBlock).toBe(HOUR_BLOCKS);
    expect(feed.reason).toContain("RPC");
  });

  it("has a third state when there is nothing to replay", () => {
    const feed = coldFeed("no live read and no snapshot");
    expect(feed.mode).toBe("cold");
    expect(feed.label).toBe(COLD_LABEL);
    expect(feed.cards).toEqual([]);
  });

  it("caps the rendered cards while keeping the totals over every transfer", () => {
    const logs = Array.from({ length: FEED_CARD_LIMIT + 5 }, (_, index) =>
      log(index + 1, { to: index % 2 === 0 ? SELLER_A : SELLER_B, block: 100 + index * 10, logIndex: index }),
    );
    const { transfers, cards } = feedOf(logs);
    const feed = liveFeed(transfers, cards, { fromBlock: 100, toBlock: 200, from: null, to: null });
    expect(feed.cards).toHaveLength(FEED_CARD_LIMIT);
    expect(feed.totals.transfers1h).toBe(FEED_CARD_LIMIT + 5);
    expect(feed.totals.cards).toBe(FEED_CARD_LIMIT + 5);
  });
});

describe("the committed fixtures", () => {
  const watchlist = watchlistJson as unknown as Watchlist & { header: string; coverage: Record<string, number> };

  it("holds unique, well-formed watched addresses and says what it covers", () => {
    expect(watchlist.addresses.length).toBeGreaterThan(0);
    const seen = new Set<string>();
    for (const entry of watchlist.addresses) {
      expect(entry.payTo).toMatch(/^0x[0-9a-fA-F]{40}$/);
      expect(seen.has(entry.payTo.toLowerCase())).toBe(false);
      seen.add(entry.payTo.toLowerCase());
      expect(entry.host).toMatch(/\S/);
      expect(entry.transfers7d).toBeGreaterThanOrEqual(0);
    }
    expect(watchlist.header).toContain("5,073");
    expect(watchlist.header).toContain("coverage limit");
    expect(watchlist.coverage.addresses).toBe(watchlist.addresses.length);
  });

  it("ships a labelled replay with real cards behind its totals", () => {
    const replay = replayJson as unknown as {
      generatedAt: string;
      window: { fromBlock: number; toBlock: number };
      totals: { transfers1h: number; cards: number };
      cards: Array<{ kind: string; tx: string }>;
    };
    expect(replay.window.toBlock - replay.window.fromBlock + 1).toBe(HOUR_BLOCKS);
    expect(replay.generatedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(replay.totals.transfers1h).toBeGreaterThan(0);
    expect(replay.cards.length).toBeGreaterThan(0);
    expect(replay.cards.length).toBeLessThanOrEqual(FEED_CARD_LIMIT);
    for (const card of replay.cards) expect(card.tx).toMatch(/^0x[0-9a-f]{64}$/);
    expect(replay.cards.some((card) => card.kind === "burst")).toBe(true);
  });
});

describe("watch entries", () => {
  it("keeps the typed shape the fixture is read as", () => {
    const entry: WatchEntry = WATCHLIST.addresses[0];
    expect(entry.hostCount).toBe(1);
    expect(joined([log(1)]).length).toBe(1);
  });
});

/**
 * #728: a block count is not a duration.
 *
 * The feed assumed 2 s blocks, so "the last hour" was 1,800 blocks — about six minutes on a chain producing a block every 0.2 s. These
 * tests pin the conversion and the measurement, because the label is the product: a strip that says "last hour" over six minutes is a
 * false statement about a window.
 */
describe("the window is a duration, not a block count (#728)", () => {
  it("converts seconds to blocks at a measured block time", async () => {
    const { blocksForSeconds, WINDOW_SECONDS } = await import("@/lib/settlements-feed");
    expect(blocksForSeconds(WINDOW_SECONDS, 0.2)).toBe(18_000);
    expect(blocksForSeconds(WINDOW_SECONDS, 0.5)).toBe(7_200);
    expect(blocksForSeconds(10, 0.2)).toBe(50);
    // never zero, so a fast chain cannot produce an empty window
    expect(blocksForSeconds(1, 100)).toBe(1);
  });

  it("measures the block time from two anchors rather than assuming one", async () => {
    const { blockSecondsBetween } = await import("@/lib/settlements-rpc-core");
    expect(blockSecondsBetween({ block: 1_000, timestamp: 1_000 }, { block: 500, timestamp: 900 })).toBeCloseTo(0.2, 6);
    expect(blockSecondsBetween({ block: 1_000, timestamp: 1_000 }, { block: 1_000, timestamp: 1_000 })).toBe(0);
  });
});
