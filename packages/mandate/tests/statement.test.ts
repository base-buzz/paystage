import { describe, expect, it } from "vitest";
import {
  BATCH_SETTLEMENT_SCHEME,
  buildCapturedStatement,
  isBatchSettlementCapture,
} from "../src/index.js";

/**
 * #1052: a captured batch-settlement statement keeps the channel id, the voucher's claim and the
 * batch transaction in fields of their own, so a batch hash is never read as a per-call anchor.
 */

const CHANNEL_ID = `0x${"a".repeat(64)}`;
const AUTH_HASH = `0x${"b".repeat(64)}`;
const BATCH_TX = `0x${"c".repeat(64)}`;
const NETWORK = "eip155:8453";

describe("buildCapturedStatement", () => {
  it("leaves an exact-scheme statement exactly as it was", () => {
    const statement = buildCapturedStatement({
      scheme: "exact",
      transaction: `0x${"1".repeat(64)}`,
      amount: "2000",
      network: NETWORK,
    });
    expect(statement).toEqual({
      scheme: "exact",
      transaction: `0x${"1".repeat(64)}`,
      amount: "2000",
      network: NETWORK,
      batch: null,
    });
    expect(statement.batch).toBeNull();
  });

  it("carries a batch capture in separate fields and leaves the per-call fields empty", () => {
    const statement = buildCapturedStatement({
      scheme: BATCH_SETTLEMENT_SCHEME,
      amount: "2000",
      transaction: `0x${"f".repeat(64)}`,
      network: NETWORK,
      batch: {
        channelId: CHANNEL_ID,
        authorizationHash: AUTH_HASH,
        cumulativeAmount: "25000000",
        transaction: BATCH_TX,
        network: NETWORK,
      },
    });

    expect(statement.transaction).toBeNull();
    expect(statement.network).toBeNull();
    expect(statement.batch).toEqual({
      channelId: CHANNEL_ID,
      authorizationHash: AUTH_HASH,
      cumulativeAmount: "25000000",
      transaction: BATCH_TX,
      network: NETWORK,
      unavailable: [],
    });
    // The signed per-call amount is still readable; it is not a settlement claim.
    expect(statement.amount).toBe("2000");
    expect(isBatchSettlementCapture(statement)).toBe(true);
  });

  it("records a missing voucher member as null with a reason, never 0 and never a per-call value", () => {
    const statement = buildCapturedStatement({
      scheme: BATCH_SETTLEMENT_SCHEME,
      transaction: BATCH_TX,
      network: NETWORK,
      amount: "2000",
      batch: { channelId: CHANNEL_ID, transaction: BATCH_TX, network: NETWORK },
    });

    expect(statement.batch?.authorizationHash).toBeNull();
    expect(statement.batch?.cumulativeAmount).toBeNull();
    expect(statement.batch?.cumulativeAmount).not.toBe("0");
    expect(statement.batch?.unavailable).toEqual(
      expect.arrayContaining([expect.stringContaining("authorizationHash"), expect.stringContaining("cumulativeAmount")]),
    );
    expect(isBatchSettlementCapture(statement)).toBe(false);
  });

  it("never copies the exact/upto transaction or network into the batch block", () => {
    const statement = buildCapturedStatement({
      scheme: BATCH_SETTLEMENT_SCHEME,
      transaction: BATCH_TX,
      network: NETWORK,
      amount: "2000",
    });
    expect(statement.batch?.transaction).toBeNull();
    expect(statement.batch?.network).toBeNull();
    expect(statement.batch?.unavailable.join(" ")).toMatch(/transaction/);
    expect(statement.batch?.unavailable.join(" ")).toMatch(/network/);
  });

  it("does not treat an exact statement as a batch capture", () => {
    expect(
      isBatchSettlementCapture(
        buildCapturedStatement({ scheme: "exact", transaction: BATCH_TX, amount: "1", network: NETWORK }),
      ),
    ).toBe(false);
  });
});
