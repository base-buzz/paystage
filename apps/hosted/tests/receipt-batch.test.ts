import { describe, expect, it } from "vitest";
import {
  buildReceipt,
  publicKeyJwk,
  verifyReceipt,
  type ReceiptPayment,
} from "../src/receipt.js";
import {
  BATCH_SETTLEMENT_SCHEME,
  buildCapturedStatement,
  isBatchSettlementCapture,
} from "@paystage/mandate";
import {
  BATCH_VOUCHER_CHECK_NOT_IMPLEMENTED,
  verifyBatchSettlement,
} from "@paystage/receipt-verify";

/**
 * #1052: a batch-settlement call has no per-call transaction. The captured statement carries the
 * channel id, the signed voucher's authorizationHash/cumulativeAmount and the batch transaction in
 * fields separate from the exact-scheme transaction/amount; the verifier names the check it does
 * not perform instead of implying a settlement.
 */

const CHANNEL_ID = `0x${"a".repeat(64)}`;
const AUTH_HASH = `0x${"b".repeat(64)}`;
const BATCH_TX = `0x${"c".repeat(64)}`;
const EXACT_TX = `0x${"d".repeat(64)}`;
const NETWORK = "eip155:8453";

const batchCapture = {
  channelId: CHANNEL_ID,
  authorizationHash: AUTH_HASH,
  cumulativeAmount: "25000000",
  transaction: BATCH_TX,
  network: NETWORK,
};

async function makeKey(): Promise<string> {
  const pair = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, [
    "sign",
    "verify",
  ])) as CryptoKeyPair;
  const pkcs8 = (await crypto.subtle.exportKey("pkcs8", pair.privateKey)) as ArrayBuffer;
  return btoa(String.fromCharCode(...new Uint8Array(pkcs8)));
}

const decision = { decision: "pay", reasons: [] };
const request = { scheme: BATCH_SETTLEMENT_SCHEME, network: NETWORK };
const policy = { version: 1 };

const batchPayment: ReceiptPayment = {
  scheme: BATCH_SETTLEMENT_SCHEME,
  network: NETWORK,
  asset: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
  amount: "2000",
  payee: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
  batch: batchCapture,
};

const exactPayment: ReceiptPayment = {
  scheme: "exact",
  network: NETWORK,
  asset: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
  amount: "2000",
  payee: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
};

describe("captured batch-settlement statement", () => {
  it("carries channelId, voucher claim and batch transaction in the batch block, apart from exact fields", () => {
    const statement = buildCapturedStatement({
      scheme: BATCH_SETTLEMENT_SCHEME,
      amount: "2000",
      // These exact/upto values are deliberately supplied and must not leak into the batch block.
      transaction: EXACT_TX,
      network: NETWORK,
      batch: batchCapture,
    });

    expect(statement.transaction).toBeNull();
    expect(statement.network).toBeNull();
    expect(statement.batch).toEqual({ ...batchCapture, unavailable: [] });
    expect(statement.amount).toBe("2000");
    expect(isBatchSettlementCapture(statement)).toBe(true);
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

    expect(receipt.payment?.batch).toEqual(batchCapture);
    expect(Object.keys(receipt.payment ?? {})).not.toContain("transaction");
    expect(receipt.signed).toBe(true);
    const jwk = await publicKeyJwk(key);
    expect(await verifyReceipt(receipt, jwk as JsonWebKey)).toBe("valid");
  });
});

describe("a batch statement missing the voucher", () => {
  it("records null with a reason, never 0, and the verifier returns the named not-implemented status", () => {
    const statement = buildCapturedStatement({
      scheme: BATCH_SETTLEMENT_SCHEME,
      amount: "2000",
      batch: {
        channelId: CHANNEL_ID,
        transaction: BATCH_TX,
        network: NETWORK,
      },
    });

    expect(statement.batch?.authorizationHash).toBeNull();
    expect(statement.batch?.cumulativeAmount).toBeNull();
    expect(statement.batch?.cumulativeAmount).not.toBe("0");
    expect(statement.batch?.unavailable.join(" ")).toMatch(/authorizationHash/);
    expect(statement.batch?.unavailable.join(" ")).toMatch(/cumulativeAmount/);
    expect(isBatchSettlementCapture(statement)).toBe(false);

    const checked = verifyBatchSettlement(statement);
    expect(checked.ok).toBe(false);
    expect(checked.status).toBe("voucher-check-not-implemented");
    expect(checked.label).toBe(BATCH_VOUCHER_CHECK_NOT_IMPLEMENTED);
    expect(checked.label).toBe("batch — voucher check not implemented");
    expect(checked.label).not.toContain("settled on chain");
  });
});

describe("the batch block cannot be populated from the exact/upto fields", () => {
  it("leaves batch.transaction and batch.network null when only the per-call fields are supplied", () => {
    const statement = buildCapturedStatement({
      scheme: BATCH_SETTLEMENT_SCHEME,
      transaction: EXACT_TX,
      network: NETWORK,
      amount: "2000",
    });

    expect(statement.transaction).toBeNull();
    expect(statement.network).toBeNull();
    expect(statement.batch?.transaction).toBeNull();
    expect(statement.batch?.network).toBeNull();
    // The signed per-call amount is not a cumulative voucher figure.
    expect(statement.batch?.cumulativeAmount).toBeNull();
    expect(statement.batch?.unavailable.join(" ")).toMatch(/transaction/);
    expect(statement.batch?.unavailable.join(" ")).toMatch(/network/);

    expect(verifyBatchSettlement(statement).label).toBe(BATCH_VOUCHER_CHECK_NOT_IMPLEMENTED);
  });

  it("never carries a batch block on an exact or upto statement, even when one is supplied", () => {
    for (const scheme of ["exact", "upto"] as const) {
      const statement = buildCapturedStatement({
        scheme,
        transaction: EXACT_TX,
        amount: "2000",
        network: NETWORK,
        batch: batchCapture,
      });
      expect(statement).toEqual({
        scheme,
        transaction: EXACT_TX,
        amount: "2000",
        network: NETWORK,
        batch: null,
      });
    }
  });
});

describe("exact/upto capture keeps today's shape", () => {
  it("builds the same exact statement with no batch block", async () => {
    const receipt = await buildReceipt({ decision, request, policy, payment: exactPayment });
    expect(receipt.payment).toEqual(exactPayment);
    expect(receipt.payment?.batch).toBeUndefined();

    expect(
      buildCapturedStatement({ scheme: "exact", transaction: EXACT_TX, amount: "2000", network: NETWORK }),
    ).toEqual({
      scheme: "exact",
      transaction: EXACT_TX,
      amount: "2000",
      network: NETWORK,
      batch: null,
    });
  });

  it("reports an exact/upto statement as out of scope, not as a batch pass", () => {
    const checked = verifyBatchSettlement(
      buildCapturedStatement({ scheme: "upto", transaction: EXACT_TX, amount: "1500", network: NETWORK }),
    );
    expect(checked.ok).toBe(false);
    expect(checked.status).toBe("not-batch-settlement");
  });
});
