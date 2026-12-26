import { describe, expect, it } from "vitest";
import {
  BATCH_VOUCHER_CHECK_NOT_IMPLEMENTED,
  verifyBatchSettlement,
} from "../src/index.js";

/**
 * #1052: the verifier must never turn a batch transaction into a per-call settlement. With no
 * channel read it says the check is not implemented; with one, it checks the voucher against the
 * batch contract's own `totalClaimed` and names the batch transaction only when the claim holds.
 */

const CHANNEL_ID = `0x${"a".repeat(64)}`;
const AUTH_HASH = `0x${"b".repeat(64)}`;
const BATCH_TX = `0x${"c".repeat(64)}`;

const statement = {
  scheme: "batch-settlement",
  transaction: null,
  amount: "2000",
  network: null,
  batch: {
    channelId: CHANNEL_ID,
    voucher: { authorizationHash: AUTH_HASH, cumulativeAmount: "25000000" },
    transaction: BATCH_TX,
    network: "eip155:8453",
  },
};

describe("verifyBatchSettlement", () => {
  it("says exactly `batch — voucher check not implemented` when it has no channel read", () => {
    const checked = verifyBatchSettlement(statement);
    expect(checked.ok).toBe(false);
    if (checked.ok) throw new Error("unreachable");
    expect(checked.status).toBe("voucher-check-not-implemented");
    expect(checked.label).toBe(BATCH_VOUCHER_CHECK_NOT_IMPLEMENTED);
    expect(checked.label).toBe("batch — voucher check not implemented");
    expect(checked.label).not.toContain("settled on chain");
  });

  it("checks the voucher in the batch contract's read and names the batch transaction", () => {
    const checked = verifyBatchSettlement(statement, {
      channelRead: { channelId: CHANNEL_ID, network: "eip155:8453", totalClaimed: 25_000_000n },
    });
    expect(checked.ok).toBe(true);
    if (!checked.ok) throw new Error(checked.reason);
    expect(checked.label).toBe(`batch — voucher claimed in tx ${BATCH_TX}`);
    expect(checked.label).not.toContain("settled on chain");
  });

  it("refuses a voucher whose cumulative amount exceeds the batch claim", () => {
    const checked = verifyBatchSettlement(statement, {
      channelRead: { channelId: CHANNEL_ID, totalClaimed: "19000000" },
    });
    expect(checked.ok).toBe(false);
    if (checked.ok) throw new Error("unreachable");
    expect(checked.status).toBe("voucher-mismatch");
    expect(checked.label).toContain("mismatch");
    expect(checked.label).toContain("25000000");
    expect(checked.label).toContain("19000000");
  });

  it("does not apply the batch check to an exact-scheme statement", () => {
    const checked = verifyBatchSettlement({
      scheme: "exact",
      transaction: BATCH_TX,
      amount: "2000",
      network: "eip155:8453",
      batch: null,
    });
    expect(checked.ok).toBe(false);
    if (checked.ok) throw new Error("unreachable");
    expect(checked.status).toBe("not-batch-settlement");
    expect(checked.label).not.toContain("settled on chain");
  });

  it("treats a read with no totalClaimed as no check at all", () => {
    const checked = verifyBatchSettlement(statement, { channelRead: { channelId: CHANNEL_ID } });
    expect(checked.ok).toBe(false);
    if (checked.ok) throw new Error("unreachable");
    expect(checked.status).toBe("voucher-check-not-implemented");
    expect(checked.label).toBe(BATCH_VOUCHER_CHECK_NOT_IMPLEMENTED);
  });

  it("refuses a read for a different channel", () => {
    const checked = verifyBatchSettlement(statement, {
      channelRead: { channelId: `0x${"d".repeat(64)}`, totalClaimed: "25000000" },
    });
    expect(checked.ok).toBe(false);
    if (checked.ok) throw new Error("unreachable");
    expect(checked.status).toBe("voucher-mismatch");
  });
});
