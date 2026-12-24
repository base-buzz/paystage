import { describe, expect, it } from "vitest";
import { buildReceipt, publicKeyJwk, verifyReceipt, type ReceiptPayment } from "../src/receipt.js";
import { buildCapturedStatement } from "../../../packages/mandate/src/statement.js";
import { verifyBatchSettlement } from "../../../packages/receipt-verify/src/lifecycle.js";

/**
 * #1052: a batch-settlement call has no per-call transaction. The captured statement carries the
 * channel id, the signed voucher's authorizationHash/cumulativeAmount and the batch transaction in
 * fields separate from the exact-scheme transaction/amount; the verifier refuses to call that
 * "settled on chain" and either says the voucher check is not implemented or checks it against the
 * batch contract's own read.
 */

const CHANNEL_ID = `0x${"a".repeat(64)}`;
const AUTH_HASH = `0x${"b".repeat(64)}`;
const BATCH_TX = `0x${"c".repeat(64)}`;
const EXACT_TX = `0x${"d".repeat(64)}`;

async function makeKey(): Promise<string> {
  const pair = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, [
    "sign",
    "verify",
  ])) as CryptoKeyPair;
  const pkcs8 = (await crypto.subtle.exportKey("pkcs8", pair.privateKey)) as ArrayBuffer;
  return btoa(String.fromCharCode(...new Uint8Array(pkcs8)));
}

const decision = { decision: "pay", reasons: [] };
const request = { scheme: "batch-settlement", network: "eip155:8453" };
const policy = { version: 1 };

const batchPayment: ReceiptPayment = {
  scheme: "batch-settlement",
  network: "eip155:8453",
  asset: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
  amount: "2000",
  payee: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
  batch: {
    channelId: CHANNEL_ID,
    voucher: { authorizationHash: AUTH_HASH, cumulativeAmount: "25000000" },
    transaction: BATCH_TX,
    network: "eip155:8453",
  },
};

const exactPayment: ReceiptPayment = {
  scheme: "exact",
  network: "eip155:8453",
  asset: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
  amount: "2000",
  payee: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
};

describe("captured batch-settlement statement", () => {
  it("keeps channelId, voucher claim and batch transaction apart from the exact fields", () => {
    const statement = buildCapturedStatement({
      scheme: "batch-settlement",
      amount: "2000",
      transaction: EXACT_TX,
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
  });

  it("passes the batch block through the signed receipt payload", async () => {
    const key = await makeKey();
    const receipt = await buildReceipt({
      decision,
      request,
      policy,
      payment: batchPayment,
      signingKeyPkcs8B64: key,
    });

    expect(receipt.payment?.batch).toEqual(batchPayment.batch);
    expect(receipt.signed).toBe(true);
    const jwk = await publicKeyJwk(key);
    expect(await verifyReceipt(receipt, jwk as JsonWebKey)).toBe("valid");
  });
});

describe("batch verifier output", () => {
  const statement = buildCapturedStatement({
    scheme: "batch-settlement",
    amount: "2000",
    channelId: CHANNEL_ID,
    voucher: { authorizationHash: AUTH_HASH, cumulativeAmount: "25000000" },
    batchTransaction: BATCH_TX,
    batchNetwork: "eip155:8453",
  });

  it("a batch receipt with no channel read yields the honest label, never a settlement claim", () => {
    const checked = verifyBatchSettlement(statement);
    expect(checked.ok).toBe(false);
    if (checked.ok) throw new Error("unreachable");
    expect(checked.label).toBe("batch — voucher check not implemented");
    expect(checked.label).not.toContain("settled on chain");
  });

  it("a voucher amount above the batch claim is a named mismatch", () => {
    const checked = verifyBatchSettlement(statement, {
      channelRead: { channelId: CHANNEL_ID, totalClaimed: "24000000" },
    });
    expect(checked.ok).toBe(false);
    if (checked.ok) throw new Error("unreachable");
    expect(checked.status).toBe("voucher-mismatch");
    expect(checked.label).toContain("mismatch");
  });

  it("a checkable voucher is named as claimed in the batch transaction", () => {
    const checked = verifyBatchSettlement(statement, {
      channelRead: { channelId: CHANNEL_ID, totalClaimed: "25000000" },
    });
    expect(checked.ok).toBe(true);
    if (!checked.ok) throw new Error(checked.reason);
    expect(checked.label).toBe(`batch — voucher claimed in tx ${BATCH_TX}`);
  });
});

describe("exact receipt keeps today's behaviour", () => {
  it("carries no batch block and leaves its per-call transaction/amount intact", async () => {
    const receipt = await buildReceipt({ decision, request, policy, payment: exactPayment });
    expect(receipt.payment).toEqual(exactPayment);
    expect(receipt.payment?.batch).toBeUndefined();

    const statement = buildCapturedStatement({
      scheme: "exact",
      transaction: EXACT_TX,
      amount: "2000",
      network: "eip155:8453",
    });
    expect(statement.transaction).toBe(EXACT_TX);
    expect(statement.amount).toBe("2000");
    expect(statement.batch).toBeNull();

    const checked = verifyBatchSettlement(statement);
    expect(checked.ok).toBe(false);
    if (checked.ok) throw new Error("unreachable");
    expect(checked.status).toBe("not-batch-settlement");
  });

  it("keeps upto in the exact shape too", () => {
    const statement = buildCapturedStatement({
      scheme: "upto",
      transaction: EXACT_TX,
      amount: "1500",
      network: "eip155:8453",
    });
    expect(statement).toEqual({
      scheme: "upto",
      transaction: EXACT_TX,
      amount: "1500",
      network: "eip155:8453",
      batch: null,
    });
  });
});
