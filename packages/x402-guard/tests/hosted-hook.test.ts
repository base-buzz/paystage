import { describe, expect, it } from "vitest";
import { x402Client } from "@x402/core/client";
import {
  canonicalize,
  receiptPayload,
  type JwkLike,
  type ReceiptLike,
} from "@paystage/receipt-verify";
import {
  evaluateHostedCreation,
  paystageHostedHook,
  type HostedHookContext,
  type HostedHookOptions,
} from "../src/hosted-hook.js";

/**
 * Offline tests: the receipt key is generated in process, the hosted evaluator is a fetch mock and
 * the clock is fixed. Nothing here calls the live API.
 */

const USDC = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
const OTHER_USDC = "0x0000000000000000000000000000000000000001";
const PAY_TO = "0xc64a71e150cd21ebc4b12695850bed6b067743bc";
const OTHER_PAY_TO = "0x1111111111111111111111111111111111111111";
const NETWORK = "eip155:8453";
const AMOUNT = "2000";
const NOW = new Date("2026-12-24T12:00:00.000Z");

const policy = {
  version: 1,
  max_amount: { value: "0.05", asset: "USDC", decimals: 6 },
  allowed_assets: [{ symbol: "USDC", decimals: 6, address: USDC, network: NETWORK }],
  allowed_networks: [NETWORK],
  allowed_pay_to: [PAY_TO],
  max_timeout_seconds: 300,
  unknown_payee: "deny",
};

const requirement = {
  scheme: "exact",
  network: NETWORK,
  asset: USDC,
  amount: AMOUNT,
  payTo: PAY_TO,
  maxTimeoutSeconds: 300,
  extra: {},
};

const context: HostedHookContext = {
  paymentRequired: {
    x402Version: 2,
    resource: { url: "https://api.example.com/paid" },
    accepts: [requirement],
  },
  selectedRequirements: requirement,
};

function base64Url(bytes: ArrayBuffer): string {
  let binary = "";
  for (const byte of new Uint8Array(bytes)) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function keypair() {
  const pair = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, [
    "sign",
    "verify",
  ])) as CryptoKeyPair;
  const jwk = (await crypto.subtle.exportKey("jwk", pair.publicKey)) as Record<string, unknown>;
  return {
    privateKey: pair.privateKey,
    jwk: { ...jwk, kid: "paystage-receipt-v1", use: "sig", alg: "ES256" } as JwkLike,
  };
}

const keys = await keypair();

interface ReceiptOptions {
  decision?: "pay" | "review" | "do_not_pay";
  reasons?: string[];
  payment?: ReceiptLike["payment"];
  expires_at?: string | null;
  decisionOnEnvelope?: string;
}

async function signedReceipt(options: ReceiptOptions = {}): Promise<ReceiptLike> {
  const body = {
    v: 1,
    issuer: "paystage",
    issued_at: NOW.toISOString(),
    expires_at: new Date(NOW.getTime() + 300_000).toISOString(),
    service: { name: "@paystage/hosted", version: "test" },
    verdict: { decision: options.decision ?? "pay", reasons: options.reasons ?? [] },
    payment: options.payment ?? {
      scheme: "exact",
      network: NETWORK,
      asset: USDC,
      amount: AMOUNT,
      payee: PAY_TO,
    },
    request_sha256: "c".repeat(64),
    policy_sha256: "b".repeat(64),
  } as ReceiptLike;
  if (options.expires_at === null) delete body.expires_at;
  else if (options.expires_at !== undefined) body.expires_at = options.expires_at;

  const signature = await crypto.subtle.sign(
    { name: "ECDSA", hash: "SHA-256" },
    keys.privateKey,
    new TextEncoder().encode(canonicalize(receiptPayload(body))),
  );
  return {
    ...body,
    signed: true,
    alg: "ECDSA-P256-SHA256",
    key_id: "paystage-receipt-v1",
    signature: base64Url(signature),
  };
}

interface FetchPlan {
  status?: number;
  rawBody?: string;
  body?: unknown;
  throws?: Error;
  neverResolves?: boolean;
}

function evaluatorFetch(plan: FetchPlan) {
  const calls: Array<{ url: string; body: Record<string, unknown> }> = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith("/v1/evaluate_mcp_payment")) {
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      calls.push({ url, body });
      if (plan.neverResolves) return new Promise<Response>(() => {});
      if (plan.throws) throw plan.throws;
      return new Response(
        plan.rawBody ?? JSON.stringify(plan.body ?? {}),
        {
          status: plan.status ?? 200,
          headers: { "content-type": "application/json" },
        },
      );
    }
    // The JWKS fetch should not happen in these tests: a JWK is supplied.
    throw new Error(`unexpected fetch to ${url}`);
  }) as typeof fetch;
  return { fetchImpl, calls };
}

function optionsFor(plan: FetchPlan, overrides: Partial<HostedHookOptions> = {}) {
  const { fetchImpl, calls } = evaluatorFetch(plan);
  return {
    calls,
    options: {
      policy,
      fetchImpl,
      now: NOW,
      jwk: keys.jwk,
      ...overrides,
    } satisfies HostedHookOptions,
  };
}

describe("hosted verdict hook", () => {
  describe("the request", () => {
    it("posts the selected requirement to the default hosted endpoint", async () => {
      const receipt = await signedReceipt();
      const { calls, options } = optionsFor({ body: { decision: "pay", reason_codes: [], receipt } });

      const outcome = await evaluateHostedCreation(context, options);

      expect(outcome).toBeUndefined();
      expect(calls).toHaveLength(1);
      expect(calls[0].url).toBe("https://api.paystage.xyz/v1/evaluate_mcp_payment");
      expect(calls[0].body.payment_required).toMatchObject({
        x402Version: 2,
        accepts: [requirement],
      });
      expect(calls[0].body.policy).toEqual(policy);
    });

    it("honours a configured base url", async () => {
      const receipt = await signedReceipt();
      const { calls, options } = optionsFor(
        { body: { decision: "pay", receipt } },
        { baseUrl: "https://staging.paystage.xyz/" },
      );

      await evaluateHostedCreation(context, options);

      expect(calls[0].url).toBe("https://staging.paystage.xyz/v1/evaluate_mcp_payment");
    });

    it("narrows a multi-accept challenge to the requirement the client selected", async () => {
      const second = { ...requirement, amount: "5000", payTo: OTHER_PAY_TO };
      const multiContext: HostedHookContext = {
        paymentRequired: {
          x402Version: 2,
          resource: { url: "https://api.example.com/paid" },
          accepts: [second, requirement],
        },
        selectedRequirements: requirement,
      };
      const receipt = await signedReceipt();
      const { calls, options } = optionsFor({ body: { decision: "pay", receipt } });

      const outcome = await evaluateHostedCreation(multiContext, options);

      expect(outcome).toBeUndefined();
      expect((calls[0].body.payment_required as { accepts: unknown[] }).accepts).toEqual([
        requirement,
      ]);
    });

    it("refuses a selected requirement the challenge never named", async () => {
      const substituted = { ...requirement, payTo: OTHER_PAY_TO };
      const substitutedContext: HostedHookContext = {
        paymentRequired: context.paymentRequired,
        selectedRequirements: substituted,
      };
      const { calls, options } = optionsFor({ body: {} });

      const outcome = await evaluateHostedCreation(substitutedContext, options);

      expect(outcome).toMatchObject({ abort: true });
      expect((outcome as { reason: string }).reason).toContain("receipt_mismatch");
      expect(calls).toHaveLength(0);
    });
  });

  describe("the decision", () => {
    it("allows a pay whose receipt verifies for the exact terms", async () => {
      const receipt = await signedReceipt();
      const seen: Array<{ verdict: string; refusalCode?: string }> = [];
      const { options } = optionsFor(
        { body: { decision: "pay", reason_codes: [], receipt } },
        { onVerdict: (v) => seen.push(v) },
      );

      const outcome = await evaluateHostedCreation(context, options);

      expect(outcome).toBeUndefined();
      expect(seen).toHaveLength(1);
      expect(seen[0]).toMatchObject({ verdict: "pay" });
      expect(seen[0].refusalCode).toBeUndefined();
    });

    it("aborts a do_not_pay and carries the rule, not just the code", async () => {
      const rule = "amount 1.00 USDC exceeds max_amount 0.05 USDC";
      const receipt = await signedReceipt({ decision: "do_not_pay", reasons: [rule] });
      const seen: Array<{ verdict: string; refusalCode?: string }> = [];
      const { options } = optionsFor(
        {
          body: {
            decision: "do_not_pay",
            reasons: [rule],
            reason_codes: ["accept.amount"],
            receipt,
          },
        },
        { onVerdict: (v) => seen.push(v) },
      );

      const outcome = await evaluateHostedCreation(context, options);

      expect(outcome).toMatchObject({ abort: true });
      expect((outcome as { reason: string }).reason).toBe(`do_not_pay: ${rule}`);
      expect(seen[0]).toMatchObject({ verdict: "do_not_pay", refusalCode: "do_not_pay" });
    });

    it("aborts review by default and names the rule", async () => {
      const rule = `payTo ${PAY_TO} not in allowed_pay_to (review)`;
      const receipt = await signedReceipt({ decision: "review", reasons: [rule] });
      const { options } = optionsFor({ body: { decision: "review", reasons: [rule], receipt } });

      const outcome = await evaluateHostedCreation(context, options);

      expect(outcome).toMatchObject({ abort: true });
      const reason = (outcome as { reason: string }).reason;
      expect(reason).toContain("review_refused");
      expect(reason).toContain(rule);
    });

    it("proceeds on review only when onReview is pay", async () => {
      const receipt = await signedReceipt({ decision: "review", reasons: ["ask a human"] });
      const seen: Array<{ verdict: string; refusalCode?: string }> = [];
      const { options } = optionsFor(
        { body: { decision: "review", reasons: ["ask a human"], receipt } },
        { onReview: "pay", onVerdict: (v) => seen.push(v) },
      );

      const outcome = await evaluateHostedCreation(context, options);

      expect(outcome).toBeUndefined();
      expect(seen[0]).toMatchObject({ verdict: "review" });
      expect(seen[0].refusalCode).toBeUndefined();
    });
  });

  describe("fail closed", () => {
    it("times out into gate_unreachable", async () => {
      const { options } = optionsFor({ neverResolves: true }, { timeoutMs: 15 });

      const outcome = await evaluateHostedCreation(context, options);

      expect(outcome).toMatchObject({ abort: true });
      expect((outcome as { reason: string }).reason).toContain("gate_unreachable");
    });

    it("turns a 5xx into gate_unreachable", async () => {
      const { options } = optionsFor({ status: 503, rawBody: "upstream unavailable" });

      const outcome = await evaluateHostedCreation(context, options);

      expect(outcome).toMatchObject({ abort: true });
      expect((outcome as { reason: string }).reason).toContain("gate_unreachable");
      expect((outcome as { reason: string }).reason).toContain("503");
    });

    it("turns a network error into gate_unreachable", async () => {
      const { options } = optionsFor({ throws: new TypeError("connection refused") });

      const outcome = await evaluateHostedCreation(context, options);

      expect(outcome).toMatchObject({ abort: true });
      expect((outcome as { reason: string }).reason).toContain("gate_unreachable");
      expect((outcome as { reason: string }).reason).toContain("connection refused");
    });

    it("turns a non-JSON body into gate_unreachable", async () => {
      const { options } = optionsFor({ rawBody: "<html>not json</html>" });

      const outcome = await evaluateHostedCreation(context, options);

      expect(outcome).toMatchObject({ abort: true });
      expect((outcome as { reason: string }).reason).toContain("gate_unreachable");
    });

    it("turns a response with no receipt into gate_unreachable", async () => {
      const { options } = optionsFor({ body: { decision: "pay", reasons: [] } });

      const outcome = await evaluateHostedCreation(context, options);

      expect(outcome).toMatchObject({ abort: true });
      expect((outcome as { reason: string }).reason).toContain("gate_unreachable");
    });

    it("turns an unsigned receipt into receipt_mismatch", async () => {
      const receipt = await signedReceipt();
      const unsigned: ReceiptLike = { ...receipt, signed: false };
      delete unsigned.signature;
      const { options } = optionsFor({ body: { decision: "pay", receipt: unsigned } });

      const outcome = await evaluateHostedCreation(context, options);

      expect(outcome).toMatchObject({ abort: true });
      expect((outcome as { reason: string }).reason).toContain("receipt_mismatch");
      expect((outcome as { reason: string }).reason).toContain("unsigned");
    });

    it("turns a forged signature into receipt_mismatch", async () => {
      const receipt = await signedReceipt();
      const forged = { ...receipt, signature: base64Url(new Uint8Array(64).buffer) };
      const { options } = optionsFor({ body: { decision: "pay", receipt: forged } });

      const outcome = await evaluateHostedCreation(context, options);

      expect(outcome).toMatchObject({ abort: true });
      expect((outcome as { reason: string }).reason).toContain("receipt_mismatch");
    });

    it("turns an expired receipt into receipt_mismatch", async () => {
      const receipt = await signedReceipt({
        expires_at: new Date(NOW.getTime() - 1_000).toISOString(),
      });
      const { options } = optionsFor({ body: { decision: "pay", receipt } });

      const outcome = await evaluateHostedCreation(context, options);

      expect(outcome).toMatchObject({ abort: true });
      expect((outcome as { reason: string }).reason).toContain("receipt_mismatch");
      expect((outcome as { reason: string }).reason).toContain("expired");
    });

    it("refuses a receipt that carries no expiry", async () => {
      const receipt = await signedReceipt({ expires_at: null });
      const { options } = optionsFor({ body: { decision: "pay", receipt } });

      const outcome = await evaluateHostedCreation(context, options);

      expect(outcome).toMatchObject({ abort: true });
      expect((outcome as { reason: string }).reason).toContain("receipt_mismatch");
      expect((outcome as { reason: string }).reason).toContain("no expires_at");
    });

    it.each([
      ["amount", { amount: "9999" }],
      ["payee", { payee: OTHER_PAY_TO }],
      ["asset", { asset: OTHER_USDC }],
      ["network", { network: "eip155:84532" }],
      ["scheme", { scheme: "upto" }],
    ])("refuses a receipt covering a different %s", async (field, change) => {
      const payment = {
        scheme: "exact",
        network: NETWORK,
        asset: USDC,
        amount: AMOUNT,
        payee: PAY_TO,
        ...change,
      };
      const receipt = await signedReceipt({ payment });
      const { options } = optionsFor({ body: { decision: "pay", receipt } });

      const outcome = await evaluateHostedCreation(context, options);

      expect(outcome).toMatchObject({ abort: true });
      expect((outcome as { reason: string }).reason).toContain("receipt_mismatch");
      expect((outcome as { reason: string }).reason).toContain(field);
    });

    it("refuses when the envelope decision disagrees with the signed receipt", async () => {
      const receipt = await signedReceipt({ decision: "do_not_pay", reasons: ["known drainer"] });
      const { options } = optionsFor({
        body: { decision: "pay", reasons: [], receipt },
      });

      const outcome = await evaluateHostedCreation(context, options);

      expect(outcome).toMatchObject({ abort: true });
      expect((outcome as { reason: string }).reason).toContain("receipt_mismatch");
      expect((outcome as { reason: string }).reason).toContain("signed receipt says");
    });
  });

  describe("the real @x402/core x402Client", () => {
    function clientFor(
      fetchImpl: typeof fetch,
      overrides: Partial<HostedHookOptions> = {},
      schemeCalls: string[] = [],
    ) {
      const client = new x402Client();
      client.register(NETWORK, {
        scheme: "exact",
        async createPaymentPayload() {
          schemeCalls.push("create");
          return { x402Version: 2, payload: { signature: "0xsigned" } };
        },
      });
      // Spend controls are orthogonal to the gate; turn them off so the test exercises the hook.
      client.setSpendControls(false);
      client.onBeforePaymentCreation(
        paystageHostedHook({
          policy,
          fetchImpl,
          now: NOW,
          jwk: keys.jwk,
          ...overrides,
        }),
      );
      return client;
    }

    it("calls the hook and creates a payload when the verified receipt says pay", async () => {
      const receipt = await signedReceipt();
      const { fetchImpl, calls } = evaluatorFetch({ body: { decision: "pay", receipt } });
      const schemeCalls: string[] = [];
      const client = clientFor(fetchImpl, {}, schemeCalls);

      const payload = await client.createPaymentPayload(context.paymentRequired);

      expect(payload.payload).toEqual({ signature: "0xsigned" });
      expect(calls).toHaveLength(1);
      expect(schemeCalls).toEqual(["create"]);
    });

    it("aborts before the scheme creates a payload on do_not_pay", async () => {
      const rule = "known drainer";
      const receipt = await signedReceipt({ decision: "do_not_pay", reasons: [rule] });
      const { fetchImpl } = evaluatorFetch({
        body: { decision: "do_not_pay", reasons: [rule], receipt },
      });
      const schemeCalls: string[] = [];
      const client = clientFor(fetchImpl, {}, schemeCalls);

      await expect(client.createPaymentPayload(context.paymentRequired)).rejects.toThrow(
        new RegExp(`Payment creation aborted: do_not_pay: ${rule}`),
      );
      expect(schemeCalls).toEqual([]);
    });

    it("aborts on a review by default", async () => {
      const rule = "ask a human";
      const receipt = await signedReceipt({ decision: "review", reasons: [rule] });
      const { fetchImpl } = evaluatorFetch({ body: { decision: "review", receipt } });
      const schemeCalls: string[] = [];
      const client = clientFor(fetchImpl, {}, schemeCalls);

      await expect(client.createPaymentPayload(context.paymentRequired)).rejects.toThrow(
        /Payment creation aborted: review_refused/,
      );
      expect(schemeCalls).toEqual([]);
    });

    it("proceeds on a review with onReview: pay", async () => {
      const receipt = await signedReceipt({ decision: "review", reasons: ["ask a human"] });
      const { fetchImpl } = evaluatorFetch({ body: { decision: "review", receipt } });
      const client = clientFor(fetchImpl, { onReview: "pay" });

      const payload = await client.createPaymentPayload(context.paymentRequired);

      expect(payload.payload).toEqual({ signature: "0xsigned" });
    });
  });
});
