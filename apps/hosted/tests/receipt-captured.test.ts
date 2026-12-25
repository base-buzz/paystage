import { describe, expect, it } from "vitest";
import { Hono } from "hono";
import type { Policy } from "@paystage/policy";
import { issueLifecycle, settledAmount, verifyChain, type ReceiptLike } from "@paystage/receipt-verify";
import { createApp } from "../src/app.js";
import { BUNDLE_STORE_VAR, type BundleRecord, type BundleStore, type StoredBundle } from "../src/bundle-store.js";
import {
  buildCapturedStatement,
  settledAtomic,
  settlementCaptureMiddleware,
  settlementTxHash,
} from "../src/settlement.js";
import { buildReceipt, receiptDigest } from "../src/receipt.js";

/**
 * #1026 — the receipt proves the ceiling, the captured statement proves the charge.
 *
 * Fixtures are generated in-process: no network, no committed key. The cases that matter are the
 * ones the row calls out — `upto` labels its amount a maximum, the settled statement verifies, a
 * settled amount above the ceiling fails, and a receipt with no statement says "not captured"
 * instead of quietly reporting the ceiling.
 */

const PAY_TO = "0x209693Bc6afc0C5328bA36FaF03C514EF312287C";
const ASSET = "0x036CbD53842c5426634e7929541eC2318f3dCF7e";
const NETWORK = "eip155:84532";
const TX = `0x${"ab".repeat(32)}`;

const policy: Policy = {
  version: 1,
  max_amount: { value: "1.00", asset: "USDC", decimals: 6 },
  allowed_pay_to: [PAY_TO],
  allowed_assets: [{ symbol: "USDC", decimals: 6, address: ASSET, network: NETWORK }],
  allowed_networks: [NETWORK],
  max_timeout_seconds: 300,
  unknown_payee: "deny",
};

const baseEnv = {
  PAYSTAGE_PAYTO: "0x000000000000000000000000000000000000dEaD",
  PAYSTAGE_NETWORK: NETWORK,
};

async function makeKey(): Promise<{ pkcs8: string; jwk: Record<string, unknown>; kid: string }> {
  const pair = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, [
    "sign",
    "verify",
  ])) as CryptoKeyPair;
  const pkcs8 = btoa(
    String.fromCharCode(...new Uint8Array((await crypto.subtle.exportKey("pkcs8", pair.privateKey)) as ArrayBuffer)),
  );
  const jwk = (await crypto.subtle.exportKey("jwk", pair.publicKey)) as unknown as Record<string, unknown>;
  return { pkcs8, jwk, kid: "k-1026" };
}

async function receiptFor(
  key: { pkcs8: string; kid: string },
  overrides: {
    scheme?: string;
    amount?: string;
    amount_kind?: "exact" | "max";
    payee?: string;
    now?: Date;
  } = {},
): Promise<ReceiptLike> {
  return (await buildReceipt({
    decision: { decision: "pay", reasons: [] },
    request: { x402Version: 2 },
    policy,
    payment: {
      scheme: overrides.scheme ?? "upto",
      network: NETWORK,
      asset: ASSET,
      amount: overrides.amount ?? "1000000",
      ...(overrides.amount_kind === undefined ? {} : { amount_kind: overrides.amount_kind }),
      payee: overrides.payee ?? PAY_TO,
    },
    signingKeyPkcs8B64: key.pkcs8,
    keyId: key.kid,
    ttlSeconds: 0,
    now: overrides.now ?? new Date("2026-12-13T00:00:00.000Z"),
  })) as unknown as ReceiptLike;
}

function fakeStore(records: BundleRecord[]): BundleStore & { calls: string[] } {
  const byId = new Map(records.map((r) => [r.id, { ...r } as StoredBundle]));
  const calls: string[] = [];
  return {
    calls,
    async get(id: string): Promise<StoredBundle | null> {
      calls.push(id);
      return byId.get(id) ?? null;
    },
    async put(record: BundleRecord): Promise<void> {
      byId.set(record.id, { ...(byId.get(record.id) ?? {}), ...record } as StoredBundle);
    },
  };
}

describe("#1026 receipt amount kind", () => {
  for (const [scheme, expected] of [
    ["upto", "max"],
    ["exact", "exact"],
  ] as const) {
    it(`labels a ${scheme} challenge as amount_kind: "${expected}"`, async () => {
      const app = createApp(baseEnv, { protect: false });
      const accepts =
        scheme === "upto"
          ? [
              {
                scheme: "upto",
                network: NETWORK,
                maxAmountRequired: "2000000",
                asset: ASSET,
                payTo: PAY_TO,
                maxTimeoutSeconds: 60,
              },
            ]
          : [
              {
                scheme: "exact",
                network: NETWORK,
                amount: "2000000",
                asset: ASSET,
                payTo: PAY_TO,
                maxTimeoutSeconds: 60,
              },
            ];
      const res = await app.request("/v1/evaluate_mcp_payment", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ payment_required: { x402Version: 2, accepts }, policy }),
      });
      expect(res.status).toBe(200);
      const body = (await res.json()) as { receipt: { payment?: { amount_kind?: string } } };
      expect(body.receipt.payment?.amount_kind).toBe(expected);
    });
  }

  it("keeps old receipts (no amount_kind) verifying", async () => {
    const key = await makeKey();
    const legacy = await receiptFor(key, { amount_kind: undefined });
    const chain = await verifyChain(legacy, [], { jwk: { ...key.jwk, kid: key.kid } });
    expect(chain.ok).toBe(true);
    expect(legacy.payment?.amount_kind).toBeUndefined();
  });
});

describe("#1026 captured statement at settlement", () => {
  it("names the receipt digest, the settled atomic amount and the tx hash", async () => {
    const key = await makeKey();
    const receipt = await receiptFor(key);
    const captured = await buildCapturedStatement({
      receipt,
      settlement: { success: true, amount: "400000", transaction: TX },
      signingKeyPkcs8B64: key.pkcs8,
      kid: key.kid,
      now: new Date("2026-12-13T00:00:05.000Z"),
    });
    expect(captured).toMatchObject({
      state: "captured",
      amount: "400000",
      tx: TX,
      receipt: await receiptDigest(receipt as never),
      signed: true,
    });
  });

  it("verifies against the published key and reports authorised X, settled Y", async () => {
    const key = await makeKey();
    const receipt = await receiptFor(key);
    const captured = await issueLifecycle(
      receipt,
      { state: "captured", amount: "400000", tx: TX, at: "2026-12-13T00:00:05.000Z" },
      { signingKeyPkcs8B64: key.pkcs8, kid: key.kid },
    );

    const chain = await verifyChain(receipt, [captured], { jwk: { ...key.jwk, kid: key.kid } });
    expect(chain).toMatchObject({
      ok: true,
      authorised: "1000000",
      settled: "400000",
      remaining: "400000",
      report: "authorised 1000000, settled 400000",
    });
    expect(settledAmount(chain)).toBe("400000");
  });

  it("fails a settled amount above the receipt's amount — the limit-broken case", async () => {
    const key = await makeKey();
    const receipt = await receiptFor(key);
    const over = await issueLifecycle(
      receipt,
      { state: "captured", amount: "1000001", tx: TX, at: "2026-12-13T00:00:05.000Z" },
      { signingKeyPkcs8B64: key.pkcs8, kid: key.kid },
    );

    const chain = await verifyChain(receipt, [over], { jwk: { ...key.jwk, kid: key.kid } });
    expect(chain.ok).toBe(false);
    if (!chain.ok) {
      expect(chain.status).toBe("limit-broken");
      expect(chain.reason).toContain("signed limit was broken");
    }
  });

  it("still verifies a receipt with no captured statement, and settles as 'not captured'", async () => {
    const key = await makeKey();
    const receipt = await receiptFor(key, { scheme: "exact", amount: "2000000", amount_kind: "exact" });

    const chain = await verifyChain(receipt, [], { jwk: { ...key.jwk, kid: key.kid } });
    expect(chain.ok).toBe(true);
    if (chain.ok) {
      expect(chain.settled).toBe("not captured");
      expect(chain.report).toBe("authorised 2000000, settled not captured");
      // Never the ceiling.
      expect(chain.settled).not.toBe("2000000");
    }
    expect(settledAmount(chain)).toBe("not captured");
  });

  it("does not sign a captured statement without a settled amount or tx", async () => {
    const key = await makeKey();
    const receipt = await receiptFor(key);
    expect(
      await buildCapturedStatement({
        receipt,
        settlement: { success: true, transaction: TX },
        signingKeyPkcs8B64: key.pkcs8,
      }),
    ).toBeNull();
    expect(
      await buildCapturedStatement({
        receipt,
        settlement: { success: true, amount: "400000" },
        signingKeyPkcs8B64: key.pkcs8,
      }),
    ).toBeNull();
  });

  it("extracts the settled amount and tx hash without inventing either", () => {
    expect(settledAtomic({ amount: "400000" })).toBe("400000");
    expect(settledAtomic({ amount: 400000 })).toBe("400000");
    expect(settledAtomic({})).toBeNull();
    expect(settledAtomic({ amount: "not-atomic" })).toBeNull();
    expect(settlementTxHash({ transaction: TX })).toBe(TX);
    expect(settlementTxHash({ txHash: TX })).toBe(TX);
    expect(settlementTxHash({})).toBeNull();
  });
});

describe("#1026 /runs/:id?format=receipt serves the chain", () => {
  it("serves receipt + captured statement when the bundle has one", async () => {
    const key = await makeKey();
    const receipt = await receiptFor(key);
    const captured = await issueLifecycle(
      receipt,
      { state: "captured", amount: "400000", tx: TX, at: "2026-12-13T00:00:05.000Z" },
      { signingKeyPkcs8B64: key.pkcs8, kid: key.kid },
    );
    const id = "1".repeat(64);
    const store = fakeStore([
      {
        id,
        decision: "pay",
        events: "",
        proof: "{}",
        receipt: JSON.stringify(receipt),
        lifecycle: JSON.stringify([captured]),
        summary: "",
      },
    ]);
    const app = createApp(baseEnv, { protect: false, bundleStore: store });

    const res = await app.request(`/runs/${id}?format=receipt`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      schema: string;
      receipt: ReceiptLike;
      lifecycle: unknown[];
    };
    expect(body.schema).toBe("paystage.receipt-chain.v1");
    expect(body.lifecycle).toHaveLength(1);

    const chain = await verifyChain(body.receipt, body.lifecycle, {
      jwk: { ...key.jwk, kid: key.kid },
    });
    expect(chain).toMatchObject({ ok: true, settled: "400000" });
  });

  it("still serves the bare receipt for a bundle with no lifecycle", async () => {
    const key = await makeKey();
    const receipt = await receiptFor(key);
    const id = "2".repeat(64);
    const store = fakeStore([
      { id, decision: "pay", events: "", proof: "{}", receipt: JSON.stringify(receipt), summary: "" },
    ]);
    const app = createApp(baseEnv, { protect: false, bundleStore: store });

    const res = await app.request(`/runs/${id}?format=receipt`);
    expect(res.status).toBe(200);
    expect((await res.json()) as ReceiptLike).toMatchObject({ issuer: "paystage" });
  });
});

describe("#1026 settlement capture attaches the statement to the stored bundle", () => {
  it("signs the captured statement from the settle response and stores it beside the receipt", async () => {
    const key = await makeKey();
    const receipt = await receiptFor(key);
    const id = "3".repeat(64);
    const store = fakeStore([
      { id, decision: "pay", events: "", proof: "{}", receipt: JSON.stringify(receipt), summary: "" },
    ]);

    const app = new Hono<{ Variables: { bundleStore: BundleStore | undefined } }>();
    app.use("*", async (c, next) => {
      c.set(BUNDLE_STORE_VAR, store);
      await next();
    });
    app.use("*", settlementCaptureMiddleware());
    app.get("/v1/paid_thing", (c) => {
      c.header(
        "payment-response",
        btoa(JSON.stringify({ success: true, amount: "400000", transaction: TX })),
      );
      return c.json({ receipt, bundle_id: id });
    });

    const res = await app.fetch(new Request("http://test.local/v1/paid_thing"), {
      RECEIPT_SIGNING_KEY_PKCS8: key.pkcs8,
      RECEIPT_SIGNING_KEY_ID: key.kid,
    });
    expect(res.status).toBe(200);

    const stored = await store.get(id);
    expect(stored?.lifecycle).toBeDefined();
    const statements = JSON.parse(stored!.lifecycle!) as unknown[];
    const chain = await verifyChain(receipt, statements, { jwk: { ...key.jwk, kid: key.kid } });
    expect(chain).toMatchObject({ ok: true, settled: "400000" });
  });
});
