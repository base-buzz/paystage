import { describe, expect, it, vi } from "vitest";

import { createApp } from "../src/app.js";
import { Mppx as MppxClient, evm as evmClient } from "mppx/client";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";

/**
 * #1617 — the paid route serves MPP `evm/charge` beside x402 `exact`.
 *
 * The MPP offer must be the same Base USDC transfer to the same payee as the x402 `exact` requirement:
 * a different recipient in the MPP challenge would be a second payee, which this test refuses.
 */
const PAYTO = "0x000000000000000000000000000000000000dEaD";
const PAYER = "0x00000000000000000000000000000000000000A1";
const NETWORK = "eip155:8453";
const BASE_USDC = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
const PATH = "/v1/paid/evaluate_mcp_payment";
const TX_HASH = `0x${"ab".repeat(32)}`;

const baseEnv = {
  PAYSTAGE_PAYTO: PAYTO,
  PAYSTAGE_PRICE: "$0.002",
  PAYSTAGE_NETWORK: NETWORK,
  FACILITATOR_URL: "https://x402.org/facilitator",
  FREE_TIER_ENABLED: "false",
  PAID_QUOTA_ENABLED: "false",
};

const EVAL_BODY = {
  payment_required: {
    x402Version: 2,
    accepts: [
      {
        scheme: "exact",
        network: NETWORK,
        amount: "2000",
        payTo: PAYTO,
        maxTimeoutSeconds: 60,
        asset: BASE_USDC,
      },
    ],
  },
  policy: {
    version: 1,
    max_amount: { value: "1.00", asset: "USDC", decimals: 6 },
    allowed_pay_to: [PAYTO],
    allowed_assets: [{ symbol: "USDC", decimals: 6, address: BASE_USDC, network: NETWORK }],
    allowed_networks: [NETWORK],
    max_timeout_seconds: 300,
    unknown_payee: "review",
  },
};

function mockFacilitator() {
  const calls = { supported: 0, verify: 0, settle: 0 };
  const client = {
    getSupported: vi.fn(async () => {
      calls.supported += 1;
      return { kinds: [{ x402Version: 2, scheme: "exact", network: NETWORK }] };
    }),
    verify: vi.fn(async () => {
      calls.verify += 1;
      return { isValid: true, payer: PAYER };
    }),
    settle: vi.fn(async () => {
      calls.settle += 1;
      return { success: true, transaction: TX_HASH, network: NETWORK, payer: PAYER };
    }),
  };
  return { client, calls };
}

function decodePaymentRequired(header: string | null) {
  if (!header) return null;
  return JSON.parse(Buffer.from(header, "base64").toString("utf8")) as {
    accepts?: Array<{ scheme?: string; network?: string; amount?: string; asset?: string; payTo?: string }>;
    extensions?: Record<string, unknown>;
    resource?: { url?: string };
    x402Version?: number;
  };
}

/** Decode the request payload out of a `WWW-Authenticate: Payment ...` challenge. */
function decodeMppChallenge(header: string | null): Record<string, unknown> | null {
  if (!header) return null;
  for (const match of header.matchAll(/request="([^"]+)"/g)) {
    const raw = (match[1] ?? "").replace(/-/g, "+").replace(/_/g, "/");
    const padded = raw + "=".repeat((4 - (raw.length % 4)) % 4);
    try {
      const parsed: unknown = JSON.parse(Buffer.from(padded, "base64").toString("utf8"));
      if (parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      // Try the next challenge if a header carries more than one.
    }
  }
  return null;
}

function clientFor(app: ReturnType<typeof createApp>, account: ReturnType<typeof privateKeyToAccount>, orderChallenges?: unknown) {
  const customFetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const raw = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const url = new URL(raw);
    return app.request(`${url.pathname}${url.search}`, init);
  };
  return MppxClient.create({
    methods: [evmClient.charge({ account })],
    fetch: customFetch as never,
    polyfill: false,
    ...(orderChallenges === undefined ? {} : { orderChallenges: orderChallenges as never }),
  });
}

describe("MPP evm/charge on the paid route (#1617)", () => {
  it("emits both challenges with the same payee, chain and amount, and keeps the x402 extensions", async () => {
    const fac = mockFacilitator();
    const app = createApp(baseEnv, { facilitatorClient: fac.client as never });
    const res = await app.request(PATH, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(EVAL_BODY),
    });
    expect(res.status).toBe(402);

    const paymentRequired = decodePaymentRequired(res.headers.get("payment-required"));
    expect(paymentRequired).toBeTruthy();
    const x402Exact = paymentRequired?.accepts?.find((accept) => accept.scheme === "exact");
    expect(x402Exact).toBeTruthy();
    expect(x402Exact?.network).toBe(NETWORK);
    expect(x402Exact?.asset?.toLowerCase()).toBe(BASE_USDC.toLowerCase());
    expect(x402Exact?.amount).toBe("2000");
    expect(x402Exact?.payTo?.toLowerCase()).toBe(PAYTO.toLowerCase());
    // The extensions survive the MPP wrapper: discovery metadata does not regress.
    expect(Object.keys(paymentRequired?.extensions ?? {})).toEqual(
      expect.arrayContaining(["bazaar", "payment-identifier"]),
    );

    const www = res.headers.get("www-authenticate");
    expect(www).toBeTruthy();
    expect(www).toMatch(/\bmethod="evm"/);
    expect(www).toMatch(/\bintent="charge"/);
    const mpp = decodeMppChallenge(www);
    expect(mpp).toBeTruthy();

    const methodDetails = mpp?.methodDetails as Record<string, unknown> | undefined;
    expect(methodDetails?.chainId).toBe(8453);
    expect(methodDetails?.credentialTypes).toEqual(["authorization"]);
    expect(mpp?.currency).toEqual(expect.any(String));
    expect((mpp?.currency as string).toLowerCase()).toBe(BASE_USDC.toLowerCase());
    expect(mpp?.amount).toBe(x402Exact?.amount);

    // The guard: the MPP evm recipient MUST be the x402 exact payTo. A mismatch fails here.
    expect(
      (mpp?.recipient as string | undefined)?.toLowerCase(),
      `MPP evm recipient ${String(mpp?.recipient)} differs from x402 exact payTo ${String(x402Exact?.payTo)}`,
    ).toBe(x402Exact?.payTo?.toLowerCase());

    expect(await res.json()).toEqual({ error: "Payment required" });
  });

  it("accepts either credential: an MPP credential gets Payment-Receipt, an x402 credential gets PAYMENT-RESPONSE", async () => {
    const fac = mockFacilitator();
    const app = createApp(baseEnv, { facilitatorClient: fac.client as never });
    const account = privateKeyToAccount(generatePrivateKey());
    const url = `http://localhost${PATH}`;
    const init: RequestInit = {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(EVAL_BODY),
    };

    const mppRes = await clientFor(app, account).fetch(url, init);
    expect(mppRes.status).toBe(200);
    expect(mppRes.headers.get("payment-receipt")).toBeTruthy();
    expect(mppRes.headers.get("payment-response")).toBeNull();
    expect(fac.calls.settle).toBe(1);

    // Force the synthetic x402 offer instead of the native MPP challenge.
    const orderX402First = (candidates: Array<{ challenge?: { id?: string } }>) =>
      [...candidates].sort(
        (x, y) =>
          Number(String(y.challenge?.id).startsWith("x402:")) -
          Number(String(x.challenge?.id).startsWith("x402:")),
      );
    const x402Res = await clientFor(app, account, orderX402First).fetch(url, init);
    expect(x402Res.status).toBe(200);
    expect(x402Res.headers.get("payment-response")).toBeTruthy();
    expect(x402Res.headers.get("payment-receipt")).toBeNull();
    expect(fac.calls.settle).toBe(2);
  });
});
