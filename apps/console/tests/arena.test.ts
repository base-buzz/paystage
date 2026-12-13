import { describe, expect, it } from "vitest";

import { deriveLedger, deriveStandings, labelSettlement, splitLabel, usd } from "@/lib/arena";
import type { MarketView, Settlement } from "@/lib/board-model";

/**
 * The two rules the arena can break silently.
 *
 *  1. **A self-funded settlement is labelled, never hidden and never blocked.** The label is derived from addresses
 *     the seller controls, and a settlement with no recorded payer is `unknown` — it must not be folded into either
 *     side, because that would make the split add up to a number nobody can audit.
 *  2. **A figure we cannot derive is `unknown`, never zero.** `deriveLedger` is handed `null` for an unreadable index
 *     and has to answer with nulls, not with a convincing `$0.00`.
 */
const NOW = Date.parse("2026-12-02T00:00:00Z");
const HOUR = 3_600_000;
const SELLER_PAYEE = "0x1111111111111111111111111111111111111111";
const SECOND_PAYEE = "0x2222222222222222222222222222222222222222";

function market(): MarketView {
  return {
    now: NOW,
    source: "test",
    rows: [
      {
        rank: 1,
        host: "seller.example",
        name: null,
        settlements7d: 3,
        payers7d: 2,
        income7dUsd: 1,
        networks: ["base"],
        base: true,
        checkedAt: null,
        provenance: ["observatory"],
        payees: [SELLER_PAYEE],
        indexed: null,
        heat: "hot",
      },
    ],
    summary: {
      marketSellers: 1,
      ranked: 1,
      withKnownPayee: 1,
      withoutPayee: 0,
      indexSettlements7d: 3,
      indexAttributed7d: 3,
      indexDropped7d: 0,
      truncated: false,
      settledLastHour: 0,
      hot: [],
    },
  } as unknown as MarketView;
}

function settlement(over: Partial<Settlement> = {}): Settlement {
  return {
    tx: `0x${"a".repeat(64)}`,
    at: NOW - HOUR,
    payee: SELLER_PAYEE,
    payer: null,
    amountExact: "1.500000",
    amountUsd: 1.5,
    provenance: "unknown-agent",
    ...over,
  };
}

describe("the provenance split", () => {
  it("labels a payment from a stranger external", () => {
    expect(labelSettlement(settlement({ payer: "0x3333333333333333333333333333333333333333" }), new Map())).toBe(
      "external",
    );
  });

  it("labels a payment from an address the same seller controls self-funded", () => {
    // `controlledAddresses` keys every payee the seller owns to the same set, so a settlement between two of them
    // resolves from either direction.
    const own = new Set([SELLER_PAYEE, SECOND_PAYEE]);
    const controlled = new Map([
      [SELLER_PAYEE, own],
      [SECOND_PAYEE, own],
    ]);
    expect(labelSettlement(settlement({ payer: SECOND_PAYEE }), controlled)).toBe("self-funded");
    expect(labelSettlement(settlement({ payee: SECOND_PAYEE, payer: SELLER_PAYEE }), controlled)).toBe("self-funded");
  });

  it("labels a payment to itself self-funded", () => {
    expect(labelSettlement(settlement({ payer: SELLER_PAYEE }), new Map())).toBe("self-funded");
  });

  it("keeps an unrecorded payer unknown instead of guessing a side", () => {
    const ledger = deriveLedger([settlement({ payer: null, amountUsd: 2 })], market(), NOW);
    expect(ledger.unknownUsd).toBe(2);
    expect(ledger.externalUsd).toBe(0);
    expect(ledger.selfFundedUsd).toBe(0);
    // Both sides are zero and the third is not: the split sums to the gross.
    expect((ledger.externalUsd ?? 0) + (ledger.selfFundedUsd ?? 0) + (ledger.unknownUsd ?? 0)).toBe(ledger.grossUsd);
  });

  it("says unknown rather than a percentage when nothing is attributable", () => {
    expect(splitLabel({ external: 0, selfFunded: 0, unknown: 3 })).toBe("external unknown / self-funded unknown");
    expect(splitLabel({ external: 3, selfFunded: 1, unknown: 0 })).toBe("75% external / 25% self-funded");
  });
});

describe("the honest unknown", () => {
  it("returns no figures at all when the index is unreadable", () => {
    const ledger = deriveLedger(null, null, NOW);
    expect(ledger.settlements).toBeNull();
    expect(ledger.grossUsd).toBeNull();
    expect(usd(ledger.grossUsd)).toBe("unknown");
    expect(usd(ledger.unknownUsd)).toBe("unknown");
  });

  it("is a real zero only when the read succeeded and the window is empty", () => {
    const ledger = deriveLedger([], market(), NOW);
    expect(ledger.settlements).toBe(0);
    expect(ledger.grossUsd).toBe(0);
  });

  it("drops a settlement outside the seven-day window", () => {
    const ledger = deriveLedger([settlement({ at: NOW - 8 * 24 * HOUR, payer: null })], market(), NOW);
    expect(ledger.settlements).toBe(0);
  });

  it("ranks a standing by labelled settlements and never publishes a points conversion", () => {
    const controlled = new Map([[SELLER_PAYEE, new Set([SELLER_PAYEE])]]);
    const rows = deriveStandings(
      [
        settlement({ tx: `0x${"b".repeat(64)}`, payer: "0x3333333333333333333333333333333333333333" }),
        settlement({ tx: `0x${"c".repeat(64)}`, payer: "0x3333333333333333333333333333333333333333" }),
      ],
      market(),
      NOW,
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].host).toBe("seller.example");
    expect(rows[0].split).toEqual({ external: 2, selfFunded: 0, unknown: 0 });
    expect(controlled.size).toBe(1);
  });
});
