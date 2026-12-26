import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";

import {
  ATTRIBUTION_RULE,
  BOARD_METHOD_SUMMARY,
  STATUS,
  attributedSentence,
  deriveBoard,
  formatAgo,
  formatDuration,
  normalizeSettlements,
  sellersFromDirectory,
  shortAddress,
  type SettlementRow,
  type Seller,
} from "@/lib/board-model";

/**
 * 402board's derivation (#553), on fixtures — the page itself never reads a fixture.
 *
 * The cases below are the ones that would let a fabricated or mislabelled row reach the board: a settlement with no
 * hash, a settlement whose payee no listing matches, a status word borrowed from the wrong fact, a window that
 * leaks across a boundary, and a king whose reign clock counts from the wrong settlement.
 */
const NOW = Date.parse("2026-11-29T22:00:00Z");
const MIN = 60_000;

const ALPHA = "0x1111111111111111111111111111111111111111";
const BETA = "0x2222222222222222222222222222222222222222";
const GAMMA = "0x3333333333333333333333333333333333333333";
const NOBODY = "0x4444444444444444444444444444444444444444";

/** A deterministic 32-byte hash per seed, so two fixtures cannot silently share a transaction. */
function tx(seed: string): string {
  return `0x${createHash("sha256").update(seed).digest("hex")}`;
}

function seller(host: string, payee: string, price: number, status: "verified" | "unverified" = "verified"): Seller {
  return {
    host,
    category: "data",
    payees: [payee],
    prices: [price],
    priceMin: price,
    priceMax: price,
    routes: 1,
    route: "/x",
    verifiedOn: "2026-11-27",
    probeStatus: status,
    mpp: null,
  };
}

const SELLERS: Seller[] = [seller("alpha.test", ALPHA, 0.001), seller("beta.test", BETA, 0.01), seller("gamma.test", GAMMA, 0.002)];

function settlement(minutesAgo: number, payee: string, amount: number, seed: string, source: string | null = "synthetic") {
  return {
    tx: tx(seed),
    at: NOW - minutesAgo * MIN,
    payee,
    payer: "0x9999999999999999999999999999999999999999",
    amountUsd: amount,
    provenance: source === "synthetic" ? ("dev-loadgen" as const) : source === "test" ? ("our-probe" as const) : ("unknown-agent" as const),
  };
}

describe("the empty board says zero in a sentence", () => {
  it("states the count and the window", () => {
    expect(attributedSentence(0)).toBe("0 attributed settlements in the last 24 hours");
    expect(attributedSentence(1)).toBe("1 attributed settlement in the last 24 hours");
  });

  it("has no rows, no king, no ticker — and still counts the sellers it probed", () => {
    const board = deriveBoard([], SELLERS, NOW);
    expect(board.rows).toEqual([]);
    expect(board.king).toBeNull();
    expect(board.ticker).toEqual([]);
    expect(board.summary.attributed24h).toBe(0);
    expect(board.summary.sellersRanked).toBe(0);
    expect(board.coverage.probedSellers).toBe(3);
    expect(board.index.settlements).toBe(0);
  });

  it("never turns an empty index into a ranked row", () => {
    // A seller we probed but that received nothing is not a board row: a row without a settlement cannot link to one.
    const board = deriveBoard([], SELLERS, NOW);
    expect(board.rows).toHaveLength(0);
    expect(board.coverage.sellersWithSettlements).toBe(0);
  });
});

describe("ranking by the last 24 hours", () => {
  const settlements = [
    ...Array.from({ length: 12 }, (_, index) => settlement(5 + index * 4, BETA, 0.01, `b${index}`)),
    settlement(10, ALPHA, 0.001, "a1"),
    settlement(20, ALPHA, 0.001, "a2"),
    settlement(40, ALPHA, 0.001, "a3"),
    settlement(5 * 60, ALPHA, 0.001, "a4"),
    settlement(2 * 60, GAMMA, 0.002, "g1"),
    settlement(25 * 60, GAMMA, 0.002, "g2"),
    settlement(30, NOBODY, 0.003, "n1"),
  ];
  const board = deriveBoard(settlements, SELLERS, NOW);

  it("orders by count, then dollars, and only ranks sellers with a settlement", () => {
    expect(board.rows.map((row) => row.host)).toEqual(["beta.test", "alpha.test", "gamma.test"]);
    expect(board.rows.map((row) => row.rank)).toEqual([1, 2, 3]);
    expect(board.rows[0].settlements).toBe(12);
  });

  it("shows the listing count but never ranks on it (#580)", () => {
    /**
     * beta.test has the most settlements and alpha.test has more routes. If the order ever followed listings, alpha would lead — so this asserts
     * the two facts separately: the count is carried for display, and the order is untouched by it.
     */
    const listings = board.rows.map((row) => row.listings);
    expect(listings.every((n) => typeof n === "number")).toBe(true);
    expect(board.rows[0].host).toBe("beta.test");
    expect(board.rows[0].settlements).toBeGreaterThan(board.rows[1].settlements);
  });

  it("keeps settlements outside the window out of the row and the summary", () => {
    expect(board.rows[2].settlements).toBe(1); // gamma's 25h settlement is excluded
    expect(board.summary.settlements24h).toBe(18); // 12 + 4 + 1 + 1 unattributed
    expect(board.summary.attributed24h).toBe(17);
    expect(board.summary.unattributed24h).toBe(1);
  });

  it("counts distinct buyers, not rows", () => {
    expect(board.rows[0].buyers).toBe(1);
  });

  it("every row carries the hash of its own last settlement", () => {
    for (const row of board.rows) {
      expect(row.lastTx).toMatch(/^0x[0-9a-f]{64}$/i);
      expect(row.lastAt).toBeLessThanOrEqual(NOW);
    }
  });

  it("badges heat at 3+ and 10+ settlements in the trailing hour", () => {
    expect(board.rows[0].heat).toBe("PARABOLIC"); // 10 in the hour
    expect(board.rows[1].heat).toBe("HEATING UP"); // 3 in the hour
    expect(board.rows[2].heat).toBeNull();
  });

  it("does not rank a payee that no probed listing matches, but still counts it", () => {
    expect(board.rows.some((row) => row.host === shortAddress(NOBODY))).toBe(false);
    expect(board.summary.unattributed24h).toBe(1);
    // 18 of 19 index rows match a probed seller, including gamma's 25h-old settlement; only NOBODY's does not.
    expect(board.index.matched).toBe(18);
    expect(board.index.unmatchedTotal).toBe(1);
    expect(board.index.unmatched[0]).toMatchObject({ payee: NOBODY, settlements: 1 });
  });

  it("does not attribute a transfer to a probed payee at a price that seller never quoted", () => {
    const board = deriveBoard([settlement(5, ALPHA, 0.05, "odd")], SELLERS, NOW);
    expect(board.rows).toHaveLength(0);
    expect(board.summary.attributed24h).toBe(0);
    expect(board.summary.unattributed24h).toBe(1);
    expect(board.ticker[0].seller).toBeNull();
    expect(board.index.unmatchedTotal).toBe(1);
  });

  it("keeps the probe fact and the index fact apart", () => {
    // `verified` says the host answered our probe; it is not a statement that we saw a settlement.
    expect(board.rows.every((row) => row.status === STATUS.verified)).toBe(true);
    expect(STATUS.noSettlement).toBe("no settlement attributed");
    expect(board.rows.map((row) => row.status)).not.toContain(STATUS.noSettlement);
  });
});

describe("King of the Hill", () => {
  const settlements = [
    settlement(50, ALPHA, 0.001, "a1"),
    settlement(45, ALPHA, 0.001, "a2"),
    settlement(40, BETA, 0.01, "b1"),
    settlement(35, BETA, 0.01, "b2"),
    settlement(30, BETA, 0.01, "b3"),
  ];
  const board = deriveBoard(settlements, SELLERS, NOW);

  it("crowns the leader of the last hour", () => {
    expect(board.king?.host).toBe("beta.test");
    expect(board.king?.settlementsInHour).toBe(3);
  });

  it("starts the reign at the last settlement where the leader took the lead", () => {
    // Replaying the hour: alpha led at -40m, beta took the lead at -35m and holds it through -30m.
    expect(board.king?.reignStart).toBe(NOW - 35 * MIN);
    expect(board.king?.reignMs).toBe(35 * MIN);
    expect(formatDuration(board.king?.reignMs ?? 0)).toBe("00h 35m 00s");
  });

  it("states the dethrone gap in settlements and dollars", () => {
    expect(board.king?.runnerUp?.host).toBe("alpha.test");
    expect(board.king?.runnerUp?.gapSettlements).toBe(1); // needs 2 more to pass 3
    expect(board.king?.runnerUp?.gapUsd).toBeCloseTo(0.028, 6);
    expect(board.king?.runnerUp?.share).toBeCloseTo(2 / 3, 6);
  });

  it("has no king when the last hour is quiet, even with settlements in the day", () => {
    const quiet = deriveBoard([settlement(3 * 60, ALPHA, 0.001, "a1")], SELLERS, NOW);
    expect(quiet.rows).toHaveLength(1);
    expect(quiet.king).toBeNull();
  });
});

describe("Daily Sprint", () => {
  it("resets at 00:00 UTC and keeps no history from before it", () => {
    const justAfterMidnight = Date.parse("2026-11-29T00:10:00Z");
    const settlements = [
      { ...settlement(40, ALPHA, 0.001, "y1"), at: Date.parse("2026-11-28T23:30:00Z") },
      { ...settlement(1, ALPHA, 0.001, "t1"), at: Date.parse("2026-11-29T00:09:00Z") },
    ];
    const board = deriveBoard(settlements, SELLERS, justAfterMidnight);
    expect(board.sprint.count).toBe(1);
    expect(board.sprint.rows[0].host).toBe("alpha.test");
    expect(board.sprint.resetsInMs).toBe(24 * 60 * MIN - 10 * MIN);
  });
});

describe("the ticker", () => {
  const settlements = [
    settlement(10, ALPHA, 0.001, "a1"),
    settlement(5, ALPHA, 0.001, "a2"),
    settlement(2, NOBODY, 0.003, "n1"),
  ];
  const board = deriveBoard(settlements, SELLERS, NOW);

  it("lists the newest first and links every line to Basescan", () => {
    expect(board.ticker.map((line) => line.tx)).toEqual(
      [settlements[2].tx, settlements[1].tx, settlements[0].tx].map((hash) => hash),
    );
    for (const line of board.ticker) expect(line.href).toBe(`https://basescan.org/tx/${line.tx}`);
    expect(board.ticker[0].seller).toBeNull();
    expect(board.ticker[1].seller).toBe("alpha.test");
  });

  it("marks the payee's first loaded line, and labels it first observed in this window", () => {
    expect(board.ticker[2].firstBlood).toBe(true); // the oldest alpha line
    expect(board.ticker[1].firstBlood).toBe(false);
    expect(board.ticker[0].firstBlood).toBe(true); // nobody's only line is its first
    // No store was passed, so the only first the loaded rows can support is "in this window" (#1125).
    expect(board.ticker[2].firstObservedHere).toBe(true);
    expect(board.ticker[2].firstObservedLabel).toBe("First observed in this window");
    expect(board.ticker[1].firstObservedHere).toBe(false);
    expect(board.ticker[1].firstObservedLabel).toBeNull();
  });

  it("caps at 20 lines", () => {
    const many = Array.from({ length: 25 }, (_, index) => settlement(index, ALPHA, 0.001, `m${index}`));
    expect(deriveBoard(many, SELLERS, NOW).ticker).toHaveLength(20);
  });
});

describe("normalizeSettlements drops what a click could not resolve", () => {
  const rows: SettlementRow[] = [
    { tx_hash: tx("a"), ts: "2026-11-29T21:00:00Z", pay_to: ALPHA, payer: "0x9", amount_usdc: "0.001", source: "synthetic" },
    { tx_hash: "0xdeadbeef", ts: "2026-11-29T21:00:00Z", pay_to: ALPHA, payer: "0x9", amount_usdc: "0.001", source: null },
    { tx_hash: tx("b"), ts: null, pay_to: ALPHA, payer: "0x9", amount_usdc: "0.001", source: null },
    { tx_hash: tx("c"), ts: "2026-11-29T21:00:00Z", pay_to: "0xnotanaddress", payer: null, amount_usdc: "0.001", source: null },
    { tx_hash: tx("d"), ts: "2026-11-29T21:00:00Z", pay_to: ALPHA, payer: null, amount_usdc: "0", source: null },
    { tx_hash: tx("a"), ts: "2026-11-29T21:00:00Z", pay_to: ALPHA, payer: "0x9", amount_usdc: "0.001", source: "synthetic" },
  ];

  it("keeps the resolvable rows, once each, and counts the rest", () => {
    const { settlements, dropped } = normalizeSettlements(rows);
    expect(settlements).toHaveLength(1);
    expect(settlements[0].tx).toBe(tx("a"));
    expect(dropped).toBe(4);
  });

  it("records provenance as who caused it, never as a label about motive", () => {
    const { settlements } = normalizeSettlements([rows[0]]);
    expect(settlements[0].provenance).toBe("dev-loadgen");
  });
});

describe("the probe snapshot is the seller list", () => {
  const { sellers, excluded } = sellersFromDirectory();

  it("keeps only hosts with a Base payee and counts the rest", () => {
    expect(sellers.length).toBeGreaterThan(20);
    for (const entry of sellers) {
      expect(entry.payees.length).toBeGreaterThan(0);
      for (const payee of entry.payees) expect(payee).toMatch(/^0x[0-9a-f]{40}$/);
      expect(entry.priceMin).toBeGreaterThan(0);
      expect(entry.probeStatus).toBe("verified");
    }
    for (const entry of excluded) expect(entry.payee).not.toMatch(/^0x[0-9a-f]{40}$/i);
  });

  it("gives every ranked seller a probe date, because a listing without a date is not shown", () => {
    for (const entry of sellers) expect(entry.verifiedOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});

describe("the method note is one sentence, not a claim about sales", () => {
  it("says settlements, and says what it is not", () => {
    expect(BOARD_METHOD_SUMMARY).toContain("not HTTP calls");
    expect(ATTRIBUTION_RULE).toContain("not an HTTP call");
    expect(ATTRIBUTION_RULE).toContain("not an HTLC");
    expect(ATTRIBUTION_RULE).toContain("not an invoice");
  });

  it("formats relative time without hiding a two-day-old settlement", () => {
    expect(formatAgo(NOW, NOW - 41_000)).toBe("41s ago");
    expect(formatAgo(NOW, NOW - 3 * 60 * MIN)).toBe("3h 0m ago");
    expect(formatAgo(NOW, NOW - 59 * 60 * MIN)).toBe("2d 11h ago");
  });
});

describe("the board states its network scope (#597)", () => {
  /**
   * Rendered with `renderToStaticMarkup`, not `String(element)`: a React element stringifies to `[object Object]`, and the first version of these assertions
   * therefore failed on a component that was correct. The test has to look at markup, because the markup is what a visitor reads.
   */
  const markup = async (props: { testnetSettled?: number | null }) => {
    const { renderToStaticMarkup } = await import("react-dom/server");
    const { BoardMethodNote } = await import("@/components/board-site/BoardSections");
    return renderToStaticMarkup(BoardMethodNote({ board: deriveBoard(localSettlements, SELLERS, NOW), ...props }) as never);
  };
  /**
   * A board showing "0 settlements" while 85 settled on Sepolia is not lying, but it is misleading: the visitor cannot tell scope from failure. The sentence
   * above the board has to name the network, and the testnet count must appear only when there is activity to explain.
   */
  /** A one-settlement board, local to this block: the file's other fixture is scoped to a describe above. */
  const localSettlements = [settlement(10, ALPHA, 0.001, "scope-1")];

  it("says the board counts Base mainnet", async () => {
    const html = await markup({ testnetSettled: 0 });
    expect(html).toContain("Base mainnet");
    expect(html).toContain("eip155:8453");
  });

  it("names the testnet count when there is any, and stays silent when there is not", async () => {
    expect(await markup({ testnetSettled: 85 })).toContain("85");
    expect(await markup({ testnetSettled: 0 })).not.toContain("Sepolia");
    expect(await markup({ testnetSettled: null })).not.toContain("Sepolia");
  });
});
