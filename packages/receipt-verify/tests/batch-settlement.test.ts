import { describe, expect, it } from "vitest";
import { BATCH_VOUCHER_CHECK_NOT_IMPLEMENTED, verifyBatchSettlement } from "../src/index.js";

/**
 * #1052: the verifier must never turn a batch transaction into a per-call settlement. No voucher
 * check exists in this package, so a batch statement always gets the named not-implemented status,
 * never `ok`, and never a line that reads as "settled on chain".
 */

const CHANNEL_ID = `0x${"a".repeat(64)}`;
const AUTH_HASH = `0x${"b".repeat(64)}`;
const BATCH_TX = `0x${"c".repeat(64)}`;

const complete = {
  scheme: "batch-settlement",
  transaction: null,
  amount: "2000",
  network: null,
  batch: {
    channelId: CHANNEL_ID,
    authorizationHash: AUTH_HASH,
    cumulativeAmount: "25000000",
    transaction: BATCH_TX,
    network: "eip155:8453",
    unavailable: [] as string[],
  },
};

describe("verifyBatchSettlement", () => {
  it("says exactly `batch — voucher check not implemented` instead of implying a check", () => {
    const checked = verifyBatchSettlement(complete);
    expect(checked.ok).toBe(false);
    expect(checked.status).toBe("voucher-check-not-implemented");
    expect(checked.label).toBe(BATCH_VOUCHER_CHECK_NOT_IMPLEMENTED);
    expect(checked.label).toBe("batch — voucher check not implemented");
    expect(checked.label).not.toContain("settled");
  });

  it("returns the same named status when the voucher fields are absent", () => {
    const missing = {
      ...complete,
      batch: { ...complete.batch, authorizationHash: null, cumulativeAmount: null, unavailable: ["authorizationHash: absent"] },
    };
    const checked = verifyBatchSettlement(missing);
    expect(checked.ok).toBe(false);
    expect(checked.status).toBe("voucher-check-not-implemented");
    expect(checked.label).toBe(BATCH_VOUCHER_CHECK_NOT_IMPLEMENTED);
    expect(checked.reason).toContain("authorizationHash");
    expect(checked.unavailable).toContain("authorizationHash: absent");
  });

  it("has no option that turns the batch statement into a pass", () => {
    // The function takes one argument; a caller cannot supply a channel read to make it accept.
    expect(verifyBatchSettlement.length).toBe(1);
  });

  it("does not apply the batch check to an exact-scheme statement and does not pass it either", () => {
    const checked = verifyBatchSettlement({
      scheme: "exact",
      transaction: BATCH_TX,
      amount: "2000",
      network: "eip155:8453",
      batch: null,
    });
    expect(checked.ok).toBe(false);
    expect(checked.status).toBe("not-batch-settlement");
    expect(checked.label).not.toContain("settled");
  });

  it("reports a non-object as malformed, never as settled", () => {
    const checked = verifyBatchSettlement(null);
    expect(checked.ok).toBe(false);
    expect(checked.status).toBe("malformed");
  });
});
