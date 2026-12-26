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

describe("buildCapturedStatement", () => {
  it("leaves an exact-scheme statement exactly as it was", () => {
    const statement = buildCapturedStatement({
      scheme: "exact",
      transaction: `0x${"1".repeat(64)}`,
      amount: "2000",
      network: "eip155:8453",
    });
    expect(statement).toEqual({
      scheme: "exact",
      transaction: `0x${"1".repeat(64)}`,
      amount: "2000",
      network: "eip155:8453",
      batch: null,
    });
  });

  it("carries a batch capture in separate fields and leaves the per-call transaction empty", () => {
    const statement = buildCapturedStatement({
      scheme: BATCH_SETTLEMENT_SCHEME,
      amount: "2000",
      transaction: `0x${"f".repeat(64)}`,
      network: "eip155:8453",
      channelId: CHANNEL_ID,
      voucher: { authorizationHash: AUTH_HASH, cumulativeAmount: "25000000" },
      batchTransaction: BATCH_TX,
      batchNetwork: "eip155:8453",
    });

    expect(statement.transaction).toBeNull();
    expect(statement.network).toBeNull();
    expect(statement.batch).toEqual({
      channelId: CHANNEL_ID,
      voucher: { authorizationHash: AUTH_HASH, cumulativeAmount: "25000000" },
      transaction: BATCH_TX,
      network: "eip155:8453",
    });
    // The signed per-call amount is still readable; it is not a settlement claim.
    expect(statement.amount).toBe("2000");
    expect(isBatchSettlementCapture(statement)).toBe(true);
  });

  it("refuses a partial batch capture rather than writing a batch hash as per-call", () => {
    expect(() =>
      buildCapturedStatement({
        scheme: BATCH_SETTLEMENT_SCHEME,
        batchTransaction: BATCH_TX,
        batchNetwork: "eip155:8453",
      }),
    ).toThrow(/channelId/);

    expect(() =>
      buildCapturedStatement({
        scheme: BATCH_SETTLEMENT_SCHEME,
        channelId: CHANNEL_ID,
        batchTransaction: BATCH_TX,
        batchNetwork: "eip155:8453",
      }),
    ).toThrow(/authorizationHash/);
  });

  it("does not treat an exact statement as a batch capture", () => {
    expect(
      isBatchSettlementCapture(
        buildCapturedStatement({ scheme: "exact", transaction: BATCH_TX, amount: "1", network: "eip155:8453" }),
      ),
    ).toBe(false);
  });
});
