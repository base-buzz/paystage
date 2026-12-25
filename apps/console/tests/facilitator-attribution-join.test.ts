import { describe, expect, it } from "vitest";
import sets from "./fixtures/facilitator-transfer-log-sets.json";
import realMap from "../../../data/exclusions/facilitator-addresses.json";
import generated from "@/lib/facilitator-attribution.generated.json";
import {
  COVERAGE_LIMITS,
  facilitatorIndex,
  labelTransfer,
  summariseAttribution,
  type FacilitatorMap,
  type SubmittedTransfer,
} from "@/lib/facilitator-attribution";

/**
 * #1898 — the facilitator share is a **transaction-level** join, never a transfer-log one.
 *
 * A USDC `Transfer` log carries two addresses: `from` (the buyer/authoriser) and `to` (the
 * seller's payTo). Neither is a facilitator. The facilitator is the **transaction sender**
 * (`tx.from`, the EIP-3009 submitter), and that is the only column `labelTransfer` may attribute
 * from.
 *
 * The fixture is the evidence: R801's 20-address Coinbase sending pool (all 20 on the committed
 * facilitator map) against the token senders and payees of the R756 logs. The pool is 0 of 20 in
 * both transfer-log columns, so a code path that attributed from `from` or `to` would not find a
 * facilitator even when one is present in the transaction. This test pins that:
 *
 *  - every pool address is a mapped Coinbase settler;
 *  - the pool appears in neither transfer-log column;
 *  - a transfer whose log columns are the pool, submitted by the buyer, is self-settled;
 *  - a transfer whose log columns are the pool, submitted by a pool address, is a facilitator —
 *    which is the tx-level join, the only thing that may claim one;
 *  - the published coverage limits say the join is transaction-level and not transfer-log.
 */

const MAP = realMap as unknown as FacilitatorMap;
const INDEX = facilitatorIndex(MAP);
const POOL = sets.coinbasePool.map((address) => address.toLowerCase());
const TOKEN_SENDERS = new Set(sets.r756.tokenSenders.map((address) => address.toLowerCase()));
const PAYEES = new Set(sets.r756.payees.map((address) => address.toLowerCase()));
const BUYER = "0x9999999999999999999999999999999999999999";
const SELLER = "0xabcabcabcabcabcabcabcabcabcabcabcabcabca";

function transfer(overrides: Partial<SubmittedTransfer> = {}): SubmittedTransfer {
  return {
    tx: `0x${"c".repeat(64)}`,
    logIndex: 0,
    block: 73_000_000,
    from: POOL[0],
    to: POOL[1],
    amountAtomic: "1000000",
    amountUsdc: 1,
    txFrom: BUYER,
    ...overrides,
  };
}

describe("the 20-address Coinbase pool is a transaction-sender set (#1898)", () => {
  it("is 20 addresses, every one a Coinbase settler on the committed map", () => {
    expect(POOL).toHaveLength(20);
    expect(new Set(POOL).size).toBe(20);
    for (const address of POOL) expect(INDEX.get(address)).toBe("Coinbase");
  });

  it("is 0 of 20 among the 266 token senders and 0 among the 407 payees of the R756 logs", () => {
    expect(TOKEN_SENDERS.size).toBe(266);
    expect(PAYEES.size).toBe(407);
    expect(POOL.filter((address) => TOKEN_SENDERS.has(address))).toEqual([]);
    expect(POOL.filter((address) => PAYEES.has(address))).toEqual([]);
  });
});

describe("a transfer-log attribution never claims a facilitator (#1898)", () => {
  it("does not attribute a transfer whose log columns are the pool when the submitter is the buyer", () => {
    const label = labelTransfer(transfer({ from: POOL[0], to: POOL[1], txFrom: BUYER }), INDEX);
    expect(label.kind).toBe("unattributed");
    expect(label.operator).toBeNull();
  });

  it("still labels a direct buyer send self-settled, with no facilitator on the log columns", () => {
    const label = labelTransfer(transfer({ from: BUYER, to: SELLER, txFrom: BUYER }), INDEX);
    expect(label.kind).toBe("self-settled");
    expect(label.operator).toBeNull();
  });

  it("attributes only when the transaction sender itself is on the map", () => {
    for (const logColumns of [
      { from: BUYER, to: SELLER },
      { from: POOL[0], to: POOL[1] },
    ]) {
      const label = labelTransfer(transfer({ ...logColumns, txFrom: POOL[0] }), INDEX);
      expect(label.kind).toBe("facilitator");
      expect(label.operator).toBe("Coinbase");
    }
  });

  it("keeps the Coinbase split at zero when every transfer's log columns are the pool", () => {
    const transfers = POOL.map((address, index) =>
      transfer({
        tx: `0x${index.toString(16).padStart(64, "0")}`,
        from: address,
        to: POOL[(index + 1) % POOL.length],
        /* The log columns are the pool; the submitter is a buyer the map does not name. */
        txFrom: BUYER,
      }),
    );
    const summary = summariseAttribution(transfers, MAP);
    const coinbase = summary.split.find((row) => row.operator === "Coinbase");
    expect(coinbase).toMatchObject({ transfers7d: 0, usdc: 0, atomic: "0" });
    expect(summary.selfSettled.transfers7d).toBe(0);
    expect(summary.unattributed.transfers7d).toBe(POOL.length);
  });

  it("states the join is transaction-level, not transfer-log, in the published coverage limits", () => {
    const limits = COVERAGE_LIMITS.join("\n");
    expect(limits).toMatch(/transaction-level, not transfer-log/);
    expect(limits).toMatch(/never read from a transfer-log column/);
    expect(limits).toMatch(/20-address Coinbase/);
    expect(limits).toMatch(/266 token senders/);
    expect(limits).toMatch(/407 payees/);
    expect(limits).toMatch(/R756/);
    /* The committed output carries the same limits, so a stale generated file is red here. */
    expect(generated.coverage.limits.join("\n")).toBe(limits);
  });
});
