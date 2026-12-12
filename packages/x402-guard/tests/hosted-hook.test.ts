import { describe, it, expect, vi, beforeAll } from "vitest";
import { x402Client } from "@x402/core/client";
import { ExactEvmScheme } from "@x402/evm";
import { privateKeyToAccount } from "viem/accounts";
import { hostedVerdictHook, DEFAULT_HOSTED_EVALUATE_URL } from "../src/index.js";
import type { ReceiptLike } from "@paystage/receipt-verify";

/**
 * `hostedVerdictHook` against a **real** `@x402/core` client.
 *
 * The client, the hook registry and the scheme that signs are the real SDK; only `fetch` is stubbed,
 * because the point of this file is that a network answer cannot move the signing path. The signer is
 * `ExactEvmScheme.createPaymentPayload`, spied on so every refusal can assert it was never called.
 *
 * Three fixture families: `pay` (allowed, receipt verified), `do_not_pay` (refused by the hosted rule)
 * and unreachable (network error, 5xx, malformed body, unverifiable receipt). The two refusals required
 * by the row assert the signer is untouched.
 */

const USDC = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
const PAY_TO = "0x1111111111111111111111111111111111111111";
const KEY_URL = "https://keys.test/paystage-receipt-key.json";

/** Fixed clock: receipts and the verifier both read it, so expiry tests do not depend on wall time. */
const NOW = new Date("2026-12-12T22:00:00.000Z");
const ISSUED_AT = new Date(NOW.getTime() - 30_000).toISOString();
const EXPIRES_AT = new Date(NOW.getTime() + 300_000).toISOString();

/** Throwaway literal key. Never funded, never used outside this file (matches v2-client.test.ts). */
const throwaway = privateKeyToAccount("0x1111111111111111111111111111111111111111111111111111111111111111");

const policy = {
  version: 1,
  max_amount: { value: "0.05", asset: "USDC", decimals: 6 },
  allowed_pay_to: [PAY_TO],
  allowed_assets: [{ symbol: "USDC", decimals: 6, address: USDC, network: "eip155:8453" }],
  allowed_networks: ["eip155:8453"],
  max_timeout_seconds: 300,
  unknown_payee: "deny",
};

const challenge = (amount = "2000", payTo = PAY_TO) => ({
  x402Version: 2,
  resource: { url: "https://api.example.com/paid" },
  accepts: [
    {
      scheme: "exact",
      network: "eip155:8453",
      amount,
      asset: USDC,
      payTo,
      maxTimeoutSeconds: 300,
      extra: { name: "USDC", version: "2" },
    },
  ],
});

const PAYMENT = { scheme: "exact", network: "eip155:8453", asset: USDC, amount: "2000", payee: PAY_TO };

/**
 * An independent canonicalisation, so a drift in the verifier's copy is not hidden by using that copy
 * to sign. Mirrors `@paystage/receipt-verify`'s documented rule: sorted keys, no whitespace.
 */
function canonical(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(",")}}`;
}

function base64Url(bytes: ArrayBuffer): string {
  let binary = "";
  for (const byte of new Uint8Array(bytes)) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

const signerKey = await (async () => {
  const pair = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, [
    "sign",
    "verify",
  ])) as CryptoKeyPair;
  const jwk = (await crypto.subtle.exportKey("jwk", pair.publicKey)) as Record<string, unknown>;
  return { privateKey: pair.privateKey, jwk: { ...jwk, kid: "k-hosted", use: "sig", alg: "ES256" } };
})();

async function receiptBody(
  decision: "pay" | "review" | "do_not_pay",
  overrides: Partial<ReceiptLike> = {},
): Promise<ReceiptLike> {
  const reasons = decision === "pay" ? [] : ["amount 0.002 USDC exceeds max_amount 0.001 USDC"];
  return {
    v: 1,
    issuer: "paystage",
    issued_at: ISSUED_AT,
    expires_at: EXPIRES_AT,
    payment: PAYMENT,
    service: { name: "@paystage/hosted", version: "test" },
    verdict: { decision, reasons, summary: `Decision: ${decision}.` },
    request_sha256: "a".repeat(64),
    policy_sha256: "b".repeat(64),
    ...overrides,
  };
}

async function signedReceipt(
  decision: "pay" | "review" | "do_not_pay",
  overrides: Partial<ReceiptLike> = {},
): Promise<ReceiptLike> {
  const body = await receiptBody(decision, overrides);
  const signature = await crypto.subtle.sign(
    { name: "ECDSA", hash: "SHA-256" },
    signerKey.privateKey,
    new TextEncoder().encode(canonical(body)),
  );
  return { ...body, signed: true, alg: "ECDSA-P256-SHA256", key_id: "k-hosted", signature: base64Url(signature) };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

/** The hosted response shape: the decision, the failed rule names, and the signed receipt. */
function envelope(decision: string, receipt: ReceiptLike, reasonCodes: string[] = []) {
  return {
    decision,
    reasons: reasonCodes,
    reason_codes: reasonCodes,
    receipt,
    seller_reputation: { host: "api.example.com", domain_age_days: 1200 },
  };
}

const urlOf = (input: RequestInfo | URL): string =>
  typeof input === "string" ? input : input instanceof URL ? input.href : input.url;

/**
 * The only stub in this file. `/v1/evaluate_mcp_payment` answers from the current fixture; the JWKS
 * URL answers with the throwaway public key. The SDK around it is untouched.
 */
function stubFetch(responder: () => Response | Promise<Response>) {
  const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
    const url = urlOf(input);
    if (url === KEY_URL) return jsonResponse({ keys: [signerKey.jwk], configured: true });
    if (url === DEFAULT_HOSTED_EVALUATE_URL) return responder();
    throw new Error(`unexpected fetch: ${url}`);
  });
  return fetchImpl as unknown as typeof fetch & {
    mock: { calls: Array<[RequestInfo | URL, RequestInit?]> };
  };
}

function clientWith(scheme: ExactEvmScheme, fetchImpl: typeof fetch, hooks: { onReview?: "pay" | "refuse" } = {}) {
  const signer = vi.spyOn(scheme, "createPaymentPayload");
  const client = x402Client.fromConfig({ schemes: [{ network: "eip155:8453", client: scheme }] });
  client.onBeforePaymentCreation(
    hostedVerdictHook({
      policy,
      fetchImpl,
      keyUrl: KEY_URL,
      now: NOW,
      ...hooks,
    }),
  );
  return { client, signer };
}

describe("hostedVerdictHook against a real @x402/core client", () => {
  // Generated keys are expensive relative to a test; one is enough for the file.
  beforeAll(() => {
    expect(signerKey.jwk.kid).toBe("k-hosted");
  });

  it("posts the challenge to the hosted endpoint and lets a verified pay verdict sign", async () => {
    const decision = "pay" as const;
    const receipt = await signedReceipt(decision);
    const fetchImpl = stubFetch(() => jsonResponse(envelope(decision, receipt)));
    const { client, signer } = clientWith(new ExactEvmScheme(throwaway), fetchImpl);

    const payload = await client.createPaymentPayload(challenge());

    expect(signer).toHaveBeenCalledTimes(1);
    expect(payload.accepted).toMatchObject({ payTo: PAY_TO, amount: "2000", asset: USDC });

    const [url, init] = fetchImpl.mock.calls.find(([input]) => urlOf(input) === DEFAULT_HOSTED_EVALUATE_URL)!;
    expect(urlOf(url)).toBe("https://api.paystage.xyz/v1/evaluate_mcp_payment");
    const body = JSON.parse(String(init?.body));
    expect(body.payment_required.accepts).toHaveLength(1);
    expect(body.payment_required.accepts[0]).toMatchObject({ payTo: PAY_TO, amount: "2000", asset: USDC });
    expect(body.policy).toEqual(policy);
  });

  it("refuses do_not_pay with the rule named and never calls the signer", async () => {
    const receipt = await signedReceipt("do_not_pay");
    const fetchImpl = stubFetch(() =>
      jsonResponse(envelope("do_not_pay", receipt, ["amount 0.002 USDC exceeds max_amount 0.001 USDC"])),
    );
    const { client, signer } = clientWith(new ExactEvmScheme(throwaway), fetchImpl);

    const failure = client.createPaymentPayload(challenge());
    await expect(failure).rejects.toThrow(/Payment creation aborted/);
    await expect(failure).rejects.toThrow(/paystage_do_not_pay: amount 0\.002 USDC exceeds max_amount/);
    expect(signer).not.toHaveBeenCalled();
  });

  it("refuses an unreachable gate with gate_unreachable and never calls the signer", async () => {
    const fetchImpl = stubFetch(() => {
      throw new TypeError("fetch failed");
    });
    const { client, signer } = clientWith(new ExactEvmScheme(throwaway), fetchImpl);

    const failure = client.createPaymentPayload(challenge());
    await expect(failure).rejects.toThrow(/Payment creation aborted/);
    await expect(failure).rejects.toThrow(/gate_unreachable/);
    expect(signer).not.toHaveBeenCalled();
  });

  it("treats a 5xx as gate_unreachable", async () => {
    const fetchImpl = stubFetch(() => jsonResponse({ error: "upstream" }, 503));
    const { client, signer } = clientWith(new ExactEvmScheme(throwaway), fetchImpl);

    const failure = client.createPaymentPayload(challenge());
    await expect(failure).rejects.toThrow(/gate_unreachable/);
    expect(signer).not.toHaveBeenCalled();
  });

  it("treats a malformed body as gate_unreachable", async () => {
    const fetchImpl = stubFetch(() => new Response("not json", { status: 200 }));
    const { client, signer } = clientWith(new ExactEvmScheme(throwaway), fetchImpl);

    const failure = client.createPaymentPayload(challenge());
    await expect(failure).rejects.toThrow(/gate_unreachable/);
    expect(signer).not.toHaveBeenCalled();
  });

  it("refuses a review verdict by default", async () => {
    const receipt = await signedReceipt("review");
    const fetchImpl = stubFetch(() => jsonResponse(envelope("review", receipt, ["seller host is 20 days old"])));
    const { client, signer } = clientWith(new ExactEvmScheme(throwaway), fetchImpl);

    const failure = client.createPaymentPayload(challenge());
    await expect(failure).rejects.toThrow(/paystage_review: seller host is 20 days old/);
    expect(signer).not.toHaveBeenCalled();
  });

  it("lets review proceed only when onReview is pay", async () => {
    const receipt = await signedReceipt("review");
    const fetchImpl = stubFetch(() => jsonResponse(envelope("review", receipt, ["seller host is 20 days old"])));
    const { client, signer } = clientWith(new ExactEvmScheme(throwaway), fetchImpl, { onReview: "pay" });

    await expect(client.createPaymentPayload(challenge())).resolves.toMatchObject({
      accepted: { payTo: PAY_TO },
    });
    expect(signer).toHaveBeenCalledTimes(1);
  });

  it("refuses a receipt that covers a different payment (receipt_mismatch) and never signs", async () => {
    // The signed receipt is internally valid but bound to a different amount.
    const receipt = await signedReceipt("pay", {
      payment: { ...PAYMENT, amount: "9000" },
    });
    const fetchImpl = stubFetch(() => jsonResponse(envelope("pay", receipt)));
    const { client, signer } = clientWith(new ExactEvmScheme(throwaway), fetchImpl);

    const failure = client.createPaymentPayload(challenge());
    await expect(failure).rejects.toThrow(/receipt_mismatch/);
    await expect(failure).rejects.toThrow(/different payment \(amount\)/);
    expect(signer).not.toHaveBeenCalled();
  });

  it("refuses a tampered receipt (bad signature) with receipt_mismatch", async () => {
    const receipt = await signedReceipt("pay");
    const tampered = { ...receipt, verdict: { ...receipt.verdict, decision: "pay", reasons: ["edited after signing"] } };
    const fetchImpl = stubFetch(() => jsonResponse(envelope("pay", tampered)));
    const { client, signer } = clientWith(new ExactEvmScheme(throwaway), fetchImpl);

    const failure = client.createPaymentPayload(challenge());
    await expect(failure).rejects.toThrow(/receipt_mismatch/);
    expect(signer).not.toHaveBeenCalled();
  });

  it("refuses an expired receipt with receipt_mismatch", async () => {
    const receipt = await signedReceipt("pay", {
      issued_at: new Date(NOW.getTime() - 600_000).toISOString(),
      expires_at: new Date(NOW.getTime() - 300_000).toISOString(),
    });
    const fetchImpl = stubFetch(() => jsonResponse(envelope("pay", receipt)));
    const { client, signer } = clientWith(new ExactEvmScheme(throwaway), fetchImpl);

    const failure = client.createPaymentPayload(challenge());
    await expect(failure).rejects.toThrow(/receipt_mismatch: the receipt does not cover these payment terms — this decision expired/);
    expect(signer).not.toHaveBeenCalled();
  });

  it("refuses a receipt with no expiry at all with receipt_mismatch", async () => {
    const receipt = await signedReceipt("pay", { expires_at: undefined });
    const fetchImpl = stubFetch(() => jsonResponse(envelope("pay", receipt)));
    const { client, signer } = clientWith(new ExactEvmScheme(throwaway), fetchImpl);

    const failure = client.createPaymentPayload(challenge());
    await expect(failure).rejects.toThrow(/receipt_mismatch: the receipt carries no expires_at/);
    expect(signer).not.toHaveBeenCalled();
  });

  it("treats an unfetchable issuer key as gate_unreachable (the proof could not be obtained)", async () => {
    const receipt = await signedReceipt("pay");
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      const url = urlOf(input);
      if (url === DEFAULT_HOSTED_EVALUATE_URL) return jsonResponse(envelope("pay", receipt));
      throw new TypeError("keys unavailable");
    }) as unknown as typeof fetch;
    const { client, signer } = clientWith(new ExactEvmScheme(throwaway), fetchImpl);

    const failure = client.createPaymentPayload(challenge());
    await expect(failure).rejects.toThrow(/gate_unreachable/);
    expect(signer).not.toHaveBeenCalled();
  });

  it("refuses a challenge that omits a term rather than asking for a weaker comparison", async () => {
    const fetchImpl = stubFetch(() => {
      throw new Error("must not be called: the challenge is unverifiable before any network call");
    });
    const hook = hostedVerdictHook({ policy, fetchImpl, keyUrl: KEY_URL, now: NOW });
    const incomplete = {
      paymentRequired: { x402Version: 2, resource: { url: "https://api.example.com/paid" }, accepts: [] },
      selectedRequirements: { scheme: "exact", network: "eip155:8453", asset: USDC, payTo: PAY_TO },
    };
    const out = await hook(incomplete as never);
    expect(out).toMatchObject({ abort: true });
    if (out && "reason" in out) expect(out.reason).toMatch(/receipt_mismatch: the challenge does not name amount/);
    expect((fetchImpl as unknown as { mock: { calls: unknown[] } }).mock.calls).toHaveLength(0);
  });

  it("matches the registered hook type exactly: the context is what @x402/core passes", () => {
    type Context = Parameters<Parameters<x402Client["onBeforePaymentCreation"]>[0]>[0];
    const hook: (context: Context) => Promise<void | { abort: true; reason: string }> = hostedVerdictHook({
      policy,
    });
    // Assignable to the registration's hook parameter, and the context type round-trips.
    const accepted: Parameters<x402Client["onBeforePaymentCreation"]>[0] = hook;
    const roundTrip: Context = {} as Parameters<typeof accepted>[0];
    expect(typeof accepted).toBe("function");
    expect(roundTrip).toBeDefined();
  });
});
